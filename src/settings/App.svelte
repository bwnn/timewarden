<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import { newRule } from '$core/defaults';
import { formatDuration } from '$core/format';
import type { Config, Rule } from '$core/model';
import { saveConfig } from '$core/storage';
import { type FieldError, validateConfig } from '$core/validate';
import Button from '../ui/components/Button.svelte';
import Card from '../ui/components/Card.svelte';
import Dialog from '../ui/components/Dialog.svelte';
import Icon from '../ui/components/Icon.svelte';
import PageHeader from '../ui/components/PageHeader.svelte';
import Status from '../ui/components/Status.svelte';
import { AppStore } from '../ui/store.svelte';
import BackupSection from './components/BackupSection.svelte';
import GeneralSection from './components/GeneralSection.svelte';
import NotificationsSection from './components/NotificationsSection.svelte';
import RuleCard from './components/RuleCard.svelte';
import RuleEditor from './components/RuleEditor.svelte';
import UrlTester from './components/UrlTester.svelte';
import { firstErrorUnder, usedTodaySeconds } from './draft';

const store = new AppStore();

let draft = $state<Config | null>(null);
let attempted = $state(false);
let saving = $state(false);
let saveError = $state<string | null>(null);
/** The stored config the draft was based on, to refuse saving over newer changes. */
let base = '';
let editing = $state<{ index: number; isNew: boolean; token: number } | null>(null);
let nextToken = 0;

let pending = $state<{ kind: 'delete' | 'disable'; index: number } | null>(null);
let confirmOpen = $state(false);

const validation = $derived(draft ? validateConfig(draft) : null);
const errors: FieldError[] = $derived(
    attempted && validation && !validation.ok ? validation.errors : [],
);
const dirty = $derived(draft !== null && JSON.stringify(draft) !== JSON.stringify(store.config));
const pendingRule = $derived(pending && draft ? (draft.rules[pending.index] ?? null) : null);
const pendingFriction = $derived.by(() => {
    if (pendingRule === null) return false;
    return usedToday(pendingRule.id) > 0;
});

const confirmMessage = $derived.by(() => {
    if (pending === null || pendingRule === null) return '';
    const used = usedToday(pendingRule.id);
    const activity = used > 0 ? ` It has ${formatDuration(used, 'short')} of activity today.` : '';
    if (pending.kind === 'delete') {
        return `Delete “${pendingRule.name}”? Its usage history stays, but the rule and its patterns are removed.${activity}`;
    }
    return `Disable “${pendingRule.name}”? It stops counting and blocking.${activity}`;
});

const SECTIONS = [
    { href: '#rules', label: 'Rules', icon: 'list' },
    { href: '#general', label: 'General', icon: 'sliders' },
    { href: '#notifications', label: 'Notifications', icon: 'bell' },
    { href: '#backup', label: 'Backup', icon: 'archive' },
] as const;

onMount(() => {
    void store.load().then(() => resetDraft());
});

// Follow changes made elsewhere while this page has no unsaved edits of its own.
$effect(() => {
    const stored = JSON.stringify($state.snapshot(store.config));
    if (draft === null || editing !== null || stored === base) return;
    if (JSON.stringify($state.snapshot(draft)) === base) resetDraft();
});

onDestroy(() => store.destroy());

function resetDraft(): void {
    draft = structuredClone($state.snapshot(store.config));
    base = JSON.stringify(draft);
    attempted = false;
    saveError = null;
    editing = null;
}

function reload(): void {
    void store.load().then(() => resetDraft());
}

function usedToday(ruleId: string): number {
    return usedTodaySeconds(store.days, store.evaluation, ruleId);
}

async function save(): Promise<void> {
    if (!draft) return;
    attempted = true;
    // Svelte state is a proxy, which structured clone (storage) refuses.
    const result = validateConfig($state.snapshot(draft));
    if (!result.ok) return;

    // Saving writes the whole config, so a draft made before another tab
    // saved would silently undo that tab's changes.
    if (JSON.stringify($state.snapshot(store.config)) !== base) {
        saveError =
            'Settings were changed in another tab or window. Use Revert to load them; your unsaved changes here will be lost.';
        return;
    }

    saving = true;
    saveError = null;
    try {
        await saveConfig(result.value);
        draft = structuredClone(result.value);
        base = JSON.stringify(result.value);
        attempted = false;
    } catch (value) {
        saveError = value instanceof Error ? value.message : 'Could not save your changes.';
    } finally {
        saving = false;
    }
}

function startEditing(index: number, isNew = false): void {
    nextToken += 1;
    editing = { index, isNew, token: nextToken };
}

function closeEditor(): void {
    if (!draft || !editing) return;
    const { index, isNew } = editing;
    if (isNew) {
        draft.rules = draft.rules.filter((_, current) => current !== index);
    }
    editing = null;
}

function applyRule(rule: Rule): void {
    if (!draft || !editing) return;
    const index = editing.index;
    draft.rules = draft.rules.map((existing, current) => (current === index ? rule : existing));
    editing = null;
    attempted = false;
}

function addRule(): void {
    if (!draft) return;
    draft.rules = [...draft.rules, newRule(Date.now())];
    startEditing(draft.rules.length - 1, true);
    attempted = false;
}

function toggleRule(index: number): void {
    if (!draft) return;
    draft.rules = draft.rules.map((rule, current) =>
        current === index ? { ...rule, enabled: !rule.enabled } : rule,
    );
    attempted = false;
}

function requestToggle(index: number): void {
    if (!draft) return;
    const rule = draft.rules[index];
    if (!rule) return;
    if (rule.enabled && usedToday(rule.id) > 0) {
        pending = { kind: 'disable', index };
        confirmOpen = true;
        return;
    }
    toggleRule(index);
}

function requestDelete(index: number): void {
    pending = { kind: 'delete', index };
    confirmOpen = true;
}

function deleteRule(index: number): void {
    if (!draft) return;
    draft.rules = draft.rules.filter((_, current) => current !== index);
    if (editing !== null) {
        if (editing.index === index) editing = null;
        else if (editing.index > index) editing = { ...editing, index: editing.index - 1 };
    }
    attempted = false;
}

function confirmPending(): void {
    if (pending === null) return;
    if (pending.kind === 'delete') deleteRule(pending.index);
    else toggleRule(pending.index);
    pending = null;
}

function closeConfirm(): void {
    pending = null;
}
</script>

<main class="min-h-screen bg-[var(--bg)] text-[var(--text)]">
    <div class="mx-auto max-w-5xl px-6 py-8 pb-32">
        <PageHeader title="Settings" description="Rules, limits, notifications and backups." />

        <div class="mt-8 lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-10">
            <nav
                aria-label="Settings sections"
                class="sticky top-8 -mx-3 hidden self-start lg:block"
            >
                <ul class="space-y-0.5">
                    {#each SECTIONS as section (section.href)}
                        <li>
                            <a
                                href={section.href}
                                class="flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                            >
                                <Icon name={section.icon} size={16} />
                                {section.label}
                            </a>
                        </li>
                    {/each}
                </ul>
            </nav>

            <div class="min-w-0">
                <Status loading={store.loading} error={store.error} onretry={reload}>
                    {#if draft}
                        <div class="space-y-6">
                            <Card
                                id="rules"
                                icon="list"
                                title="Rules"
                                description="Each rule tracks one or more sites against a shared daily budget."
                            >
                                {#snippet actions()}
                                    <Button size="sm" icon="plus" onclick={addRule}
                                        >Add rule</Button
                                    >
                                {/snippet}

                                {#if draft.rules.length === 0}
                                    <p
                                        class="rounded-lg border border-dashed border-[var(--border-strong)] px-4 py-8 text-center text-sm text-[var(--text-muted)]"
                                    >
                                        No rules yet. Add one to start tracking a site.
                                    </p>
                                {:else}
                                    <ul class="space-y-3">
                                        {#each draft.rules as rule, index (rule.id)}
                                            <li>
                                                <RuleCard
                                                    {rule}
                                                    usedSeconds={usedToday(rule.id)}
                                                    budgetSeconds={store.evaluation.rules[rule.id]
                                                        ?.todayBudgetSeconds ?? null}
                                                    editing={editing?.index === index}
                                                    error={editing?.index === index
                                                        ? undefined
                                                        : firstErrorUnder(errors, `rules.${index}`)}
                                                    onedit={() =>
                                                        editing?.index === index
                                                            ? closeEditor()
                                                            : startEditing(index)}
                                                    ontoggle={() => requestToggle(index)}
                                                    ondelete={() => requestDelete(index)}
                                                />

                                                {#if editing?.index === index}
                                                    {#key editing.token}
                                                        <div class="mt-2">
                                                            <RuleEditor
                                                                {rule}
                                                                defaults={draft.settings
                                                                    .notifications}
                                                                otherRules={draft.rules.filter(
                                                                    (_, current) =>
                                                                        current !== index,
                                                                )}
                                                                onsave={applyRule}
                                                                oncancel={closeEditor}
                                                            />
                                                        </div>
                                                    {/key}
                                                {/if}
                                            </li>
                                        {/each}
                                    </ul>

                                    <div class="mt-6 border-t border-[var(--border)] pt-5">
                                        <UrlTester
                                            rules={draft.rules}
                                            hint="See which rules a page matches, including disabled ones."
                                        />
                                    </div>
                                {/if}
                            </Card>

                            <GeneralSection bind:settings={draft.settings} {errors} />
                            <NotificationsSection bind:settings={draft.settings} {errors} />
                            <BackupSection
                                config={store.config}
                                days={store.days}
                                onimported={reload}
                            />
                        </div>
                    {/if}
                </Status>
            </div>
        </div>
    </div>

    {#if draft}
        <div
            class="sticky bottom-0 z-10 border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur"
        >
            <div
                class="mx-auto max-w-5xl px-6 lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-10"
            >
                <div class="hidden lg:block"></div>

                <div class="flex h-16 items-center justify-between gap-3">
                    <div class="min-w-0">
                        {#if errors.length > 0}
                            <p class="text-sm text-[var(--danger)]" role="alert">
                                {errors.length} problem{errors.length === 1 ? '' : 's'} to fix
                                before saving.
                            </p>
                        {:else if saveError}
                            <p class="text-sm text-[var(--danger)]" role="alert">
                                Could not save: {saveError}
                            </p>
                        {:else if editing !== null}
                            <p class="text-sm text-[var(--text-muted)]">
                                Apply or cancel the rule editor before saving.
                            </p>
                        {:else if dirty}
                            <p class="flex items-center gap-2 text-sm text-[var(--text-muted)]">
                                <span
                                    class="h-2 w-2 shrink-0 rounded-full bg-[var(--warning)]"
                                    aria-hidden="true"
                                ></span>
                                Unsaved changes.
                            </p>
                        {:else}
                            <p class="flex items-center gap-2 text-sm text-[var(--text-muted)]">
                                <Icon name="check" size={16} class="text-[var(--success)]" />
                                All changes saved.
                            </p>
                        {/if}
                    </div>

                    <div class="flex shrink-0 gap-2">
                        <Button
                            variant="secondary"
                            size="md"
                            disabled={!dirty || saving}
                            onclick={resetDraft}
                        >
                            Revert
                        </Button>
                        <Button
                            size="md"
                            disabled={!dirty || saving || editing !== null}
                            onclick={() => void save()}
                        >
                            {saving ? 'Saving…' : 'Save changes'}
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    {/if}
</main>

<Dialog
    bind:open={confirmOpen}
    title={pending?.kind === 'delete' ? 'Delete rule' : 'Disable rule'}
    message={confirmMessage}
    confirmText={pendingFriction && pendingRule ? pendingRule.name : undefined}
    confirmLabel={pending?.kind === 'delete' ? 'Delete' : 'Disable'}
    danger
    onconfirm={confirmPending}
    oncancel={closeConfirm}
/>

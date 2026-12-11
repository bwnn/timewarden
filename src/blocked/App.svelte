<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import { formatCountdown, formatDuration } from '$core/format';
import { untilLabel } from '../ui/block';
import Button from '../ui/components/Button.svelte';
import Card from '../ui/components/Card.svelte';
import Icon from '../ui/components/Icon.svelte';
import Stat from '../ui/components/Stat.svelte';
import Status from '../ui/components/Status.svelte';
import { AppStore } from '../ui/store.svelte';
import { blockedView, parseBlockedQuery, ruleDayStats } from './view';

const store = new AppStore({ tick: true });
const query = parseBlockedQuery(window.location.search);

const view = $derived(blockedView(store.config, store.evaluation, query.ruleId));
const status = $derived(view.ruleId ? (store.evaluation.rules[view.ruleId] ?? null) : null);
const stats = $derived(
    ruleDayStats(store.days, store.evaluation.today, status?.usedTodaySeconds ?? null, view.ruleId),
);

const until = $derived(view.until === null ? null : untilLabel(view.until, store.now));
const countdown = $derived.by(() => {
    if (view.until === null) return null;
    const seconds = Math.max(0, Math.ceil((view.until - store.now) / 1_000));
    return formatCountdown(seconds);
});

const headingColour = $derived(
    view.kind === 'available'
        ? 'text-[var(--success)]'
        : view.reason === 'focus'
          ? 'text-[var(--focus)]'
          : 'text-[var(--danger)]',
);
const wellColour = $derived(
    view.kind === 'available'
        ? 'bg-[var(--success-soft)] text-[var(--success)]'
        : 'bg-[var(--danger-soft)] text-[var(--danger)]',
);

function closeTab(): void {
    void (async () => {
        try {
            const tab = await browser.tabs.getCurrent();
            if (tab.id !== undefined) await browser.tabs.remove(tab.id);
        } catch {
            window.close();
        }
    })();
}

function openDashboard(): void {
    void browser.tabs.create({ url: browser.runtime.getURL('dashboard.html') });
}

onMount(() => {
    void store.load();
});

onDestroy(() => store.destroy());
</script>

<main class="flex min-h-screen items-center justify-center bg-[var(--bg)] p-4 text-[var(--text)]">
    <div class="w-full max-w-md py-8">
        <Status loading={store.loading} error={store.error} onretry={() => store.load()}>
            <div class="text-center">
                <div
                    class="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full {wellColour}"
                >
                    <Icon name={view.kind === 'available' ? 'check' : 'ban'} size={24} />
                </div>
                <h1 class="text-2xl font-semibold {headingColour}">{view.copy.heading}</h1>
                <p class="mt-2 text-sm text-[var(--text-muted)]">{view.copy.explanation}</p>

                {#if view.kind === 'blocked'}
                    <p class="mt-3 text-sm text-[var(--text)]">
                        {#if view.ruleName}
                            <span class="font-medium">{view.ruleName}</span>
                            {#if until}
                                · until {until}
                            {/if}
                        {/if}
                    </p>
                    {#if countdown && view.until}
                        <p class="mt-1 text-xs text-[var(--text-muted)]">In {countdown}</p>
                    {/if}
                {:else if view.kind === 'available' && view.ruleName}
                    <p class="mt-3 text-sm text-[var(--text)]">
                        {view.ruleName} can be used again.
                    </p>
                {/if}
            </div>

            {#if view.kind !== 'unknown'}
                <div class="mt-6">
                    <Card>
                        <dl class="grid grid-cols-3 gap-4 text-center">
                            <Stat
                                label="Used"
                                value={formatDuration(stats.usedSeconds, 'long')}
                                size="md"
                            />
                            <Stat label="Visits" value={String(stats.visits)} size="md" />
                            <Stat label="Sessions" value={String(stats.sessions)} size="md" />
                        </dl>
                    </Card>
                </div>
            {/if}

            <div class="mt-6 grid gap-3 sm:auto-cols-fr sm:grid-flow-col">
                {#if view.kind === 'available' && query.originalUrl}
                    <div class="min-w-0">
                        <Button href={query.originalUrl} block>Go back to the page</Button>
                    </div>
                {/if}
                <div class="min-w-0">
                    <Button variant="secondary" block onclick={closeTab}>Close tab</Button>
                </div>
                <div class="min-w-0">
                    <Button variant="secondary" block onclick={openDashboard}
                        >Open dashboard</Button
                    >
                </div>
            </div>

            <p class="mt-8 text-center text-xs text-[var(--text-muted)]">TimeWarden</p>
        </Status>
    </div>
</main>

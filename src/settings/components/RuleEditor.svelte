<script lang="ts">
import { untrack } from 'svelte';
import {
    MAX_DAILY_LIMIT_SECONDS,
    MAX_NAME_LENGTH,
    MAX_WEEKLY_LIMIT_SECONDS,
    MIN_DAILY_LIMIT_SECONDS,
    MIN_WEEKLY_LIMIT_SECONDS,
} from '$core/defaults';
import type { Rule, Settings } from '$core/model';
import { validateRule } from '$core/validate';
import Button from '../../ui/components/Button.svelte';
import DurationInput from '../../ui/components/DurationInput.svelte';
import Field from '../../ui/components/Field.svelte';
import PatternListEditor from '../../ui/components/PatternListEditor.svelte';
import ScheduleEditor from '../../ui/components/ScheduleEditor.svelte';
import ThresholdListEditor from '../../ui/components/ThresholdListEditor.svelte';
import Toggle from '../../ui/components/Toggle.svelte';
import { draftFromRule, errorAt, errorsByRow, type RuleDraft, ruleFromDraft } from '../draft';

interface Props {
    rule: Rule;
    /** The settings' notification defaults, used to seed custom lists. */
    defaults: Settings['notifications'];
    /** Rules other than this one, for cross-rule pattern uniqueness. */
    otherRules: readonly Rule[];
    onsave: (rule: Rule) => void;
    oncancel: () => void;
}

let { rule, defaults, otherRules, onsave, oncancel }: Props = $props();

let draft = $state<RuleDraft>(
    untrack(() => draftFromRule($state.snapshot(rule), $state.snapshot(defaults))),
);
let attempted = $state(false);

const validation = $derived(validateRule(ruleFromDraft($state.snapshot(draft)), otherRules));
const errors = $derived(attempted && !validation.ok ? validation.errors : []);

const dailyPath = 'notifications.daily';
const weeklyPath = 'notifications.weekly';

function setDailyMode(mode: string): void {
    draft.dailyMode = mode === 'custom' ? 'custom' : 'default';
}

function setWeeklyMode(mode: string): void {
    draft.weeklyMode = mode === 'custom' ? 'custom' : 'default';
}

function save(): void {
    attempted = true;
    const result = validateRule(ruleFromDraft($state.snapshot(draft)), otherRules);
    if (!result.ok) return;
    onsave(result.value);
}
</script>

<div class="space-y-4 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3">
    <h3 class="text-sm font-semibold text-[var(--text)]">Rule details</h3>

    <Field label="Name" error={errorAt(errors, 'name')}>
        {#snippet children({ id, describedBy })}
            <input
                {id}
                type="text"
                aria-describedby={describedBy}
                maxlength={MAX_NAME_LENGTH}
                autocomplete="off"
                bind:value={draft.rule.name}
                class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
            >
        {/snippet}
    </Field>

    <div class="space-y-2">
        <h4 class="text-xs font-semibold text-[var(--text)]">Patterns</h4>
        <PatternListEditor
            bind:patterns={draft.rule.patterns}
            rowErrors={errorsByRow(errors, 'patterns', draft.rule.patterns.length)}
            listError={errorAt(errors, 'patterns')}
        />
    </div>

    <div class="space-y-3">
        <h4 class="text-xs font-semibold text-[var(--text)]">Limits</h4>
        <div class="grid gap-3 sm:grid-cols-2">
            <Field
                label="Daily limit"
                hint="At least one minute, at most 24 hours."
                error={errorAt(errors, 'dailyLimitSeconds')}
            >
                {#snippet children()}
                    <DurationInput
                        minSeconds={MIN_DAILY_LIMIT_SECONDS}
                        maxSeconds={MAX_DAILY_LIMIT_SECONDS}
                        bind:seconds={draft.rule.dailyLimitSeconds}
                    />
                {/snippet}
            </Field>

            <div class="space-y-2">
                <Toggle label="Weekly limit" bind:checked={draft.weeklyEnabled} />
                {#if draft.weeklyEnabled}
                    <Field
                        label="Weekly limit"
                        hint="At least one minute, at most seven days."
                        error={errorAt(errors, 'weeklyLimitSeconds')}
                    >
                        {#snippet children()}
                            <DurationInput
                                minSeconds={MIN_WEEKLY_LIMIT_SECONDS}
                                maxSeconds={MAX_WEEKLY_LIMIT_SECONDS}
                                bind:seconds={draft.weeklySeconds}
                            />
                        {/snippet}
                    </Field>
                {/if}
            </div>
        </div>
        <p class="text-[11px] text-[var(--text-muted)]">
            Limit changes take effect at the next reset; today keeps the limits it started with.
        </p>
    </div>

    <div class="space-y-2">
        <h4 class="text-xs font-semibold text-[var(--text)]">Blocked hours</h4>
        <ScheduleEditor
            bind:schedules={draft.rule.schedules}
            rowErrors={errorsByRow(errors, 'schedules', draft.rule.schedules.length)}
            listError={errorAt(errors, 'schedules')}
        />
    </div>

    <div class="space-y-3">
        <h4 class="text-xs font-semibold text-[var(--text)]">Notifications</h4>

        <div class="space-y-2">
            <Field label="Daily notifications">
                {#snippet children({ id })}
                    <select
                        {id}
                        value={draft.dailyMode}
                        onchange={(event) => setDailyMode(event.currentTarget.value)}
                        class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                    >
                        <option value="default">Use defaults</option>
                        <option value="custom">Custom</option>
                    </select>
                {/snippet}
            </Field>
            {#if draft.dailyMode === 'custom'}
                <ThresholdListEditor
                    bind:thresholds={draft.dailyCustom}
                    rowErrors={errorsByRow(errors, dailyPath, draft.dailyCustom.length)}
                    listError={errorAt(errors, dailyPath)}
                />
            {/if}
        </div>

        {#if draft.weeklyEnabled}
            <div class="space-y-2">
                <Field label="Weekly notifications">
                    {#snippet children({ id })}
                        <select
                            {id}
                            value={draft.weeklyMode}
                            onchange={(event) => setWeeklyMode(event.currentTarget.value)}
                            class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                        >
                            <option value="default">Use defaults</option>
                            <option value="custom">Custom</option>
                        </select>
                    {/snippet}
                </Field>
                {#if draft.weeklyMode === 'custom'}
                    <ThresholdListEditor
                        bind:thresholds={draft.weeklyCustom}
                        rowErrors={errorsByRow(errors, weeklyPath, draft.weeklyCustom.length)}
                        listError={errorAt(errors, weeklyPath)}
                    />
                {/if}
            </div>
        {/if}
    </div>

    {#if errors.length > 0}
        <p class="text-xs text-[var(--danger)]" role="alert">
            Fix {errors.length} problem{errors.length === 1 ? '' : 's'} before applying this rule.
        </p>
    {/if}

    <div class="flex justify-end gap-2">
        <Button variant="secondary" onclick={oncancel}>Cancel</Button>
        <Button onclick={save}>Apply rule</Button>
    </div>
</div>

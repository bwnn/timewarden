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
import Input from '../../ui/components/Input.svelte';
import PatternListEditor from '../../ui/components/PatternListEditor.svelte';
import ScheduleEditor from '../../ui/components/ScheduleEditor.svelte';
import SegmentedControl from '../../ui/components/SegmentedControl.svelte';
import SettingRow from '../../ui/components/SettingRow.svelte';
import ThresholdListEditor from '../../ui/components/ThresholdListEditor.svelte';
import Toggle from '../../ui/components/Toggle.svelte';
import { draftFromRule, errorAt, errorsByRow, type RuleDraft, ruleFromDraft } from '../draft';
import UrlTester from './UrlTester.svelte';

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

const NOTIFICATION_MODES = [
    { value: 'default', label: 'Use defaults' },
    { value: 'custom', label: 'Custom' },
] as const;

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

<div class="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-5">
    <div class="flex items-center justify-between gap-3">
        <h3 class="text-sm font-semibold text-[var(--text)]">Edit rule</h3>
    </div>

    <div class="mt-6 space-y-6">
        <section>
            <h4 class="text-sm font-semibold text-[var(--text)]">Name</h4>
            <div class="mt-3">
                <Field label="Name" hideLabel error={errorAt(errors, 'name')}>
                    {#snippet children({ id, describedBy, invalid })}
                        <Input
                            {id}
                            {describedBy}
                            {invalid}
                            maxlength={MAX_NAME_LENGTH}
                            autocomplete="off"
                            bind:value={draft.rule.name}
                        />
                    {/snippet}
                </Field>
            </div>
        </section>

        <section class="border-t border-[var(--border)] pt-6">
            <h4 class="text-sm font-semibold text-[var(--text)]">Sites</h4>
            <p class="mt-1 text-xs text-[var(--text-muted)]">
                Every pattern shares this rule's budget.
            </p>
            <div class="mt-3">
                <PatternListEditor
                    bind:patterns={draft.rule.patterns}
                    rowErrors={errorsByRow(errors, 'patterns', draft.rule.patterns.length)}
                    listError={errorAt(errors, 'patterns')}
                />
            </div>
            <div class="mt-5 border-t border-dashed border-[var(--border)] pt-4">
                <UrlTester
                    rules={[draft.rule, ...otherRules]}
                    currentRuleId={draft.rule.id}
                    label="Test a URL"
                    hint="Checks the patterns above, before you apply them, and every other rule."
                />
            </div>
        </section>

        <section class="border-t border-[var(--border)] pt-6">
            <h4 class="text-sm font-semibold text-[var(--text)]">Limits</h4>
            <p class="mt-1 text-xs text-[var(--text-muted)]">
                Changes take effect at the next reset; today keeps the limits it started with.
            </p>
            <div
                class="mt-3 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
            >
                <SettingRow
                    label="Daily limit"
                    description="Time allowed each day, from one minute to 24 hours."
                    error={errorAt(errors, 'dailyLimitSeconds')}
                >
                    {#snippet children({ id, describedBy, invalid })}
                        <DurationInput
                            {id}
                            {describedBy}
                            {invalid}
                            label="Daily limit"
                            minSeconds={MIN_DAILY_LIMIT_SECONDS}
                            maxSeconds={MAX_DAILY_LIMIT_SECONDS}
                            bind:seconds={draft.rule.dailyLimitSeconds}
                        />
                    {/snippet}
                </SettingRow>

                <SettingRow
                    label="Weekly limit"
                    description="An optional total for the whole week, from one minute to seven days."
                    labelFor={false}
                    error={draft.weeklyEnabled ? errorAt(errors, 'weeklyLimitSeconds') : undefined}
                >
                    {#snippet children({ describedBy, invalid })}
                        <div class="flex h-9 items-center gap-3">
                            <Toggle
                                hideLabel
                                label="Weekly limit"
                                bind:checked={draft.weeklyEnabled}
                            />
                            <span class="text-sm text-[var(--text-muted)]" aria-hidden="true">
                                {draft.weeklyEnabled ? 'On' : 'Off'}
                            </span>
                        </div>
                        {#if draft.weeklyEnabled}
                            <div class="mt-2">
                                <DurationInput
                                    {describedBy}
                                    {invalid}
                                    label="Weekly limit"
                                    minSeconds={MIN_WEEKLY_LIMIT_SECONDS}
                                    maxSeconds={MAX_WEEKLY_LIMIT_SECONDS}
                                    bind:seconds={draft.weeklySeconds}
                                />
                            </div>
                        {/if}
                    {/snippet}
                </SettingRow>
            </div>
        </section>

        <section class="border-t border-[var(--border)] pt-6">
            <h4 class="text-sm font-semibold text-[var(--text)]">Blocked hours</h4>
            <p class="mt-1 text-xs text-[var(--text-muted)]">
                Sites are blocked during these hours whatever time is left.
            </p>
            <div class="mt-3">
                <ScheduleEditor
                    bind:schedules={draft.rule.schedules}
                    rowErrors={errorsByRow(errors, 'schedules', draft.rule.schedules.length)}
                    listError={errorAt(errors, 'schedules')}
                />
            </div>
        </section>

        <section class="border-t border-[var(--border)] pt-6">
            <h4 class="text-sm font-semibold text-[var(--text)]">Notifications</h4>
            <p class="mt-1 text-xs text-[var(--text-muted)]">
                When to warn before a limit runs out.
            </p>

            <div
                class="mt-3 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4"
            >
                <div class="py-4 first:pt-0 last:pb-0">
                    <SettingRow
                        label="Daily"
                        description="Warnings before today’s limit runs out."
                        labelFor={false}
                    >
                        {#snippet children({ labelId })}
                            <SegmentedControl
                                options={NOTIFICATION_MODES}
                                value={draft.dailyMode}
                                legend="Daily notifications"
                                labelledBy={labelId}
                                size="md"
                                block
                                onchange={setDailyMode}
                            />
                        {/snippet}
                    </SettingRow>
                    {#if draft.dailyMode === 'custom'}
                        <div class="mt-4">
                            <ThresholdListEditor
                                bind:thresholds={draft.dailyCustom}
                                rowErrors={errorsByRow(errors, dailyPath, draft.dailyCustom.length)}
                                listError={errorAt(errors, dailyPath)}
                            />
                        </div>
                    {/if}
                </div>
                {#if draft.weeklyEnabled}
                    <div class="py-4 first:pt-0 last:pb-0">
                        <SettingRow
                            label="Weekly"
                            description="Warnings before this week’s limit runs out."
                            labelFor={false}
                        >
                            {#snippet children({ labelId })}
                                <SegmentedControl
                                    options={NOTIFICATION_MODES}
                                    value={draft.weeklyMode}
                                    legend="Weekly notifications"
                                    labelledBy={labelId}
                                    size="md"
                                    block
                                    onchange={setWeeklyMode}
                                />
                            {/snippet}
                        </SettingRow>
                        {#if draft.weeklyMode === 'custom'}
                            <div class="mt-4">
                                <ThresholdListEditor
                                    bind:thresholds={draft.weeklyCustom}
                                    rowErrors={errorsByRow(
                                        errors,
                                        weeklyPath,
                                        draft.weeklyCustom.length,
                                    )}
                                    listError={errorAt(errors, weeklyPath)}
                                />
                            </div>
                        {/if}
                    </div>
                {/if}
            </div>
        </section>

        <div class="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
            {#if errors.length > 0}
                <p class="text-xs text-[var(--danger)]" role="alert">
                    Fix {errors.length} problem{errors.length === 1 ? '' : 's'} before applying this
                    rule.
                </p>
            {:else}
                <span></span>
            {/if}

            <div class="flex shrink-0 items-center gap-2">
                <Button variant="secondary" onclick={oncancel}>Cancel</Button>
                <Button onclick={save}>Apply rule</Button>
            </div>
        </div>
    </div>
</div>

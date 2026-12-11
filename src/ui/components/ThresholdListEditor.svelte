<script lang="ts">
import {
    MAX_PERCENT,
    MAX_THRESHOLDS,
    MAX_TIME_LEFT_SECONDS,
    MIN_PERCENT,
    MIN_TIME_LEFT_SECONDS,
    newThreshold,
} from '$core/defaults';
import type { Threshold, ThresholdKind } from '$core/model';
import Button from './Button.svelte';
import DurationInput from './DurationInput.svelte';
import Field from './Field.svelte';
import Toggle from './Toggle.svelte';

interface Props {
    thresholds?: Threshold[];
    /** One message per row, from config validation. */
    rowErrors?: readonly (string | undefined)[];
    /** Error for the list as a whole (for example too many rows). */
    listError?: string;
    max?: number;
}

let {
    thresholds = $bindable<Threshold[]>([]),
    rowErrors = [],
    listError,
    max = MAX_THRESHOLDS,
}: Props = $props();

function add(): void {
    if (thresholds.length >= max) return;
    thresholds.push(newThreshold('timeLeft', 600));
}

function remove(index: number): void {
    thresholds.splice(index, 1);
}

/** Keep the value usable when switching between a percent and a duration. */
function setKind(index: number, value: string): void {
    const threshold = thresholds[index];
    if (!threshold) return;
    const kind = value === 'percentUsed' ? 'percentUsed' : 'timeLeft';
    if (kind === threshold.kind) return;

    const nextValue =
        kind === 'percentUsed'
            ? threshold.value >= MIN_PERCENT && threshold.value <= MAX_PERCENT
                ? threshold.value
                : 50
            : threshold.value >= MIN_TIME_LEFT_SECONDS
              ? Math.min(threshold.value, MAX_TIME_LEFT_SECONDS)
              : 600;

    thresholds[index] = { ...threshold, kind, value: nextValue };
}

function setValue(index: number, value: number): void {
    const threshold = thresholds[index];
    if (!threshold) return;
    thresholds[index] = { ...threshold, value };
}

const KINDS: readonly { value: ThresholdKind; label: string }[] = [
    { value: 'percentUsed', label: '% used' },
    { value: 'timeLeft', label: 'Time left' },
];
</script>

<div class="space-y-2">
    {#each thresholds as threshold, index (threshold.id)}
        <div class="space-y-2 rounded-lg border border-[var(--border)] p-2.5">
            <div class="flex items-center justify-between gap-2">
                <Toggle
                    label="Threshold {index + 1} enabled"
                    bind:checked={thresholds[index].enabled}
                />
                <Button
                    variant="ghost"
                    size="sm"
                    label="Remove threshold {index + 1}"
                    onclick={() => remove(index)}
                >
                    Remove
                </Button>
            </div>

            <div class="flex flex-wrap items-start gap-2">
                <div class="min-w-32 flex-1">
                    <Field label="Kind">
                        {#snippet children({ id, describedBy })}
                            <select
                                {id}
                                value={threshold.kind}
                                aria-describedby={describedBy}
                                onchange={(event) => setKind(index, event.currentTarget.value)}
                                class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                            >
                                {#each KINDS as kind (kind.value)}
                                    <option value={kind.value}>{kind.label}</option>
                                {/each}
                            </select>
                        {/snippet}
                    </Field>
                </div>

                <div class="min-w-40 flex-1">
                    {#if threshold.kind === 'percentUsed'}
                        <Field label="Percent used" error={rowErrors[index]}>
                            {#snippet children({ id, describedBy })}
                                <input
                                    {id}
                                    type="number"
                                    min={MIN_PERCENT}
                                    max={MAX_PERCENT}
                                    step="1"
                                    value={threshold.value}
                                    aria-describedby={describedBy}
                                    oninput={(event) =>
                                        setValue(index, Number(event.currentTarget.value))}
                                    class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                                >
                            {/snippet}
                        </Field>
                    {:else}
                        <Field label="Time left" error={rowErrors[index]}>
                            {#snippet children()}
                                <DurationInput
                                    minSeconds={MIN_TIME_LEFT_SECONDS}
                                    maxSeconds={MAX_TIME_LEFT_SECONDS}
                                    bind:seconds={thresholds[index].value}
                                />
                            {/snippet}
                        </Field>
                    {/if}
                </div>
            </div>
        </div>
    {:else}
        <p class="text-sm text-[var(--text-muted)]">No thresholds: no notification will fire.</p>
    {/each}

    {#if listError}
        <p class="text-[11px] text-[var(--danger)]" role="alert">{listError}</p>
    {/if}

    <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-[11px] text-[var(--text-muted)]">
            Up to {max} thresholds, each firing at most once per day or week.
        </p>
        <Button variant="secondary" size="sm" disabled={thresholds.length >= max} onclick={add}>
            Add threshold
        </Button>
    </div>
</div>

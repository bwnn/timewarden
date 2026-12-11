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
import Input from './Input.svelte';
import Select from './Select.svelte';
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

<div>
    {#if thresholds.length > 0}
        <ul
            class="divide-y divide-[var(--border)] overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]"
        >
            {#each thresholds as threshold, index (threshold.id)}
                {@const errorId = `threshold-${threshold.id}-error`}
                <li class="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <Toggle
                        hideLabel
                        label="Threshold {index + 1} enabled"
                        bind:checked={thresholds[index].enabled}
                    />

                    <div class="w-36 {threshold.enabled ? '' : 'opacity-60'}">
                        <Select
                            size="sm"
                            label="Threshold {index + 1} kind"
                            value={threshold.kind}
                            onchange={(event) => setKind(index, event.currentTarget.value)}
                        >
                            {#each KINDS as kind (kind.value)}
                                <option value={kind.value}>{kind.label}</option>
                            {/each}
                        </Select>
                    </div>

                    {#if threshold.kind === 'percentUsed'}
                        <div class="w-28 {threshold.enabled ? '' : 'opacity-60'}">
                            <Input
                                type="number"
                                size="sm"
                                suffix="%"
                                label="Threshold {index + 1} percent used"
                                describedBy={rowErrors[index] ? errorId : undefined}
                                min={MIN_PERCENT}
                                max={MAX_PERCENT}
                                step={1}
                                value={threshold.value}
                                oninput={(event) =>
                                    setValue(index, Number(event.currentTarget.value))}
                            />
                        </div>
                    {:else}
                        <div class="w-56 {threshold.enabled ? '' : 'opacity-60'}">
                            <DurationInput
                                size="sm"
                                label="Threshold {index + 1} time left"
                                describedBy={rowErrors[index] ? errorId : undefined}
                                minSeconds={MIN_TIME_LEFT_SECONDS}
                                maxSeconds={MAX_TIME_LEFT_SECONDS}
                                bind:seconds={thresholds[index].value}
                            />
                        </div>
                    {/if}

                    <span class="min-w-0 flex-1"></span>

                    <Button
                        variant="danger-ghost"
                        size="sm"
                        iconOnly
                        icon="trash"
                        label="Remove threshold {index + 1}"
                        onclick={() => remove(index)}
                    />

                    {#if rowErrors[index]}
                        <p id={errorId} class="w-full text-xs text-[var(--danger)]" role="alert">
                            {rowErrors[index]}
                        </p>
                    {/if}
                </li>
            {/each}
        </ul>
    {:else}
        <p
            class="rounded-lg border border-dashed border-[var(--border-strong)] px-3 py-4 text-center text-xs text-[var(--text-muted)]"
        >
            No thresholds: no notification will fire.
        </p>
    {/if}

    {#if listError}
        <p class="mt-2 text-xs text-[var(--danger)]" role="alert">{listError}</p>
    {/if}

    <div class="mt-3 flex items-center justify-between gap-3">
        <Button
            variant="secondary"
            size="sm"
            icon="plus"
            disabled={thresholds.length >= max}
            onclick={add}
        >
            Add threshold
        </Button>
        <p class="text-xs text-[var(--text-muted)]">
            Up to {max} thresholds, each firing at most once per day or week.
        </p>
    </div>
</div>

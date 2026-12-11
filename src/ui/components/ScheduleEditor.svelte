<script lang="ts">
import { MAX_SCHEDULES } from '$core/defaults';
import type { BlockSchedule, Weekday } from '$core/model';
import Button from './Button.svelte';
import Field from './Field.svelte';
import TimeInput from './TimeInput.svelte';

interface Props {
    schedules?: BlockSchedule[];
    /** One message per row, from config validation. */
    rowErrors?: readonly (string | undefined)[];
    /** Error for the list as a whole (for example too many rows). */
    listError?: string;
    max?: number;
}

let {
    schedules = $bindable<BlockSchedule[]>([]),
    rowErrors = [],
    listError,
    max = MAX_SCHEDULES,
}: Props = $props();

const WEEKDAYS: readonly { value: Weekday; label: string }[] = [
    { value: 0, label: 'Sun' },
    { value: 1, label: 'Mon' },
    { value: 2, label: 'Tue' },
    { value: 3, label: 'Wed' },
    { value: 4, label: 'Thu' },
    { value: 5, label: 'Fri' },
    { value: 6, label: 'Sat' },
];

function add(): void {
    if (schedules.length >= max) return;
    schedules.push({
        id: crypto.randomUUID(),
        days: [1, 2, 3, 4, 5],
        start: '09:00',
        end: '17:00',
    });
}

function remove(index: number): void {
    schedules.splice(index, 1);
}

function toggleDay(index: number, day: Weekday, checked: boolean): void {
    const schedule = schedules[index];
    if (!schedule) return;
    const days = checked
        ? [...schedule.days, day].sort((a, b) => a - b)
        : schedule.days.filter((existing) => existing !== day);
    schedules[index] = { ...schedule, days };
}
</script>

<div class="space-y-2">
    {#each schedules as schedule, index (schedule.id)}
        <fieldset class="space-y-2 rounded-lg border border-[var(--border)] p-2.5">
            <legend class="px-1 text-xs font-medium text-[var(--text-muted)]">
                Window {index + 1}
            </legend>

            <div class="flex flex-wrap items-end justify-between gap-2">
                <div class="space-y-1">
                    <p class="text-xs font-medium text-[var(--text-muted)]">Days</p>
                    <div class="flex flex-wrap gap-1.5">
                        {#each WEEKDAYS as weekday (weekday.value)}
                            <label
                                class="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-xs text-[var(--text)]"
                            >
                                <input
                                    type="checkbox"
                                    checked={schedule.days.includes(weekday.value)}
                                    onchange={(event) =>
                                        toggleDay(
                                            index,
                                            weekday.value,
                                            event.currentTarget.checked,
                                        )}
                                >
                                {weekday.label}
                            </label>
                        {/each}
                    </div>
                </div>

                <Button
                    variant="ghost"
                    size="sm"
                    label="Remove window {index + 1}"
                    onclick={() => remove(index)}
                >
                    Remove
                </Button>
            </div>

            <div class="grid gap-2 sm:grid-cols-2">
                <Field label="Start">
                    {#snippet children({ id, describedBy })}
                        <TimeInput {id} {describedBy} bind:value={schedules[index].start} />
                    {/snippet}
                </Field>
                <Field label="End">
                    {#snippet children({ id, describedBy })}
                        <TimeInput {id} {describedBy} bind:value={schedules[index].end} />
                    {/snippet}
                </Field>
            </div>

            <p class="text-[11px] text-[var(--text-muted)]">
                If the end is at or before the start, the window runs past midnight.
            </p>

            {#if rowErrors[index]}
                <p class="text-[11px] text-[var(--danger)]" role="alert">{rowErrors[index]}</p>
            {/if}
        </fieldset>
    {:else}
        <p class="text-sm text-[var(--text-muted)]">No blocked hours.</p>
    {/each}

    {#if listError}
        <p class="text-[11px] text-[var(--danger)]" role="alert">{listError}</p>
    {/if}

    <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-[11px] text-[var(--text-muted)]">
            Blocked hours apply regardless of remaining time. Up to {max} windows.
        </p>
        <Button variant="secondary" size="sm" disabled={schedules.length >= max} onclick={add}>
            Add blocked hours
        </Button>
    </div>
</div>

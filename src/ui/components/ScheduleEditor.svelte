<script lang="ts">
import { MAX_SCHEDULES } from '$core/defaults';
import type { BlockSchedule, Weekday } from '$core/model';
import Button from './Button.svelte';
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

const WEEKDAYS: readonly { value: Weekday; label: string; name: string }[] = [
    { value: 0, label: 'Su', name: 'Sunday' },
    { value: 1, label: 'Mo', name: 'Monday' },
    { value: 2, label: 'Tu', name: 'Tuesday' },
    { value: 3, label: 'We', name: 'Wednesday' },
    { value: 4, label: 'Th', name: 'Thursday' },
    { value: 5, label: 'Fr', name: 'Friday' },
    { value: 6, label: 'Sa', name: 'Saturday' },
];

const DAY_PILL_CLASSES =
    'flex h-8 w-10 cursor-pointer items-center justify-center rounded-md border border-[var(--border)] text-xs font-medium text-[var(--text-muted)] peer-checked:border-[var(--primary)] peer-checked:bg-[var(--primary-soft)] peer-checked:text-[var(--primary)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--primary)]';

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
        <fieldset class="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
            <legend class="sr-only">Window {index + 1}</legend>

            <div class="flex flex-wrap items-center gap-3">
                <div class="flex gap-1">
                    {#each WEEKDAYS as weekday (weekday.value)}
                        <label>
                            <input
                                type="checkbox"
                                class="peer sr-only"
                                aria-label={weekday.name}
                                checked={schedule.days.includes(weekday.value)}
                                onchange={(event) =>
                                    toggleDay(index, weekday.value, event.currentTarget.checked)}
                            >
                            <span class={DAY_PILL_CLASSES}>{weekday.label}</span>
                        </label>
                    {/each}
                </div>

                <div class="flex items-center gap-2">
                    <div class="w-32">
                        <TimeInput
                            size="sm"
                            label="Window {index + 1} start"
                            bind:value={schedules[index].start}
                        />
                    </div>
                    <span class="text-xs text-[var(--text-muted)]">to</span>
                    <div class="w-32">
                        <TimeInput
                            size="sm"
                            label="Window {index + 1} end"
                            bind:value={schedules[index].end}
                        />
                    </div>
                </div>

                <div class="ml-auto">
                    <Button
                        variant="danger-ghost"
                        size="sm"
                        iconOnly
                        icon="trash"
                        label="Remove window {index + 1}"
                        onclick={() => remove(index)}
                    />
                </div>
            </div>

            {#if rowErrors[index]}
                <p class="mt-2 text-xs text-[var(--danger)]" role="alert">{rowErrors[index]}</p>
            {/if}
        </fieldset>
    {:else}
        <p
            class="rounded-lg border border-dashed border-[var(--border)] p-3 text-xs text-[var(--text-muted)]"
        >
            No blocked hours.
        </p>
    {/each}

    {#if listError}
        <p class="text-xs text-[var(--danger)]" role="alert">{listError}</p>
    {/if}

    <p class="text-xs text-[var(--text-muted)]">
        If the end is at or before the start, the window runs past midnight.
    </p>

    <div class="mt-3 flex items-center justify-between gap-3">
        <Button
            variant="secondary"
            size="sm"
            icon="plus"
            disabled={schedules.length >= max}
            onclick={add}
        >
            Add blocked hours
        </Button>
        <p class="text-xs text-[var(--text-muted)]">Up to {max} windows.</p>
    </div>
</div>

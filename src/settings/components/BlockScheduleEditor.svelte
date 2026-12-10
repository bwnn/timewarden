<script lang="ts">
import { MAX_BLOCK_SCHEDULES } from '$lib/constants';
import type { BlockSchedule, DayOfWeek } from '$lib/types';
import { getDayShortName } from '$lib/utils';
import TimePicker from './TimePicker.svelte';

interface Props {
    schedules: BlockSchedule[];
    onchange: (schedules: BlockSchedule[]) => void;
}

let { schedules, onchange }: Props = $props();

/** Days ordered Mon-Sun, matching the day override grid. */
const days: DayOfWeek[] = ['1', '2', '3', '4', '5', '6', '0'];

/** Weekdays are the most common starting point for a new window. */
const defaultDays: DayOfWeek[] = ['1', '2', '3', '4', '5'];

function updateWindow(index: number, patch: Partial<BlockSchedule>) {
    onchange(schedules.map((schedule, i) => (i === index ? { ...schedule, ...patch } : schedule)));
}

function toggleDay(index: number, day: DayOfWeek) {
    const schedule = schedules[index];
    const selected = schedule.days.includes(day);
    const nextDays = selected
        ? schedule.days.filter((value) => value !== day)
        : [...schedule.days, day].sort();

    updateWindow(index, { days: nextDays });
}

function addWindow() {
    if (schedules.length >= MAX_BLOCK_SCHEDULES) return;

    onchange([
        ...schedules,
        {
            id: crypto.randomUUID(),
            days: [...defaultDays],
            start: '09:00',
            end: '17:00',
        },
    ]);
}

function removeWindow(index: number) {
    onchange(schedules.filter((_, i) => i !== index));
}

function validationError(schedule: BlockSchedule): string | null {
    if (schedule.days.length === 0) return 'Select at least one day.';
    if (schedule.start === schedule.end) return 'Start and end times must differ.';
    return null;
}
</script>

<div class="space-y-3">
    <div class="flex items-start justify-between gap-3">
        <p class="text-xs text-gray-500 dark:text-gray-400">
            Block this site during these hours regardless of remaining time. Time inside a window is
            not tracked. A window that ends earlier than it starts runs overnight into the next day.
        </p>
        <button
            type="button"
            onclick={addWindow}
            disabled={schedules.length >= MAX_BLOCK_SCHEDULES}
            class="shrink-0 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
            Add window
        </button>
    </div>

    {#if schedules.length === 0}
        <p class="text-sm text-gray-500 dark:text-gray-400">No blocked hours yet.</p>
    {/if}

    {#each schedules as schedule, index (schedule.id)}
        {@const error = validationError(schedule)}
        <fieldset class="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-3">
            <legend class="px-1 text-xs font-medium text-gray-600 dark:text-gray-400">
                Window {index + 1}
            </legend>

            <div
                class="flex flex-wrap gap-1.5"
                role="group"
                aria-label="Days for window {index + 1}"
            >
                {#each days as day}
                    <button
                        type="button"
                        aria-pressed={schedule.days.includes(day)}
                        onclick={() => toggleDay(index, day)}
                        class="px-2 py-1 text-xs font-medium rounded-md border transition-colors
              {schedule.days.includes(day)
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-white dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-600'}"
                    >
                        {getDayShortName(day)}
                    </button>
                {/each}
            </div>

            <div class="flex items-end gap-3">
                <div class="flex-1">
                    <label
                        for="schedule-start-{schedule.id}"
                        class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
                    >
                        Start
                    </label>
                    <TimePicker
                        id="schedule-start-{schedule.id}"
                        ariaLabel="Start time for window {index + 1}"
                        value={schedule.start}
                        onchange={(value) => updateWindow(index, { start: value })}
                    />
                </div>

                <div class="flex-1">
                    <label
                        for="schedule-end-{schedule.id}"
                        class="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1"
                    >
                        End
                    </label>
                    <TimePicker
                        id="schedule-end-{schedule.id}"
                        ariaLabel="End time for window {index + 1}"
                        value={schedule.end}
                        onchange={(value) => updateWindow(index, { end: value })}
                    />
                </div>

                <button
                    type="button"
                    onclick={() => removeWindow(index)}
                    aria-label="Remove window {index + 1}"
                    class="px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 rounded-md hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
                >
                    Remove
                </button>
            </div>

            {#if error}
                <p class="text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>
            {/if}
        </fieldset>
    {/each}

    <p class="text-xs text-gray-500 dark:text-gray-400">
        {schedules.length} of {MAX_BLOCK_SCHEDULES} windows used.
    </p>
</div>

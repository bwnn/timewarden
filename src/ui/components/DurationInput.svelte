<script lang="ts">
import Input from './Input.svelte';

interface Props {
    seconds?: number;
    /** Put on the hours field so a Field/SettingRow label points at it. */
    id?: string;
    describedBy?: string;
    /** Names the pair for assistive tech: "<label> hours", "<label> minutes". */
    label?: string;
    size?: 'sm' | 'md';
    invalid?: boolean;
    minSeconds?: number;
    maxSeconds?: number;
    disabled?: boolean;
}

let {
    seconds = $bindable(0),
    minSeconds = 0,
    maxSeconds = 604_800,
    disabled = false,
    id,
    describedBy,
    label = 'Duration',
    size = 'md',
    invalid = false,
}: Props = $props();

let hours = $state(Math.floor(seconds / 3_600));
let minutes = $state(Math.floor((seconds % 3_600) / 60));
let lastValue = $state(seconds);

function toParts(value: number): { hours: number; minutes: number } {
    const safe = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
    return { hours: Math.floor(safe / 3_600), minutes: Math.floor((safe % 3_600) / 60) };
}

// Follow changes made outside the inputs (switching the edited rule, reset).
$effect(() => {
    if (seconds === lastValue) return;
    lastValue = seconds;
    const parts = toParts(seconds);
    hours = parts.hours;
    minutes = parts.minutes;
});

function emit(nextHours: number, nextMinutes: number): void {
    const safeHours = Math.max(0, Math.floor(Number.isFinite(nextHours) ? nextHours : 0));
    const safeMinutes = Math.max(
        0,
        Math.min(59, Math.floor(Number.isFinite(nextMinutes) ? nextMinutes : 0)),
    );
    hours = safeHours;
    minutes = safeMinutes;

    const clamped = Math.min(
        maxSeconds,
        Math.max(minSeconds, safeHours * 3_600 + safeMinutes * 60),
    );
    lastValue = clamped;
    seconds = clamped;
}
</script>

<div class="grid grid-cols-2 gap-2">
    <Input
        type="number"
        {id}
        {describedBy}
        label="{label} hours"
        {size}
        {invalid}
        min={0}
        max={Math.max(0, Math.floor(maxSeconds / 3_600))}
        step={1}
        value={hours}
        {disabled}
        suffix="h"
        oninput={(event) => emit(Number(event.currentTarget.value), minutes)}
    />
    <Input
        type="number"
        {describedBy}
        label="{label} minutes"
        {size}
        {invalid}
        min={0}
        max={59}
        step={1}
        value={minutes}
        {disabled}
        suffix="min"
        oninput={(event) => emit(hours, Number(event.currentTarget.value))}
    />
</div>

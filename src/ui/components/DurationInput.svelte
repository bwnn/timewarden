<script lang="ts">
interface Props {
    seconds?: number;
    minSeconds?: number;
    maxSeconds?: number;
    disabled?: boolean;
}

let {
    seconds = $bindable(0),
    minSeconds = 0,
    maxSeconds = 604_800,
    disabled = false,
}: Props = $props();

const uid = $props.id();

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

<div class="flex items-end gap-2">
    <div class="flex-1">
        <label for="{uid}-hours" class="block text-[11px] text-[var(--text-muted)]">Hours</label>
        <input
            id="{uid}-hours"
            type="number"
            min="0"
            max={Math.max(0, Math.floor(maxSeconds / 3_600))}
            step="1"
            value={hours}
            {disabled}
            oninput={(event) => emit(Number(event.currentTarget.value), minutes)}
            class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)] disabled:opacity-50"
        >
    </div>
    <div class="flex-1">
        <label for="{uid}-minutes" class="block text-[11px] text-[var(--text-muted)]"
            >Minutes</label
        >
        <input
            id="{uid}-minutes"
            type="number"
            min="0"
            max="59"
            step="1"
            value={minutes}
            {disabled}
            oninput={(event) => emit(hours, Number(event.currentTarget.value))}
            class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)] disabled:opacity-50"
        >
    </div>
</div>

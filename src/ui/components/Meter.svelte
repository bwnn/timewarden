<script lang="ts">
type Tone = 'primary' | 'danger' | 'warning' | 'success' | 'focus';

interface Props {
    value: number;
    max: number;
    label: string;
    tone?: Tone;
    /** sm = 6px track (lists), md = 8px (the current site). */
    size?: 'sm' | 'md';
}

let { value, max, label, tone = 'primary', size = 'sm' }: Props = $props();

const fraction = $derived.by(() => {
    if (max <= 0) return value > 0 ? 1 : 0;
    return Math.max(0, Math.min(1, value / max));
});
</script>

<div
    class="w-full overflow-hidden rounded-full bg-[var(--bar-empty)] {size === 'md'
        ? 'h-2'
        : 'h-1.5'}"
    role="progressbar"
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(fraction * 100)}
    aria-label={label}
>
    <div
        class="h-full rounded-full transition-[width] duration-300"
        style:width="{fraction * 100}%"
        style:background-color="var(--{tone})"
    ></div>
</div>

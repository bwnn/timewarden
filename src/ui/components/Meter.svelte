<script lang="ts">
type Tone = 'primary' | 'danger' | 'success' | 'focus';

interface Props {
    value: number;
    max: number;
    label: string;
    tone?: Tone;
}

let { value, max, label, tone = 'primary' }: Props = $props();

const fraction = $derived.by(() => {
    if (max <= 0) return value > 0 ? 1 : 0;
    return Math.max(0, Math.min(1, value / max));
});

const fill = $derived(
    tone === 'danger'
        ? 'var(--danger)'
        : tone === 'success'
          ? 'var(--success)'
          : tone === 'focus'
            ? 'var(--focus)'
            : 'var(--primary)',
);
</script>

<div
    class="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bar-empty)]"
    role="progressbar"
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(fraction * 100)}
    aria-label={label}
>
    <div
        class="h-full rounded-full transition-[width]"
        style:width="{fraction * 100}%"
        style:background-color={fill}
    ></div>
</div>

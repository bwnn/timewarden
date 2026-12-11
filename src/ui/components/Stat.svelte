<script lang="ts">
/**
 * A labelled figure. Use inside a <dl>: it renders a <div> with <dt>/<dd>.
 * `card` draws its own bordered tile; otherwise it sits inside a parent card.
 */
interface Props {
    label: string;
    value: string;
    hint?: string;
    card?: boolean;
    size?: 'md' | 'lg';
}

let { label, value, hint, card = false, size = 'lg' }: Props = $props();
</script>

<div
    class="min-w-0 {card
        ? 'rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[var(--shadow-card)]'
        : ''}"
>
    <dt class="text-xs font-medium text-[var(--text-muted)]">{label}</dt>
    <dd
        class="mt-1.5 font-semibold leading-tight tabular-nums text-[var(--text)] {size === 'lg'
            ? 'text-2xl'
            : 'text-base'}"
    >
        {value}
    </dd>
    {#if hint}
        <dd class="mt-1 text-xs text-[var(--text-muted)]">{hint}</dd>
    {/if}
</div>

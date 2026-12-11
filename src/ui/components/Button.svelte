<script lang="ts">
import type { Snippet } from 'svelte';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
type Size = 'sm' | 'md';

interface Props {
    variant?: Variant;
    size?: Size;
    disabled?: boolean;
    type?: 'button' | 'submit' | 'reset';
    onclick?: (event: MouseEvent) => void;
    label?: string;
    title?: string;
    class?: string;
    children: Snippet;
}

const VARIANT_CLASSES: Record<Variant, string> = {
    primary: 'bg-[var(--primary)] text-[var(--surface)] hover:bg-[var(--primary-strong)]',
    secondary:
        'border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text)] hover:bg-[var(--border)]',
    danger: 'bg-[var(--danger)] text-[var(--surface)] hover:opacity-90',
    ghost: 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]',
};

const SIZE_CLASSES: Record<Size, string> = {
    sm: 'px-2.5 py-1 text-xs',
    md: 'px-3 py-1.5 text-sm',
};

let {
    variant = 'primary',
    size = 'md',
    disabled = false,
    type = 'button',
    onclick,
    label,
    title,
    class: className = '',
    children,
}: Props = $props();

const classes = $derived(
    [
        'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
    ].join(' '),
);

let element = $state<HTMLButtonElement | null>(null);

/** Lets a parent move focus here (for example after cancelling a hold). */
export function focus(): void {
    element?.focus();
}
</script>

<button bind:this={element} {type} class={classes} {disabled} aria-label={label} {title} {onclick}>
    {@render children()}
</button>

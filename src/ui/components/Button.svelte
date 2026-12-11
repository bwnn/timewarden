<script lang="ts">
import type { Snippet } from 'svelte';
import Icon, { type IconName } from './Icon.svelte';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost';
type Size = 'sm' | 'md';

interface Props {
    variant?: Variant;
    /** sm = 32px tall, md = 36px: the same heights as inputs. */
    size?: Size;
    /** Leading icon. */
    icon?: IconName;
    /** Square button showing only `icon`; `label` becomes its accessible name. */
    iconOnly?: boolean;
    /** Render a link that looks like a button. */
    href?: string;
    /** Stretch to the parent's width. */
    block?: boolean;
    disabled?: boolean;
    type?: 'button' | 'submit' | 'reset';
    onclick?: (event: MouseEvent) => void;
    label?: string;
    title?: string;
    pressed?: boolean;
    class?: string;
    children?: Snippet;
}

const VARIANT_CLASSES: Record<Variant, string> = {
    primary:
        'border border-transparent bg-[var(--primary)] text-[var(--on-primary)] shadow-[var(--shadow-card)] hover:bg-[var(--primary-hover)]',
    secondary:
        'border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-card)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-muted)]',
    ghost: 'border border-transparent text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] aria-pressed:bg-[var(--surface-hover)] aria-pressed:text-[var(--text)]',
    danger: 'border border-transparent bg-[var(--danger)] text-[var(--on-primary)] shadow-[var(--shadow-card)] hover:opacity-90',
    'danger-ghost':
        'border border-transparent text-[var(--text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]',
};

const SIZE_CLASSES: Record<Size, string> = {
    sm: 'h-8 px-3 text-[13px]',
    md: 'h-9 px-3.5 text-sm',
};

const ICON_ONLY_CLASSES: Record<Size, string> = {
    sm: 'h-8 w-8',
    md: 'h-9 w-9',
};

let {
    variant = 'primary',
    size = 'md',
    icon,
    iconOnly = false,
    href,
    block = false,
    disabled = false,
    type = 'button',
    onclick,
    label,
    title,
    pressed,
    class: className = '',
    children,
}: Props = $props();

const classes = $derived(
    [
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors',
        'disabled:pointer-events-none disabled:opacity-50',
        VARIANT_CLASSES[variant],
        iconOnly ? ICON_ONLY_CLASSES[size] : SIZE_CLASSES[size],
        block ? 'w-full' : '',
        className,
    ].join(' '),
);

const iconSize = $derived(size === 'sm' ? 14 : 16);

let element = $state<HTMLButtonElement | HTMLAnchorElement | null>(null);

/** Lets a parent move focus here (for example after cancelling a hold). */
export function focus(): void {
    element?.focus();
}
</script>

{#if href !== undefined}
    <a
        bind:this={element}
        {href}
        class={classes}
        aria-label={label}
        title={title ?? (iconOnly ? label : undefined)}
        {onclick}
    >
        {#if icon}
            <Icon name={icon} size={iconSize} />
        {/if}
        {#if !iconOnly}
            {@render children?.()}
        {/if}
    </a>
{:else}
    <button
        bind:this={element}
        {type}
        class={classes}
        {disabled}
        aria-label={label}
        aria-pressed={pressed}
        title={title ?? (iconOnly ? label : undefined)}
        {onclick}
    >
        {#if icon}
            <Icon name={icon} size={iconSize} />
        {/if}
        {#if !iconOnly}
            {@render children?.()}
        {/if}
    </button>
{/if}

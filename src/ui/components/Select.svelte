<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from './Icon.svelte';

/** A native <select> in the shared control style; options go in `children`. */
interface Props {
    value?: unknown;
    id?: string;
    describedBy?: string;
    /** Accessible name when no visible <label> points at the select. */
    label?: string;
    size?: 'sm' | 'md';
    disabled?: boolean;
    invalid?: boolean;
    class?: string;
    onchange?: (event: Event & { currentTarget: HTMLSelectElement }) => void;
    children: Snippet;
}

let {
    value = $bindable(),
    id,
    describedBy,
    label,
    size = 'md',
    disabled = false,
    invalid = false,
    class: className = '',
    onchange,
    children,
}: Props = $props();
</script>

<div class="relative {className}">
    <select
        {id}
        bind:value
        {disabled}
        aria-label={label}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        data-size={size}
        data-invalid={invalid}
        {onchange}
        class="tw-control cursor-pointer appearance-none pr-8"
    >
        {@render children()}
    </select>
    <span
        class="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[var(--text-muted)]"
    >
        <Icon name="chevron-down" size={14} />
    </span>
</div>

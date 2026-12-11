<script lang="ts">
import type { FullAutoFill } from 'svelte/elements';

/**
 * A text or number field in the shared control style. `suffix` shows a unit
 * inside the box ("min", "sec", "%"). Pass `id`/`describedBy` from a Field or
 * SettingRow so the label points here, or `label` when there is no visible one.
 */
interface Props {
    value?: string | number;
    type?: 'text' | 'number';
    id?: string;
    describedBy?: string;
    /** Accessible name when no visible <label> points at the field. */
    label?: string;
    placeholder?: string;
    min?: number;
    max?: number;
    step?: number;
    maxlength?: number;
    size?: 'sm' | 'md';
    /** Monospace text, for patterns and ids. */
    mono?: boolean;
    suffix?: string;
    invalid?: boolean;
    disabled?: boolean;
    autocomplete?: FullAutoFill;
    spellcheck?: boolean;
    class?: string;
    oninput?: (event: Event & { currentTarget: HTMLInputElement }) => void;
    onblur?: (event: FocusEvent & { currentTarget: HTMLInputElement }) => void;
}

let {
    value = $bindable(),
    type = 'text',
    id,
    describedBy,
    label,
    placeholder,
    min,
    max,
    step,
    maxlength,
    size = 'md',
    mono = false,
    suffix,
    invalid = false,
    disabled = false,
    autocomplete = 'off',
    spellcheck,
    class: className = '',
    oninput,
    onblur,
}: Props = $props();

let element = $state<HTMLInputElement | null>(null);

export function focus(): void {
    element?.focus();
}
</script>

<div class="tw-control {className}" data-size={size} data-invalid={invalid}>
    {#if type === 'number'}
        <input
            bind:this={element}
            {id}
            type="number"
            bind:value
            {min}
            {max}
            {step}
            {placeholder}
            {disabled}
            {autocomplete}
            aria-label={label}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            {oninput}
            {onblur}
            class="tw-control-input tabular-nums"
        >
    {:else}
        <input
            bind:this={element}
            {id}
            type="text"
            bind:value
            {placeholder}
            {maxlength}
            {disabled}
            {autocomplete}
            {spellcheck}
            aria-label={label}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            {oninput}
            {onblur}
            class="tw-control-input {mono ? 'font-mono text-[13px]' : ''}"
        >
    {/if}
    {#if suffix}
        <span class="ml-2 shrink-0 select-none text-xs text-[var(--text-muted)]" aria-hidden="true"
            >{suffix}</span
        >
    {/if}
</div>

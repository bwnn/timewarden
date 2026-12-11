<script lang="ts">
import type { Snippet } from 'svelte';

/**
 * Wiring the children receive: put `id` on the control and `describedBy` on its
 * `aria-describedby`; `invalid` mirrors `error` for the control's red border.
 */
export interface FieldSlot {
    id: string;
    describedBy: string | undefined;
    invalid: boolean;
}

/** A stacked label, control, hint and error. For label-left rows use SettingRow. */
interface Props {
    label: string;
    hint?: string;
    error?: string;
    /** Visually hide the label (it stays for assistive tech). */
    hideLabel?: boolean;
    class?: string;
    children: Snippet<[FieldSlot]>;
}

let { label, hint, error, hideLabel = false, class: className = '', children }: Props = $props();

const uid = $props.id();
const id = `${uid}-input`;
const hintId = `${uid}-hint`;
const errorId = `${uid}-error`;

const describedBy = $derived(
    [hint ? hintId : null, error ? errorId : null].filter((value) => value !== null).join(' ') ||
        undefined,
);
</script>

<div class="flex flex-col gap-1.5 {className}">
    <label
        for={id}
        class={hideLabel ? 'sr-only' : 'text-[13px] font-medium leading-none text-[var(--text)]'}
        >{label}</label
    >
    {@render children({ id, describedBy, invalid: error !== undefined })}
    {#if hint}
        <p id={hintId} class="text-xs text-[var(--text-muted)]">{hint}</p>
    {/if}
    {#if error}
        <p id={errorId} class="text-xs text-[var(--danger)]" role="alert">{error}</p>
    {/if}
</div>

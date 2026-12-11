<script lang="ts">
import type { Snippet } from 'svelte';

export interface FieldSlot {
    id: string;
    describedBy: string | undefined;
}

interface Props {
    label: string;
    hint?: string;
    error?: string;
    children: Snippet<[FieldSlot]>;
}

let { label, hint, error, children }: Props = $props();

const uid = $props.id();
const id = `${uid}-input`;
const hintId = `${uid}-hint`;
const errorId = `${uid}-error`;

const describedBy = $derived(
    [hint ? hintId : null, error ? errorId : null].filter((value) => value !== null).join(' ') ||
        undefined,
);
</script>

<div class="space-y-1">
    <label for={id} class="block text-xs font-medium text-[var(--text-muted)]">{label}</label>
    {@render children({ id, describedBy })}
    {#if hint}
        <p id={hintId} class="text-[11px] text-[var(--text-muted)]">{hint}</p>
    {/if}
    {#if error}
        <p id={errorId} class="text-[11px] text-[var(--danger)]" role="alert">{error}</p>
    {/if}
</div>

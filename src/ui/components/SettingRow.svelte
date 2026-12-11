<script lang="ts">
import type { Snippet } from 'svelte';
import type { FieldSlot } from './Field.svelte';

/**
 * One setting: label and description on the left, the control on the right
 * (stacked on narrow screens). Rows go in a `divide-y` list, usually a Card
 * with `divided`. The control column has a fixed width so every control in a
 * card lines up.
 */
interface Props {
    label: string;
    description?: string;
    error?: string;
    /** Width of the control column from `sm` up. */
    controlWidth?: 'sm' | 'md' | 'lg';
    /**
     * `true` (default) renders a <label for={id}>; set false when the control
     * is a group (segmented control, switch) that uses `labelId` instead.
     */
    labelFor?: boolean;
    children: Snippet<[FieldSlot & { labelId: string }]>;
}

let { label, description, error, controlWidth = 'md', labelFor = true, children }: Props = $props();

const WIDTHS = {
    sm: 'sm:grid-cols-[minmax(0,1fr)_10rem]',
    md: 'sm:grid-cols-[minmax(0,1fr)_15rem]',
    lg: 'sm:grid-cols-[minmax(0,1fr)_20rem]',
} as const;

const uid = $props.id();
const id = `${uid}-input`;
const labelId = `${uid}-label`;
const descriptionId = `${uid}-description`;
const errorId = `${uid}-error`;

const describedBy = $derived(
    [description ? descriptionId : null, error ? errorId : null]
        .filter((value) => value !== null)
        .join(' ') || undefined,
);
</script>

<div class="grid gap-x-8 gap-y-2.5 py-4 first:pt-0 last:pb-0 {WIDTHS[controlWidth]}">
    <div class="min-w-0 sm:pt-2">
        {#if labelFor}
            <label id={labelId} for={id} class="block text-sm font-medium text-[var(--text)]"
                >{label}</label
            >
        {:else}
            <p id={labelId} class="text-sm font-medium text-[var(--text)]">{label}</p>
        {/if}
        {#if description}
            <p id={descriptionId} class="mt-0.5 text-xs text-[var(--text-muted)]">{description}</p>
        {/if}
    </div>
    <div class="min-w-0">
        {@render children({ id, describedBy, invalid: error !== undefined, labelId })}
        {#if error}
            <p id={errorId} class="mt-1.5 text-xs text-[var(--danger)]" role="alert">{error}</p>
        {/if}
    </div>
</div>

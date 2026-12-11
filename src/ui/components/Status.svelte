<script lang="ts">
import type { Snippet } from 'svelte';
import Button from './Button.svelte';

interface Props {
    loading?: boolean;
    error?: string | null;
    empty?: boolean;
    emptyText?: string;
    retryLabel?: string;
    onretry?: () => void;
    children?: Snippet;
}

let {
    loading = false,
    error = null,
    empty = false,
    emptyText = 'Nothing here yet.',
    retryLabel = 'Retry',
    onretry,
    children,
}: Props = $props();
</script>

{#if loading}
    <div
        class="flex items-center justify-center gap-2 py-12 text-sm text-[var(--text-muted)]"
        role="status"
    >
        <span
            class="h-4 w-4 animate-spin rounded-full border-2 border-[var(--border)] border-t-[var(--primary)]"
            aria-hidden="true"
        ></span>
        Loading…
    </div>
{:else if error}
    <div class="flex flex-col items-center justify-center gap-3 py-12 text-center" role="alert">
        <p class="text-sm text-[var(--danger)]">{error}</p>
        {#if onretry}
            <Button variant="secondary" size="sm" onclick={onretry}>{retryLabel}</Button>
        {/if}
    </div>
{:else if empty}
    <div
        class="flex items-center justify-center rounded-xl border border-dashed border-[var(--border-strong)] px-6 py-12 text-center text-sm text-[var(--text-muted)]"
    >
        {emptyText}
    </div>
{:else}
    {@render children?.()}
{/if}

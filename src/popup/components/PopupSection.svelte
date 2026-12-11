<script lang="ts">
import type { Snippet } from 'svelte';

/**
 * A popup section: the shared eyebrow title row, the meta on the right and the
 * same px-4 / py-4 rhythm so every left edge lines up.
 */
interface Props {
    title: string;
    /** Right-aligned meta text, or a snippet when the meta is a Badge. */
    meta?: string | Snippet;
    /** Applied to the heading; the section is labelled by it. */
    id?: string;
    children: Snippet;
}

let { title, meta, id, children }: Props = $props();
</script>

<section class="border-b border-[var(--border)] px-4 py-4" aria-labelledby={id}>
    <div class="mb-3 flex items-center justify-between gap-2">
        <h2 {id} class="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            {title}
        </h2>
        {#if typeof meta === 'string'}
            <span class="shrink-0 text-xs tabular-nums text-[var(--text-muted)]">{meta}</span>
        {:else if meta}
            {@render meta()}
        {/if}
    </div>
    {@render children()}
</section>

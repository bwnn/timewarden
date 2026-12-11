<script lang="ts">
import type { Snippet } from 'svelte';

interface Props {
    title?: string;
    actions?: Snippet;
    class?: string;
    children: Snippet;
}

let { title, actions, class: className = '', children }: Props = $props();
</script>

<section class="rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-sm {className}">
    {#if title || actions}
        <header
            class="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-2.5"
        >
            {#if title}
                <h2 class="text-sm font-semibold text-[var(--text)]">{title}</h2>
            {/if}
            {#if actions}
                {@render actions()}
            {/if}
        </header>
    {/if}
    <div class="px-4 py-3">
        {@render children()}
    </div>
</section>

<script lang="ts">
import type { Snippet } from 'svelte';

/** The top of a full page: logo, title, description and actions. */
interface Props {
    title: string;
    description?: string;
    actions?: Snippet;
}

let { title, description, actions }: Props = $props();
</script>

<header class="flex flex-wrap items-center justify-between gap-4">
    <div class="flex min-w-0 items-center gap-3">
        <img src="icons/icon-48.png" alt="" width="40" height="40" class="h-10 w-10 shrink-0">
        <div class="min-w-0">
            <h1 class="text-xl font-semibold leading-tight text-[var(--text)]">{title}</h1>
            {#if description}
                <p class="mt-0.5 text-sm text-[var(--text-muted)]">{description}</p>
            {/if}
        </div>
    </div>
    {#if actions}
        <div class="flex flex-wrap items-center gap-2">
            {@render actions()}
        </div>
    {/if}
</header>

<script lang="ts">
import type { Snippet } from 'svelte';

/** A monospace chip for a site pattern or an id. */
interface Props {
    title?: string;
    class?: string;
    children: Snippet;
}

let { title, class: className = '', children }: Props = $props();
</script>

<code
    {title}
    class="inline-block h-6 max-w-full truncate rounded-md leading-[22px] border border-[var(--border)] bg-[var(--surface-muted)] px-1.5 font-mono text-xs text-[var(--text)] {className}"
    >{@render children()}</code
>

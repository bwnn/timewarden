<script lang="ts">
import { onDestroy } from 'svelte';

interface Props {
    id: string;
}

let { id }: Props = $props();

let copied = $state(false);
let timer: ReturnType<typeof setTimeout> | null = null;

async function copy(): Promise<void> {
    try {
        await navigator.clipboard.writeText(id);
        copied = true;
    } catch {
        copied = false;
        return;
    }
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
        timer = null;
        copied = false;
    }, 2_000);
}

onDestroy(() => {
    if (timer !== null) clearTimeout(timer);
});
</script>

<span class="flex items-center gap-1">
    <code class="font-mono text-[11px] text-[var(--text-muted)]" title={id}>{id.slice(0, 8)}</code>
    <button
        type="button"
        class="cursor-pointer rounded px-1 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
        aria-label="Copy rule id {id}"
        onclick={copy}
    >
        {copied ? 'Copied' : 'Copy'}
    </button>
</span>

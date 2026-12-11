<script lang="ts">
import type { Snippet } from 'svelte';

export type BadgeTone = 'neutral' | 'primary' | 'danger' | 'warning' | 'success' | 'focus';

/** A short status label: "Blocked", "Disabled", "Exempt". */
interface Props {
    tone?: BadgeTone;
    /** Leading dot in the tone colour. */
    dot?: boolean;
    class?: string;
    children: Snippet;
}

const TONES: Record<BadgeTone, string> = {
    neutral: 'bg-[var(--surface-muted)] text-[var(--text-muted)] border-[var(--border)]',
    primary: 'bg-[var(--primary-soft)] text-[var(--primary)] border-transparent',
    danger: 'bg-[var(--danger-soft)] text-[var(--danger)] border-transparent',
    warning: 'bg-[var(--warning-soft)] text-[var(--warning)] border-transparent',
    success: 'bg-[var(--success-soft)] text-[var(--success)] border-transparent',
    focus: 'bg-[var(--focus-soft)] text-[var(--focus)] border-transparent',
};

let { tone = 'neutral', dot = false, class: className = '', children }: Props = $props();
</script>

<span
    class="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-medium whitespace-nowrap {TONES[
        tone
    ]} {className}"
>
    {#if dot}
        <span class="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true"></span>
    {/if}
    {@render children()}
</span>

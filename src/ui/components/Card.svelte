<script lang="ts">
import type { Snippet } from 'svelte';
import Icon, { type IconName } from './Icon.svelte';

/**
 * The page-level container: a bordered surface with an optional header
 * (icon, title, description, actions on the right).
 */
interface Props {
    title?: string;
    description?: string;
    icon?: IconName;
    /** Anchor id, for in-page navigation. */
    id?: string;
    /** Heading level of the title. */
    level?: 2 | 3;
    /** No body padding: tables and lists that draw their own edges. */
    flush?: boolean;
    actions?: Snippet;
    class?: string;
    children: Snippet;
}

let {
    title,
    description,
    icon,
    id,
    level = 2,
    flush = false,
    actions,
    class: className = '',
    children,
}: Props = $props();
</script>

<section
    {id}
    class="scroll-mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-card)] {className}"
>
    {#if title || actions}
        <header
            class="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-[var(--border)] px-5 py-3"
        >
            <div class="flex min-w-0 items-center gap-2.5">
                {#if icon}
                    <span
                        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-muted)] text-[var(--text-muted)]"
                    >
                        <Icon name={icon} size={16} />
                    </span>
                {/if}
                <div class="min-w-0">
                    {#if title}
                        <svelte:element
                            this={level === 2 ? 'h2' : 'h3'}
                            class="text-sm font-semibold text-[var(--text)]"
                        >
                            {title}
                        </svelte:element>
                    {/if}
                    {#if description}
                        <p class="text-xs text-[var(--text-muted)]">{description}</p>
                    {/if}
                </div>
            </div>
            {#if actions}
                <div class="flex shrink-0 flex-wrap items-center gap-2">
                    {@render actions()}
                </div>
            {/if}
        </header>
    {/if}
    <div class={flush ? '' : 'p-5'}>
        {@render children()}
    </div>
</section>

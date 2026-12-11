<script lang="ts">
import { formatDuration } from '$core/format';
import type { SiteShare } from '../aggregate';

interface Props {
    bySite: SiteShare[];
}

let { bySite }: Props = $props();
</script>

{#if bySite.length === 0}
    <p class="text-xs text-[var(--text-muted)]">No per-site data in this range.</p>
{:else}
    <ul class="grid gap-1 sm:grid-cols-2">
        {#each bySite as site (site.site)}
            <li class="flex items-baseline justify-between gap-2 text-xs">
                <code class="font-mono text-[11px] text-[var(--text)]">{site.site}</code>
                <span class="shrink-0 tabular-nums text-[var(--text-muted)]">
                    {formatDuration(site.seconds, 'short')} · {Math.round(site.share * 100)}%
                </span>
            </li>
        {/each}
    </ul>
{/if}

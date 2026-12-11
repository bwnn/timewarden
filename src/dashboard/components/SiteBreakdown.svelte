<script lang="ts">
import { formatDuration } from '$core/format';
import Meter from '../../ui/components/Meter.svelte';
import Tag from '../../ui/components/Tag.svelte';
import type { SiteShare } from '../aggregate';

interface Props {
    bySite: SiteShare[];
}

let { bySite }: Props = $props();
</script>

{#if bySite.length === 0}
    <p class="text-xs text-[var(--text-muted)]">No per-site data in this range.</p>
{:else}
    <ul class="grid gap-x-8 gap-y-2 sm:grid-cols-2">
        {#each bySite as site (site.site)}
            <li class="min-w-0">
                <div class="flex items-center justify-between gap-2">
                    <Tag title={site.site}>{site.site}</Tag>
                    <span class="shrink-0 text-xs tabular-nums text-[var(--text-muted)]">
                        {formatDuration(site.seconds, 'short')} · {Math.round(site.share * 100)}%
                    </span>
                </div>
                <div class="mt-1">
                    <Meter
                        value={site.share * 100}
                        max={100}
                        size="sm"
                        label="{site.site} share of rule time"
                    />
                </div>
            </li>
        {/each}
    </ul>
{/if}

<script lang="ts">
import type { Evaluation } from '$core/evaluate';
import { formatDuration } from '$core/format';
import type { Config } from '$core/model';
import Meter from '../../ui/components/Meter.svelte';
import { ruleSummaries } from '../view';

interface Props {
    config: Config;
    evaluation: Evaluation;
    currentRuleId: string | null;
}

let { config, evaluation, currentRuleId }: Props = $props();

const rows = $derived(ruleSummaries(config, evaluation));
</script>

<section class="px-3 py-2">
    <h2 class="px-1 pb-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        Rules today
    </h2>

    {#if rows.length === 0}
        <p class="px-1 py-2 text-sm text-[var(--text-muted)]">No enabled rules yet.</p>
    {:else}
        <ul class="space-y-1.5">
            {#each rows as row (row.id)}
                <li
                    class="rounded-lg px-2 py-1.5 {row.id === currentRuleId
                        ? 'bg-[var(--surface-muted)]'
                        : ''}"
                >
                    <div class="flex items-baseline justify-between gap-2">
                        <span class="truncate text-xs font-medium text-[var(--text)]">
                            {row.name}
                            {#if row.blocked}
                                <span class="font-normal text-[var(--danger)]">· blocked</span>
                            {/if}
                        </span>
                        <span class="shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">
                            {formatDuration(row.usedSeconds, 'short')} /
                            {formatDuration(row.budgetSeconds, 'short')}
                        </span>
                    </div>
                    <div class="mt-1">
                        <Meter
                            value={row.usedSeconds}
                            max={row.budgetSeconds}
                            label="{row.name} today"
                            tone={row.blocked ? 'danger' : 'primary'}
                        />
                    </div>
                </li>
            {/each}
        </ul>
    {/if}
</section>

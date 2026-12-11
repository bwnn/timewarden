<script lang="ts">
import { formatDuration } from '$core/format';
import type { DashboardSummary } from '../aggregate';

interface Props {
    summary: DashboardSummary;
}

let { summary }: Props = $props();

interface Tile {
    label: string;
    value: string;
    hint: string;
}

const tiles = $derived<Tile[]>([
    {
        label: 'Total tracked',
        value: formatDuration(summary.totalSeconds, 'long'),
        hint: `All rules, last ${summary.rangeDays} days`,
    },
    {
        label: 'Average per day',
        value: formatDuration(summary.averageSeconds, 'long'),
        hint: `${summary.rangeDays} days, empty days included`,
    },
    {
        label: 'Days within budget',
        value: `${summary.daysWithinBudget} of ${summary.rangeDays} days`,
        hint: 'Every rule with activity stayed within its snapshot limit',
    },
    {
        label: 'Budget blocks',
        value: String(summary.budgetBlocks),
        hint: `Blocks in the last ${summary.rangeDays} days`,
    },
]);
</script>

<section aria-label="Summary">
    <dl class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {#each tiles as tile (tile.label)}
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <dt
                    class="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]"
                >
                    {tile.label}
                </dt>
                <dd class="mt-1 text-xl font-semibold tabular-nums text-[var(--text)]">
                    {tile.value}
                </dd>
                <dd class="mt-0.5 text-[11px] leading-snug text-[var(--text-muted)]">
                    {tile.hint}
                </dd>
            </div>
        {/each}
    </dl>
</section>

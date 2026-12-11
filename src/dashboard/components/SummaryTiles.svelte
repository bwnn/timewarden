<script lang="ts">
import { formatDuration } from '$core/format';
import Stat from '../../ui/components/Stat.svelte';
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
    <dl class="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {#each tiles as tile (tile.label)}
            <Stat card label={tile.label} value={tile.value} hint={tile.hint} />
        {/each}
    </dl>
</section>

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
}

const tiles = $derived<Tile[]>([
    {
        label: 'Total tracked',
        value: formatDuration(summary.totalSeconds, 'long'),
    },
    {
        label: 'Average per day',
        value: formatDuration(summary.averageSeconds, 'long'),
    },
    {
        label: 'Days within budget',
        value: `${summary.daysWithinBudget} of ${summary.rangeDays} days`,
    },
    {
        label: 'Blocked by limits',
        value: String(summary.budgetBlocks),
    },
]);
</script>

<section aria-label="Summary">
    <dl class="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {#each tiles as tile (tile.label)}
            <Stat card label={tile.label} value={tile.value} />
        {/each}
    </dl>
</section>

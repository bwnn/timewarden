<script lang="ts">
import { formatDuration } from '$core/format';
import type { ChartBar, ChartSeries } from '../aggregate';

interface Props {
    series: ChartSeries[];
    bars: ChartBar[];
    rangeDays: number;
}

let { series, bars, rangeDays }: Props = $props();
</script>

<div class="overflow-x-auto">
    <table class="w-full border-collapse text-left text-sm">
        <caption class="sr-only">
            Daily tracked time for the last {rangeDays} days
        </caption>
        <thead>
            <tr class="text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                <th scope="col" class="px-2 py-1.5 font-semibold">Date</th>
                {#each series as entry (entry.id)}
                    <th scope="col" class="px-2 py-1.5 text-right font-semibold">{entry.label}</th>
                {/each}
                <th scope="col" class="px-2 py-1.5 text-right font-semibold">Total</th>
            </tr>
        </thead>
        <tbody>
            {#each bars as bar (bar.date)}
                <tr class="border-t border-[var(--border)]">
                    <th scope="row" class="px-2 py-1.5 text-left font-normal">{bar.label}</th>
                    {#each bar.segments as segment (segment.id)}
                        <td class="px-2 py-1.5 text-right tabular-nums">
                            {formatDuration(segment.seconds, 'short')}
                        </td>
                    {/each}
                    <td class="px-2 py-1.5 text-right font-medium tabular-nums">
                        {formatDuration(bar.totalSeconds, 'short')}
                    </td>
                </tr>
            {/each}
        </tbody>
    </table>
</div>

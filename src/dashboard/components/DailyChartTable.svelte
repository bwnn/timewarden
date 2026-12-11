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
    <table class="w-full text-sm">
        <caption class="sr-only">
            Daily tracked time for the last {rangeDays} days
        </caption>
        <thead>
            <tr class="bg-[var(--surface-muted)] text-xs font-medium text-[var(--text-muted)]">
                <th scope="col" class="py-2.5 pl-5 pr-3 text-left font-medium">Date</th>
                {#each series as entry (entry.id)}
                    <th scope="col" class="px-3 py-2.5 text-right font-medium">{entry.label}</th>
                {/each}
                <th scope="col" class="py-2.5 pl-3 pr-5 text-right font-medium">Total</th>
            </tr>
        </thead>
        <tbody>
            {#each bars as bar (bar.date)}
                <tr class="border-t border-[var(--border)]">
                    <th scope="row" class="py-2.5 pl-5 pr-3 text-left font-normal">
                        {bar.label}
                    </th>
                    {#each bar.segments as segment (segment.id)}
                        <td class="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {formatDuration(segment.seconds, 'short')}
                        </td>
                    {/each}
                    <td class="py-2.5 pl-3 pr-5 text-right font-medium tabular-nums">
                        {formatDuration(bar.totalSeconds, 'short')}
                    </td>
                </tr>
            {/each}
        </tbody>
    </table>
</div>

<script lang="ts">
import { formatDuration } from '$core/format';
import type { ChartBar } from '../aggregate';

interface Props {
    bar: ChartBar;
    /** Left edge as a percentage of the chart width. */
    left: number;
}

let { bar, left }: Props = $props();
</script>

<div
    class="pointer-events-none absolute top-1 z-10 w-52 -translate-x-1/2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs shadow-lg"
    style:left="{left}%"
    aria-hidden="true"
>
    <p class="font-semibold text-[var(--text)]">{bar.label}</p>
    <p class="text-[var(--text-muted)]">{formatDuration(bar.totalSeconds, 'long')}</p>
    <ul class="mt-1 space-y-0.5">
        {#each bar.segments.filter((segment) => segment.seconds > 0) as segment (segment.id)}
            <li class="flex items-center justify-between gap-2">
                <span class="flex min-w-0 items-center gap-1.5">
                    <span
                        class="h-2 w-2 shrink-0 rounded-sm"
                        style:background-color="var(--chart-{segment.tone})"
                    ></span>
                    <span class="truncate text-[var(--text)]">{segment.label}</span>
                </span>
                <span class="shrink-0 tabular-nums text-[var(--text-muted)]">
                    {formatDuration(segment.seconds, 'short')}
                </span>
            </li>
        {/each}
    </ul>
</div>

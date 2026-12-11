<script lang="ts">
import type { Evaluation } from '$core/evaluate';
import { formatAxisDuration, formatDuration, formatShortDate } from '$core/format';
import type { Config, Day } from '$core/model';
import Button from '../../ui/components/Button.svelte';
import Card from '../../ui/components/Card.svelte';
import { buildDailyChart } from '../aggregate';
import BarTooltip from './BarTooltip.svelte';
import DailyChartTable from './DailyChartTable.svelte';

interface Props {
    config: Config;
    days: Day[];
    evaluation: Evaluation;
    rangeDays: number;
}

let { config, days, evaluation, rangeDays }: Props = $props();

const chart = $derived(buildDailyChart(config, days, evaluation, rangeDays));
let active = $state<number | null>(null);
let showTable = $state(false);

const W = 720;
const H = 240;
const LEFT = 52;
const RIGHT = 10;
const TOP = 12;
const BOTTOM = 28;
const PLOT_W = W - LEFT - RIGHT;
const PLOT_H = H - TOP - BOTTOM;
const BAR_MAX = 28;

const slot = $derived(PLOT_W / Math.max(1, chart.bars.length));
const barWidth = $derived(Math.max(3, Math.min(BAR_MAX, slot * 0.62)));
const axisTop = $derived(chart.ticks[chart.ticks.length - 1] ?? 1);

function yFor(seconds: number): number {
    return TOP + PLOT_H - (seconds / axisTop) * PLOT_H;
}

function xFor(index: number): number {
    return LEFT + index * slot + (slot - barWidth) / 2;
}

const geometry = $derived.by(() =>
    chart.bars.map((bar, index) => {
        let cursor = 0;
        const rects = bar.segments
            .filter((segment) => segment.seconds > 0)
            .map((segment) => {
                const height = (segment.seconds / axisTop) * PLOT_H;
                const rect = {
                    ...segment,
                    y: TOP + PLOT_H - cursor - height,
                    height,
                };
                cursor += height;
                return rect;
            });
        return { bar, index, x: xFor(index), rects };
    }),
);

const activeBar = $derived(active !== null ? (chart.bars[active] ?? null) : null);
const totalSeconds = $derived(chart.bars.reduce((sum, bar) => sum + bar.totalSeconds, 0));
const tooltipLeft = $derived(
    active === null
        ? 50
        : Math.min(82, Math.max(18, ((LEFT + active * slot + slot / 2) / W) * 100)),
);
const overlayStyle = `left: ${(LEFT / W) * 100}%; right: ${(RIGHT / W) * 100}%; top: ${
    (TOP / H) * 100
}%; bottom: ${(BOTTOM / H) * 100}%;`;
</script>

<Card title="Daily tracked time">
    {#snippet actions()}
        <Button variant="ghost" size="sm" onclick={() => (showTable = !showTable)}>
            {showTable ? 'Show chart' : 'Show as table'}
        </Button>
    {/snippet}

    {#if showTable}
        <DailyChartTable series={chart.series} bars={chart.bars} {rangeDays} />
    {:else}
        <figure class="relative">
            <div class="relative">
                <svg
                    viewBox="0 0 {W} {H}"
                    class="h-auto w-full"
                    role="img"
                    aria-label="Daily tracked time for the last {rangeDays} days: {formatDuration(
                        totalSeconds,
                        'long',
                    )} in total. Each bar is focusable for its breakdown."
                >
                    {#each chart.ticks as tick (tick)}
                        <line
                            x1={LEFT}
                            x2={W - RIGHT}
                            y1={yFor(tick)}
                            y2={yFor(tick)}
                            stroke="var(--border)"
                            stroke-width="1"
                        />
                        <text
                            x={LEFT - 8}
                            y={yFor(tick) + 3}
                            text-anchor="end"
                            font-size="10"
                            fill="var(--text-muted)"
                        >
                            {formatAxisDuration(tick)}
                        </text>
                    {/each}

                    {#each geometry as item (item.bar.date)}
                        <g>
                            {#each item.rects as rect (rect.id)}
                                <rect
                                    x={item.x}
                                    y={rect.y}
                                    width={barWidth}
                                    height={rect.height}
                                    fill={`var(--chart-${rect.tone})`}
                                />
                            {/each}
                        </g>
                    {/each}

                    {#each chart.labelIndexes as index (index)}
                        <text
                            x={LEFT + index * slot + slot / 2}
                            y={H - 8}
                            text-anchor="middle"
                            font-size="10"
                            fill="var(--text-muted)"
                        >
                            {formatShortDate(chart.dates[index])}
                        </text>
                    {/each}
                </svg>

                <div class="absolute" style={overlayStyle}>
                    <div class="flex h-full w-full">
                        {#each chart.bars as bar, index (bar.date)}
                            <button
                                type="button"
                                class="h-full flex-1 cursor-default rounded-sm bg-transparent"
                                aria-label={bar.ariaLabel}
                                onmouseenter={() => (active = index)}
                                onmouseleave={() => (active = null)}
                                onfocus={() => (active = index)}
                                onblur={() => (active = null)}
                            ></button>
                        {/each}
                    </div>
                </div>

                {#if activeBar}
                    <BarTooltip bar={activeBar} left={tooltipLeft} />
                {/if}
            </div>

            {#if chart.series.length > 0}
                <figcaption>
                    <ul class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        {#each chart.series as entry (entry.id)}
                            <li class="flex items-center gap-1.5">
                                <span
                                    class="h-2.5 w-2.5 rounded-sm"
                                    style:background-color="var(--chart-{entry.tone})"
                                ></span>
                                <span class="text-[var(--text)]">{entry.label}</span>
                                <span class="tabular-nums text-[var(--text-muted)]">
                                    {formatDuration(entry.totalSeconds, 'short')}
                                </span>
                            </li>
                        {/each}
                    </ul>
                </figcaption>
            {/if}
        </figure>
    {/if}
</Card>

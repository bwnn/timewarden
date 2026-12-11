<script lang="ts">
import type { Evaluation } from '$core/evaluate';
import { formatAxisDuration, formatDuration, formatShortDate } from '$core/format';
import type { Config, Day, Runtime } from '$core/model';
import Card from '../../ui/components/Card.svelte';
import SegmentedControl from '../../ui/components/SegmentedControl.svelte';
import { buildDailyChart } from '../aggregate';
import BarTooltip from './BarTooltip.svelte';
import DailyChartTable from './DailyChartTable.svelte';

interface Props {
    config: Config;
    days: Day[];
    runtime: Runtime;
    evaluation: Evaluation;
    rangeDays: number;
}

let { config, days, runtime, evaluation, rangeDays }: Props = $props();

const H = 240;
const LEFT = 52;
const RIGHT = 10;
const TOP = 12;
const BOTTOM = 28;
const BAR_MAX = 36;

const VIEW_OPTIONS = [
    { value: 'chart', label: 'Chart' },
    { value: 'table', label: 'Table' },
] as const;

const chart = $derived(buildDailyChart(config, days, runtime, evaluation, rangeDays));
let active = $state<number | null>(null);
let showTable = $state(false);
let width = $state(0);

const plotWidth = $derived(Math.max(0, width - LEFT - RIGHT));
const plotHeight = H - TOP - BOTTOM;

const slot = $derived(plotWidth / Math.max(1, chart.bars.length));
const barWidth = $derived(Math.max(3, Math.min(BAR_MAX, slot * 0.62)));
const axisTop = $derived(chart.ticks[chart.ticks.length - 1] ?? 1);

function yFor(seconds: number): number {
    return TOP + plotHeight - (seconds / axisTop) * plotHeight;
}

function xFor(index: number): number {
    return LEFT + index * slot + (slot - barWidth) / 2;
}

const geometry = $derived.by(() =>
    chart.bars.map((bar, index) => {
        let cursor = 0;
        const segmentTotal = bar.segments.reduce((sum, segment) => sum + segment.seconds, 0);
        // Overlapping rules share time, so the bar's height is the union. Shrink
        // the per-rule segments by the same factor to keep the stack inside it.
        const scale =
            segmentTotal > bar.totalSeconds && segmentTotal > 0
                ? bar.totalSeconds / segmentTotal
                : 1;
        const rects = bar.segments
            .filter((segment) => segment.seconds > 0)
            .map((segment) => {
                const height = ((segment.seconds * scale) / axisTop) * plotHeight;
                const rect = {
                    ...segment,
                    y: TOP + plotHeight - cursor - height,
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
    active === null || width <= 0
        ? 50
        : Math.min(82, Math.max(18, ((LEFT + active * slot + slot / 2) / width) * 100)),
);
const overlayStyle = $derived(
    `left: ${LEFT}px; right: ${RIGHT}px; top: ${TOP}px; bottom: ${BOTTOM}px;`,
);
</script>

<Card title="Daily tracked time" flush={showTable}>
    {#snippet actions()}
        <SegmentedControl
            options={VIEW_OPTIONS}
            value={showTable ? 'table' : 'chart'}
            legend="Daily tracked time view"
            onchange={(view) => (showTable = view === 'table')}
        />
    {/snippet}

    {#if showTable}
        <DailyChartTable series={chart.series} bars={chart.bars} {rangeDays} />
    {:else}
        <figure>
            <div class="relative" bind:clientWidth={width}>
                {#if width > 0}
                    <svg
                        {width}
                        height={H}
                        viewBox="0 0 {width} {H}"
                        class="block"
                        role="img"
                        aria-label="Daily tracked time for the last {rangeDays} days: {formatDuration(
                            totalSeconds,
                            'long',
                        )} in total. Each bar is focusable for its breakdown."
                    >
                        {#each chart.ticks as tick (tick)}
                            <line
                                x1={LEFT}
                                x2={width - RIGHT}
                                y1={yFor(tick)}
                                y2={yFor(tick)}
                                stroke="var(--border)"
                                stroke-width="1"
                                stroke-dasharray={tick === 0 ? undefined : '3 3'}
                            />
                            <text
                                x={LEFT - 8}
                                y={yFor(tick) + 4}
                                text-anchor="end"
                                font-size="11"
                                fill="var(--text-muted)"
                                class="tabular-nums"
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
                                        rx="2"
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
                                font-size="11"
                                fill="var(--text-muted)"
                                class="tabular-nums"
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
                {:else}
                    <div class="h-[240px]" aria-hidden="true"></div>
                {/if}
            </div>

            {#if chart.series.length > 0}
                <figcaption>
                    <ul class="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs">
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

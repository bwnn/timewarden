<script lang="ts">
import type { Evaluation } from '$core/evaluate';
import type { Config, Day, Runtime } from '$core/model';
import Card from '../../ui/components/Card.svelte';
import SegmentedControl from '../../ui/components/SegmentedControl.svelte';
import Select from '../../ui/components/Select.svelte';
import { buildHourOfDay, type HourCell, type HourMetric } from '../aggregate';

interface RuleOption {
    id: string;
    label: string;
}

interface Props {
    config: Config;
    days: Day[];
    runtime: Runtime;
    evaluation: Evaluation;
    rangeDays: number;
    ruleOptions: RuleOption[];
}

let { config, days, runtime, evaluation, rangeDays, ruleOptions }: Props = $props();

const METRICS: readonly { value: HourMetric; label: string }[] = [
    { value: 'time', label: 'Time' },
    { value: 'sessions', label: 'Sessions' },
];

let metric = $state<HourMetric>('time');
let ruleFilter = $state('all');

const ruleId = $derived(ruleFilter === 'all' ? null : ruleFilter);
const data = $derived(buildHourOfDay(config, days, runtime, evaluation, rangeDays, metric, ruleId));

function cellStyle(cell: HourCell): string {
    if (cell.value <= 0 || data.maxValue <= 0) return 'background-color: var(--bar-empty)';
    const fraction = 0.25 + 0.75 * (cell.value / data.maxValue);
    return `background-color: var(--chart-1); opacity: ${fraction.toFixed(3)}`;
}
</script>

<Card title="Time of day" class="h-full">
    {#snippet actions()}
        <div class="flex flex-wrap items-center gap-2">
            <SegmentedControl options={METRICS} bind:value={metric} legend="Time-of-day metric" />
            <Select
                size="sm"
                class="w-40"
                label="Filter time of day by rule"
                bind:value={ruleFilter}
            >
                <option value="all">All rules</option>
                {#each ruleOptions as option (option.id)}
                    <option value={option.id}>{option.label}</option>
                {/each}
            </Select>
        </div>
    {/snippet}

    <ul
        aria-label="Tracked {metric === 'time' ? 'time' : 'sessions'} by hour of day"
        class="grid list-none grid-cols-[repeat(24,minmax(0,1fr))] gap-1 p-0"
    >
        {#each data.cells as cell (cell.hour)}
            <li
                aria-label={cell.ariaLabel}
                title={cell.ariaLabel}
                class="h-10 rounded-md"
                style={cellStyle(cell)}
            ></li>
        {/each}
    </ul>

    <div
        aria-hidden="true"
        class="mt-1 grid grid-cols-[repeat(24,minmax(0,1fr))] gap-1 text-xs text-[var(--text-muted)]"
    >
        {#each data.cells as cell (cell.hour)}
            <span class="text-left">{cell.hour % 6 === 0 ? cell.label.replace(' ', '') : ''}</span>
        {/each}
    </div>
</Card>

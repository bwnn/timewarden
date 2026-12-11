<script lang="ts">
import type { Evaluation } from '$core/evaluate';
import type { Day } from '$core/model';
import Card from '../../ui/components/Card.svelte';
import { buildHourOfDay, type HourCell, type HourMetric } from '../aggregate';

interface RuleOption {
    id: string;
    label: string;
}

interface Props {
    days: Day[];
    evaluation: Evaluation;
    rangeDays: number;
    ruleOptions: RuleOption[];
}

let { days, evaluation, rangeDays, ruleOptions }: Props = $props();

const METRICS: readonly { value: HourMetric; label: string }[] = [
    { value: 'time', label: 'Time' },
    { value: 'sessions', label: 'Sessions' },
];

let metric = $state<HourMetric>('time');
let ruleFilter = $state('all');

const ruleId = $derived(ruleFilter === 'all' ? null : ruleFilter);
const data = $derived(buildHourOfDay(days, evaluation, rangeDays, metric, ruleId));

function cellStyle(cell: HourCell): string {
    if (cell.value <= 0 || data.maxValue <= 0) return 'background-color: var(--bar-empty)';
    const fraction = 0.25 + 0.75 * (cell.value / data.maxValue);
    return `background-color: var(--chart-1); opacity: ${fraction.toFixed(3)}`;
}
</script>

<Card title="Time of day">
    {#snippet actions()}
        <div class="flex flex-wrap items-center gap-2">
            <fieldset class="flex gap-1">
                <legend class="sr-only">Time-of-day metric</legend>
                {#each METRICS as option (option.value)}
                    <label class="flex cursor-pointer items-center">
                        <input
                            type="radio"
                            name="hour-metric"
                            value={option.value}
                            bind:group={metric}
                            class="peer sr-only"
                        >
                        <span
                            class="rounded px-2 py-1 text-xs text-[var(--text-muted)] peer-checked:bg-[var(--primary)] peer-checked:text-[var(--surface)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--primary)]"
                        >
                            {option.label}
                        </span>
                    </label>
                {/each}
            </fieldset>

            <select
                bind:value={ruleFilter}
                aria-label="Filter time of day by rule"
                class="max-w-40 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
            >
                <option value="all">All rules</option>
                {#each ruleOptions as option (option.id)}
                    <option value={option.id}>{option.label}</option>
                {/each}
            </select>
        </div>
    {/snippet}

    <ul
        aria-label="Tracked {metric === 'time' ? 'time' : 'sessions'} by hour of day"
        class="grid list-none grid-cols-[repeat(24,minmax(0,1fr))] gap-0.5 p-0"
    >
        {#each data.cells as cell (cell.hour)}
            <li
                aria-label={cell.ariaLabel}
                title={cell.ariaLabel}
                class="h-12 rounded-sm"
                style={cellStyle(cell)}
            ></li>
        {/each}
    </ul>

    <div
        aria-hidden="true"
        class="mt-1 grid grid-cols-[repeat(24,minmax(0,1fr))] gap-0.5 text-[9px] text-[var(--text-muted)]"
    >
        {#each data.cells as cell (cell.hour)}
            <span class="text-center"
                >{cell.hour % 6 === 0 ? cell.label.replace(' ', '') : ''}</span
            >
        {/each}
    </div>
</Card>

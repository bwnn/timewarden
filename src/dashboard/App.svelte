<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import Status from '../ui/components/Status.svelte';
import { AppStore } from '../ui/store.svelte';
import {
    buildExemption,
    buildRuleRows,
    buildSummary,
    DASHBOARD_RANGES,
    type DashboardRange,
} from './aggregate';
import DailyChart from './components/DailyChart.svelte';
import ExemptionTile from './components/ExemptionTile.svelte';
import HourOfDay from './components/HourOfDay.svelte';
import RuleTable from './components/RuleTable.svelte';
import SummaryTiles from './components/SummaryTiles.svelte';

const store = new AppStore({ tick: true });
const settingsUrl = browser.runtime.getURL('settings.html');

let range = $state<DashboardRange>(7);

const summary = $derived(buildSummary(store.config, store.days, store.evaluation, range));
const rows = $derived(buildRuleRows(store.config, store.days, store.evaluation, range));
const exemption = $derived(buildExemption(store.days, store.evaluation, range));
const ruleOptions = $derived(
    rows.map((row) => ({
        id: row.id,
        label: row.deleted ? `Deleted rule ${row.id.slice(0, 8)}` : row.name,
    })),
);
const empty = $derived(
    rows.length === 0 || (summary.totalSeconds === 0 && exemption.rangeSeconds === 0),
);
const emptyText = $derived(
    rows.length === 0
        ? 'No rules configured yet. Add a rule on the settings page to start tracking.'
        : `No activity in the last ${range} days.`,
);

onMount(() => {
    void store.load();
});

onDestroy(() => store.destroy());
</script>

<main class="min-h-screen bg-[var(--surface)] text-[var(--text)]">
    <div class="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        <header class="flex flex-wrap items-end justify-between gap-4">
            <div>
                <h1 class="text-xl font-semibold">TimeWarden dashboard</h1>
                <p class="mt-1 text-sm text-[var(--text-muted)]">
                    History for every rule over the selected range. Live time for this page is in
                    the popup.
                </p>
            </div>

            <div class="flex flex-wrap items-center gap-3">
                <fieldset class="flex gap-1 rounded-lg border border-[var(--border)] p-1">
                    <legend class="sr-only">Date range</legend>
                    {#each DASHBOARD_RANGES as days (days)}
                        <label class="flex cursor-pointer items-center">
                            <input
                                type="radio"
                                name="range"
                                value={days}
                                checked={range === days}
                                onchange={() => (range = days)}
                                class="peer sr-only"
                            >
                            <span
                                class="rounded-md px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] peer-checked:bg-[var(--primary)] peer-checked:text-[var(--surface)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--primary)]"
                            >
                                {days} days
                            </span>
                        </label>
                    {/each}
                </fieldset>

                <a
                    href={settingsUrl}
                    class="rounded-md border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1.5 text-sm font-medium text-[var(--text)] hover:bg-[var(--border)]"
                >
                    Settings
                </a>
            </div>
        </header>

        <Status
            loading={store.loading}
            error={store.error}
            {empty}
            {emptyText}
            onretry={() => store.load()}
        >
            <SummaryTiles {summary} />

            <DailyChart
                config={store.config}
                days={store.days}
                evaluation={store.evaluation}
                rangeDays={range}
            />

            <RuleTable {rows} rangeDays={range} />

            <div class="grid gap-4 lg:grid-cols-3">
                <div class="lg:col-span-2">
                    <HourOfDay
                        days={store.days}
                        evaluation={store.evaluation}
                        rangeDays={range}
                        {ruleOptions}
                    />
                </div>
                <ExemptionTile days={store.days} evaluation={store.evaluation} rangeDays={range} />
            </div>
        </Status>
    </div>
</main>

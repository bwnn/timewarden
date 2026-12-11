<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import Button from '../ui/components/Button.svelte';
import PageHeader from '../ui/components/PageHeader.svelte';
import SegmentedControl from '../ui/components/SegmentedControl.svelte';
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

const rangeOptions = DASHBOARD_RANGES.map((days) => ({ value: days, label: `${days} days` }));

const summary = $derived(
    buildSummary(store.config, store.days, store.runtime, store.evaluation, range),
);
const rows = $derived(
    buildRuleRows(store.config, store.days, store.runtime, store.evaluation, range),
);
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

<main class="min-h-screen bg-[var(--bg)] text-[var(--text)]">
    <div class="mx-auto max-w-6xl space-y-6 px-6 py-8">
        <PageHeader title="Dashboard">
            {#snippet actions()}
                <SegmentedControl
                    size="md"
                    options={rangeOptions}
                    bind:value={range}
                    legend="Date range"
                />
                <Button variant="secondary" href={settingsUrl} icon="settings">Settings</Button>
            {/snippet}
        </PageHeader>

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
                runtime={store.runtime}
                evaluation={store.evaluation}
                rangeDays={range}
            />

            <RuleTable {rows} rangeDays={range} />

            <div class="grid items-stretch gap-6 lg:grid-cols-3">
                <div class="lg:col-span-2">
                    <HourOfDay
                        config={store.config}
                        days={store.days}
                        runtime={store.runtime}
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

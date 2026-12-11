<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import { formatDuration } from '$core/format';
import Button from '../ui/components/Button.svelte';
import Status from '../ui/components/Status.svelte';
import { AppStore } from '../ui/store.svelte';
import { buildRuleRows, DASHBOARD_RANGES, type DashboardRange } from './aggregate';

const store = new AppStore();
let range = $state<DashboardRange>(7);
let copiedId = $state<string | null>(null);

const rows = $derived(buildRuleRows(store.config, store.days, store.evaluation, range));

async function copyRuleId(id: string): Promise<void> {
    try {
        await navigator.clipboard.writeText(id);
        copiedId = id;
    } catch {
        copiedId = null;
    }
}

onMount(() => {
    void store.load();
});

onDestroy(() => store.destroy());
</script>

<main class="min-h-screen bg-[var(--surface)] text-[var(--text)]">
    <div class="mx-auto max-w-4xl px-6 py-8">
        <header class="flex flex-wrap items-end justify-between gap-3">
            <div>
                <h1 class="text-xl font-semibold">TimeWarden dashboard</h1>
                <p class="mt-1 text-sm text-[var(--text-muted)]">
                    A minimal per-rule table for now. Charts and history are being rebuilt next.
                </p>
            </div>

            <fieldset class="flex gap-1">
                <legend class="sr-only">Date range</legend>
                {#each DASHBOARD_RANGES as days (days)}
                    <Button
                        variant={range === days ? 'primary' : 'secondary'}
                        size="sm"
                        label="Show the last {days} days"
                        onclick={() => {
                            copiedId = null;
                            range = days;
                        }}
                    >
                        {days} days
                    </Button>
                {/each}
            </fieldset>
        </header>

        <div class="mt-6">
            <Status
                loading={store.loading}
                error={store.error}
                empty={rows.length === 0}
                emptyText="No rules configured yet."
                onretry={() => store.load()}
            >
                <div class="overflow-x-auto rounded-xl border border-[var(--border)]">
                    <table class="w-full border-collapse text-left text-sm">
                        <caption class="sr-only">
                            Per-rule usage for the last {range} days
                        </caption>
                        <thead
                            class="bg-[var(--surface-muted)] text-[11px] uppercase tracking-wide text-[var(--text-muted)]"
                        >
                            <tr>
                                <th scope="col" class="px-3 py-2 font-semibold">Rule</th>
                                <th scope="col" class="px-3 py-2 font-semibold">Patterns</th>
                                <th scope="col" class="px-3 py-2 text-right font-semibold">
                                    Today
                                </th>
                                <th scope="col" class="px-3 py-2 text-right font-semibold">
                                    {range} days
                                </th>
                                <th scope="col" class="px-3 py-2 text-right font-semibold">
                                    Avg / day
                                </th>
                                <th scope="col" class="px-3 py-2 text-right font-semibold">
                                    Blocks
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each rows as row (row.id)}
                                <tr class="border-t border-[var(--border)] align-top">
                                    <td class="px-3 py-2">
                                        <span class="font-medium">{row.name}</span>
                                        {#if !row.enabled}
                                            <span class="text-[11px] text-[var(--text-muted)]">
                                                (disabled)
                                            </span>
                                        {/if}
                                        <span class="mt-0.5 flex items-center gap-1">
                                            <code
                                                class="font-mono text-[11px] text-[var(--text-muted)]"
                                                title={row.id}
                                                >{row.id.slice(0, 8)}</code
                                            >
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                label="Copy rule id {row.id}"
                                                onclick={() => copyRuleId(row.id)}
                                            >
                                                {copiedId === row.id ? 'Copied' : 'Copy'}
                                            </Button>
                                        </span>
                                    </td>
                                    <td class="px-3 py-2 text-[var(--text-muted)]">
                                        <span class="font-mono text-[11px]">
                                            {row.patterns.join(', ')}
                                        </span>
                                    </td>
                                    <td class="px-3 py-2 text-right tabular-nums">
                                        {formatDuration(row.todaySeconds, 'short')}
                                    </td>
                                    <td class="px-3 py-2 text-right tabular-nums">
                                        {formatDuration(row.totalSeconds, 'short')}
                                    </td>
                                    <td class="px-3 py-2 text-right tabular-nums">
                                        {formatDuration(row.averageSeconds, 'short')}
                                    </td>
                                    <td class="px-3 py-2 text-right tabular-nums">{row.blocks}</td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
            </Status>
        </div>
    </div>
</main>

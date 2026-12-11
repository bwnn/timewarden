<script lang="ts">
import { formatDuration } from '$core/format';
import Card from '../../ui/components/Card.svelte';
import Meter from '../../ui/components/Meter.svelte';
import { type RuleRow, type RuleSort, sortRuleRows } from '../aggregate';
import RuleIdCell from './RuleIdCell.svelte';
import SiteBreakdown from './SiteBreakdown.svelte';

interface Props {
    rows: RuleRow[];
    rangeDays: number;
}

let { rows, rangeDays }: Props = $props();

let sort = $state<RuleSort>('total');
let expanded = $state<Record<string, boolean>>({});

const sorted = $derived(sortRuleRows(rows, sort));

function toggleSites(id: string): void {
    expanded = { ...expanded, [id]: !(expanded[id] ?? false) };
}
</script>

<Card title="Rules">
    {#snippet actions()}
        <div class="flex items-center gap-1 text-xs text-[var(--text-muted)]">
            <span>Sort</span>
            <button
                type="button"
                class="cursor-pointer rounded px-1.5 py-0.5 hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
                aria-pressed={sort === 'total'}
                onclick={() => (sort = 'total')}
            >
                Total
            </button>
            <button
                type="button"
                class="cursor-pointer rounded px-1.5 py-0.5 hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
                aria-pressed={sort === 'name'}
                onclick={() => (sort = 'name')}
            >
                Name
            </button>
        </div>
    {/snippet}

    <div class="overflow-x-auto">
        <table class="w-full min-w-[860px] border-collapse text-left text-sm">
            <caption class="sr-only">
                Rule usage for the last {rangeDays} days
            </caption>
            <thead>
                <tr class="text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                    <th
                        scope="col"
                        class="px-2 py-1.5 font-semibold"
                        aria-sort={sort === 'name' ? 'ascending' : 'none'}
                    >
                        Rule
                    </th>
                    <th scope="col" class="px-2 py-1.5 font-semibold">Rule id</th>
                    <th
                        scope="col"
                        class="px-2 py-1.5 text-right font-semibold"
                        aria-sort={sort === 'total' ? 'descending' : 'none'}
                    >
                        Total
                    </th>
                    <th scope="col" class="px-2 py-1.5 text-right font-semibold">Avg / day</th>
                    <th scope="col" class="px-2 py-1.5 text-right font-semibold">Sessions</th>
                    <th scope="col" class="px-2 py-1.5 text-right font-semibold">Longest</th>
                    <th scope="col" class="px-2 py-1.5 text-right font-semibold">Visits</th>
                    <th scope="col" class="px-2 py-1.5 text-right font-semibold">Blocks</th>
                    <th scope="col" class="px-2 py-1.5 font-semibold">Today</th>
                </tr>
            </thead>
            <tbody>
                {#each sorted as row (row.id)}
                    <tr class="border-t border-[var(--border)] align-top">
                        <td class="px-2 py-2">
                            <div class="flex items-start gap-1.5">
                                <button
                                    type="button"
                                    class="mt-0.5 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
                                    aria-expanded={expanded[row.id] ?? false}
                                    aria-controls="sites-{row.id}"
                                    aria-label={expanded[row.id]
                                        ? `Hide site breakdown for ${row.name}`
                                        : `Show site breakdown for ${row.name}`}
                                    onclick={() => toggleSites(row.id)}
                                >
                                    <svg
                                        class="h-3.5 w-3.5 transition-transform {expanded[row.id]
                                            ? 'rotate-90'
                                            : ''}"
                                        fill="none"
                                        stroke="currentColor"
                                        stroke-width="2.5"
                                        viewBox="0 0 24 24"
                                        aria-hidden="true"
                                    >
                                        <path
                                            stroke-linecap="round"
                                            stroke-linejoin="round"
                                            d="M9 5l7 7-7 7"
                                        />
                                    </svg>
                                </button>
                                <div class="min-w-0">
                                    <span
                                        class="font-medium {row.deleted
                                            ? 'text-[var(--text-muted)]'
                                            : 'text-[var(--text)]'}"
                                    >
                                        {row.name}
                                    </span>
                                    {#if !row.enabled && !row.deleted}
                                        <span class="text-[11px] text-[var(--text-muted)]">
                                            (disabled)
                                        </span>
                                    {/if}
                                    {#if row.patterns.length > 0}
                                        <ul class="mt-1 flex flex-wrap gap-1">
                                            {#each row.patterns as pattern (pattern)}
                                                <li>
                                                    <code
                                                        class="rounded bg-[var(--surface-muted)] px-1 py-0.5 font-mono text-[10px] text-[var(--text-muted)]"
                                                        >{pattern}</code
                                                    >
                                                </li>
                                            {/each}
                                        </ul>
                                    {/if}
                                </div>
                            </div>
                        </td>
                        <td class="px-2 py-2">
                            <RuleIdCell id={row.id} />
                        </td>
                        <td class="px-2 py-2 text-right tabular-nums">
                            {formatDuration(row.totalSeconds, 'short')}
                        </td>
                        <td class="px-2 py-2 text-right tabular-nums">
                            {formatDuration(row.averageSeconds, 'short')}
                        </td>
                        <td class="px-2 py-2 text-right tabular-nums">{row.sessions}</td>
                        <td class="px-2 py-2 text-right tabular-nums">
                            {formatDuration(row.longestSessionSeconds, 'short')}
                        </td>
                        <td class="px-2 py-2 text-right tabular-nums">{row.visits}</td>
                        <td class="px-2 py-2 text-right tabular-nums">{row.blocks}</td>
                        <td class="px-2 py-2">
                            {#if row.todayBudgetSeconds !== null}
                                <div class="w-28">
                                    <Meter
                                        value={row.todaySeconds}
                                        max={row.todayBudgetSeconds}
                                        label="{row.name} today"
                                        tone={row.todaySeconds >= row.todayBudgetSeconds
                                            ? 'danger'
                                            : 'primary'}
                                    />
                                    <span
                                        class="mt-0.5 block text-[10px] tabular-nums text-[var(--text-muted)]"
                                    >
                                        {formatDuration(row.todaySeconds, 'short')} /
                                        {formatDuration(row.todayBudgetSeconds, 'short')}
                                    </span>
                                </div>
                            {:else}
                                <span class="text-[var(--text-muted)]">—</span>
                            {/if}
                        </td>
                    </tr>
                    {#if expanded[row.id]}
                        <tr id="sites-{row.id}" class="border-t border-[var(--border)]">
                            <td colspan="9" class="bg-[var(--surface-muted)] px-4 py-2">
                                <SiteBreakdown bySite={row.bySite} />
                            </td>
                        </tr>
                    {/if}
                {/each}
            </tbody>
        </table>
    </div>
</Card>

<script lang="ts">
import { formatDuration } from '$core/format';
import { BLOCK_REASON_LABEL } from '../../ui/block';
import Badge from '../../ui/components/Badge.svelte';
import Card from '../../ui/components/Card.svelte';
import Icon from '../../ui/components/Icon.svelte';
import Meter from '../../ui/components/Meter.svelte';
import SegmentedControl from '../../ui/components/SegmentedControl.svelte';
import { type RuleRow, type RuleSort, sortRuleRows } from '../aggregate';
import RuleIdCell from './RuleIdCell.svelte';
import SiteBreakdown from './SiteBreakdown.svelte';

interface Props {
    rows: RuleRow[];
    rangeDays: number;
}

let { rows, rangeDays }: Props = $props();

const SORT_OPTIONS = [
    { value: 'total', label: 'Total' },
    { value: 'name', label: 'Name' },
] as const;

let sort = $state<RuleSort>('total');
let expanded = $state<Record<string, boolean>>({});

const sorted = $derived(sortRuleRows(rows, sort));

function toggleSites(id: string): void {
    expanded = { ...expanded, [id]: !(expanded[id] ?? false) };
}
</script>

<Card title="Rules" flush>
    {#snippet actions()}
        <SegmentedControl options={SORT_OPTIONS} bind:value={sort} legend="Sort rules by" />
    {/snippet}

    <div class="overflow-x-auto">
        <table class="w-full min-w-[860px] text-left text-sm [&_th]:whitespace-nowrap">
            <caption class="sr-only">
                Rule usage for the last {rangeDays} days
            </caption>
            <thead>
                <tr class="bg-[var(--surface-muted)] text-xs font-medium text-[var(--text-muted)]">
                    <th
                        scope="col"
                        class="py-2.5 pl-5 pr-3 font-medium"
                        aria-sort={sort === 'name' ? 'ascending' : 'none'}
                    >
                        Rule
                    </th>
                    <th scope="col" class="px-3 py-2.5 font-medium">Rule id</th>
                    <th
                        scope="col"
                        class="px-3 py-2.5 text-right font-medium"
                        aria-sort={sort === 'total' ? 'descending' : 'none'}
                    >
                        Total
                    </th>
                    <th scope="col" class="px-3 py-2.5 text-right font-medium">Avg / day</th>
                    <th scope="col" class="px-3 py-2.5 text-right font-medium">Sessions</th>
                    <th scope="col" class="px-3 py-2.5 text-right font-medium">Longest</th>
                    <th scope="col" class="px-3 py-2.5 text-right font-medium">Visits</th>
                    <th scope="col" class="px-3 py-2.5 text-right font-medium">Blocked</th>
                    <th scope="col" class="py-2.5 pl-3 pr-5 font-medium">Today</th>
                </tr>
            </thead>
            <tbody>
                {#each sorted as row (row.id)}
                    <tr class="border-t border-[var(--border)] hover:bg-[var(--surface-muted)]">
                        <td class="py-2.5 pl-5 pr-3">
                            <div class="flex items-start gap-2">
                                <button
                                    type="button"
                                    class="-my-1 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                                    aria-expanded={expanded[row.id] ?? false}
                                    aria-controls="sites-{row.id}"
                                    aria-label={expanded[row.id]
                                        ? `Hide site breakdown for ${row.name}`
                                        : `Show site breakdown for ${row.name}`}
                                    onclick={() => toggleSites(row.id)}
                                >
                                    <Icon
                                        name="chevron-right"
                                        size={14}
                                        class="transition-transform {expanded[row.id]
                                            ? 'rotate-90'
                                            : ''}"
                                    />
                                </button>
                                <div class="min-w-0">
                                    <div class="flex flex-wrap items-center gap-2">
                                        <span
                                            class="text-sm font-medium {row.deleted
                                                ? 'text-[var(--text-muted)]'
                                                : 'text-[var(--text)]'}"
                                        >
                                            {row.name}
                                        </span>
                                        {#if row.deleted}
                                            <Badge tone="neutral">Deleted</Badge>
                                        {:else if !row.enabled}
                                            <Badge tone="neutral">Disabled</Badge>
                                        {/if}
                                    </div>
                                </div>
                            </div>
                        </td>
                        <td class="px-3 py-2.5">
                            <RuleIdCell id={row.id} />
                        </td>
                        <td class="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {formatDuration(row.totalSeconds, 'short')}
                        </td>
                        <td class="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {formatDuration(row.averageSeconds, 'short')}
                        </td>
                        <td class="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {row.sessions}
                        </td>
                        <td class="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {formatDuration(row.longestSessionSeconds, 'short')}
                        </td>
                        <td class="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {row.visits}
                        </td>
                        <td class="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {row.blocked}
                        </td>
                        <td class="w-32 py-2.5 pl-3 pr-5">
                            {#if row.todayBudgetSeconds !== null}
                                <Meter
                                    value={row.todaySeconds}
                                    max={row.todayBudgetSeconds}
                                    label="{row.name} today"
                                    tone={row.todaySeconds >= row.todayBudgetSeconds
                                        ? 'danger'
                                        : 'primary'}
                                />
                                <span
                                    class="mt-1 block text-xs tabular-nums text-[var(--text-muted)]"
                                >
                                    {formatDuration(row.todaySeconds, 'short')} /
                                    {formatDuration(row.todayBudgetSeconds, 'short')}
                                </span>
                            {:else}
                                <span class="text-[var(--text-muted)]">—</span>
                            {/if}
                        </td>
                    </tr>
                    {#if expanded[row.id]}
                        <tr id="sites-{row.id}" class="border-t border-[var(--border)]">
                            <td colspan="9" class="bg-[var(--surface-muted)] px-5 py-3">
                                <SiteBreakdown bySite={row.bySite} />
                                {#if row.blockedByReason.length > 0}
                                    <p class="mt-2 text-xs text-[var(--text-muted)]">
                                        Blocked:
                                        {row.blockedByReason
                                            .map(
                                                (entry) =>
                                                    `${entry.count} ${BLOCK_REASON_LABEL[entry.reason]}`,
                                            )
                                            .join(' · ')}
                                    </p>
                                {/if}
                            </td>
                        </tr>
                    {/if}
                {/each}
            </tbody>
        </table>
    </div>
</Card>

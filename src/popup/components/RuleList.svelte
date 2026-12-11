<script lang="ts">
import type { Evaluation } from '$core/evaluate';
import { formatDuration } from '$core/format';
import type { Config } from '$core/model';
import Badge from '../../ui/components/Badge.svelte';
import Icon from '../../ui/components/Icon.svelte';
import Meter from '../../ui/components/Meter.svelte';
import { ruleSummaries } from '../view';

interface Props {
    config: Config;
    evaluation: Evaluation;
    currentRuleId: string | null;
}

let { config, evaluation, currentRuleId }: Props = $props();

const rows = $derived(ruleSummaries(config, evaluation));
const blockedCount = $derived(rows.filter((row) => row.blocked).length);

/**
 * Whether the list is open is a per-device display preference, not config,
 * so it lives in the extension's localStorage and survives popup reopens.
 */
const EXPANDED_KEY = 'timewarden.popup.todayExpanded';

function readExpanded(): boolean {
    try {
        return localStorage.getItem(EXPANDED_KEY) === 'true';
    } catch {
        return false;
    }
}

let expanded = $state(readExpanded());

function toggle(): void {
    expanded = !expanded;
    try {
        localStorage.setItem(EXPANDED_KEY, String(expanded));
    } catch {
        // Storage unavailable: the choice lasts until the popup closes.
    }
}

const uid = $props.id();
</script>

<section aria-labelledby="{uid}-heading">
    <h2 id="{uid}-heading">
        <button
            type="button"
            class="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-4 text-left hover:bg-[var(--surface-muted)]"
            aria-expanded={expanded}
            aria-controls="{uid}-list"
            onclick={toggle}
        >
            <span class="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Today
            </span>
            <span class="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                {#if !expanded && rows.length > 0}
                    <span class="tabular-nums">
                        {rows.length} rule{rows.length === 1 ? '' : 's'}{#if blockedCount > 0}
                            · {blockedCount} blocked
                        {/if}
                    </span>
                {/if}
                <Icon
                    name="chevron-down"
                    size={16}
                    class="transition-transform {expanded ? 'rotate-180' : ''}"
                />
            </span>
        </button>
    </h2>

    {#if expanded}
        <div id="{uid}-list" class="px-4 pb-4">
            {#if rows.length === 0}
                <p class="text-sm text-[var(--text-muted)]">No enabled rules yet.</p>
            {:else}
                <ul class="-mx-2">
                    {#each rows as row (row.id)}
                        <li
                            class="rounded-lg px-2 py-2 {row.id === currentRuleId
                                ? 'bg-[var(--surface-muted)]'
                                : ''}"
                        >
                            <div class="flex items-center justify-between gap-2">
                                <div class="flex min-w-0 items-center gap-2">
                                    <span class="truncate text-sm font-medium text-[var(--text)]">
                                        {row.name}
                                    </span>
                                    {#if row.blocked}
                                        <Badge tone="danger">Blocked</Badge>
                                    {/if}
                                </div>
                                <span
                                    class="shrink-0 text-xs tabular-nums text-[var(--text-muted)]"
                                >
                                    {formatDuration(row.usedSeconds, 'short')} /
                                    {formatDuration(row.budgetSeconds, 'short')}
                                </span>
                            </div>
                            <div class="mt-1.5">
                                <Meter
                                    value={row.usedSeconds}
                                    max={row.budgetSeconds}
                                    label="{row.name} today"
                                    tone={row.blocked ? 'danger' : 'primary'}
                                />
                            </div>
                        </li>
                    {/each}
                </ul>
            {/if}
        </div>
    {/if}
</section>

<script lang="ts">
import type { RuleStatus } from '$core/evaluate';
import { formatCountdown, formatDuration } from '$core/format';
import { BLOCK_COPY, untilLabel } from '../../ui/block';
import Meter from '../../ui/components/Meter.svelte';

interface Props {
    ruleName: string;
    pattern: string;
    status: RuleStatus;
    now: number;
}

let { ruleName, pattern, status, now }: Props = $props();

const blockedCopy = $derived(status.block ? BLOCK_COPY[status.block.reason] : null);
const blockedUntil = $derived(status.block ? untilLabel(status.block.until, now) : null);
const graceSeconds = $derived(
    status.grace ? Math.max(0, Math.ceil((status.grace.endsAt - now) / 1_000)) : 0,
);
const countdown = $derived.by(() => {
    if (!status.block?.until) return null;
    const seconds = Math.max(0, Math.ceil((status.block.until - now) / 1_000));
    return formatCountdown(seconds);
});
</script>

<section class="border-b border-[var(--border)] px-4 py-3">
    <div class="flex items-baseline justify-between gap-2">
        <h2 class="truncate text-sm font-semibold text-[var(--text)]">{ruleName}</h2>
        <span class="truncate font-mono text-[11px] text-[var(--text-muted)]">{pattern}</span>
    </div>

    {#if blockedCopy}
        <p class="mt-1 text-sm font-medium text-[var(--danger)]" role="status">
            {blockedCopy.short}
            {#if blockedUntil}
                until {blockedUntil}
            {/if}
        </p>
        {#if countdown && status.block?.until}
            <p class="text-[11px] text-[var(--text-muted)]">In {countdown}</p>
        {/if}
    {:else if status.grace}
        <p class="mt-1 text-sm font-medium text-[var(--warning)]" role="status">
            Time's up — blocking in {formatDuration(graceSeconds, 'clock')}
        </p>
    {:else}
        <p class="mt-1 text-sm text-[var(--text)]">
            <span class="text-lg font-semibold tabular-nums"
                >{formatDuration(status.remainingTodaySeconds, 'short')}</span
            >
            left today
        </p>
    {/if}

    <div class="mt-2">
        <Meter
            value={status.usedTodaySeconds}
            max={status.todayBudgetSeconds}
            label="{ruleName} today"
            tone={status.block ? 'danger' : status.grace ? 'danger' : 'primary'}
        />
        <p class="mt-1 text-[11px] text-[var(--text-muted)]">
            {formatDuration(status.usedTodaySeconds, 'short')} of
            {formatDuration(status.todayBudgetSeconds, 'short')} used
        </p>
    </div>

    {#if status.cappedByWeekly}
        <p class="mt-1 text-[11px] text-[var(--warning)]">Ends early: this week's allowance</p>
    {/if}

    {#if status.remainingWeekSeconds !== null}
        <p class="mt-1 text-[11px] text-[var(--text-muted)]">
            {formatDuration(status.remainingWeekSeconds, 'short')} left this week
        </p>
    {/if}
</section>

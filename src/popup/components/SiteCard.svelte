<script lang="ts">
import type { RuleStatus } from '$core/evaluate';
import { formatCountdown, formatDuration } from '$core/format';
import { BLOCK_COPY, untilLabel } from '../../ui/block';
import Badge from '../../ui/components/Badge.svelte';
import Meter from '../../ui/components/Meter.svelte';
import Tag from '../../ui/components/Tag.svelte';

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

<section class="border-b border-[var(--border)] px-4 py-4">
    <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
            <h2 class="truncate text-sm font-semibold text-[var(--text)]">{ruleName}</h2>
            {#if blockedCopy}
                <Badge tone="danger">Blocked</Badge>
            {:else if status.grace}
                <Badge tone="warning">Grace</Badge>
            {/if}
        </div>
        <Tag class="min-w-0">{pattern}</Tag>
    </div>

    {#if blockedCopy}
        <p class="mt-3 text-base font-semibold text-[var(--danger)]" role="status">
            {blockedCopy.short}
            {#if blockedUntil}
                until {blockedUntil}
            {/if}
        </p>
        {#if countdown && status.block?.until}
            <p class="mt-1 text-xs text-[var(--text-muted)]">In {countdown}</p>
        {/if}
    {:else if status.grace}
        <p class="mt-3 text-base font-semibold text-[var(--warning)]" role="status">
            Time's up — blocking in {formatDuration(graceSeconds, 'clock')}
        </p>
    {:else}
        <p class="mt-3 flex items-baseline gap-1.5">
            <span class="text-3xl leading-none font-semibold tabular-nums"
                >{formatDuration(status.remainingTodaySeconds, 'short')}</span
            >
            <span class="text-sm text-[var(--text-muted)]">left today</span>
        </p>
    {/if}

    <div class="mt-3">
        <Meter
            value={status.usedTodaySeconds}
            max={status.todayBudgetSeconds}
            label="{ruleName} today"
            size="md"
            tone={status.block || status.grace ? 'danger' : 'primary'}
        />
    </div>

    <div
        class="mt-2 flex items-center justify-between gap-2 text-xs tabular-nums text-[var(--text-muted)]"
    >
        <span>
            {formatDuration(status.usedTodaySeconds, 'short')} of
            {formatDuration(status.todayBudgetSeconds, 'short')} used
        </span>
        {#if status.remainingWeekSeconds !== null}
            <span class="shrink-0">
                {formatDuration(status.remainingWeekSeconds, 'short')} left this week
            </span>
        {/if}
    </div>

    {#if status.cappedByWeekly}
        <Badge tone="warning" class="mt-2">Ends early: this week's allowance</Badge>
    {/if}
</section>

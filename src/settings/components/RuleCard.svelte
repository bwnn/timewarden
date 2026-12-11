<script lang="ts">
import { formatDuration } from '$core/format';
import type { Rule } from '$core/model';
import Button from '../../ui/components/Button.svelte';
import { limitSummary, schedulesLabel } from '../draft';

interface Props {
    rule: Rule;
    usedSeconds: number;
    /** Today's budget, or null when the rule is disabled. */
    budgetSeconds: number | null;
    editing: boolean;
    error?: string;
    onedit: () => void;
    ontoggle: () => void;
    ondelete: () => void;
}

let { rule, usedSeconds, budgetSeconds, editing, error, onedit, ontoggle, ondelete }: Props =
    $props();
</script>

<div
    class="rounded-lg border border-[var(--border)] px-3 py-2.5 {rule.enabled ? '' : 'opacity-70'}"
>
    <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
            <p class="flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--text)]">
                <span class="truncate">{rule.name}</span>
                {#if !rule.enabled}
                    <span
                        class="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[var(--text-muted)]"
                    >
                        Disabled
                    </span>
                {/if}
            </p>
            <p class="truncate font-mono text-[11px] text-[var(--text-muted)]">
                {rule.patterns.join(', ')}
            </p>
        </div>

        <div class="flex shrink-0 gap-1">
            <Button
                variant="ghost"
                size="sm"
                label={editing ? `Close the editor for ${rule.name}` : `Edit ${rule.name}`}
                onclick={onedit}
            >
                {editing ? 'Close' : 'Edit'}
            </Button>
            <Button
                variant="ghost"
                size="sm"
                label={rule.enabled ? `Disable ${rule.name}` : `Enable ${rule.name}`}
                onclick={ontoggle}
            >
                {rule.enabled ? 'Disable' : 'Enable'}
            </Button>
            <Button variant="ghost" size="sm" label="Delete {rule.name}" onclick={ondelete}>
                Delete
            </Button>
        </div>
    </div>

    <dl class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
        <div class="flex gap-1">
            <dt class="text-[var(--text-muted)]">Limits</dt>
            <dd class="text-[var(--text)]">{limitSummary(rule)}</dd>
        </div>
        <div class="flex gap-1">
            <dt class="text-[var(--text-muted)]">Blocked hours</dt>
            <dd class="text-[var(--text)]">{schedulesLabel(rule.schedules)}</dd>
        </div>
        <div class="flex gap-1">
            <dt class="text-[var(--text-muted)]">Today</dt>
            <dd class="tabular-nums text-[var(--text)]">
                {formatDuration(usedSeconds, 'short')}{#if budgetSeconds !== null}
                    / {formatDuration(budgetSeconds, 'short')}
                {/if}
            </dd>
        </div>
    </dl>

    {#if error}
        <p class="mt-1 text-[11px] text-[var(--danger)]" role="alert">{error}</p>
    {/if}
</div>

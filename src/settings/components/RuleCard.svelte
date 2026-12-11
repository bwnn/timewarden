<script lang="ts">
import { formatDuration } from '$core/format';
import type { Rule } from '$core/model';
import Badge from '../../ui/components/Badge.svelte';
import Button from '../../ui/components/Button.svelte';
import Icon from '../../ui/components/Icon.svelte';
import Meter from '../../ui/components/Meter.svelte';
import Tag from '../../ui/components/Tag.svelte';
import { blockedHoursLabel, limitSummary } from '../draft';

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

const overBudget = $derived(budgetSeconds !== null && usedSeconds >= budgetSeconds);
</script>

<div
    class="rounded-lg border bg-[var(--surface)] p-4 {editing
        ? 'border-[var(--primary)] ring-2 ring-[var(--primary-soft)]'
        : 'border-[var(--border)]'}"
>
    <div class="flex items-start justify-between gap-4">
        <div class="min-w-0 flex-1">
            <p class="flex flex-wrap items-center gap-2">
                <span
                    class="truncate text-sm font-semibold {rule.enabled
                        ? 'text-[var(--text)]'
                        : 'text-[var(--text-muted)]'}"
                    >{rule.name}</span
                >
                {#if !rule.enabled}
                    <Badge>Disabled</Badge>
                {/if}
            </p>

            <div class="mt-2 flex flex-wrap gap-1">
                {#each rule.patterns as pattern, index (index)}
                    <Tag title={pattern}>{pattern}</Tag>
                {/each}
            </div>

            <dl
                class="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[var(--text-muted)]"
            >
                <div class="flex items-center gap-1.5">
                    <Icon name="clock" size={14} />
                    <dt class="sr-only">Limits</dt>
                    <dd>{limitSummary(rule)}</dd>
                </div>
                {#if rule.blockedHours.length > 0}
                    <div class="flex items-center gap-1.5">
                        <Icon name="calendar" size={14} />
                        <dt class="sr-only">Blocked hours</dt>
                        <dd>{blockedHoursLabel(rule.blockedHours)}</dd>
                    </div>
                {/if}
                <div class="flex items-center gap-1.5">
                    <dt class="sr-only">Today</dt>
                    <dd class="flex items-center gap-2">
                        {#if budgetSeconds !== null}
                            <span class="w-20 shrink-0">
                                <Meter
                                    value={usedSeconds}
                                    max={budgetSeconds}
                                    label="Today's usage for {rule.name}"
                                    tone={overBudget ? 'danger' : 'primary'}
                                />
                            </span>
                        {/if}
                        <span class="tabular-nums text-[var(--text)]">
                            {formatDuration(usedSeconds, 'short')}{#if budgetSeconds !== null}
                                {' '}/ {formatDuration(budgetSeconds, 'short')}
                            {/if}
                        </span>
                    </dd>
                </div>
            </dl>
        </div>

        <div class="flex shrink-0 items-center gap-1">
            <Button
                variant="ghost"
                size="sm"
                icon="pencil"
                label={editing ? `Close the editor for ${rule.name}` : `Edit ${rule.name}`}
                onclick={onedit}
            >
                {editing ? 'Close' : 'Edit'}
            </Button>
            <Button
                variant="ghost"
                size="sm"
                iconOnly
                icon="power"
                label={rule.enabled ? `Disable ${rule.name}` : `Enable ${rule.name}`}
                onclick={ontoggle}
            />
            <Button
                variant="danger-ghost"
                size="sm"
                iconOnly
                icon="trash"
                label="Delete {rule.name}"
                onclick={ondelete}
            />
        </div>
    </div>

    {#if error}
        <p class="mt-2 text-xs text-[var(--danger)]" role="alert">{error}</p>
    {/if}
</div>

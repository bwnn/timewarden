<script lang="ts">
import type { Evaluation } from '$core/evaluate';
import { formatDuration } from '$core/format';
import type { Config } from '$core/model';
import Badge from '../../ui/components/Badge.svelte';
import Meter from '../../ui/components/Meter.svelte';
import { ruleSummaries } from '../view';
import PopupSection from './PopupSection.svelte';

interface Props {
    config: Config;
    evaluation: Evaluation;
    currentRuleId: string | null;
}

let { config, evaluation, currentRuleId }: Props = $props();

const rows = $derived(ruleSummaries(config, evaluation));
</script>

<PopupSection title="Today">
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
                        <span class="shrink-0 text-xs tabular-nums text-[var(--text-muted)]">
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
</PopupSection>

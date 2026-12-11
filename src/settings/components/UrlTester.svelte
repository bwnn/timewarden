<script lang="ts">
import type { Rule } from '$core/model';
import Badge from '../../ui/components/Badge.svelte';
import Field from '../../ui/components/Field.svelte';
import Icon from '../../ui/components/Icon.svelte';
import Input from '../../ui/components/Input.svelte';
import Tag from '../../ui/components/Tag.svelte';
import { testUrl } from '../url-test';

interface Props {
    rules: readonly Rule[];
    /** The rule being edited, badged "This rule". */
    currentRuleId?: string;
    label?: string;
    hint?: string;
}

let { rules, currentRuleId, label = 'Test a URL', hint }: Props = $props();

let value = $state('');

const result = $derived(testUrl(value, rules));
</script>

<Field {label} {hint}>
    {#snippet children({ id, describedBy })}
        <Input
            {id}
            {describedBy}
            bind:value
            mono
            placeholder="youtube.com/shorts/abc"
            spellcheck={false}
        />
    {/snippet}
</Field>

<div class="mt-3" aria-live="polite">
    {#if result.kind === 'invalid'}
        <p class="text-xs text-[var(--text-muted)]">
            Enter a web address such as youtube.com/watch.
        </p>
    {:else if result.kind === 'ok'}
        {#if result.matches.length === 0}
            <p
                class="flex items-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] px-3 py-2.5 text-sm text-[var(--text-muted)]"
            >
                <Icon name="ban" size={16} />
                No rule matches {result.hostname}.
            </p>
        {:else}
            <p class="text-xs text-[var(--text-muted)]">
                Matches {result.matches.length} rule{result.matches.length === 1 ? '' : 's'}
            </p>
            <ul
                class="mt-2 divide-y divide-[var(--border)] overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]"
            >
                {#each result.matches as match (match.ruleId)}
                    <li
                        class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5"
                    >
                        <div class="flex items-center gap-2">
                            <span class="text-sm font-medium">{match.name}</span>
                            {#if match.ruleId === currentRuleId}
                                <Badge tone="primary">This rule</Badge>
                            {/if}
                            {#if !match.enabled}
                                <Badge>Disabled</Badge>
                            {/if}
                        </div>
                        <div class="flex flex-wrap items-center gap-1.5">
                            <span class="text-xs text-[var(--text-muted)]">via</span>
                            {#each match.patterns as pattern (pattern)}
                                <Tag title={pattern}>{pattern}</Tag>
                            {/each}
                        </div>
                    </li>
                {/each}
            </ul>
        {/if}
    {/if}
</div>

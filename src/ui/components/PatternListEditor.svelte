<script lang="ts">
import { MAX_PATTERNS } from '$core/defaults';
import { isValidRulePattern, normalizeRuleInput } from '$core/rules';
import Button from './Button.svelte';
import Field from './Field.svelte';

interface Props {
    patterns?: string[];
    /** One message per row, from config validation. */
    rowErrors?: readonly (string | undefined)[];
    /** Error for the list as a whole (for example an empty list). */
    listError?: string;
    max?: number;
}

let {
    patterns = $bindable<string[]>([]),
    rowErrors = [],
    listError,
    max = MAX_PATTERNS,
}: Props = $props();

let inputs = $state<(HTMLInputElement | null)[]>([]);
function add(): void {
    if (patterns.length >= max) return;
    patterns.push('');
    const index = patterns.length - 1;
    queueMicrotask(() => inputs[index]?.focus());
}

function remove(index: number): void {
    if (patterns.length <= 1) return;
    patterns.splice(index, 1);
}

/** Lowercase, strip scheme/query/fragment/trailing slash, then validate. */
function normalize(index: number, event: FocusEvent & { currentTarget: HTMLInputElement }): void {
    patterns[index] = normalizeRuleInput(event.currentTarget.value);
}

function rowError(index: number): string | undefined {
    const pattern = patterns[index] ?? '';
    if (pattern.trim() !== '' && !isValidRulePattern(normalizeRuleInput(pattern))) {
        return 'This is not a valid site pattern.';
    }
    return rowErrors[index];
}
</script>

<div class="space-y-2">
    {#each patterns as pattern, index (index)}
        <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
                <Field
                    label="Pattern {index + 1}"
                    hint={index === 0
                        ? 'For example example.com, *.example.com or example.com/path.'
                        : undefined}
                    error={rowError(index)}
                >
                    {#snippet children({ id, describedBy })}
                        <input
                            {id}
                            bind:this={inputs[index]}
                            type="text"
                            value={pattern}
                            aria-describedby={describedBy}
                            placeholder="example.com"
                            autocomplete="off"
                            spellcheck="false"
                            oninput={(event) => {
                                patterns[index] = event.currentTarget.value;
                            }}
                            onblur={(event) => normalize(index, event)}
                            class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-sm text-[var(--text)]"
                        >
                    {/snippet}
                </Field>
            </div>
            <div class="pt-5">
                <Button
                    variant="ghost"
                    size="sm"
                    label="Remove pattern {index + 1}"
                    disabled={patterns.length <= 1}
                    onclick={() => remove(index)}
                >
                    Remove
                </Button>
            </div>
        </div>
    {:else}
        <p class="text-sm text-[var(--text-muted)]">No patterns yet.</p>
    {/each}

    {#if listError}
        <p class="text-[11px] text-[var(--danger)]" role="alert">{listError}</p>
    {/if}

    <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-[11px] text-[var(--text-muted)]">
            Up to {max} patterns. All of them share this rule's budget.
        </p>
        <Button variant="secondary" size="sm" disabled={patterns.length >= max} onclick={add}>
            Add pattern
        </Button>
    </div>
</div>

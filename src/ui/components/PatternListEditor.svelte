<script lang="ts">
import { MAX_PATTERNS } from '$core/defaults';
import { isValidRulePattern, normalizeRuleInput } from '$core/rules';
import Button from './Button.svelte';
import Field from './Field.svelte';
import Input from './Input.svelte';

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

let inputs = $state<({ focus(): void } | null)[]>([]);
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
        <div class="flex items-center gap-2">
            <Field
                class="min-w-0 flex-1"
                hideLabel
                label="Pattern {index + 1}"
                error={rowError(index)}
            >
                {#snippet children({ id, describedBy, invalid })}
                    <Input
                        {id}
                        {describedBy}
                        {invalid}
                        bind:this={inputs[index]}
                        value={pattern}
                        placeholder="example.com"
                        autocomplete="off"
                        spellcheck={false}
                        mono
                        oninput={(event) => {
                            patterns[index] = event.currentTarget.value;
                        }}
                        onblur={(event) => normalize(index, event)}
                    />
                {/snippet}
            </Field>
            <Button
                variant="danger-ghost"
                size="md"
                iconOnly
                icon="trash"
                label="Remove pattern {index + 1}"
                disabled={patterns.length <= 1}
                onclick={() => remove(index)}
            />
        </div>
    {:else}
        <p class="text-sm text-[var(--text-muted)]">No patterns yet.</p>
    {/each}

    {#if listError}
        <p class="text-xs text-[var(--danger)]" role="alert">{listError}</p>
    {/if}

    <p class="text-xs text-[var(--text-muted)]">
        For example example.com, *.example.com or example.com/path.
    </p>

    <div class="mt-3 flex items-center justify-between gap-3">
        <Button
            variant="secondary"
            size="sm"
            icon="plus"
            disabled={patterns.length >= max}
            onclick={add}
        >
            Add pattern
        </Button>
        <p class="text-xs text-[var(--text-muted)]">Up to {max} patterns.</p>
    </div>
</div>

<script lang="ts">
interface Props {
    checked?: boolean;
    label: string;
    disabled?: boolean;
    /** Extra explanation announced with the switch. */
    hint?: string;
    /** Keep the label for assistive tech only: a bare switch in a row. */
    hideLabel?: boolean;
    /** Label after the switch (default) or before it, pushed to the far edge. */
    labelPosition?: 'end' | 'start';
    onchange?: (checked: boolean) => void;
}

let {
    checked = $bindable(false),
    label,
    disabled = false,
    hint,
    hideLabel = false,
    labelPosition = 'end',
    onchange,
}: Props = $props();

const uid = $props.id();
</script>

<button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={hideLabel ? label : undefined}
    aria-describedby={hint ? `${uid}-hint` : undefined}
    {disabled}
    onclick={() => {
        checked = !checked;
        onchange?.(checked);
    }}
    class="group flex cursor-pointer items-start gap-3 text-left disabled:cursor-not-allowed disabled:opacity-55 {hideLabel
        ? ''
        : 'w-full'} {labelPosition === 'start' ? 'flex-row-reverse justify-between' : ''}"
>
    <span
        class="relative mt-px inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors {checked
            ? 'bg-[var(--primary)]'
            : 'bg-[var(--border-strong)]'}"
    >
        <span
            class="inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform {checked
                ? 'translate-x-[18px]'
                : 'translate-x-0.5'}"
        ></span>
    </span>
    {#if !hideLabel}
        <span class="min-w-0">
            <span class="block text-sm font-medium text-[var(--text)]">{label}</span>
            {#if hint}
                <span id="{uid}-hint" class="mt-0.5 block text-xs text-[var(--text-muted)]"
                    >{hint}</span
                >
            {/if}
        </span>
    {:else if hint}
        <span id="{uid}-hint" class="sr-only">{hint}</span>
    {/if}
</button>

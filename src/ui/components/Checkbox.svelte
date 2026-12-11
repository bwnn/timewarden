<script lang="ts">
/** A checkbox with a label and optional hint, laid out like Toggle. */
interface Props {
    checked?: boolean;
    label: string;
    hint?: string;
    disabled?: boolean;
}

let { checked = $bindable(false), label, hint, disabled = false }: Props = $props();

const uid = $props.id();
</script>

<label
    class="flex items-start gap-2.5 {disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}"
>
    <input
        type="checkbox"
        bind:checked
        {disabled}
        aria-describedby={hint ? `${uid}-hint` : undefined}
        class="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded accent-[var(--primary)]"
    >
    <span class="min-w-0">
        <span class="block text-sm text-[var(--text)]">{label}</span>
        {#if hint}
            <span id="{uid}-hint" class="mt-0.5 block text-xs text-[var(--text-muted)]"
                >{hint}</span
            >
        {/if}
    </span>
</label>

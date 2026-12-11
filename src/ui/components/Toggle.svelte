<script lang="ts">
interface Props {
    checked?: boolean;
    label: string;
    disabled?: boolean;
    /** Extra explanation announced with the switch. */
    hint?: string;
}

let { checked = $bindable(false), label, disabled = false, hint }: Props = $props();

const uid = $props.id();
</script>

<button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-describedby={hint ? `${uid}-hint` : undefined}
    {disabled}
    onclick={() => {
        checked = !checked;
    }}
    class="flex w-full cursor-pointer items-center gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
>
    <span
        class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors {checked
            ? 'bg-[var(--primary)]'
            : 'bg-[var(--bar-empty)]'}"
    >
        <span
            class="inline-block h-4 w-4 rounded-full bg-[var(--surface)] shadow transition-transform {checked
                ? 'translate-x-4'
                : 'translate-x-0.5'}"
        ></span>
    </span>
    <span class="min-w-0">
        <span class="block text-sm text-[var(--text)]">{label}</span>
        {#if hint}
            <span id="{uid}-hint" class="block text-[11px] text-[var(--text-muted)]">{hint}</span>
        {/if}
    </span>
</button>

<script lang="ts">
interface Props {
    value?: string;
    id?: string;
    disabled?: boolean;
    /** Set by the caller (Field) so its <label for> points here. */
    describedBy?: string;
}

const uid = $props.id();

let {
    value = $bindable('00:00'),
    id = `${uid}-time`,
    disabled = false,
    describedBy,
}: Props = $props();
</script>

<input
    {id}
    type="time"
    bind:value
    {disabled}
    aria-describedby={describedBy}
    class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)] disabled:opacity-50"
>

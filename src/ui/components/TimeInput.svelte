<script lang="ts">
interface Props {
    value?: string;
    id?: string;
    disabled?: boolean;
    /** Set by the caller (Field) so its <label for> points here. */
    describedBy?: string;
    /** Accessible name when no visible <label> points at the field. */
    label?: string;
    size?: 'sm' | 'md';
    invalid?: boolean;
}

const uid = $props.id();

let {
    value = $bindable('00:00'),
    id = `${uid}-time`,
    disabled = false,
    describedBy,
    label,
    size = 'md',
    invalid = false,
}: Props = $props();
</script>

<input
    {id}
    type="time"
    bind:value
    {disabled}
    aria-label={label}
    aria-describedby={describedBy}
    aria-invalid={invalid || undefined}
    data-size={size}
    data-invalid={invalid}
    class="tw-control tabular-nums"
>

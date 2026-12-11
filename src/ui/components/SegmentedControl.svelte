<script lang="ts" generics="T extends string | number">
/**
 * A small set of mutually exclusive options drawn as one pill track: date
 * ranges, metric switches, theme. Built from radio inputs, so arrow keys move
 * the selection.
 */
interface Option {
    value: T;
    label: string;
    /** Longer accessible name, when `label` is terse ("7d"). */
    ariaLabel?: string;
}

interface Props {
    options: readonly Option[];
    value: T;
    /** Accessible name of the group (visually hidden). */
    legend: string;
    /** Alternative to `legend`: id of a visible label. */
    labelledBy?: string;
    size?: 'sm' | 'md';
    /** Stretch to the parent's width, options sharing it equally. */
    block?: boolean;
    disabled?: boolean;
    onchange?: (value: T) => void;
}

let {
    options,
    value = $bindable(),
    legend,
    labelledBy,
    size = 'sm',
    block = false,
    disabled = false,
    onchange,
}: Props = $props();

const name = $props.id();

function select(next: T): void {
    value = next;
    onchange?.(next);
}
</script>

<div
    role="radiogroup"
    aria-label={labelledBy ? undefined : legend}
    aria-labelledby={labelledBy}
    class="{block
        ? 'flex w-full'
        : 'inline-flex'} items-stretch gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-[3px] {size ===
    'sm'
        ? 'h-8'
        : 'h-9'} {disabled ? 'opacity-55' : ''}"
>
    {#each options as option (option.value)}
        <label class="relative flex cursor-pointer {block ? 'flex-1' : ''}">
            <input
                type="radio"
                {name}
                value={option.value}
                checked={value === option.value}
                {disabled}
                aria-label={option.ariaLabel}
                onchange={() => select(option.value)}
                class="peer sr-only"
            >
            <span
                class="flex w-full items-center justify-center whitespace-nowrap rounded-md px-2.5 font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text)] peer-checked:bg-[var(--surface)] peer-checked:text-[var(--text)] peer-checked:shadow-[0_1px_2px_rgb(16_24_40/0.12)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-[var(--primary)] {size ===
                'sm'
                    ? 'text-xs'
                    : 'text-[13px]'}"
            >
                {option.label}
            </span>
        </label>
    {/each}
</div>

<script lang="ts">
import type { Snippet } from 'svelte';
import Button from './Button.svelte';

interface Props {
    /** Bindable so a parent can open/close the dialog declaratively. */
    open?: boolean;
    title: string;
    message?: string;
    /** Extra content between the message and the actions. */
    children?: Snippet;
    /** When set, confirm stays disabled until the user types this exactly. */
    confirmText?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    onconfirm?: () => void;
    oncancel?: () => void;
}

let {
    open = $bindable(false),
    title,
    message,
    children,
    confirmText,
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    danger = false,
    onconfirm,
    oncancel,
}: Props = $props();

const uid = $props.id();
let dialog = $state<HTMLDialogElement | null>(null);
let confirmInput = $state<HTMLInputElement | null>(null);
let typed = $state('');
let returnFocus: HTMLElement | null = null;

const canConfirm = $derived(confirmText === undefined || typed === confirmText);

function restoreFocus(): void {
    const previous = returnFocus;
    returnFocus = null;
    previous?.focus();
}

function dismiss(): void {
    open = false;
    if (dialog?.open) dialog.close();
    restoreFocus();
    oncancel?.();
}

function confirm(): void {
    if (!canConfirm) return;
    open = false;
    if (dialog?.open) dialog.close();
    restoreFocus();
    onconfirm?.();
}

$effect(() => {
    const element = dialog;
    if (!element) return;

    if (open && !element.open) {
        returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        typed = '';
        element.showModal();
        (confirmInput ?? element).focus();
    } else if (!open && element.open) {
        element.close();
    }
});
</script>

<dialog
    bind:this={dialog}
    tabindex="-1"
    aria-labelledby="{uid}-title"
    aria-describedby={message ? `${uid}-message` : undefined}
    class="w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--text)] shadow-xl backdrop:bg-[var(--overlay)]"
    oncancel={(event) => {
        event.preventDefault();
        dismiss();
    }}
>
    <div class="space-y-3 p-5">
        <h2 id="{uid}-title" class="text-base font-semibold">{title}</h2>

        {#if message}
            <p id="{uid}-message" class="text-sm text-[var(--text-muted)]">{message}</p>
        {/if}

        {#if children}
            {@render children()}
        {/if}

        {#if confirmText !== undefined}
            <div class="space-y-1.5">
                <label
                    for="{uid}-confirm"
                    class="block text-xs font-medium text-[var(--text-muted)]"
                >
                    Type “{confirmText}” to confirm
                </label>
                <input
                    bind:this={confirmInput}
                    id="{uid}-confirm"
                    type="text"
                    bind:value={typed}
                    autocomplete="off"
                    class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                >
            </div>
        {/if}

        <div class="flex justify-end gap-2 pt-1">
            <Button variant="secondary" onclick={dismiss}>{cancelLabel}</Button>
            <Button
                variant={danger ? 'danger' : 'primary'}
                disabled={!canConfirm}
                onclick={confirm}
            >
                {confirmLabel}
            </Button>
        </div>
    </div>
</dialog>

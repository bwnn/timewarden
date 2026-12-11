<script lang="ts">
interface Props {
    open: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    onconfirm: () => void;
    oncancel: () => void;
}

let { open, title, message, confirmLabel = 'Delete', onconfirm, oncancel }: Props = $props();

let dialogEl = $state<HTMLDialogElement>();
/** Element that opened the dialog, focused again when it closes. */
let triggerEl: HTMLElement | null = null;

// The dialog is always rendered so the browser can move focus back to the
// triggering element when it closes; only visibility is driven by `open`.
$effect(() => {
    const el = dialogEl;
    if (!el) return;

    if (open) {
        if (!el.open) {
            triggerEl =
                document.activeElement instanceof HTMLElement ? document.activeElement : null;
            el.showModal();
        }
    } else if (el.open) {
        el.close();
    }
});

// Restore focus after close() so the next tab stop is where the user was.
function handleClose() {
    const trigger = triggerEl;
    triggerEl = null;
    if (trigger?.isConnected) trigger.focus();
}
</script>

<dialog
    bind:this={dialogEl}
    onclose={handleClose}
    oncancel={(e) => {
        e.preventDefault();
        oncancel();
    }}
    onclick={(e) => {
        if (e.target === dialogEl) oncancel();
    }}
    role="alertdialog"
    aria-labelledby="confirm-dialog-title"
    aria-describedby="confirm-dialog-message"
    class="m-auto w-full max-w-sm rounded-lg border-0 bg-white p-0 shadow-xl dark:bg-gray-800 backdrop:bg-black/40 dark:backdrop:bg-black/60"
>
    <div class="p-6">
        <h3
            id="confirm-dialog-title"
            class="text-lg font-semibold text-gray-900 dark:text-gray-100"
        >
            {title}
        </h3>
        <p id="confirm-dialog-message" class="mt-2 text-sm text-gray-600 dark:text-gray-400">
            {message}
        </p>
        <div class="mt-5 flex justify-end gap-3">
            <button
                type="button"
                onclick={oncancel}
                class="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
                Cancel
            </button>
            <button
                type="button"
                onclick={onconfirm}
                class="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-md hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500"
            >
                {confirmLabel}
            </button>
        </div>
    </div>
</dialog>

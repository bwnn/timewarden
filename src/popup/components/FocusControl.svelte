<script lang="ts">
import { onDestroy, tick } from 'svelte';
import {
    FOCUS_END_HOLD_SECONDS,
    FOCUS_EXTEND_MINUTES,
    MAX_FOCUS_MINUTES,
    MIN_FOCUS_MINUTES,
} from '$lib/focus';
import { endFocus, startFocus } from '$lib/messaging';
import { nextPauseCountdownTick } from '$lib/pause';
import type { FocusStateResponse } from '$lib/types';

interface Props {
    /** Current focus session as reported by the background. */
    focus: FocusStateResponse;
    /** Called after focus starts, extends or ends so the popup can refresh. */
    onchange: () => void | Promise<void>;
}

let { focus, onchange }: Props = $props();

/** Quick-start durations, in minutes. */
const QUICK_MINUTES = [25, 50, 90] as const;

let customMinutes = $state<number | undefined>(25);
let busy = $state(false);
let errorMessage = $state<string | null>(null);
/** Seconds left before ending focus (null = not holding). */
let holdSeconds = $state<number | null>(null);
let holdTimer: ReturnType<typeof setInterval> | null = null;
let cancelHoldButton = $state<HTMLButtonElement | null>(null);
let endEarlyButton = $state<HTMLButtonElement | null>(null);

let holding = $derived(holdSeconds !== null);
let endsLabel = $derived(formatEndTime(focus.endsAt));

$effect(() => {
    // Focus ended elsewhere (its alarm or another popup): drop any hold.
    if (!focus.active) clearHold();
});

/** Format an ISO timestamp as a local clock time. */
function formatEndTime(value: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function clearHold(): void {
    if (holdTimer !== null) {
        clearInterval(holdTimer);
        holdTimer = null;
    }
    holdSeconds = null;
}

async function start(minutes: number): Promise<void> {
    errorMessage = null;
    busy = true;
    try {
        await startFocus(minutes);
        await onchange();
    } catch (err) {
        console.error('[TimeWarden Popup] Failed to start focus mode:', err);
        errorMessage = 'Could not start focus mode.';
    } finally {
        busy = false;
    }
}

function startCustom(): void {
    void start(customMinutes ?? MIN_FOCUS_MINUTES);
}

/**
 * Extend by 25 minutes from the current end.
 *
 * The background never shortens a session, so the request asks for the whole
 * remaining time plus the extension; the background's clamp caps it at
 * MAX_FOCUS_MINUTES from now.
 */
function extend(): void {
    const endsAt = focus.endsAt ? new Date(focus.endsAt).getTime() : Number.NaN;
    const remainingMinutes = Number.isNaN(endsAt)
        ? 0
        : Math.max(0, Math.ceil((endsAt - Date.now()) / 60_000));
    void start(Math.min(MAX_FOCUS_MINUTES, remainingMinutes + FOCUS_EXTEND_MINUTES));
}

async function finishEnd(): Promise<void> {
    errorMessage = null;
    busy = true;
    try {
        await endFocus();
        await onchange();
    } catch (err) {
        console.error('[TimeWarden Popup] Failed to end focus mode:', err);
        errorMessage = 'Could not end focus mode.';
    } finally {
        busy = false;
    }
}

/** End-early friction: a 15-second hold that closing the popup aborts. */
async function beginHold(): Promise<void> {
    errorMessage = null;
    clearHold();
    holdSeconds = FOCUS_END_HOLD_SECONDS;
    await tick();
    cancelHoldButton?.focus();

    holdTimer = setInterval(() => {
        if (holdSeconds === null) return;

        const next = nextPauseCountdownTick(holdSeconds);
        if (next.done) {
            clearHold();
            void finishEnd();
            return;
        }
        holdSeconds = next.remaining;
    }, 1000);
}

async function cancelHold(): Promise<void> {
    clearHold();
    errorMessage = null;
    await tick();
    endEarlyButton?.focus();
}

onDestroy(clearHold);
</script>

<section
    class="px-4 py-3 border-b border-gray-200 dark:border-gray-700"
    aria-labelledby="focus-heading"
>
    <div class="flex items-center justify-between mb-2">
        <h2
            id="focus-heading"
            class="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400"
        >
            Focus
        </h2>
        {#if focus.active}
            <span class="text-[11px] font-medium text-violet-700 dark:text-violet-300"
                >All sites blocked</span
            >
        {/if}
    </div>

    {#if focus.active}
        <div
            class="rounded-lg border border-violet-200 bg-violet-50 p-2.5 space-y-2 dark:border-violet-800 dark:bg-violet-950/40"
        >
            <p class="text-sm font-semibold text-violet-900 dark:text-violet-100">
                Focus mode · ends {endsLabel}
            </p>

            <div class="flex flex-wrap items-center gap-2">
                <button
                    bind:this={endEarlyButton}
                    type="button"
                    class="px-2.5 py-1.5 text-xs font-medium rounded-md border border-violet-300 bg-white text-violet-800 hover:bg-violet-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-50 disabled:cursor-not-allowed dark:border-violet-700 dark:bg-gray-800 dark:text-violet-200 dark:hover:bg-gray-700 transition-colors"
                    disabled={busy || holding}
                    aria-label="End focus mode early (requires a {FOCUS_END_HOLD_SECONDS} second hold)"
                    onclick={beginHold}
                >
                    End early
                </button>
                <button
                    type="button"
                    class="px-2.5 py-1.5 text-xs font-medium rounded-md bg-violet-600 text-white hover:bg-violet-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-50 disabled:cursor-not-allowed dark:bg-violet-500 dark:hover:bg-violet-400 transition-colors"
                    disabled={busy || holding}
                    aria-label="Extend focus mode by {FOCUS_EXTEND_MINUTES} minutes"
                    onclick={extend}
                >
                    Extend +{FOCUS_EXTEND_MINUTES}m
                </button>
            </div>

            <div
                class="min-h-5 flex items-center justify-between gap-2"
                aria-live="polite"
                aria-atomic="true"
                role="status"
            >
                {#if holding}
                    <span class="text-xs font-medium text-violet-800 dark:text-violet-200">
                        Ending focus in {holdSeconds}s…
                    </span>
                    <button
                        bind:this={cancelHoldButton}
                        type="button"
                        class="px-2 py-1 text-xs font-medium rounded-md bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 dark:bg-gray-700 dark:text-gray-200 dark:border-gray-600 dark:hover:bg-gray-600 transition-colors"
                        onclick={cancelHold}
                    >
                        Cancel
                    </button>
                {:else}
                    <span class="text-[11px] text-violet-700/80 dark:text-violet-300/80">
                        Ending early needs a {FOCUS_END_HOLD_SECONDS}-second hold.
                    </span>
                {/if}
            </div>
        </div>
    {:else}
        <div
            class="flex flex-wrap gap-1.5"
            role="group"
            aria-label="Start focus mode for a preset duration"
        >
            {#each QUICK_MINUTES as minutes (minutes)}
                <button
                    type="button"
                    class="px-3 py-1.5 text-xs font-semibold rounded-md bg-violet-100 text-violet-800 hover:bg-violet-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-50 disabled:cursor-not-allowed dark:bg-violet-900/40 dark:text-violet-200 dark:hover:bg-violet-900/60 transition-colors"
                    disabled={busy}
                    aria-label="Start focus mode for {minutes} minutes"
                    onclick={() => start(minutes)}
                >
                    {minutes}m
                </button>
            {/each}
        </div>

        <form
            class="mt-2 flex items-end gap-2"
            onsubmit={(event) => {
                event.preventDefault();
                startCustom();
            }}
        >
            <div class="flex-1">
                <label
                    for="focus-custom-minutes"
                    class="block text-[11px] font-medium text-gray-600 dark:text-gray-400"
                >
                    Custom minutes ({MIN_FOCUS_MINUTES}–{MAX_FOCUS_MINUTES})
                </label>
                <input
                    id="focus-custom-minutes"
                    type="number"
                    min={MIN_FOCUS_MINUTES}
                    max={MAX_FOCUS_MINUTES}
                    step="1"
                    bind:value={customMinutes}
                    disabled={busy}
                    class="mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                >
            </div>
            <button
                type="submit"
                class="px-3 py-1.5 text-xs font-semibold rounded-md bg-violet-600 text-white hover:bg-violet-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-50 disabled:cursor-not-allowed dark:bg-violet-500 dark:hover:bg-violet-400 transition-colors"
                disabled={busy}
                aria-label="Start focus mode with the custom duration"
            >
                Start
            </button>
        </form>
    {/if}

    {#if errorMessage}
        <p class="mt-2 text-[11px] text-red-600 dark:text-red-400" role="alert">{errorMessage}</p>
    {/if}
</section>

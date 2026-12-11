<script lang="ts">
import { onDestroy, tick } from 'svelte';
import { canStartPause, nextPauseCountdownTick, pauseCountdownLabel, pausesLeft } from '$lib/pause';
import type { PauseToggleResponse } from '$lib/types';
import { formatTimeRemaining } from '$lib/utils';

interface Props {
    isPaused: boolean;
    pauseRemainingSeconds: number;
    pauseDelaySeconds: number;
    pausesUsed: number;
    maxPauses: number;
    disabled?: boolean;
    onpause: () => Promise<PauseToggleResponse | null>;
}

let {
    isPaused,
    pauseRemainingSeconds,
    pauseDelaySeconds,
    pausesUsed,
    maxPauses,
    disabled = false,
    onpause,
}: Props = $props();

/** Seconds left in the pre-pause countdown (null = not counting down). */
let countdownSeconds = $state<number | null>(null);
let countdownTimer: ReturnType<typeof setInterval> | null = null;
let cancelButton: HTMLButtonElement | null = $state(null);
let errorMessage = $state<string | null>(null);

let exhausted = $derived(pauseRemainingSeconds <= 0 && !isPaused);
let capReached = $derived(!canStartPause(pausesUsed, maxPauses));
let pausesAvailable = $derived(pausesLeft(pausesUsed, maxPauses));
let countingDown = $derived(countdownSeconds !== null);
let buttonDisabled = $derived(disabled || exhausted || (capReached && !isPaused));

let label = $derived(
    isPaused
        ? `Resume (${formatTimeRemaining(pauseRemainingSeconds)} left)`
        : exhausted
          ? 'Pause (exhausted)'
          : capReached
            ? 'Pause (limit reached)'
            : `Pause (${formatTimeRemaining(pauseRemainingSeconds)} left)`,
);

function clearCountdown(): void {
    if (countdownTimer !== null) {
        clearInterval(countdownTimer);
        countdownTimer = null;
    }
    countdownSeconds = null;
}

async function sendPause(): Promise<void> {
    try {
        const result = await onpause();
        if (result && !result.success) {
            errorMessage =
                result.reason === 'cap-reached'
                    ? 'Pause limit reached for today.'
                    : result.reason === 'no-allowance'
                      ? 'No pause time left today.'
                      : result.reason === 'blocked'
                        ? 'This site is blocked.'
                        : result.reason === 'grace-period'
                          ? 'The time limit has been reached.'
                          : 'Pause could not be started.';
        }
    } catch {
        errorMessage = 'Pause could not be started.';
    }
}

async function startCountdown(): Promise<void> {
    errorMessage = null;
    clearCountdown();

    if (pauseDelaySeconds <= 0) {
        await sendPause();
        return;
    }

    countdownSeconds = pauseDelaySeconds;
    await tick();
    cancelButton?.focus();

    countdownTimer = setInterval(() => {
        if (countdownSeconds === null) return;

        const next = nextPauseCountdownTick(countdownSeconds);
        if (next.done) {
            clearCountdown();
            void sendPause();
            return;
        }
        countdownSeconds = next.remaining;
    }, 1000);
}

function cancelCountdown(): void {
    clearCountdown();
    errorMessage = null;
}

onDestroy(clearCountdown);
</script>

<div class="flex flex-col items-end gap-1">
    {#if countingDown}
        <div class="flex items-center gap-2" aria-live="polite" aria-atomic="true">
            <span class="text-xs font-medium text-amber-700 dark:text-amber-300">
                {pauseCountdownLabel(countdownSeconds ?? 0)}
            </span>
            <button
                bind:this={cancelButton}
                type="button"
                onclick={cancelCountdown}
                class="px-2 py-1 text-xs font-medium rounded-md bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-gray-200 dark:border-gray-600 dark:hover:bg-gray-600 transition-colors"
            >
                Cancel
            </button>
        </div>
    {:else}
        <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors
        {isPaused
                ? 'bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:hover:bg-amber-900/60'
                : buttonDisabled
                  ? 'bg-gray-100 text-gray-400 cursor-not-allowed dark:bg-gray-700 dark:text-gray-500'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'}"
            disabled={buttonDisabled}
            onclick={startCountdown}
            aria-label={label}
        >
            {#if isPaused}
                <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                    <path
                        d="M6.3 2.841A1.5 1.5 0 004 4.11V15.89a1.5 1.5 0 002.3 1.269l9.344-5.89a1.5 1.5 0 000-2.538L6.3 2.84z"
                    />
                </svg>
            {:else}
                <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                    <path
                        d="M5.75 3a.75.75 0 00-.75.75v12.5c0 .414.336.75.75.75h1.5a.75.75 0 00.75-.75V3.75A.75.75 0 007.25 3h-1.5zM12.75 3a.75.75 0 00-.75.75v12.5c0 .414.336.75.75.75h1.5a.75.75 0 00.75-.75V3.75a.75.75 0 00-.75-.75h-1.5z"
                    />
                </svg>
            {/if}
            {label}
        </button>
    {/if}

    {#if maxPauses > 0}
        <span class="text-[11px] text-gray-500 dark:text-gray-400">
            Pauses left: {pausesAvailable} of {maxPauses}
        </span>
    {/if}

    {#if capReached && !isPaused && !countingDown}
        <span class="text-[11px] text-gray-500 dark:text-gray-400">
            No pauses left today. Resets with your daily limit.
        </span>
    {/if}

    {#if errorMessage}
        <span class="text-[11px] text-red-600 dark:text-red-400" role="alert">{errorMessage}</span>
    {/if}
</div>

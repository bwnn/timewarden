<script lang="ts">
import { onDestroy, tick } from 'svelte';
import {
    clampFocusMinutes,
    FOCUS_END_HOLD_SECONDS,
    FOCUS_EXTEND_MINUTES,
    MAX_FOCUS_MINUTES,
    MIN_FOCUS_MINUTES,
} from '$core/focus';
import { formatDuration, formatTime } from '$core/format';
import type { Focus } from '$core/model';
import Button from '../../ui/components/Button.svelte';
import { send } from '../../ui/messages';
import { focusView } from '../view';

interface Props {
    focus: Focus | null;
    now: number;
}

let { focus, now }: Props = $props();

let customMinutes = $state(25);
let busy = $state(false);
let errorMessage = $state<string | null>(null);
let holdSeconds = $state<number | null>(null);
let holdTimer: ReturnType<typeof setInterval> | null = null;
let cancelHoldButton = $state<{ focus(): void } | null>(null);
let endEarlyButton = $state<{ focus(): void } | null>(null);

const view = $derived(focusView(focus, now));
const holding = $derived(holdSeconds !== null);

$effect(() => {
    // Focus ended elsewhere (its alarm or another popup): drop any hold.
    if (!view.active) clearHold();
});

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
        await send({ type: 'focus.start', minutes: clampFocusMinutes(minutes) });
    } catch {
        errorMessage = 'Could not start focus mode.';
    } finally {
        busy = false;
    }
}

async function extend(): Promise<void> {
    errorMessage = null;
    busy = true;
    try {
        await send({ type: 'focus.extend' });
    } catch {
        errorMessage = 'Could not extend focus mode.';
    } finally {
        busy = false;
    }
}

async function finishEnd(): Promise<void> {
    errorMessage = null;
    busy = true;
    try {
        await send({ type: 'focus.end' });
    } catch {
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
        if (holdSeconds <= 1) {
            clearHold();
            void finishEnd();
            return;
        }
        holdSeconds -= 1;
    }, 1_000);
}

async function cancelHold(): Promise<void> {
    clearHold();
    errorMessage = null;
    await tick();
    endEarlyButton?.focus();
}

function startCustom(): void {
    void start(customMinutes);
}

onDestroy(clearHold);
</script>

<section class="border-b border-[var(--border)] px-4 py-3" aria-labelledby="focus-heading">
    <div class="mb-2 flex items-center justify-between">
        <h2
            id="focus-heading"
            class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]"
        >
            Focus
        </h2>
        {#if view.active}
            <span class="text-[11px] font-medium text-[var(--focus)]">All rules blocked</span>
        {/if}
    </div>

    {#if view.active && focus}
        <div class="rounded-lg border border-[var(--focus)] bg-[var(--surface-muted)] p-2.5">
            <p class="text-sm font-semibold text-[var(--text)]">
                Focus mode · ends {formatTime(focus.endsAt)}
            </p>
            <p class="mt-0.5 text-xs text-[var(--text-muted)]">
                {formatDuration(view.remainingSeconds, 'clock')} left
            </p>

            <div class="mt-2 flex flex-wrap items-center gap-2">
                <Button
                    bind:this={endEarlyButton}
                    variant="secondary"
                    size="sm"
                    disabled={busy || holding}
                    label="End focus mode early (requires a {FOCUS_END_HOLD_SECONDS} second hold)"
                    onclick={beginHold}
                >
                    End early
                </Button>
                <Button
                    variant="primary"
                    size="sm"
                    disabled={busy || holding}
                    label="Extend focus mode by {FOCUS_EXTEND_MINUTES} minutes"
                    onclick={extend}
                >
                    Extend +{FOCUS_EXTEND_MINUTES}m
                </Button>
            </div>

            <div class="mt-2 min-h-5 flex items-center justify-between gap-2" aria-live="polite">
                {#if holding}
                    <span class="text-xs font-medium text-[var(--warning)]">
                        Ending focus in {holdSeconds}s…
                    </span>
                    <Button
                        bind:this={cancelHoldButton}
                        variant="secondary"
                        size="sm"
                        onclick={cancelHold}
                    >
                        Cancel
                    </Button>
                {:else}
                    <span class="text-[11px] text-[var(--text-muted)]">
                        Ending early needs a {FOCUS_END_HOLD_SECONDS}-second hold.
                    </span>
                {/if}
            </div>
        </div>
    {:else}
        <fieldset class="flex flex-wrap gap-1.5">
            <legend class="sr-only">Start focus mode</legend>
            <Button
                size="sm"
                disabled={busy}
                label="Start focus mode for 25 minutes"
                onclick={() => start(25)}
            >
                25m
            </Button>
            <Button
                size="sm"
                disabled={busy}
                label="Start focus mode for 50 minutes"
                onclick={() => start(50)}
            >
                50m
            </Button>
        </fieldset>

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
                    class="block text-[11px] font-medium text-[var(--text-muted)]"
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
                    class="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)] disabled:opacity-50"
                >
            </div>
            <Button type="submit" size="sm" disabled={busy}>Start</Button>
        </form>
    {/if}

    {#if errorMessage}
        <p class="mt-2 text-[11px] text-[var(--danger)]" role="alert">{errorMessage}</p>
    {/if}
</section>

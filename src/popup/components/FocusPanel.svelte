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
import Badge from '../../ui/components/Badge.svelte';
import Button from '../../ui/components/Button.svelte';
import Icon from '../../ui/components/Icon.svelte';
import Input from '../../ui/components/Input.svelte';
import Meter from '../../ui/components/Meter.svelte';
import { send } from '../../ui/messages';
import { focusView } from '../view';
import PopupSection from './PopupSection.svelte';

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
const focusElapsed = $derived(focus ? Math.max(0, now - focus.startedAt) / 1_000 : 0);
const focusTotal = $derived(focus ? Math.max(0, focus.endsAt - focus.startedAt) / 1_000 : 0);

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

<PopupSection title="Focus" id="focus-heading">
    {#snippet meta()}
        {#if view.active}
            <Badge tone="focus">All rules blocked</Badge>
        {/if}
    {/snippet}

    {#if view.active && focus}
        <div class="rounded-lg border border-[var(--focus)] bg-[var(--focus-soft)] p-3">
            <div class="flex items-center justify-between gap-2">
                <p class="flex items-center gap-1.5 text-sm font-semibold">
                    <span class="text-[var(--focus)]"><Icon name="target" size={16} /></span>
                    Until {formatTime(focus.endsAt)}
                </p>
                <p class="text-lg font-semibold tabular-nums">
                    {formatDuration(view.remainingSeconds, 'clock')}
                </p>
            </div>

            <div class="mt-2.5">
                <Meter
                    value={focusElapsed}
                    max={focusTotal}
                    label="Focus session elapsed"
                    tone="focus"
                />
            </div>

            <div class="mt-3 flex gap-2">
                <Button
                    bind:this={endEarlyButton}
                    variant="secondary"
                    size="sm"
                    class="w-0 grow"
                    disabled={busy || holding}
                    label="End focus mode early (requires a {FOCUS_END_HOLD_SECONDS} second hold)"
                    onclick={beginHold}
                >
                    End early
                </Button>
                <Button
                    variant="primary"
                    size="sm"
                    class="w-0 grow"
                    disabled={busy || holding}
                    label="Extend focus mode by {FOCUS_EXTEND_MINUTES} minutes"
                    onclick={extend}
                >
                    Extend +{FOCUS_EXTEND_MINUTES}m
                </Button>
            </div>

            <div class="mt-2 flex min-h-8 items-center justify-between gap-2" aria-live="polite">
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
                    <span class="text-xs text-[var(--text-muted)]">
                        Ending early needs a {FOCUS_END_HOLD_SECONDS}-second hold.
                    </span>
                {/if}
            </div>
        </div>
    {:else}
        <p class="text-xs text-[var(--text-muted)]">Blocks every rule until the session ends.</p>

        <fieldset class="mt-3">
            <legend class="mb-1.5 text-[13px] font-medium text-[var(--text)]">Quick start</legend>
            <div class="grid grid-cols-2 gap-2">
                <Button
                    variant="secondary"
                    icon="target"
                    disabled={busy}
                    label="Start focus mode for 25 minutes"
                    onclick={() => start(25)}
                >
                    25 min
                </Button>
                <Button
                    variant="secondary"
                    icon="target"
                    disabled={busy}
                    label="Start focus mode for 50 minutes"
                    onclick={() => start(50)}
                >
                    50 min
                </Button>
            </div>
        </fieldset>

        <form
            class="mt-4"
            onsubmit={(event) => {
                event.preventDefault();
                startCustom();
            }}
        >
            <label
                for="focus-custom-minutes"
                class="mb-1.5 block text-[13px] font-medium text-[var(--text)]"
            >
                Custom length
            </label>
            <div class="flex items-center gap-2">
                <Input
                    id="focus-custom-minutes"
                    type="number"
                    suffix="min"
                    min={MIN_FOCUS_MINUTES}
                    max={MAX_FOCUS_MINUTES}
                    step={1}
                    bind:value={customMinutes}
                    disabled={busy}
                    describedBy="focus-custom-hint"
                    class="min-w-0 flex-1"
                />
                <Button type="submit" disabled={busy}>Start</Button>
            </div>
            <p id="focus-custom-hint" class="mt-1.5 text-xs text-[var(--text-muted)]">
                Between {MIN_FOCUS_MINUTES} and {MAX_FOCUS_MINUTES} minutes.
            </p>
        </form>
    {/if}

    {#if errorMessage}
        <p class="mt-2 text-xs text-[var(--danger)]" role="alert">{errorMessage}</p>
    {/if}
</PopupSection>

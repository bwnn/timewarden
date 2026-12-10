/**
 * Pure helpers for global focus mode.
 *
 * A focus session blocks every enabled tracked site until `endsAt`. These
 * helpers are free of browser APIs so the background, the popup, the blocked
 * page and the tests can share the same decisions.
 */

import type { FocusState } from './types';

/** Shortest focus session offered, in minutes. */
export const MIN_FOCUS_MINUTES = 15;

/** Longest focus session offered, in minutes. */
export const MAX_FOCUS_MINUTES = 240;

/** Minutes added by the popup's "Extend" button. */
export const FOCUS_EXTEND_MINUTES = 25;

/** Hold (in seconds) required to end a focus session early from the popup. */
export const FOCUS_END_HOLD_SECONDS = 15;

/**
 * Clamp a user-supplied duration to the supported range.
 *
 * Non-finite input falls back to the minimum: the background never trusts the
 * UI, and an unusable duration must not become an endlessly active session.
 */
export function clampFocusMinutes(minutes: number): number {
    if (!Number.isFinite(minutes)) return MIN_FOCUS_MINUTES;
    return Math.max(MIN_FOCUS_MINUTES, Math.min(MAX_FOCUS_MINUTES, Math.floor(minutes)));
}

/** Whether a focus session is still running at `nowMs`. */
export function isFocusActive(
    focus: FocusState | null | undefined,
    nowMs: number,
): focus is FocusState {
    return focus != null && nowMs < focus.endsAt;
}

/**
 * Start or extend a focus session.
 *
 * Starting while active moves `endsAt` to `max(current.endsAt, now + minutes)`
 * — it never shortens the running session. An expired (or missing) session is
 * replaced by a fresh one.
 */
export function extendFocus(
    current: FocusState | null | undefined,
    minutes: number,
    nowMs: number,
): FocusState {
    const clamped = clampFocusMinutes(minutes) * 60_000;

    if (isFocusActive(current, nowMs)) {
        return {
            startedAt: current.startedAt,
            endsAt: Math.max(current.endsAt, nowMs + clamped),
        };
    }

    return { startedAt: nowMs, endsAt: nowMs + clamped };
}

/** Milliseconds left in a focus session (0 when it is not active). */
export function remainingFocusMs(focus: FocusState | null | undefined, nowMs: number): number {
    if (!isFocusActive(focus, nowMs)) return 0;
    return focus.endsAt - nowMs;
}

/**
 * Toolbar badge text for an active focus session: the remaining whole minutes,
 * rounded to the nearest ("25m"), or "<1m" under half a minute. Empty when
 * focus is inactive.
 */
export function focusBadgeText(focus: FocusState | null | undefined, nowMs: number): string {
    // Read `endsAt` through the type guard so an expired session yields no text.
    if (!isFocusActive(focus, nowMs)) return '';
    const minutes = Math.round((focus.endsAt - nowMs) / 60_000);
    if (minutes < 1) return '<1m';
    return `${minutes}m`;
}

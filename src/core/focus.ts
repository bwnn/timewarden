/**
 * Pure helpers for global focus mode.
 *
 * A focus session blocks every enabled rule until `endsAt`. The background
 * owns the session; these helpers are shared by the background, the popup, the
 * blocked page and the tests so they agree on when it is active.
 */

import type { Focus } from './model';

/** Shortest focus session offered, in minutes. */
export const MIN_FOCUS_MINUTES = 15;

/** Longest focus session offered, in minutes. */
export const MAX_FOCUS_MINUTES = 240;

/** Minutes added by the popup's "Extend" button. */
export const FOCUS_EXTEND_MINUTES = 25;

/** Hold (in seconds) required to end a focus session early from the UI. */
export const FOCUS_END_HOLD_SECONDS = 15;

/**
 * Clamp a user-supplied duration to the supported range. Non-finite input
 * falls back to the minimum: an unusable duration must not become an
 * endlessly active session.
 */
export function clampFocusMinutes(minutes: number): number {
    if (!Number.isFinite(minutes)) return MIN_FOCUS_MINUTES;
    return Math.max(MIN_FOCUS_MINUTES, Math.min(MAX_FOCUS_MINUTES, Math.floor(minutes)));
}

/** Whether a focus session is still running at `nowMs`. */
export function isFocusActive(focus: Focus | null | undefined, nowMs: number): focus is Focus {
    return focus != null && nowMs < focus.endsAt;
}

/**
 * Start or extend a session. Starting while active moves `endsAt` to
 * `max(current.endsAt, now + minutes)`; an expired session is replaced.
 */
export function extendFocus(
    current: Focus | null | undefined,
    minutes: number,
    nowMs: number,
): Focus {
    const clamped = clampFocusMinutes(minutes) * 60_000;

    if (isFocusActive(current, nowMs)) {
        return { startedAt: current.startedAt, endsAt: Math.max(current.endsAt, nowMs + clamped) };
    }

    return { startedAt: nowMs, endsAt: nowMs + clamped };
}

/** Milliseconds left in a focus session (0 when it is not active). */
export function remainingFocusMs(focus: Focus | null | undefined, nowMs: number): number {
    if (!isFocusActive(focus, nowMs)) return 0;
    return focus.endsAt - nowMs;
}

/**
 * Toolbar badge text for an active focus session: whole minutes rounded to the
 * nearest ("25m"), or "<1m" under half a minute. Empty when focus is inactive.
 */
export function focusBadgeText(focus: Focus | null | undefined, nowMs: number): string {
    if (!isFocusActive(focus, nowMs)) return '';
    const minutes = Math.round((focus.endsAt - nowMs) / 60_000);
    if (minutes < 1) return '<1m';
    return `${minutes}m`;
}

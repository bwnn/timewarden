/**
 * Pure helpers for the pause-friction controls (popup countdown and cap).
 *
 * Kept free of Svelte/browser APIs so both the popup and the tests can use
 * the same behavior without a DOM.
 */

import { MAX_PAUSES_PER_PERIOD } from './constants';

/**
 * Whether another pause may be started this period.
 * A cap of 0 (or less) means unlimited.
 */
export function canStartPause(pauseCount: number, maxPauses: number): boolean {
    return maxPauses <= 0 || pauseCount < maxPauses;
}

/** Pauses still available this period, or 0 when the cap is unlimited. */
export function pausesLeft(pauseCount: number, maxPauses: number): number {
    if (maxPauses <= 0) return 0;
    return Math.max(0, maxPauses - pauseCount);
}

/** Clamp a user-entered pause cap to the supported range. */
export function clampMaxPauses(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(MAX_PAUSES_PER_PERIOD, Math.floor(value)));
}

/** Text announced while a pause is counting down. */
export function pauseCountdownLabel(remainingSeconds: number): string {
    return `Pausing in ${Math.max(0, Math.ceil(remainingSeconds))}s…`;
}

export interface PauseCountdownTick {
    /** Seconds left after this tick. */
    remaining: number;
    /** True when the countdown reached zero and the pause may fire. */
    done: boolean;
}

/** Advance a countdown by one second. */
export function nextPauseCountdownTick(remainingSeconds: number): PauseCountdownTick {
    const current = Math.max(0, Math.floor(remainingSeconds));
    if (current <= 1) return { remaining: 0, done: true };
    return { remaining: current - 1, done: false };
}

/**
 * Focus Mode — in-memory session state.
 *
 * Kept in its own leaf module so block-manager and timer-engine can ask whether
 * a focus session is running without importing focus-manager (which imports
 * both of them). The persisted copy lives in storage.local
 * `runtimeState.focus` and is restored by `restoreFocusState()`.
 */

import { isFocusActive } from '$lib/focus';
import type { FocusState } from '$lib/types';

let activeFocus: FocusState | null = null;

/** The running focus session, or null. */
export function getActiveFocus(): FocusState | null {
    return activeFocus;
}

/** Replace the in-memory focus session (null clears it). */
export function setActiveFocus(focus: FocusState | null): void {
    activeFocus = focus;
}

/**
 * Whether focus mode currently blocks every enabled tracked site.
 *
 * Callers must re-check this on each decision: an expired session stays in
 * memory until its alarm or the next restore clears it.
 */
export function isFocusBlocking(nowMs: number = Date.now()): boolean {
    return isFocusActive(activeFocus, nowMs);
}

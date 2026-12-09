/**
 * Runtime State — pure decisions for state that is persisted across
 * event-page restarts.
 *
 * Firefox event pages are unloaded when idle, which wipes module-level state.
 * The persisted pause/grace bookkeeping lives in storage.local under the
 * `runtimeState` key (see storage-manager.ts); this module holds the pure
 * decision functions so they can be unit-tested without a browser mock.
 */

import type { PersistedPauseState } from '$lib/types';

/**
 * What to do with a pause that was restored from storage on startup.
 * - `end`: the allowance ran out (or was already zero) while the page was
 *   unloaded — charge exactly `chargeSeconds` and drop the pause.
 * - `resume`: allowance is left — re-arm the in-memory state and its alarm at
 *   `alarmAt`.
 */
export type RestoredPauseResolution =
    | { action: 'end'; chargeSeconds: number }
    | { action: 'resume'; alarmAt: number };

/**
 * Decide how a persisted pause should be restored.
 *
 * The pause can spend at most `allowanceSeconds - previousPausedSeconds` while
 * the background page is asleep; anything beyond that is not charged.
 */
export function resolveRestoredPause(
    state: PersistedPauseState,
    nowMs: number,
): RestoredPauseResolution {
    const remainingAllowance = Math.max(0, state.allowanceSeconds - state.previousPausedSeconds);
    const elapsedSeconds = Math.max(0, (nowMs - state.pausedAt) / 1000);

    if (elapsedSeconds >= remainingAllowance) {
        return { action: 'end', chargeSeconds: remainingAllowance };
    }

    return { action: 'resume', alarmAt: state.pausedAt + remainingAllowance * 1000 };
}

/**
 * Seconds to charge for a pause that ended (allowance exhausted or resumed
 * manually). Never charges more than the remaining allowance.
 */
export function chargeablePauseSeconds(state: PersistedPauseState, nowMs: number): number {
    const remainingAllowance = Math.max(0, state.allowanceSeconds - state.previousPausedSeconds);
    const elapsedSeconds = Math.max(0, (nowMs - state.pausedAt) / 1000);
    return Math.min(elapsedSeconds, remainingAllowance);
}

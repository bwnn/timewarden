/**
 * Runtime State — pure decisions for state that is persisted across
 * event-page restarts.
 *
 * Firefox event pages are unloaded when idle, which wipes module-level state.
 * The persisted pause/grace bookkeeping lives in storage.local under the
 * `runtimeState` key (see storage-manager.ts); this module holds the pure
 * decision functions so they can be unit-tested without a browser mock.
 */

import type { FocusState, PersistedGraceState, PersistedPauseState } from '$lib/types';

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

// ============================================================
// Grace Period Restoration
// ============================================================

/**
 * Whether a grace period that ends now should actually block the domain.
 *
 * A grace period belongs to the period it was started in. If the period has
 * reset while the grace was counting down (limit reached at 23:59:30, grace
 * ends at 00:00:30), the block must not be carried into the fresh period.
 */
export function shouldRedirectForGrace(
    gracePeriodDate: string,
    currentPeriodDate: string,
): boolean {
    return gracePeriodDate === currentPeriodDate;
}

/**
 * Normalize a persisted `runtimeState.grace` record.
 *
 * Entries with no period date cannot be attributed to the period they belong
 * to — legacy bare timestamps and corrupt values are dropped rather than
 * risking a block landing on a fresh period.
 */
export function normalizePersistedGrace(raw: unknown): Map<string, PersistedGraceState> {
    const normalized = new Map<string, PersistedGraceState>();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return normalized;

    for (const [domain, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!isPersistedGraceState(value)) continue;
        normalized.set(domain, { endsAt: value.endsAt, periodDate: value.periodDate });
    }

    return normalized;
}

/** Type guard for the persisted grace shape (`{ endsAt, periodDate }`). */
export function isPersistedGraceState(value: unknown): value is PersistedGraceState {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const candidate = value as Partial<PersistedGraceState>;
    return (
        typeof candidate.endsAt === 'number' &&
        Number.isFinite(candidate.endsAt) &&
        typeof candidate.periodDate === 'string' &&
        candidate.periodDate.length > 0
    );
}

// ============================================================
// Focus Mode Restoration
// ============================================================

/**
 * Normalize the persisted `runtimeState.focus` value.
 *
 * Anything without two finite timestamps forming a real interval is dropped:
 * a malformed session must never block every site indefinitely.
 */
export function normalizeFocusState(raw: unknown): FocusState | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const candidate = raw as Partial<FocusState>;

    if (typeof candidate.startedAt !== 'number' || !Number.isFinite(candidate.startedAt)) {
        return null;
    }
    if (typeof candidate.endsAt !== 'number' || !Number.isFinite(candidate.endsAt)) {
        return null;
    }
    if (candidate.endsAt <= candidate.startedAt) return null;

    return { startedAt: candidate.startedAt, endsAt: candidate.endsAt };
}

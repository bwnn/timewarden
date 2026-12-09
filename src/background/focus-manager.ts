/**
 * Focus Manager — global focus mode.
 *
 * Responsibilities:
 * - Start/extend a focus session: persist it, arm its end alarm, stop every
 *   tracked session (flushing elapsed time) and redirect every open tab of an
 *   enabled site
 * - End a session: clear memory/storage/alarm and reevaluate tracking
 * - Restore a session after an event-page restart, re-arming a lost alarm
 *
 * Reads shared state through focus-state.ts, block-manager (tab redirection)
 * and timer-engine (serialized tracking stop), so neither of those imports
 * back into this module.
 */

import { FOCUS_END_ALARM } from '$lib/alarm-names';
import { extendFocus, isFocusActive } from '$lib/focus';
import type { FocusState, FocusStateResponse } from '$lib/types';
import { redirectDomainTabs } from './block-manager';
import { getActiveFocus, setActiveFocus } from './focus-state';
import { normalizeFocusState } from './runtime-state';
import { getDomainConfigs, getRuntimeState, setPersistedFocusState } from './storage-manager';
import { activeTracking } from './tab-tracker';
import { scheduleReevaluation, stopTracking, updateBadge } from './timer-engine';

/**
 * Start a focus session, or extend the running one.
 *
 * Extending never shortens the session (see `extendFocus`). Everything is
 * persisted before tabs are touched, so a crash halfway through can never
 * leave tabs blocked by a session storage does not know about.
 *
 * Must run inside the timer engine's serialized queue (index.ts dispatches it
 * through `runSerialized`).
 */
export async function startFocus(minutes: number): Promise<FocusState> {
    const now = Date.now();
    const focus = extendFocus(getActiveFocus(), minutes, now);

    setActiveFocus(focus);
    await setPersistedFocusState(focus);
    browser.alarms.create(FOCUS_END_ALARM, { when: focus.endsAt });

    // Stop every tracked rule (we are inside the serialized queue) so each
    // session's elapsed time is flushed exactly once before the redirect.
    for (const domain of [...activeTracking.keys()]) {
        await stopTracking(domain);
    }

    // Redirect every open tab matching any enabled rule.
    const configs = await getDomainConfigs();
    for (const config of configs) {
        if (!config.enabled) continue;
        await redirectDomainTabs(config.domain);
    }

    await updateBadge();

    console.log(
        `[TimeWarden] Focus mode until ${new Date(focus.endsAt).toLocaleString()} (${Math.round(
            (focus.endsAt - now) / 60_000,
        )}m)`,
    );

    return focus;
}

/**
 * End the focus session: clear memory, storage and the alarm, then let normal
 * reevaluation resume tracking where appropriate.
 *
 * Must run inside the timer engine's serialized queue.
 */
export async function endFocus(): Promise<void> {
    const hadFocus = getActiveFocus() !== null;

    setActiveFocus(null);
    await setPersistedFocusState(null);
    await browser.alarms.clear(FOCUS_END_ALARM);

    scheduleReevaluation();
    await updateBadge();

    if (hadFocus) {
        console.log('[TimeWarden] Focus mode ended');
    }
}

/**
 * Restore a focus session from storage.local after an event-page restart.
 *
 * MUST run before tab recovery/reevaluation, next to the pause and grace
 * restores: a still-active session keeps every site out of tracking, an
 * expired one is cleared so its alarm can never linger, and a missing end
 * alarm (lost with the unloaded page) is re-armed at the stored end time.
 */
export async function restoreFocusState(nowMs: number = Date.now()): Promise<void> {
    const runtime = await getRuntimeState();
    if (runtime.focus == null) return;

    const focus = normalizeFocusState(runtime.focus);
    if (!focus || !isFocusActive(focus, nowMs)) {
        setActiveFocus(null);
        await setPersistedFocusState(null);
        console.log('[TimeWarden] Cleared restored focus state that was invalid or expired');
        return;
    }

    setActiveFocus(focus);

    const existing = await browser.alarms.get(FOCUS_END_ALARM);
    if (!existing || existing.scheduledTime !== focus.endsAt) {
        browser.alarms.create(FOCUS_END_ALARM, { when: focus.endsAt });
    }

    console.log(
        `[TimeWarden] Restored focus mode until ${new Date(focus.endsAt).toLocaleString()}`,
    );
}

/** Response shape for the focus messages. */
export function getFocusStateResponse(nowMs: number = Date.now()): FocusStateResponse {
    const focus = getActiveFocus();
    if (!isFocusActive(focus, nowMs)) {
        return { active: false, endsAt: null };
    }
    return { active: true, endsAt: new Date(focus.endsAt).toISOString() };
}

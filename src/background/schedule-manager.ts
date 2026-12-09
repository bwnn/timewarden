/**
 * Schedule Manager — blocked-hours windows.
 *
 * Responsibilities:
 * - Keep one `schedule-{rule}` alarm per site, set to the next window boundary
 * - On a boundary, redirect tabs when a window started and trigger a
 *   reevaluation when one ended
 * - Rebuild/clear alarms when configs change or sites are removed
 *
 * Reads shared state through block-manager (tab redirection) and timer-engine
 * (flushing the active session first), so no module here imports back into
 * this one.
 */

import { domainForScheduleAlarm, isScheduleAlarm, scheduleAlarmName } from '$lib/alarm-names';
import { isInBlockWindow, nextScheduleBoundary } from '$lib/schedule';
import { redirectDomainTabs } from './block-manager';
import { getDomainConfig, getDomainConfigs } from './storage-manager';
import { scheduleReevaluation, stopTracking } from './timer-engine';

/**
 * Point a site's schedule alarm at its next window boundary, or clear it when
 * the site is disabled, removed or has no windows.
 */
export async function rescheduleScheduleAlarm(rule: string): Promise<void> {
    const alarmName = scheduleAlarmName(rule);
    const config = await getDomainConfig(rule);
    const schedules = config?.enabled ? (config.blockSchedules ?? []) : [];

    const next = schedules.length > 0 ? nextScheduleBoundary(schedules, new Date()) : null;
    if (!next) {
        await browser.alarms.clear(alarmName);
        return;
    }

    browser.alarms.create(alarmName, { when: next.getTime() });
}

/**
 * Rebuild every schedule alarm and clear the ones whose site no longer exists,
 * is disabled, or has no windows. Called on startup, config changes, backup
 * import and resets.
 */
export async function rescheduleAllScheduleAlarms(): Promise<void> {
    const configs = await getDomainConfigs();
    const enabled = new Set(configs.filter((config) => config.enabled).map((c) => c.domain));

    const alarms = await browser.alarms.getAll();
    for (const alarm of alarms) {
        if (!isScheduleAlarm(alarm.name)) continue;
        const rule = domainForScheduleAlarm(alarm.name);
        if (!rule || !enabled.has(rule)) {
            await browser.alarms.clear(alarm.name);
        }
    }

    for (const config of configs) {
        if (!config.enabled) continue;
        await rescheduleScheduleAlarm(config.domain);
    }
}

/**
 * Handle a blocked-hours boundary alarm.
 *
 * Entering a window follows the limit-block flow minus grace: stop tracking
 * first (which flushes the session's elapsed time), then redirect every tab
 * matching the rule. Leaving a window just triggers the normal reevaluation.
 * Either way the next boundary is scheduled afterwards.
 *
 * Must run inside the timer engine's serialized queue (index.ts dispatches it
 * through `runSerialized`).
 */
export async function handleScheduleAlarm(
    alarmName: string,
    now: Date = new Date(),
): Promise<void> {
    const rule = domainForScheduleAlarm(alarmName);
    if (!rule) return;

    const config = await getDomainConfig(rule);
    if (!config?.enabled || (config.blockSchedules ?? []).length === 0) {
        await browser.alarms.clear(alarmName);
        return;
    }

    const state = isInBlockWindow(config.blockSchedules ?? [], now);
    if (state.active) {
        await stopTracking(rule);
        await redirectDomainTabs(rule);
        console.log(
            `[TimeWarden] Scheduled block started for ${rule} (until ${state.endsAt.toLocaleString()})`,
        );
    } else {
        console.log(`[TimeWarden] Scheduled block ended for ${rule}`);
        scheduleReevaluation();
    }

    await rescheduleScheduleAlarm(rule);
}

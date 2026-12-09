/**
 * Alarm name helpers.
 *
 * Alarm names embed a site rule pattern, which may contain `/` and `*`. Every
 * parser reads a fixed-format prefix and, for notification alarms, splits on
 * the FIRST `::` separator only. The pattern is the suffix, so a slash or
 * asterisk can never be mistaken for a delimiter.
 */

import { ALARM_PREFIX, ALARM_RULE_SEPARATOR } from './constants';

/** Build a notification rule alarm name: `notify-rule-{ruleId}::{domain}`. */
export function notifyRuleAlarmName(ruleId: string, domain: string): string {
    return `${ALARM_PREFIX.NOTIFY_RULE}${ruleId}${ALARM_RULE_SEPARATOR}${domain}`;
}

/**
 * Parse a notification rule alarm name into its rule ID and site pattern.
 * Returns null for unrelated or malformed names.
 */
export function parseNotifyRuleAlarmName(
    alarmName: string,
): { ruleId: string; domain: string } | null {
    if (!alarmName.startsWith(ALARM_PREFIX.NOTIFY_RULE)) return null;

    const suffix = alarmName.slice(ALARM_PREFIX.NOTIFY_RULE.length);
    const separatorIndex = suffix.indexOf(ALARM_RULE_SEPARATOR);
    if (separatorIndex < 0) return null;

    const ruleId = suffix.slice(0, separatorIndex);
    const domain = suffix.slice(separatorIndex + ALARM_RULE_SEPARATOR.length);
    if (!ruleId || !domain) return null;

    return { ruleId, domain };
}

/** Build a blocked-hours boundary alarm name: `schedule-{domain}`. */
export function scheduleAlarmName(domain: string): string {
    return `${ALARM_PREFIX.SCHEDULE}${domain}`;
}

/** Whether an alarm is a blocked-hours boundary alarm. */
export function isScheduleAlarm(alarmName: string): boolean {
    return alarmName.startsWith(ALARM_PREFIX.SCHEDULE);
}

/** Parse a blocked-hours alarm name into its site pattern, or null. */
export function domainForScheduleAlarm(alarmName: string): string | null {
    if (!isScheduleAlarm(alarmName)) return null;
    return alarmName.slice(ALARM_PREFIX.SCHEDULE.length) || null;
}

/** Alarm name for the end of a global focus session. */
export const FOCUS_END_ALARM = 'focus-end';

/** Whether an alarm is the focus-end alarm. */
export function isFocusEndAlarm(alarmName: string): boolean {
    return alarmName === FOCUS_END_ALARM;
}

/**
 * Site pattern encoded in an alarm name, for alarm types that must not outlive
 * their domain. Returns null for unrelated alarms (badge refresh, pause, grace).
 */
export function domainForAlarm(alarmName: string): string | null {
    if (alarmName.startsWith(ALARM_PREFIX.RESET)) {
        return alarmName.slice(ALARM_PREFIX.RESET.length);
    }
    if (alarmName.startsWith(ALARM_PREFIX.LIMIT_REACHED)) {
        return alarmName.slice(ALARM_PREFIX.LIMIT_REACHED.length);
    }
    if (alarmName.startsWith(ALARM_PREFIX.NOTIFY_RULE)) {
        return parseNotifyRuleAlarmName(alarmName)?.domain ?? null;
    }
    if (isScheduleAlarm(alarmName)) {
        return domainForScheduleAlarm(alarmName);
    }
    return null;
}

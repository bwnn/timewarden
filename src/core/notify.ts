/**
 * Threshold notifications.
 *
 * Two independent lists (daily and weekly) live in settings, each rule may
 * override either list, and every threshold fires at most once per day / week.
 * Fired keys are stored on the day's `RuleDay.notified` and are built from the
 * threshold's kind and value: "daily:percentUsed:80".
 */

import type { Evaluation, RuleStatus } from './evaluate';
import { formatDuration } from './format';
import type { Config, Day, Rule, Settings, Threshold } from './model';

const TITLE = 'TimeWarden';

export interface DueNotification {
    ruleId: string;
    keys: string[];
    title: string;
    message: string;
}

/** The fired-notification key for one threshold in one period. */
export function thresholdKey(period: 'daily' | 'weekly', threshold: Threshold): string {
    return `${period}:${threshold.kind}:${threshold.value}`;
}

/** Enabled thresholds for one list; a per-rule list overrides the defaults. */
export function thresholdsFor(
    rule: Rule,
    settings: Settings,
): { daily: Threshold[]; weekly: Threshold[] } {
    const daily = rule.notifications.daily ?? settings.notifications.daily;
    const weekly = rule.notifications.weekly ?? settings.notifications.weekly;
    return {
        daily: daily.filter((threshold) => threshold.enabled),
        weekly: weekly.filter((threshold) => threshold.enabled),
    };
}

function firesDaily(threshold: Threshold, status: RuleStatus): boolean {
    if (threshold.kind === 'percentUsed') {
        return status.usedTodaySeconds >= (status.todayBudgetSeconds * threshold.value) / 100;
    }
    return status.remainingTodaySeconds <= threshold.value;
}

function firesWeekly(threshold: Threshold, status: RuleStatus): boolean {
    if (status.weeklyLimitSeconds === null) return false;
    if (threshold.kind === 'percentUsed') {
        return status.usedWeekSeconds >= (status.weeklyLimitSeconds * threshold.value) / 100;
    }
    return (status.remainingWeekSeconds ?? 0) <= threshold.value;
}

/**
 * Keys already fired for a rule: daily keys from today, weekly keys from any
 * day of the current week.
 */
function firedKeysFor(
    ruleId: string,
    days: readonly Day[],
    ev: Pick<Evaluation, 'today' | 'weekDates'>,
): Set<string> {
    const keys = new Set<string>();
    const week = new Set(ev.weekDates);
    for (const day of days) {
        if (!week.has(day.date)) continue;
        const ruleDay = day.rules.find((candidate) => candidate.ruleId === ruleId);
        if (!ruleDay) continue;
        for (const key of ruleDay.notified) {
            if (day.date !== ev.today && key.startsWith('daily:')) continue;
            keys.add(key);
        }
    }
    return keys;
}

function dailyMessage(rule: Rule, status: RuleStatus): string {
    const base = `${rule.name}: ${formatDuration(status.remainingTodaySeconds, 'long')} left today`;
    return status.cappedByWeekly ? `${base} — this week's allowance runs out first` : base;
}

function weeklyMessage(rule: Rule, status: RuleStatus): string {
    const remaining = formatDuration(status.remainingWeekSeconds ?? 0, 'long');
    return `${rule.name}: ${remaining} left this week`;
}

function combinedMessage(rule: Rule, status: RuleStatus): string {
    const daily = `${formatDuration(status.remainingTodaySeconds, 'long')} left today`;
    const suffix = status.cappedByWeekly ? " — this week's allowance runs out first" : '';
    const weekly = `${formatDuration(status.remainingWeekSeconds ?? 0, 'long')} left this week`;
    return `${rule.name}: ${daily}${suffix} · ${weekly}`;
}

/**
 * Notifications due right now: one per rule, combining daily and weekly
 * thresholds that fire together. Only rules being tracked and not blocked.
 */
export function dueNotifications(
    config: Config,
    days: readonly Day[],
    ev: Evaluation,
): DueNotification[] {
    if (!config.settings.notifications.enabled) return [];

    const due: DueNotification[] = [];
    for (const rule of config.rules) {
        if (!rule.enabled) continue;
        const status = ev.rules[rule.id];
        if (!status) continue;
        if (status.tracking === null || status.block !== null) continue;

        const fired = firedKeysFor(rule.id, days, ev);
        const thresholds = thresholdsFor(rule, config.settings);
        const keys: string[] = [];
        let dailyDue = false;
        let weeklyDue = false;

        for (const threshold of thresholds.daily) {
            const key = thresholdKey('daily', threshold);
            if (fired.has(key) || !firesDaily(threshold, status)) continue;
            keys.push(key);
            dailyDue = true;
        }
        for (const threshold of thresholds.weekly) {
            const key = thresholdKey('weekly', threshold);
            if (fired.has(key) || !firesWeekly(threshold, status)) continue;
            keys.push(key);
            weeklyDue = true;
        }

        if (!dailyDue && !weeklyDue) continue;

        let message: string;
        if (dailyDue && weeklyDue) message = combinedMessage(rule, status);
        else if (dailyDue) message = dailyMessage(rule, status);
        else message = weeklyMessage(rule, status);

        due.push({ ruleId: rule.id, keys, title: TITLE, message });
    }

    return due;
}

/**
 * The next future moment an unfired threshold could fire for this rule, or
 * null when none can. Crossing times already at or before `now` are due now
 * and belong to `dueNotifications`, not here.
 */
export function nextThresholdAt(
    rule: Rule,
    settings: Settings,
    status: RuleStatus,
    firedKeys: ReadonlySet<string>,
    now: number,
): number | null {
    const thresholds = thresholdsFor(rule, settings);
    let next: number | null = null;
    const consider = (at: number): void => {
        if (at > now && (next === null || at < next)) next = at;
    };

    for (const threshold of thresholds.daily) {
        if (firedKeys.has(thresholdKey('daily', threshold))) continue;
        if (threshold.kind === 'percentUsed') {
            const target = (status.todayBudgetSeconds * threshold.value) / 100;
            const delta = target - status.usedTodaySeconds;
            if (delta > 0) consider(now + delta * 1_000);
        } else {
            const delta = status.remainingTodaySeconds - threshold.value;
            if (delta > 0) consider(now + delta * 1_000);
        }
    }

    if (status.weeklyLimitSeconds !== null) {
        const limit = status.weeklyLimitSeconds;
        for (const threshold of thresholds.weekly) {
            if (firedKeys.has(thresholdKey('weekly', threshold))) continue;
            if (threshold.kind === 'percentUsed') {
                const target = (limit * threshold.value) / 100;
                const delta = target - status.usedWeekSeconds;
                if (delta > 0) consider(now + delta * 1_000);
            } else {
                const delta = (status.remainingWeekSeconds ?? 0) - threshold.value;
                if (delta > 0) consider(now + delta * 1_000);
            }
        }
    }

    return next;
}

/** Text for the "grace starting" notification. */
export function graceMessage(rule: Rule, graceSeconds: number): { title: string; message: string } {
    return {
        title: TITLE,
        message: `${rule.name}: time's up — blocking in ${graceSeconds} s`,
    };
}

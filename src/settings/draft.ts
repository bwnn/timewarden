/**
 * Settings-page view helpers: editable rule drafts, human summaries and
 * field-error lookup.
 *
 * Free of Svelte and browser APIs so the page logic can be unit-tested in
 * Node. The page edits a `Config` draft and saves it whole; these helpers
 * convert one rule to and from the editor's draft shape and translate the
 * `FieldError.path` values from `$core/validate` into per-field messages.
 */

import { formatDuration } from '$core/format';
import type { BlockedHours, Day, Rule, Settings, Threshold, Weekday } from '$core/model';
import { ruleSeconds } from '$core/sessions';
import type { FieldError } from '$core/validate';

/** The weekly limit a rule gets when the user switches the weekly toggle on. */
export const DEFAULT_WEEKLY_LIMIT_SECONDS = 7 * 3_600;

export const WEEKDAY_NAMES = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
] as const;

const SHORT_WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const ALL_WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

export type NotificationMode = 'default' | 'custom';

/**
 * One rule as the editor edits it. Weekly limits and per-rule notification
 * overrides are optional in the model, so the editor keeps the toggle state
 * and the last custom list separately: switching back to "Use defaults" does
 * not throw the custom thresholds away.
 */
export interface RuleDraft {
    rule: Rule;
    weeklyEnabled: boolean;
    weeklySeconds: number;
    dailyMode: NotificationMode;
    weeklyMode: NotificationMode;
    dailyCustom: Threshold[];
    weeklyCustom: Threshold[];
}

function cloneThresholds(list: readonly Threshold[]): Threshold[] {
    return list.map((threshold) => ({ ...threshold }));
}

/** Start editing a rule; `defaults` seeds the custom lists on first switch. */
export function draftFromRule(rule: Rule, defaults: Settings['notifications']): RuleDraft {
    const daily = rule.notifications.daily;
    const weekly = rule.notifications.weekly;
    return {
        rule: structuredClone(rule),
        weeklyEnabled: rule.weeklyLimitSeconds !== null,
        weeklySeconds: rule.weeklyLimitSeconds ?? DEFAULT_WEEKLY_LIMIT_SECONDS,
        dailyMode: daily === undefined ? 'default' : 'custom',
        weeklyMode: weekly === undefined ? 'default' : 'custom',
        dailyCustom: cloneThresholds(daily ?? defaults.daily),
        weeklyCustom: cloneThresholds(weekly ?? defaults.weekly),
    };
}

/**
 * The rule a draft describes. Turning the weekly toggle off drops the limit
 * (and its weekly notification override, which has nothing to apply to).
 */
export function ruleFromDraft(draft: RuleDraft): Rule {
    const notifications: Rule['notifications'] = {};
    if (draft.dailyMode === 'custom') notifications.daily = cloneThresholds(draft.dailyCustom);
    if (draft.weeklyEnabled && draft.weeklyMode === 'custom') {
        notifications.weekly = cloneThresholds(draft.weeklyCustom);
    }

    return structuredClone({
        ...draft.rule,
        weeklyLimitSeconds: draft.weeklyEnabled ? draft.weeklySeconds : null,
        notifications,
    });
}

/** Exact field error, or undefined. */
export function errorAt(errors: readonly FieldError[], path: string): string | undefined {
    return errors.find((error) => error.path === path)?.message;
}

/** First error at `path` or anywhere below it (for list-level messages). */
export function firstErrorUnder(errors: readonly FieldError[], path: string): string | undefined {
    return errors.find((error) => error.path === path || error.path.startsWith(`${path}.`))
        ?.message;
}

/** One message per list row, for `rowErrors` on the list editors. */
export function errorsByRow(
    errors: readonly FieldError[],
    prefix: string,
    count: number,
): (string | undefined)[] {
    return Array.from({ length: count }, (_, index) =>
        firstErrorUnder(errors, `${prefix}.${index}`),
    );
}

/** "Every day", "Mon–Fri", "Sun, Sat". */
export function weekdaysLabel(days: readonly Weekday[]): string {
    const present = ALL_WEEKDAYS.filter((day) => days.includes(day));
    if (present.length === 0) return 'No days';
    if (present.length === ALL_WEEKDAYS.length) return 'Every day';

    const runs: Weekday[][] = [];
    for (const day of present) {
        const run = runs[runs.length - 1];
        const previous = run?.[run.length - 1];
        if (run && previous !== undefined && day === previous + 1) {
            run.push(day);
        } else {
            runs.push([day]);
        }
    }

    return runs
        .map((run) => {
            const first = run[0] as Weekday;
            const last = run[run.length - 1] as Weekday;
            if (run.length >= 3) {
                return `${SHORT_WEEKDAY_NAMES[first]}–${SHORT_WEEKDAY_NAMES[last]}`;
            }
            return run.map((day) => SHORT_WEEKDAY_NAMES[day]).join(', ');
        })
        .join(', ');
}

/** "Mon–Fri 09:00–17:00 (next day)". */
export function blockedHoursWindowLabel(window: BlockedHours): string {
    const crossesMidnight = window.end <= window.start;
    const hours = `${window.start}–${window.end}`;
    return `${weekdaysLabel(window.days)} ${hours}${crossesMidnight ? ' (next day)' : ''}`;
}

/** Every window, or "No blocked hours". */
export function blockedHoursLabel(windows: readonly BlockedHours[]): string {
    if (windows.length === 0) return 'No blocked hours';
    return windows.map(blockedHoursWindowLabel).join(' · ');
}

/** "Daily 1h · Weekly 10h". */
export function limitSummary(rule: Rule): string {
    const daily = `Daily ${formatDuration(rule.dailyLimitSeconds, 'short')}`;
    if (rule.weeklyLimitSeconds === null) return daily;
    return `${daily} · Weekly ${formatDuration(rule.weeklyLimitSeconds, 'short')}`;
}

/**
 * Today's used seconds for a rule. The evaluation only contains enabled
 * rules, so a disabled rule falls back to the stored day entry (its history
 * still matters for the friction check).
 */
export function usedTodaySeconds(
    days: readonly Day[],
    evaluation: { today: string; rules: Record<string, { usedTodaySeconds: number }> },
    ruleId: string,
): number {
    const status = evaluation.rules[ruleId];
    if (status) return status.usedTodaySeconds;
    return ruleSeconds(
        days.find((day) => day.date === evaluation.today),
        ruleId,
    );
}

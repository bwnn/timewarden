/**
 * Defaults and limits, in one place so the UI and the validation agree.
 */

import type { Config, Rule, Settings, Threshold, ThresholdKind, Weekday } from './model';

// Patterns and names
export const MAX_PATTERNS = 20;
export const MAX_NAME_LENGTH = 40;
export const MAX_SCHEDULES = 10;
export const MAX_THRESHOLDS = 20;

// Budgets (seconds)
export const MIN_DAILY_LIMIT_SECONDS = 60;
export const MAX_DAILY_LIMIT_SECONDS = 86_400;
export const MIN_WEEKLY_LIMIT_SECONDS = 60;
export const MAX_WEEKLY_LIMIT_SECONDS = 604_800;
export const DEFAULT_DAILY_LIMIT_SECONDS = 3_600;

// Thresholds
export const MIN_PERCENT = 1;
export const MAX_PERCENT = 99;
export const MIN_TIME_LEFT_SECONDS = 60;
export const MAX_TIME_LEFT_SECONDS = 86_400;

// Grace and exemption
export const DEFAULT_GRACE_SECONDS = 60;
export const MAX_GRACE_SECONDS = 3_600;
export const DEFAULT_EXEMPTION_ALLOWANCE_SECONDS = 900;
export const MAX_EXEMPTION_ALLOWANCE_SECONDS = 7_200;
export const DEFAULT_EXEMPTION_DELAY_SECONDS = 10;
export const MAX_EXEMPTION_DELAY_SECONDS = 60;

// Storage
export const MAX_DAY_KEYS = 35;

export const DEFAULT_RESET_TIME = '00:00';
export const DEFAULT_WEEK_START_DAY: Weekday = 1;

/**
 * Two default thresholds: warn with ten minutes left today, and thirty minutes
 * left this week (weekly thresholds only apply to rules with a weekly limit).
 */
const DEFAULT_DAILY_THRESHOLDS: Threshold[] = [
    { id: 'default-daily-10m', enabled: true, kind: 'timeLeft', value: 600 },
];
const DEFAULT_WEEKLY_THRESHOLDS: Threshold[] = [
    { id: 'default-weekly-30m', enabled: true, kind: 'timeLeft', value: 1_800 },
];

export const DEFAULT_SETTINGS: Settings = {
    resetTime: DEFAULT_RESET_TIME,
    weekStartDay: DEFAULT_WEEK_START_DAY,
    graceSeconds: DEFAULT_GRACE_SECONDS,
    exemption: {
        allowanceSeconds: DEFAULT_EXEMPTION_ALLOWANCE_SECONDS,
        delaySeconds: DEFAULT_EXEMPTION_DELAY_SECONDS,
    },
    notifications: {
        enabled: true,
        daily: DEFAULT_DAILY_THRESHOLDS,
        weekly: DEFAULT_WEEKLY_THRESHOLDS,
    },
    theme: 'system',
};

export const DEFAULT_CONFIG: Config = {
    rules: [],
    settings: DEFAULT_SETTINGS,
};

/** A fresh threshold with a generated id. */
export function newThreshold(kind: ThresholdKind = 'timeLeft', value = 600): Threshold {
    return { id: crypto.randomUUID(), enabled: true, kind, value };
}

/**
 * A blank rule for the settings editor. `now` is a parameter so the core stays
 * free of `Date.now()`.
 */
export function newRule(now: number, overrides: Partial<Rule> = {}): Rule {
    return {
        id: crypto.randomUUID(),
        name: 'New rule',
        patterns: ['example.com'],
        enabled: true,
        dailyLimitSeconds: DEFAULT_DAILY_LIMIT_SECONDS,
        weeklyLimitSeconds: null,
        schedules: [],
        notifications: {},
        createdAt: new Date(now).toISOString(),
        ...overrides,
    };
}

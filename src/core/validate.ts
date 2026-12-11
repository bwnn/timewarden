/**
 * Hand-written validation, used before settings writes a config, before a
 * backup import, and when the background sees a config change. Nothing is
 * clamped silently: an out-of-range value is an error the UI can show.
 */

import {
    MAX_DAILY_LIMIT_SECONDS,
    MAX_EXEMPTION_ALLOWANCE_SECONDS,
    MAX_EXEMPTION_DELAY_SECONDS,
    MAX_GRACE_SECONDS,
    MAX_NAME_LENGTH,
    MAX_PATTERNS,
    MAX_PERCENT,
    MAX_SCHEDULES,
    MAX_THRESHOLDS,
    MAX_TIME_LEFT_SECONDS,
    MAX_WEEKLY_LIMIT_SECONDS,
    MIN_DAILY_LIMIT_SECONDS,
    MIN_PERCENT,
    MIN_TIME_LEFT_SECONDS,
    MIN_WEEKLY_LIMIT_SECONDS,
} from './defaults';
import type {
    BlockSchedule,
    Config,
    Rule,
    RuleNotifications,
    Settings,
    Threshold,
    ThresholdKind,
    Weekday,
} from './model';
import { isValidTimeOfDay, parseIsoDate } from './periods';
import { isValidRulePattern, normalizeRuleInput } from './rules';

export interface FieldError {
    path: string;
    message: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] };

function invalid<T>(errors: FieldError[]): Result<T> {
    return { ok: false, errors };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pathOf(base: string, key: string | number): string {
    return base ? `${base}.${key}` : String(key);
}

function collect(errors: FieldError[], path: string, message: string): void {
    errors.push({ path, message });
}

function readString(value: unknown, path: string, errors: FieldError[]): string {
    if (typeof value !== 'string') {
        collect(errors, path, 'Must be text.');
        return '';
    }
    return value;
}

function readBoolean(value: unknown, path: string, errors: FieldError[]): boolean {
    if (typeof value !== 'boolean') {
        collect(errors, path, 'Must be true or false.');
        return false;
    }
    return value;
}

function readInteger(
    value: unknown,
    path: string,
    min: number,
    max: number,
    errors: FieldError[],
): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        collect(errors, path, `Must be a whole number from ${min} to ${max}.`);
        return min;
    }
    return value;
}

function readWeekday(value: unknown, path: string, errors: FieldError[]): Weekday {
    return readInteger(value, path, 0, 6, errors) as Weekday;
}

const THRESHOLD_KINDS = new Set<ThresholdKind>(['percentUsed', 'timeLeft']);

function validateThreshold(value: unknown, path: string, errors: FieldError[]): Threshold {
    if (!isRecord(value)) {
        collect(errors, path, 'Threshold must be an object.');
        return { id: '', enabled: false, kind: 'timeLeft', value: MIN_TIME_LEFT_SECONDS };
    }

    const id = readString(value.id, pathOf(path, 'id'), errors);
    if (!id.trim()) collect(errors, pathOf(path, 'id'), 'Threshold id is required.');

    const enabled = readBoolean(value.enabled, pathOf(path, 'enabled'), errors);

    const kindValue = value.kind;
    if (typeof kindValue !== 'string' || !THRESHOLD_KINDS.has(kindValue as ThresholdKind)) {
        collect(errors, pathOf(path, 'kind'), "Kind must be 'percentUsed' or 'timeLeft'.");
    }
    const kind =
        typeof kindValue === 'string' && THRESHOLD_KINDS.has(kindValue as ThresholdKind)
            ? (kindValue as ThresholdKind)
            : 'timeLeft';

    const thresholdValue =
        kind === 'percentUsed'
            ? readInteger(value.value, pathOf(path, 'value'), MIN_PERCENT, MAX_PERCENT, errors)
            : readInteger(
                  value.value,
                  pathOf(path, 'value'),
                  MIN_TIME_LEFT_SECONDS,
                  MAX_TIME_LEFT_SECONDS,
                  errors,
              );

    return { id, enabled, kind, value: thresholdValue };
}

function validateThresholdList(
    value: unknown,
    path: string,
    errors: FieldError[],
): Threshold[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value)) {
        collect(errors, path, 'Must be a list of thresholds.');
        return undefined;
    }
    if (value.length > MAX_THRESHOLDS) {
        collect(errors, path, `At most ${MAX_THRESHOLDS} thresholds are allowed.`);
    }
    const items: unknown[] = value;
    return items.map((item, index) => validateThreshold(item, pathOf(path, index), errors));
}

function validateRuleNotifications(
    value: unknown,
    path: string,
    errors: FieldError[],
): RuleNotifications {
    if (!isRecord(value)) {
        collect(errors, path, 'Notifications must be an object.');
        return {};
    }
    const notifications: RuleNotifications = {};
    const daily = validateThresholdList(value.daily, pathOf(path, 'daily'), errors);
    const weekly = validateThresholdList(value.weekly, pathOf(path, 'weekly'), errors);
    if (daily !== undefined) notifications.daily = daily;
    if (weekly !== undefined) notifications.weekly = weekly;
    return notifications;
}

function validateSchedule(value: unknown, path: string, errors: FieldError[]): BlockSchedule {
    if (!isRecord(value)) {
        collect(errors, path, 'Schedule must be an object.');
        return { id: '', days: [], start: '', end: '' };
    }

    const id = readString(value.id, pathOf(path, 'id'), errors);
    if (!id.trim()) collect(errors, pathOf(path, 'id'), 'Schedule id is required.');

    const days: Weekday[] = [];
    if (!Array.isArray(value.days) || value.days.length === 0) {
        collect(errors, pathOf(path, 'days'), 'Pick at least one day.');
    } else if (value.days.length > 7) {
        collect(errors, pathOf(path, 'days'), 'At most seven days are allowed.');
    } else {
        const seen = new Set<number>();
        for (const [index, day] of value.days.entries()) {
            const weekday = readWeekday(day, pathOf(pathOf(path, 'days'), index), errors);
            if (seen.has(weekday)) {
                collect(errors, pathOf(pathOf(path, 'days'), index), 'Day is listed twice.');
            }
            seen.add(weekday);
            days.push(weekday);
        }
    }

    const start = readString(value.start, pathOf(path, 'start'), errors);
    const end = readString(value.end, pathOf(path, 'end'), errors);
    if (!isValidTimeOfDay(start)) collect(errors, pathOf(path, 'start'), 'Use HH:MM.');
    if (!isValidTimeOfDay(end)) collect(errors, pathOf(path, 'end'), 'Use HH:MM.');
    if (start === end && isValidTimeOfDay(start)) {
        collect(errors, pathOf(path, 'end'), 'Start and end must differ.');
    }

    return { id, days, start, end };
}

function validateSchedules(value: unknown, path: string, errors: FieldError[]): BlockSchedule[] {
    if (!Array.isArray(value)) {
        collect(errors, path, 'Must be a list of schedules.');
        return [];
    }
    if (value.length > MAX_SCHEDULES) {
        collect(errors, path, `At most ${MAX_SCHEDULES} schedules are allowed.`);
    }
    const items: unknown[] = value;
    return items.map((item, index) => validateSchedule(item, pathOf(path, index), errors));
}

function validatePatterns(
    value: unknown,
    id: string,
    otherRules: readonly Rule[],
    path: string,
    errors: FieldError[],
): string[] {
    if (!Array.isArray(value) || value.length === 0) {
        collect(errors, path, 'Add at least one pattern.');
        return [];
    }
    if (value.length > MAX_PATTERNS) {
        collect(errors, path, `At most ${MAX_PATTERNS} patterns are allowed.`);
    }

    const owners = new Map<string, string>();
    for (const other of otherRules) {
        for (const pattern of other.patterns) owners.set(pattern, other.id);
    }

    const startedWith = errors.length;
    const patterns: string[] = [];
    const items: unknown[] = value;
    for (const [index, raw] of items.entries()) {
        const itemPath = pathOf(path, index);
        if (typeof raw !== 'string') {
            collect(errors, itemPath, 'Pattern must be text.');
            continue;
        }
        const normalized = normalizeRuleInput(raw);
        if (!normalized || !isValidRulePattern(normalized)) {
            collect(errors, itemPath, 'This is not a valid site pattern.');
            continue;
        }
        if (patterns.includes(normalized)) continue;
        const owner = owners.get(normalized);
        if (owner !== undefined && owner !== id) {
            collect(errors, itemPath, 'This pattern already belongs to another rule.');
            continue;
        }
        patterns.push(normalized);
    }

    if (value.length > 0 && patterns.length === 0 && errors.length === startedWith) {
        collect(errors, path, 'Add at least one pattern.');
    }
    return patterns;
}

/** Validate and normalize one rule. Cross-rule pattern uniqueness ignores `id`. */
export function validateRule(input: unknown, otherRules: readonly Rule[]): Result<Rule> {
    if (!isRecord(input)) {
        return invalid([{ path: '', message: 'Rule must be an object.' }]);
    }

    const errors: FieldError[] = [];
    const id = readString(input.id, 'id', errors);
    if (!id.trim()) collect(errors, 'id', 'Rule id is required.');

    const name = readString(input.name, 'name', errors).trim();
    if (!name) collect(errors, 'name', 'Name is required.');
    else if (name.length > MAX_NAME_LENGTH) {
        collect(errors, 'name', `Name must be at most ${MAX_NAME_LENGTH} characters.`);
    }

    const patterns = validatePatterns(input.patterns, id, otherRules, 'patterns', errors);
    const enabled = readBoolean(input.enabled, 'enabled', errors);
    const dailyLimitSeconds = readInteger(
        input.dailyLimitSeconds,
        'dailyLimitSeconds',
        MIN_DAILY_LIMIT_SECONDS,
        MAX_DAILY_LIMIT_SECONDS,
        errors,
    );

    let weeklyLimitSeconds: number | null = null;
    if (input.weeklyLimitSeconds !== null) {
        weeklyLimitSeconds = readInteger(
            input.weeklyLimitSeconds,
            'weeklyLimitSeconds',
            MIN_WEEKLY_LIMIT_SECONDS,
            MAX_WEEKLY_LIMIT_SECONDS,
            errors,
        );
    }

    const schedules = validateSchedules(input.schedules, 'schedules', errors);
    const notifications = validateRuleNotifications(input.notifications, 'notifications', errors);

    const createdAt = readString(input.createdAt, 'createdAt', errors);
    if (!createdAt || !Number.isFinite(Date.parse(createdAt))) {
        collect(errors, 'createdAt', 'Created date must be an ISO timestamp.');
    }

    if (errors.length > 0) return invalid(errors);

    return {
        ok: true,
        value: {
            id,
            name,
            patterns,
            enabled,
            dailyLimitSeconds,
            weeklyLimitSeconds,
            schedules,
            notifications,
            createdAt,
        },
    };
}

const THEMES = new Set(['light', 'dark', 'system']);

/** Validate global settings, including both default threshold lists. */
export function validateSettings(input: unknown): Result<Settings> {
    if (!isRecord(input)) {
        return invalid([{ path: '', message: 'Settings must be an object.' }]);
    }

    const errors: FieldError[] = [];
    const resetTime = readString(input.resetTime, 'resetTime', errors);
    if (!isValidTimeOfDay(resetTime)) collect(errors, 'resetTime', 'Use HH:MM.');

    const weekStartDay = readWeekday(input.weekStartDay, 'weekStartDay', errors);
    const graceSeconds = readInteger(
        input.graceSeconds,
        'graceSeconds',
        0,
        MAX_GRACE_SECONDS,
        errors,
    );

    let allowanceSeconds = 0;
    let delaySeconds = 0;
    if (!isRecord(input.exemption)) {
        collect(errors, 'exemption', 'Exemption settings must be an object.');
    } else {
        allowanceSeconds = readInteger(
            input.exemption.allowanceSeconds,
            'exemption.allowanceSeconds',
            0,
            MAX_EXEMPTION_ALLOWANCE_SECONDS,
            errors,
        );
        delaySeconds = readInteger(
            input.exemption.delaySeconds,
            'exemption.delaySeconds',
            0,
            MAX_EXEMPTION_DELAY_SECONDS,
            errors,
        );
    }

    let notificationsEnabled = false;
    let dailyThresholds: Threshold[] = [];
    let weeklyThresholds: Threshold[] = [];
    if (!isRecord(input.notifications)) {
        collect(errors, 'notifications', 'Notification settings must be an object.');
    } else {
        notificationsEnabled = readBoolean(
            input.notifications.enabled,
            'notifications.enabled',
            errors,
        );
        const daily = validateThresholdList(
            input.notifications.daily,
            'notifications.daily',
            errors,
        );
        const weekly = validateThresholdList(
            input.notifications.weekly,
            'notifications.weekly',
            errors,
        );
        if (daily === undefined) {
            collect(errors, 'notifications.daily', 'Must be a list of thresholds.');
        } else {
            dailyThresholds = daily;
        }
        if (weekly === undefined) {
            collect(errors, 'notifications.weekly', 'Must be a list of thresholds.');
        } else {
            weeklyThresholds = weekly;
        }
    }

    let theme: Settings['theme'] = 'system';
    if (typeof input.theme !== 'string' || !THEMES.has(input.theme)) {
        collect(errors, 'theme', "Theme must be 'light', 'dark' or 'system'.");
    } else {
        theme = input.theme as Settings['theme'];
    }

    if (errors.length > 0) return invalid(errors);

    return {
        ok: true,
        value: {
            resetTime,
            weekStartDay,
            graceSeconds,
            exemption: { allowanceSeconds, delaySeconds },
            notifications: {
                enabled: notificationsEnabled,
                daily: dailyThresholds,
                weekly: weeklyThresholds,
            },
            theme,
        },
    };
}

/** Validate a whole config: unique ids and patterns across rules. */
export function validateConfig(input: unknown): Result<Config> {
    if (!isRecord(input)) {
        return invalid([{ path: '', message: 'Config must be an object.' }]);
    }

    const errors: FieldError[] = [];
    const rules: Rule[] = [];

    if (!Array.isArray(input.rules)) {
        collect(errors, 'rules', 'Rules must be a list.');
    } else {
        const seenIds = new Set<string>();
        const rawRules: unknown[] = input.rules;
        for (const [index, raw] of rawRules.entries()) {
            if (isRecord(raw) && typeof raw.id === 'string') {
                if (seenIds.has(raw.id)) {
                    collect(errors, pathOf(pathOf('rules', index), 'id'), 'Duplicate rule id.');
                }
                seenIds.add(raw.id);
            }
            const result = validateRule(raw, rules);
            if (result.ok) {
                rules.push(result.value);
            } else {
                for (const error of result.errors) {
                    errors.push({
                        path: error.path
                            ? pathOf(pathOf('rules', index), error.path)
                            : pathOf('rules', index),
                        message: error.message,
                    });
                }
            }
        }
    }

    const settings = validateSettings(input.settings);
    if (!settings.ok) {
        for (const error of settings.errors) {
            errors.push({
                path: error.path ? pathOf('settings', error.path) : 'settings',
                message: error.message,
            });
        }
    }

    if (errors.length > 0 || !settings.ok) return invalid(errors);

    return { ok: true, value: { rules, settings: settings.value } };
}

/** True for a valid "YYYY-MM-DD" local date string. */
export function isValidDateString(date: string): boolean {
    return parseIsoDate(date) !== null;
}

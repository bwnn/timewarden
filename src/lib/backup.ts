/**
 * Backup export/import format and validation.
 *
 * Everything here is pure: parsing never touches storage, and the background
 * re-parses the JSON itself rather than trusting whatever the settings page
 * sent. Validation is strict about the fields the extension relies on and
 * silently drops unknown extra properties, so backups made by newer builds
 * still restore when the extra data is optional.
 */

import {
    MAX_BLOCK_SCHEDULES,
    MAX_LIMIT_SECONDS,
    MAX_PAUSE_DELAY_SECONDS,
    MAX_PAUSES_PER_PERIOD,
    MAX_USAGE_DAYS,
    MAX_WEEKLY_LIMIT_SECONDS,
    MIN_PAUSE_DELAY_SECONDS,
    MIN_WEEKLY_LIMIT_SECONDS,
} from './constants';
import { isValidRulePattern } from './domain-matcher';
import { validateGroup } from './groups';
import { CURRENT_SCHEMA_VERSION, migrateData } from './migrations';
import type {
    BlockSchedule,
    DailyUsage,
    DayOfWeek,
    DayOverride,
    DomainConfig,
    DomainUsage,
    GlobalSettings,
    NotificationRule,
    Session,
    SiteGroup,
    StorageSchema,
} from './types';

/** Marker identifying a TimeWarden backup file. */
export const BACKUP_FORMAT = 'timewarden-backup';

/** A complete, validated backup. Runtime state is intentionally excluded. */
export interface BackupFile {
    format: typeof BACKUP_FORMAT;
    schemaVersion: number;
    exportedAt: string;
    extensionVersion: string;
    data: {
        domains: DomainConfig[];
        settings: GlobalSettings;
        usage: DailyUsage[];
        groups: SiteGroup[];
    };
}

export type ParseBackupResult = { ok: true; backup: BackupFile } | { ok: false; error: string };

/** Summary shown in the restore preview. */
export interface BackupSummary {
    domainCount: number;
    usageDays: number;
    exportedAt: string;
}

const MAX_PAUSE_ALLOWANCE_SECONDS = 3600;
const MAX_GRACE_PERIOD_SECONDS = 3600;
const DAY_KEYS = new Set(['0', '1', '2', '3', '4', '5', '6']);
const THEMES = new Set(['light', 'dark', 'system']);
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// ============================================================
// Build / summarize
// ============================================================

/** Build a backup from current storage. Never includes runtime state. */
export function buildBackup(
    storage: StorageSchema,
    extensionVersion: string,
    now: Date = new Date(),
): BackupFile {
    return {
        format: BACKUP_FORMAT,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        exportedAt: now.toISOString(),
        extensionVersion,
        data: {
            domains: structuredClone(storage.domains),
            settings: structuredClone(storage.settings),
            usage: structuredClone(storage.usage),
            groups: structuredClone(storage.groups),
        },
    };
}

/** Numbers shown before an import is confirmed. */
export function summarizeBackup(backup: BackupFile): BackupSummary {
    return {
        domainCount: backup.data.domains.length,
        usageDays: backup.data.usage.length,
        exportedAt: backup.exportedAt,
    };
}

// ============================================================
// Parse / validate
// ============================================================

/**
 * Parse and validate a backup file. Validation happens here, once, so the UI
 * can show an instant preview and the background can re-run the exact same
 * checks before touching storage.
 */
export function parseBackup(text: string): ParseBackupResult {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return { ok: false, error: 'This file is not valid JSON.' };
    }

    try {
        return { ok: true, backup: parseBackupValue(raw) };
    } catch (err) {
        return {
            ok: false,
            error:
                err instanceof Error ? err.message : 'This file is not a valid TimeWarden backup.',
        };
    }
}

function parseBackupValue(raw: unknown): BackupFile {
    if (!isRecord(raw)) {
        throw new Error('This file is not a TimeWarden backup.');
    }

    if (raw.format !== BACKUP_FORMAT) {
        throw new Error('This file is not a TimeWarden backup (format marker is missing).');
    }

    const schemaVersion = readSchemaVersion(raw.schemaVersion);
    if (schemaVersion > CURRENT_SCHEMA_VERSION) {
        throw new Error(
            `This backup was created by a newer version of TimeWarden ` +
                `(schema version ${schemaVersion}; this build supports up to ` +
                `${CURRENT_SCHEMA_VERSION}). Update the extension before restoring it.`,
        );
    }

    let data = raw.data;
    if (schemaVersion < CURRENT_SCHEMA_VERSION) {
        data = migrateData(data, schemaVersion).data;
    }
    if (!isRecord(data)) {
        throw new Error('This backup is missing its data.');
    }

    if (!Array.isArray(data.domains)) {
        throw new Error('This backup is missing its domains list.');
    }
    if (!Array.isArray(data.usage)) {
        throw new Error('This backup is missing its usage history.');
    }

    const exportedAt = readExportedAt(raw.exportedAt);

    const domains = validateDomains(data.domains);
    const settings = validateSettings(data.settings);
    const usage = validateUsage(data.usage);
    const groups = validateGroups(data.groups, domains);

    return {
        format: BACKUP_FORMAT,
        schemaVersion,
        exportedAt,
        extensionVersion:
            typeof raw.extensionVersion === 'string' ? raw.extensionVersion : 'unknown',
        data: {
            domains,
            settings,
            usage,
            groups,
        },
    };
}

function readSchemaVersion(value: unknown): number {
    if (value === undefined || value === null) return 1;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        throw new Error('This backup has an invalid schema version.');
    }
    return value;
}

function readExportedAt(value: unknown): string {
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
        throw new Error('This backup has an invalid export date.');
    }
    return value;
}

// ============================================================
// Domain validation
// ============================================================

function validateDomains(values: unknown[]): DomainConfig[] {
    const seen = new Set<string>();
    return values.map((value, index) => validateDomain(value, index, seen));
}

function validateDomain(value: unknown, index: number, seen: Set<string>): DomainConfig {
    const label = `Domain #${index + 1}`;

    if (!isRecord(value)) {
        throw new Error(`${label}: expected an object.`);
    }

    const domain = value.domain;
    if (typeof domain !== 'string') {
        throw new Error(`${label}: missing domain name.`);
    }
    if (!isValidRulePattern(domain)) {
        throw new Error(`${label} ("${domain}"): not a valid site pattern.`);
    }

    const itemLabel = `${label} ("${domain}")`;
    if (seen.has(domain)) {
        throw new Error(`Duplicate domain "${domain}" (${label.toLowerCase()}).`);
    }
    seen.add(domain);

    const dailyLimitSeconds = readNumber(value.dailyLimitSeconds, `${itemLabel}: daily limit`);
    if (dailyLimitSeconds < 1 || dailyLimitSeconds > MAX_LIMIT_SECONDS) {
        throw new Error(`${itemLabel}: daily limit must be between 1 second and 24 hours.`);
    }

    const weeklyLimitSeconds = readNullableWeeklyLimit(value.weeklyLimitSeconds, itemLabel);

    const pauseAllowanceSeconds = readNumber(
        value.pauseAllowanceSeconds,
        `${itemLabel}: pause allowance`,
    );
    if (pauseAllowanceSeconds < 0 || pauseAllowanceSeconds > MAX_PAUSE_ALLOWANCE_SECONDS) {
        throw new Error(
            `${itemLabel}: pause allowance must be between 0 and ${MAX_PAUSE_ALLOWANCE_SECONDS} seconds.`,
        );
    }

    const pauseDelaySeconds = readOptionalNumber(
        value.pauseDelaySeconds,
        0,
        `${itemLabel}: pause delay`,
    );
    if (
        !Number.isInteger(pauseDelaySeconds) ||
        (pauseDelaySeconds !== 0 &&
            (pauseDelaySeconds < MIN_PAUSE_DELAY_SECONDS ||
                pauseDelaySeconds > MAX_PAUSE_DELAY_SECONDS))
    ) {
        throw new Error(
            `${itemLabel}: pause delay must be 0 (off) or between ` +
                `${MIN_PAUSE_DELAY_SECONDS} and ${MAX_PAUSE_DELAY_SECONDS} seconds.`,
        );
    }

    const maxPausesPerPeriod = readOptionalNumber(
        value.maxPausesPerPeriod,
        0,
        `${itemLabel}: max pauses per period`,
    );
    if (
        !Number.isInteger(maxPausesPerPeriod) ||
        maxPausesPerPeriod < 0 ||
        maxPausesPerPeriod > MAX_PAUSES_PER_PERIOD
    ) {
        throw new Error(
            `${itemLabel}: max pauses per period must be between 0 and ${MAX_PAUSES_PER_PERIOD}.`,
        );
    }

    // `createdAt` is display-only metadata, so older/hand-written backups that
    // omit it still restore; it does not affect tracking behavior.
    const createdAt =
        typeof value.createdAt === 'string' ? value.createdAt : new Date(0).toISOString();

    const resetTime = readNullableTime(value.resetTime, `${itemLabel}: reset time`);

    const dayOverrides = validateDayOverrides(value.dayOverrides, itemLabel);
    const blockSchedules = validateBlockSchedules(value.blockSchedules, itemLabel);
    const useGlobalNotifications = readBoolean(
        value.useGlobalNotifications,
        `${itemLabel}: "use global notifications"`,
    );

    const config: DomainConfig = {
        domain,
        dailyLimitSeconds,
        weeklyLimitSeconds,
        enabled: readBoolean(value.enabled, `${itemLabel}: "enabled"`),
        createdAt,
        pauseAllowanceSeconds,
        pauseDelaySeconds,
        maxPausesPerPeriod,
        resetTime,
        dayOverrides,
        blockSchedules,
        useGlobalNotifications,
    };

    if (value.notificationRules !== undefined) {
        config.notificationRules = validateRules(
            value.notificationRules,
            `${itemLabel}: notification rules`,
        );
    }

    return config;
}

function validateDayOverrides(value: unknown, label: string): DomainConfig['dayOverrides'] {
    if (value === undefined) return {};

    if (!isRecord(value)) {
        throw new Error(`${label}: day overrides must be an object.`);
    }

    const overrides: Partial<Record<DayOfWeek, DayOverride>> = {};
    for (const [key, rawOverride] of Object.entries(value)) {
        if (!DAY_KEYS.has(key)) {
            throw new Error(`${label}: day override "${key}" is not a day of the week (0-6).`);
        }
        if (!isRecord(rawOverride)) {
            throw new Error(`${label}: day override "${key}" must be an object.`);
        }

        const override: DayOverride = {};
        if (rawOverride.limitSeconds !== undefined) {
            const limit = readNumber(
                rawOverride.limitSeconds,
                `${label}: day override "${key}" limit`,
            );
            if (limit < 1 || limit > MAX_LIMIT_SECONDS) {
                throw new Error(
                    `${label}: day override "${key}" limit must be between 1 second and 24 hours.`,
                );
            }
            override.limitSeconds = limit;
        }
        if (rawOverride.resetTime !== undefined) {
            override.resetTime = readTime(
                rawOverride.resetTime,
                `${label}: day override "${key}" reset time`,
            );
        }

        overrides[key as DayOfWeek] = override;
    }

    return overrides;
}

function validateBlockSchedules(value: unknown, label: string): BlockSchedule[] {
    // Older backups predate blocked hours; a missing list means "none".
    if (value === undefined || value === null) return [];

    if (!Array.isArray(value)) {
        throw new Error(`${label}: blocked hours must be a list.`);
    }
    if (value.length > MAX_BLOCK_SCHEDULES) {
        throw new Error(
            `${label}: at most ${MAX_BLOCK_SCHEDULES} blocked-hours windows are allowed per site.`,
        );
    }

    return value.map((rawWindow, index) => {
        const windowLabel = `${label}: blocked hours #${index + 1}`;

        if (!isRecord(rawWindow)) {
            throw new Error(`${windowLabel}: expected an object.`);
        }

        const id = rawWindow.id;
        if (typeof id !== 'string' || id.length === 0) {
            throw new Error(`${windowLabel}: missing window id.`);
        }

        if (!Array.isArray(rawWindow.days) || rawWindow.days.length === 0) {
            throw new Error(`${windowLabel}: select at least one day.`);
        }

        const days: DayOfWeek[] = [];
        for (const day of rawWindow.days) {
            if (typeof day !== 'string' || !DAY_KEYS.has(day)) {
                throw new Error(`${windowLabel}: days must be between 0 (Sunday) and 6.`);
            }
            if (days.includes(day as DayOfWeek)) {
                throw new Error(`${windowLabel}: day "${day}" is listed more than once.`);
            }
            days.push(day as DayOfWeek);
        }

        const start = readTime(rawWindow.start, `${windowLabel}: start time`);
        const end = readTime(rawWindow.end, `${windowLabel}: end time`);
        if (start === end) {
            throw new Error(`${windowLabel}: start and end times must differ.`);
        }

        return { id, days, start, end };
    });
}

// ============================================================
// Group validation
// ============================================================

function validateGroups(value: unknown, domains: DomainConfig[]): SiteGroup[] {
    // Older backups predate groups; the v4 migration adds an empty list.
    if (value === undefined || value === null) return [];

    if (!Array.isArray(value)) {
        throw new Error('Groups must be a list.');
    }

    const knownRules = new Set(domains.map((domain) => domain.domain));
    const groups: SiteGroup[] = [];

    value.forEach((rawGroup, index) => {
        const label = `Group #${index + 1}`;
        const result = validateGroup(rawGroup, {
            knownRules,
            otherGroups: groups,
            isNew: true,
        });

        if (!result.ok) {
            throw new Error(`${label}: ${result.error}`);
        }

        groups.push(result.group);
    });

    return groups;
}

// ============================================================
// Settings validation
// ============================================================

function validateSettings(value: unknown): GlobalSettings {
    if (!isRecord(value)) {
        throw new Error('Settings: expected an object.');
    }

    const theme = value.theme;
    if (typeof theme !== 'string' || !THEMES.has(theme)) {
        throw new Error('Settings: theme must be "light", "dark" or "system".');
    }

    const gracePeriodSeconds = readNumber(value.gracePeriodSeconds, 'Settings: grace period');
    if (gracePeriodSeconds < 0 || gracePeriodSeconds > MAX_GRACE_PERIOD_SECONDS) {
        throw new Error(
            `Settings: grace period must be between 0 and ${MAX_GRACE_PERIOD_SECONDS} seconds.`,
        );
    }

    return {
        resetTime: readTime(value.resetTime, 'Settings: reset time'),
        notificationsEnabled: readBoolean(
            value.notificationsEnabled,
            'Settings: "notifications enabled"',
        ),
        gracePeriodSeconds,
        theme: theme as GlobalSettings['theme'],
        weekStartDay: readWeekStartDay(value.weekStartDay),
        notificationRules: validateRules(value.notificationRules, 'Settings: notification rules'),
    };
}

// ============================================================
// Notification rule validation
// ============================================================

function validateRules(value: unknown, label: string): NotificationRule[] {
    if (!Array.isArray(value)) {
        throw new Error(`${label} must be a list.`);
    }

    return value.map((rawRule, index) => {
        const ruleLabel = `${label} rule #${index + 1}`;
        if (!isRecord(rawRule)) {
            throw new Error(`${ruleLabel}: expected an object.`);
        }

        const id = rawRule.id;
        if (typeof id !== 'string' || id.length === 0) {
            throw new Error(`${ruleLabel}: missing rule id.`);
        }

        const type = rawRule.type;
        if (type !== 'percentage' && type !== 'time') {
            throw new Error(`${ruleLabel}: type must be "percentage" or "time".`);
        }

        const rule: NotificationRule = {
            id,
            enabled: readBoolean(rawRule.enabled, `${ruleLabel}: "enabled"`),
            type,
        };

        if (type === 'percentage') {
            const percentageUsed = readNumber(
                rawRule.percentageUsed,
                `${ruleLabel}: percentage used`,
            );
            if (percentageUsed < 0 || percentageUsed > 100) {
                throw new Error(`${ruleLabel}: percentage used must be between 0 and 100.`);
            }
            rule.percentageUsed = percentageUsed;
        } else {
            const timeRemainingSeconds = readNumber(
                rawRule.timeRemainingSeconds,
                `${ruleLabel}: time remaining`,
            );
            if (timeRemainingSeconds < 0) {
                throw new Error(`${ruleLabel}: time remaining must not be negative.`);
            }
            rule.timeRemainingSeconds = timeRemainingSeconds;
        }

        if (rawRule.title !== undefined) {
            if (typeof rawRule.title !== 'string') {
                throw new Error(`${ruleLabel}: title must be text.`);
            }
            rule.title = rawRule.title;
        }
        if (rawRule.message !== undefined) {
            if (typeof rawRule.message !== 'string') {
                throw new Error(`${ruleLabel}: message must be text.`);
            }
            rule.message = rawRule.message;
        }

        return rule;
    });
}

// ============================================================
// Usage validation
// ============================================================

function validateUsage(values: unknown[]): DailyUsage[] {
    return values.map((value, index) => validateDailyUsage(value, index));
}

function validateDailyUsage(value: unknown, index: number): DailyUsage {
    const label = `Usage day #${index + 1}`;

    if (!isRecord(value)) {
        throw new Error(`${label}: expected an object.`);
    }

    const date = value.date;
    if (typeof date !== 'string' || !DATE_PATTERN.test(date)) {
        throw new Error(`${label}: date must be in YYYY-MM-DD format.`);
    }

    const dayLabel = `${label} ("${date}")`;
    if (!Array.isArray(value.domains)) {
        throw new Error(`${dayLabel}: domains must be a list.`);
    }

    return {
        date,
        domains: value.domains.map((entry, domainIndex) =>
            validateDomainUsage(entry, dayLabel, domainIndex),
        ),
    };
}

function validateDomainUsage(value: unknown, dayLabel: string, index: number): DomainUsage {
    const label = `${dayLabel}: domain #${index + 1}`;

    if (!isRecord(value)) {
        throw new Error(`${label}: expected an object.`);
    }

    const domain = value.domain;
    if (typeof domain !== 'string' || !isValidRulePattern(domain)) {
        throw new Error(`${label}: not a valid site pattern.`);
    }

    const itemLabel = `${dayLabel}: domain #${index + 1} ("${domain}")`;

    const sessions = validateSessions(value.sessions, itemLabel);
    const pauseCount = readOptionalNumber(value.pauseCount, 0, `${itemLabel}: pause count`);
    if (!Number.isInteger(pauseCount) || pauseCount < 0) {
        throw new Error(`${itemLabel}: pause count must be a whole number of 0 or more.`);
    }

    return {
        domain,
        timeSpentSeconds: readNonNegative(value.timeSpentSeconds, `${itemLabel}: time spent`),
        visitCount: readNonNegative(value.visitCount, `${itemLabel}: visit count`),
        sessions,
        pausedSeconds: readNonNegative(value.pausedSeconds, `${itemLabel}: paused time`),
        pauseCount,
        limitSeconds: readNonNegative(value.limitSeconds, `${itemLabel}: limit`),
        resetTime: readTime(value.resetTime, `${itemLabel}: reset time`),
        notifications: validateNotifications(value.notifications, itemLabel),
        blocked: readBoolean(value.blocked, `${itemLabel}: "blocked"`),
        blockedAt: readNullableString(value.blockedAt, `${itemLabel}: blocked at`),
    };
}

function validateSessions(value: unknown, label: string): Session[] {
    if (!Array.isArray(value)) {
        throw new Error(`${label}: sessions must be a list.`);
    }

    return value.map((rawSession, index) => {
        const sessionLabel = `${label}: session #${index + 1}`;
        if (!isRecord(rawSession)) {
            throw new Error(`${sessionLabel}: expected an object.`);
        }

        const startTime = rawSession.startTime;
        if (typeof startTime !== 'string') {
            throw new Error(`${sessionLabel}: start time must be text.`);
        }

        return {
            startTime,
            endTime: readNullableString(rawSession.endTime, `${sessionLabel}: end time`),
            durationSeconds: readNonNegative(
                rawSession.durationSeconds,
                `${sessionLabel}: duration`,
            ),
        };
    });
}

function validateNotifications(value: unknown, label: string): Record<string, boolean> {
    if (!isRecord(value)) {
        throw new Error(`${label}: notifications must be an object.`);
    }

    const notifications: Record<string, boolean> = {};
    for (const [key, fired] of Object.entries(value)) {
        if (typeof fired !== 'boolean') {
            throw new Error(`${label}: notification "${key}" must be true or false.`);
        }
        notifications[key] = fired;
    }
    return notifications;
}

// ============================================================
// Merge (anti-bypass)
// ============================================================

/**
 * Merge imported history into the current history.
 *
 * The current period of every domain (as identified by `currentPeriodDates`)
 * is never replaced: restoring an old backup must not roll back today's
 * usage and lift a block. Imported data replaces every other day.
 *
 * The result is sorted by date and capped at `MAX_USAGE_DAYS`, keeping the
 * newest days.
 */
export function mergeImportedUsage(
    current: DailyUsage[],
    imported: DailyUsage[],
    currentPeriodDates: Record<string, string>,
): DailyUsage[] {
    const byDate = new Map<string, DailyUsage>();

    for (const day of imported) {
        const domains = new Map<string, DomainUsage>();
        for (const domainUsage of day.domains) {
            domains.set(domainUsage.domain, structuredClone(domainUsage));
        }
        byDate.set(day.date, { date: day.date, domains: [...domains.values()] });
    }

    // Keep the current data for every (domain, date) that is still in its
    // current period, even if the import does not contain that day at all.
    for (const day of current) {
        for (const domainUsage of day.domains) {
            if (currentPeriodDates[domainUsage.domain] !== day.date) continue;

            let target = byDate.get(day.date);
            if (!target) {
                target = { date: day.date, domains: [] };
                byDate.set(day.date, target);
            }

            const existing = target.domains.findIndex((d) => d.domain === domainUsage.domain);
            const protectedUsage = structuredClone(domainUsage);
            if (existing >= 0) {
                target.domains[existing] = protectedUsage;
            } else {
                target.domains.push(protectedUsage);
            }
        }
    }

    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-MAX_USAGE_DAYS);
}

// ============================================================
// Small validation helpers
// ============================================================

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNumber(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${label} must be a finite number.`);
    }
    return value;
}

/** Read an optional number, falling back when the field is absent. */
function readOptionalNumber(value: unknown, fallback: number, label: string): number {
    if (value === undefined || value === null) return fallback;
    return readNumber(value, label);
}

function readNonNegative(value: unknown, label: string): number {
    const number = readNumber(value, label);
    if (number < 0) {
        throw new Error(`${label} must not be negative.`);
    }
    return number;
}

function readBoolean(value: unknown, label: string): boolean {
    if (typeof value !== 'boolean') {
        throw new Error(`${label} must be true or false.`);
    }
    return value;
}

function readTime(value: unknown, label: string): string {
    if (typeof value !== 'string' || !TIME_PATTERN.test(value)) {
        throw new Error(`${label} must be in HH:MM format.`);
    }
    return value;
}

function readNullableWeeklyLimit(value: unknown, label: string): number | null {
    if (value === undefined || value === null) return null;

    const limit = readNumber(value, `${label}: weekly limit`);
    if (
        !Number.isInteger(limit) ||
        limit < MIN_WEEKLY_LIMIT_SECONDS ||
        limit > MAX_WEEKLY_LIMIT_SECONDS
    ) {
        throw new Error(`${label}: weekly limit must be between 1 minute and 7 days.`);
    }
    return limit;
}

function readWeekStartDay(value: unknown): DayOfWeek {
    if (value === undefined || value === null) return '1';
    if (typeof value !== 'string' || !DAY_KEYS.has(value)) {
        throw new Error('Settings: week start day must be a day of the week (0-6).');
    }
    return value as DayOfWeek;
}

function readNullableTime(value: unknown, label: string): string | null {
    if (value === null) return null;
    return readTime(value, label);
}

function readNullableString(value: unknown, label: string): string | null {
    if (value === null) return null;
    if (typeof value !== 'string') {
        throw new Error(`${label} must be text or null.`);
    }
    return value;
}

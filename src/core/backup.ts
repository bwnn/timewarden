/**
 * Backup export/import (format version 2).
 *
 * Export produces `{ format, version, exportedAt, config, days? }`. Import
 * re-validates everything: parsing never touches storage, and a backup is
 * rejected as a whole instead of being partially restored.
 */

import type { Config, Day, RuleDay } from './model';
import { isValidDateString, validateConfig } from './validate';

export const BACKUP_FORMAT = 'timewarden-backup';
export const BACKUP_VERSION = 2;

export interface BackupFile {
    format: typeof BACKUP_FORMAT;
    version: typeof BACKUP_VERSION;
    exportedAt: string;
    config: Config;
    days?: Day[];
}

export type ParseBackupResult = { ok: true; backup: BackupFile } | { ok: false; error: string };

export interface BackupSummary {
    ruleCount: number;
    dayCount: number;
    exportedAt: string;
}

/** Build a backup value; `days` is omitted when null. */
export function buildBackup(config: Config, days: readonly Day[] | null, now: number): BackupFile {
    const backup: BackupFile = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt: new Date(now).toISOString(),
        config: structuredClone(config),
    };
    if (days !== null) backup.days = structuredClone([...days]);
    return backup;
}

export function backupToJson(backup: BackupFile): string {
    return JSON.stringify(backup, null, 2);
}

export function summarizeBackup(backup: BackupFile): BackupSummary {
    return {
        ruleCount: backup.config.rules.length,
        dayCount: backup.days?.length ?? 0,
        exportedAt: backup.exportedAt,
    };
}

/** Parse and validate backup JSON. Errors are shown to the user verbatim. */
export function parseBackup(text: string): ParseBackupResult {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return { ok: false, error: 'This file is not valid JSON.' };
    }

    try {
        return { ok: true, backup: parseBackupValue(raw) };
    } catch (error) {
        return {
            ok: false,
            error: error instanceof Error ? error.message : 'This file is not a TimeWarden backup.',
        };
    }
}

function parseBackupValue(raw: unknown): BackupFile {
    const root = expectRecord(raw, 'This file');

    if (root.format !== BACKUP_FORMAT) {
        throw new Error('This file is not a TimeWarden backup (format marker is missing).');
    }

    const version = root.version;
    if (typeof version !== 'number') {
        throw new Error('This backup is missing its format version.');
    }
    if (version < BACKUP_VERSION) {
        throw new Error(
            `This backup uses format version ${version}. Older backups are not supported; export a new one.`,
        );
    }
    if (version > BACKUP_VERSION) {
        throw new Error(
            `This backup uses format version ${version}, which is newer than this build supports (${BACKUP_VERSION}).`,
        );
    }

    const exportedAt = expectString(root.exportedAt, 'exportedAt');
    if (!Number.isFinite(Date.parse(exportedAt))) {
        throw new Error('The backup export date is not a valid timestamp.');
    }

    const config = validateConfig(root.config);
    if (!config.ok) {
        const first = config.errors[0];
        const detail = first
            ? `${first.path ? `${first.path}: ` : ''}${first.message}`
            : 'unknown error';
        throw new Error(`The backup config is invalid (${detail}).`);
    }

    const backup: BackupFile = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt,
        config: config.value,
    };

    if (root.days !== undefined) {
        if (!Array.isArray(root.days)) throw new Error('The backup days must be a list.');
        backup.days = root.days.map((value, index) => parseDay(value, `days.${index}`));
    }

    return backup;
}

function parseDay(value: unknown, label: string): Day {
    const day = expectRecord(value, label);

    const date = expectString(day.date, `${label}.date`);
    if (!isValidDateString(date)) throw new Error(`${label}.date is not a valid date.`);

    const rulesValue = expectRecord(day.rules, `${label}.rules`);
    const rules: Record<string, RuleDay> = {};
    for (const [ruleId, ruleValue] of Object.entries(rulesValue)) {
        rules[ruleId] = parseRuleDay(ruleValue, `${label}.rules.${ruleId}`);
    }

    return {
        date,
        rules,
        exemptSeconds: expectNumber(day.exemptSeconds, `${label}.exemptSeconds`),
    };
}

function parseRuleDay(value: unknown, label: string): RuleDay {
    const ruleDay = expectRecord(value, label);

    const limits = expectRecord(ruleDay.limits, `${label}.limits`);
    const weekly = limits.weeklySeconds;
    if (weekly !== null && typeof weekly !== 'number') {
        throw new Error(`${label}.limits.weeklySeconds must be a number or null.`);
    }

    return {
        seconds: expectNumber(ruleDay.seconds, `${label}.seconds`),
        bySite: expectNumberRecord(ruleDay.bySite, `${label}.bySite`),
        visits: expectInteger(ruleDay.visits, `${label}.visits`),
        limits: {
            dailySeconds: expectNumber(limits.dailySeconds, `${label}.limits.dailySeconds`),
            weeklySeconds: weekly,
        },
        notified: expectStringArray(ruleDay.notified, `${label}.notified`),
        blocks: expectInteger(ruleDay.blocks, `${label}.blocks`),
        firstBlockedAt: expectNullableNumber(ruleDay.firstBlockedAt, `${label}.firstBlockedAt`),
        sessions: expectInteger(ruleDay.sessions, `${label}.sessions`),
        longestSessionSeconds: expectNumber(
            ruleDay.longestSessionSeconds,
            `${label}.longestSessionSeconds`,
        ),
        secondsByHour: expectHourArray(ruleDay.secondsByHour, `${label}.secondsByHour`),
        sessionsByHour: expectHourArray(ruleDay.sessionsByHour, `${label}.sessionsByHour`),
    };
}

function expectRecord(value: unknown, label: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`${label} must be an object.`);
    }
    return value as Record<string, unknown>;
}

function expectString(value: unknown, label: string): string {
    if (typeof value !== 'string') throw new Error(`${label} must be text.`);
    return value;
}

function expectNumber(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new Error(`${label} must be a non-negative number.`);
    }
    return value;
}

function expectNullableNumber(value: unknown, label: string): number | null {
    if (value === null) return null;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${label} must be a number or null.`);
    }
    return value;
}

function expectInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw new Error(`${label} must be a non-negative whole number.`);
    }
    return value;
}

function expectStringArray(value: unknown, label: string): string[] {
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
        throw new Error(`${label} must be a list of strings.`);
    }
    return [...value];
}

function expectHourArray(value: unknown, label: string): number[] {
    if (!Array.isArray(value) || value.length !== 24) {
        throw new Error(`${label} must be 24 numbers.`);
    }
    return value.map((item) => expectNumber(item, label));
}

function expectNumberRecord(value: unknown, label: string): Record<string, number> {
    const record = expectRecord(value, label);
    const result: Record<string, number> = {};
    for (const [key, item] of Object.entries(record)) {
        result[key] = expectNumber(item, `${label}.${key}`);
    }
    return result;
}

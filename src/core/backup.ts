/**
 * Backup export/import.
 *
 * A backup is a config plus an export timestamp and an optional history (today
 * included). Import re-validates everything: parsing never touches storage,
 * and a backup is rejected as a whole instead of being partially restored.
 */

import type { Backup, BlockReason, Config, Day, RuleDay, Session, Visit } from './model';
import { isValidDateString, validateConfig } from './validate';

const NOT_BACKUP = 'This file is not a TimeWarden backup.';

export type ParseBackupResult = { ok: true; backup: Backup } | { ok: false; error: string };

export interface BackupSummary {
    ruleCount: number;
    dayCount: number;
    exportedAt: string;
}

/** Build a backup value; `history` is omitted when null. */
export function buildBackup(config: Config, history: readonly Day[] | null, now: number): Backup {
    const backup: Backup = {
        exportedAt: new Date(now).toISOString(),
        rules: structuredClone(config.rules),
        settings: structuredClone(config.settings),
    };
    if (history !== null) backup.history = structuredClone([...history]);
    return backup;
}

export function backupToJson(backup: Backup): string {
    return JSON.stringify(backup);
}

export function summarizeBackup(backup: Backup): BackupSummary {
    return {
        ruleCount: backup.rules.length,
        dayCount: backup.history?.length ?? 0,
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
            error: error instanceof Error ? error.message : NOT_BACKUP,
        };
    }
}

function parseBackupValue(raw: unknown): Backup {
    if (!isRecord(raw)) throw new Error(NOT_BACKUP);
    if (raw.rules === undefined || raw.settings === undefined) throw new Error(NOT_BACKUP);

    const exportedAt = expectString(raw.exportedAt, 'exportedAt');
    if (!Number.isFinite(Date.parse(exportedAt))) {
        throw new Error('The backup export date is not a valid timestamp.');
    }

    const config = validateConfig({ rules: raw.rules, settings: raw.settings });
    if (!config.ok) {
        const first = config.errors[0];
        const detail = first
            ? `${first.path ? `${first.path}: ` : ''}${first.message}`
            : 'unknown error';
        throw new Error(`The backup config is invalid (${detail}).`);
    }

    const backup: Backup = {
        exportedAt,
        rules: config.value.rules,
        settings: config.value.settings,
    };

    if (raw.history !== undefined) {
        if (!Array.isArray(raw.history)) throw new Error('The backup history must be a list.');
        const seen = new Set<string>();
        backup.history = raw.history.map((value, index) => {
            const day = parseDay(value, `history.${index}`);
            if (seen.has(day.date)) {
                throw new Error(`history.${index}.date is listed twice.`);
            }
            seen.add(day.date);
            return day;
        });
        backup.history.sort((a, b) => a.date.localeCompare(b.date));
    }

    return backup;
}

function parseDay(value: unknown, label: string): Day {
    const day = expectRecord(value, label);

    const date = expectString(day.date, `${label}.date`);
    if (!isValidDateString(date)) throw new Error(`${label}.date is not a valid date.`);

    const rules = expectArray(day.rules, `${label}.rules`).map((value, index) =>
        parseRuleDay(value, `${label}.rules.${index}`),
    );
    const sessions = expectArray(day.sessions, `${label}.sessions`).map((value, index) =>
        parseSession(value, `${label}.sessions.${index}`),
    );
    const visits = expectArray(day.visits, `${label}.visits`).map((value, index) =>
        parseVisit(value, `${label}.visits.${index}`),
    );

    return {
        date,
        exemptSeconds: expectNumber(day.exemptSeconds, `${label}.exemptSeconds`),
        rules,
        sessions,
        visits,
    };
}

const BLOCK_REASONS: ReadonlySet<string> = new Set<BlockReason>([
    'dailyLimit',
    'weeklyLimit',
    'blockedHours',
    'focus',
]);

function parseVisit(value: unknown, label: string): Visit {
    const visit = expectRecord(value, label);
    const parsed: Visit = {
        at: expectNumber(visit.at, `${label}.at`),
        url: expectString(visit.url, `${label}.url`),
        ruleIds: expectStringArray(visit.ruleIds, `${label}.ruleIds`),
    };
    if (visit.blocked === undefined) return parsed;

    const blocked = expectRecord(visit.blocked, `${label}.blocked`);
    const reason = expectString(blocked.reason, `${label}.blocked.reason`);
    if (!BLOCK_REASONS.has(reason)) {
        throw new Error(`${label}.blocked.reason must be one of ${[...BLOCK_REASONS].join(', ')}.`);
    }
    parsed.blocked = {
        ruleId: expectString(blocked.ruleId, `${label}.blocked.ruleId`),
        reason: reason as BlockReason,
    };
    return parsed;
}

function parseRuleDay(value: unknown, label: string): RuleDay {
    const ruleDay = expectRecord(value, label);
    const weekly = ruleDay.weeklyLimitSeconds;

    return {
        ruleId: expectString(ruleDay.ruleId, `${label}.ruleId`),
        dailyLimitSeconds: expectNumber(ruleDay.dailyLimitSeconds, `${label}.dailyLimitSeconds`),
        weeklyLimitSeconds:
            weekly === null ? null : expectNumber(weekly, `${label}.weeklyLimitSeconds`),
        notified: expectStringArray(ruleDay.notified, `${label}.notified`),
    };
}

function parseSession(value: unknown, label: string): Session {
    const session = expectRecord(value, label);
    const start = expectNumber(session.start, `${label}.start`);
    const end = expectNumber(session.end, `${label}.end`);
    if (start >= end) throw new Error(`${label}.end must be after start.`);

    return {
        ruleId: expectString(session.ruleId, `${label}.ruleId`),
        site: expectString(session.site, `${label}.site`),
        start,
        end,
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function expectRecord(value: unknown, label: string): Record<string, unknown> {
    if (!isRecord(value)) throw new Error(`${label} must be an object.`);
    return value;
}

function expectArray(value: unknown, label: string): unknown[] {
    if (!Array.isArray(value)) throw new Error(`${label} must be a list.`);
    return value;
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

function expectStringArray(value: unknown, label: string): string[] {
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
        throw new Error(`${label} must be a list of strings.`);
    }
    return [...value];
}

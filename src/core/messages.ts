/**
 * Commands the UI sends to the background.
 *
 * Everything else the UI needs is read straight from storage with
 * `src/core/storage.ts`; these are the only writes that must pass through the
 * background because they change live state (privileged moments where time
 * must be flushed or tracking stopped first).
 *
 * This module is types plus a pure shape check: no browser calls, so the UI
 * and the background share exactly one definition of the wire format.
 */

import type { Config, Day } from './model';

export type ExemptionRefusal =
    | 'not-tracked-site'
    | 'blocked'
    | 'in-grace'
    | 'no-allowance'
    | 'already-exempt';

export type Command =
    | { type: 'exempt.start'; tabId: number }
    | { type: 'exempt.end' }
    | { type: 'focus.start'; minutes: number }
    | { type: 'focus.extend' }
    | { type: 'focus.end' }
    | { type: 'backup.import'; json: string; includeDays: boolean };

/** One reply shape per command type. */
export interface CommandResultMap {
    'exempt.start': { ok: true } | { ok: false; reason: ExemptionRefusal };
    'exempt.end': { ok: true };
    'focus.start': { ok: true };
    'focus.extend': { ok: true };
    'focus.end': { ok: true };
    'backup.import': { ok: true; rules: number; days: number } | { ok: false; error: string };
}

export type CommandResult<T extends Command['type']> = CommandResultMap[T];

/** Any successful reply, plus the generic error used for bad input. */
export type CommandResponse =
    | CommandResultMap[keyof CommandResultMap]
    | { ok: false; error: string };

/** A parsed backup, as accepted by the `backup.import` command. */
export interface BackupImportPayload {
    config: Config;
    days?: Day[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate an untrusted message from a page or another extension context.
 * Returns null for anything that is not a well-formed command.
 */
export function parseCommand(raw: unknown): Command | null {
    if (!isRecord(raw)) return null;

    switch (raw.type) {
        case 'exempt.start': {
            const tabId = raw.tabId;
            if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) return null;
            return { type: 'exempt.start', tabId };
        }
        case 'exempt.end':
        case 'focus.extend':
        case 'focus.end':
            return { type: raw.type };
        case 'focus.start': {
            const minutes = raw.minutes;
            if (typeof minutes !== 'number' || !Number.isFinite(minutes)) return null;
            return { type: 'focus.start', minutes };
        }
        case 'backup.import': {
            const json = raw.json;
            const includeDays = raw.includeDays;
            if (typeof json !== 'string') return null;
            if (typeof includeDays !== 'boolean') return null;
            return { type: 'backup.import', json, includeDays };
        }
        default:
            return null;
    }
}

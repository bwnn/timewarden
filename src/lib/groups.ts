/**
 * Site group validation and lookup helpers.
 *
 * Pure functions so the settings UI, the background message handlers and the
 * backup importer all apply exactly the same rules.
 */

import {
    MAX_GROUP_DAILY_LIMIT_SECONDS,
    MAX_GROUP_NAME_LENGTH,
    MAX_GROUP_WEEKLY_LIMIT_SECONDS,
    MAX_GROUPS,
    MIN_GROUP_DAILY_LIMIT_SECONDS,
    MIN_WEEKLY_LIMIT_SECONDS,
} from './constants';
import type { SiteGroup } from './types';

export interface GroupValidationContext {
    /** Every configured site rule pattern. */
    knownRules: ReadonlySet<string>;
    /** Groups other than the one being validated (by the caller's choice). */
    otherGroups: readonly SiteGroup[];
    /** Whether this is a new group, so the group cap applies. */
    isNew: boolean;
}

export type GroupValidationResult = { ok: true; group: SiteGroup } | { ok: false; error: string };

/**
 * Validate and sanitize a site group.
 *
 * Error messages are unlabelled so callers can prefix them with a context
 * (for example `Group #2 ("Social")` in a backup).
 */
export function validateGroup(
    value: unknown,
    context: GroupValidationContext,
): GroupValidationResult {
    if (!isRecord(value)) {
        return { ok: false, error: 'expected an object.' };
    }

    if (context.isNew && context.otherGroups.length >= MAX_GROUPS) {
        return { ok: false, error: `at most ${MAX_GROUPS} groups are allowed.` };
    }

    const id = value.id;
    if (typeof id !== 'string' || id.length === 0) {
        return { ok: false, error: 'missing group id.' };
    }

    if (typeof value.name !== 'string') {
        return { ok: false, error: 'name must be text.' };
    }
    const name = value.name.trim();
    if (name.length === 0 || name.length > MAX_GROUP_NAME_LENGTH) {
        return {
            ok: false,
            error: `name must be between 1 and ${MAX_GROUP_NAME_LENGTH} characters.`,
        };
    }
    const normalizedName = name.toLowerCase();
    if (context.otherGroups.some((group) => group.name.trim().toLowerCase() === normalizedName)) {
        return { ok: false, error: `a group named "${name}" already exists.` };
    }

    const dailyLimitSeconds = readNullableLimit(
        value.dailyLimitSeconds,
        MIN_GROUP_DAILY_LIMIT_SECONDS,
        MAX_GROUP_DAILY_LIMIT_SECONDS,
    );
    if (typeof dailyLimitSeconds === 'string') {
        return { ok: false, error: dailyLimitSeconds };
    }

    const weeklyLimitSeconds = readNullableLimit(
        value.weeklyLimitSeconds,
        MIN_WEEKLY_LIMIT_SECONDS,
        MAX_GROUP_WEEKLY_LIMIT_SECONDS,
    );
    if (typeof weeklyLimitSeconds === 'string') {
        return { ok: false, error: weeklyLimitSeconds };
    }

    if (dailyLimitSeconds === null && weeklyLimitSeconds === null) {
        return { ok: false, error: 'set a daily or a weekly limit.' };
    }

    if (!Array.isArray(value.members)) {
        return { ok: false, error: 'members must be a list.' };
    }

    const members: string[] = [];
    for (const member of value.members) {
        if (typeof member !== 'string') {
            return { ok: false, error: 'members must be site rule patterns.' };
        }
        if (!context.knownRules.has(member)) {
            return { ok: false, error: `"${member}" is not a configured site.` };
        }
        if (members.includes(member)) {
            return { ok: false, error: `"${member}" is listed more than once.` };
        }
        const owner = context.otherGroups.find((group) => group.members.includes(member));
        if (owner) {
            return { ok: false, error: `"${member}" is already in group "${owner.name}".` };
        }
        members.push(member);
    }

    if (typeof value.enabled !== 'boolean') {
        return { ok: false, error: '"enabled" must be true or false.' };
    }

    return {
        ok: true,
        group: {
            id,
            name,
            members,
            dailyLimitSeconds,
            weeklyLimitSeconds,
            enabled: value.enabled,
        },
    };
}

/** Find the group a rule belongs to (any group, enabled or not). */
export function findGroupForRule(
    groups: readonly SiteGroup[],
    rule: string,
): SiteGroup | undefined {
    return groups.find((group) => group.members.includes(rule));
}

/** Find the enabled group a rule belongs to, if any. */
export function findEnabledGroupForRule(
    groups: readonly SiteGroup[],
    rule: string,
): SiteGroup | undefined {
    return groups.find((group) => group.enabled && group.members.includes(rule));
}

function readNullableLimit(value: unknown, min: number, max: number): number | null | string {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'number' || !Number.isInteger(value)) {
        return 'limits must be whole numbers of seconds or null.';
    }
    if (value < min || value > max) {
        return `limits must be between ${min} seconds and ${formatRange(max)}.`;
    }
    return value;
}

function formatRange(max: number): string {
    if (max % 86400 === 0) return `${max / 86400} days`;
    return `${max} seconds`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

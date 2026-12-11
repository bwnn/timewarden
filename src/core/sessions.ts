/**
 * Pure helpers over closed and open sessions.
 *
 * A `Session` is one closed stretch for one rule on one site. A "session" in
 * the stats is a run: stretches of the same rule where each starts exactly
 * where the previous ended, even across sites.
 */

import type { Day, OpenSession, Session } from './model';

/**
 * Seconds of the interval [startMs, endMs) per local hour of day. A stretch
 * can span an hour boundary, and the whole interval must not land in the hour
 * it ended in.
 */
export function splitByHour(startMs: number, endMs: number): Array<[number, number]> {
    const parts: Array<[number, number]> = [];
    let cursor = startMs;
    while (cursor < endMs) {
        const date = new Date(cursor);
        const nextHour = new Date(
            date.getFullYear(),
            date.getMonth(),
            date.getDate(),
            date.getHours() + 1,
        ).getTime();
        const end = Math.min(endMs, nextHour);
        parts.push([date.getHours(), (end - cursor) / 1_000]);
        cursor = end;
    }
    return parts;
}

/** Total seconds of the given closed stretches. */
export function sessionSeconds(sessions: readonly Session[]): number {
    let total = 0;
    for (const session of sessions) total += (session.end - session.start) / 1_000;
    return total;
}

/** Seconds a rule's sessions add up to in one day. */
export function ruleSeconds(day: Day | null | undefined, ruleId: string): number {
    if (!day) return 0;
    return sessionSeconds(day.sessions.filter((session) => session.ruleId === ruleId));
}

export interface SessionRun {
    ruleId: string;
    start: number;
    end: number;
}

/**
 * Join stretches of one rule that start exactly where the previous ended
 * (across sites) into runs, sorted by start. A gap starts a new run.
 */
export function runs(sessions: readonly Session[]): SessionRun[] {
    const byRule = new Map<string, Session[]>();
    for (const session of sessions) {
        let list = byRule.get(session.ruleId);
        if (!list) {
            list = [];
            byRule.set(session.ruleId, list);
        }
        list.push(session);
    }

    const result: SessionRun[] = [];
    for (const [ruleId, list] of byRule) {
        list.sort((a, b) => a.start - b.start);
        let current: SessionRun | null = null;
        for (const session of list) {
            if (current && session.start === current.end) {
                current.end = session.end;
                continue;
            }
            if (current) result.push(current);
            current = { ruleId, start: session.start, end: session.end };
        }
        if (current) result.push(current);
    }

    return result.sort((a, b) => a.start - b.start);
}

export interface Range {
    start: number;
    end: number;
}

/** Seconds covered by the union of the ranges, so overlaps count once. */
export function unionSeconds(ranges: readonly Range[]): number {
    const sorted = [...ranges]
        .filter((range) => range.end > range.start)
        .sort((a, b) => a.start - b.start);
    if (sorted.length === 0) return 0;

    let total = 0;
    let current = sorted[0] as Range;
    for (const range of sorted.slice(1)) {
        if (range.start <= current.end) {
            if (range.end > current.end) current = { start: current.start, end: range.end };
            continue;
        }
        total += (current.end - current.start) / 1_000;
        current = range;
    }
    total += (current.end - current.start) / 1_000;
    return total;
}

/** Close an open stretch at `end`; null when that adds no time. */
export function closeOpen(open: OpenSession, end: number): Session | null {
    if (end <= open.start) return null;
    return { ruleId: open.ruleId, site: open.site, start: open.start, end };
}

/**
 * Blocked page view model: the query, the rule and today's counters.
 *
 * Pure so the copy and the "available again" transition can be tested in Node.
 */

import type { Evaluation } from '$core/evaluate';
import type { BlockReason, Config, Day, Runtime, Session } from '$core/model';
import { closeOpen, runs, sessionSeconds } from '$core/sessions';
import { AVAILABLE_COPY, type BlockCopy, blockCopy, GENERIC_BLOCK_COPY } from '../ui/block';

export interface BlockedQuery {
    ruleId: string | null;
    originalUrl: string | null;
}

/** Only http(s) URLs are safe to offer as a link back. */
export function safeHttpUrl(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
    } catch {
        return null;
    }
}

export function parseBlockedQuery(search: string): BlockedQuery {
    const params = new URLSearchParams(search);
    const ruleId = params.get('rule');
    return {
        ruleId: ruleId && ruleId.length > 0 ? ruleId : null,
        originalUrl: safeHttpUrl(params.get('url')),
    };
}

export type BlockedKind = 'blocked' | 'available' | 'unknown';

export interface BlockedView {
    kind: BlockedKind;
    ruleId: string | null;
    ruleName: string | null;
    /** Heading and explanation from the one block-reason table. */
    copy: BlockCopy;
    /** Reason while blocked; null when available or unknown. */
    reason: BlockReason | null;
    until: number | null;
}

export function blockedView(
    config: Config,
    evaluation: Evaluation,
    ruleId: string | null,
): BlockedView {
    const rule = ruleId ? (config.rules.find((item) => item.id === ruleId) ?? null) : null;
    if (!rule) {
        return {
            kind: 'unknown',
            ruleId,
            ruleName: null,
            copy: GENERIC_BLOCK_COPY,
            reason: null,
            until: null,
        };
    }

    const status = evaluation.rules[rule.id];
    if (!status?.block) {
        return {
            kind: 'available',
            ruleId: rule.id,
            ruleName: rule.name,
            copy: AVAILABLE_COPY,
            reason: null,
            until: null,
        };
    }

    return {
        kind: 'blocked',
        ruleId: rule.id,
        ruleName: rule.name,
        copy: blockCopy(status.block.reason),
        reason: status.block.reason,
        until: status.block.until,
    };
}

export interface RuleDayStats {
    usedSeconds: number;
    /** Successful navigations into the rule. */
    visits: number;
    /** Navigations redirected to the blocked page by this rule. */
    blocked: number;
    sessions: number;
}

export function ruleDayStats(
    days: readonly Day[],
    evaluation: Evaluation,
    runtime: Runtime,
    ruleId: string | null,
): RuleDayStats {
    if (ruleId === null) return { usedSeconds: 0, visits: 0, blocked: 0, sessions: 0 };

    const todayDay = days.find((day) => day.date === evaluation.today) ?? null;

    let visitCount = 0;
    let blocked = 0;
    for (const visit of todayDay?.visits ?? []) {
        if (visit.blocked?.ruleId === ruleId) blocked += 1;
        else if (!visit.blocked && visit.ruleIds.includes(ruleId)) visitCount += 1;
    }

    const sessions: Session[] = (todayDay?.sessions ?? []).filter(
        (session) => session.ruleId === ruleId,
    );
    for (const open of runtime.open) {
        if (open.ruleId !== ruleId) continue;
        const closed = closeOpen(open, evaluation.now);
        if (closed) sessions.push(closed);
    }

    const status = evaluation.rules[ruleId];
    return {
        usedSeconds: status ? status.usedTodaySeconds : sessionSeconds(sessions),
        visits: visitCount,
        blocked,
        sessions: runs(sessions).length,
    };
}

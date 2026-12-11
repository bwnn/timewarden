/**
 * Popup view model: the active tab's rule, exemption state and rule rows.
 *
 * Kept free of Svelte and browser APIs so it is unit-testable in Node.
 */

import type { Evaluation } from '$core/evaluate';
import type { ExemptionRefusal } from '$core/messages';
import type { Config, Focus, Runtime } from '$core/model';
import { ruleForUrl } from '$core/rules';

export const EXEMPT_REFUSAL_TEXT: Record<ExemptionRefusal, string> = {
    'not-tracked-site': 'This tab is not on a tracked site.',
    blocked: 'This rule is blocked right now.',
    'in-grace': 'The time limit has just run out.',
    'no-allowance': 'No exemption time left today.',
    'already-exempt': 'Another page is already exempt.',
};

export interface CurrentSite {
    tabId: number | null;
    url: string | null;
    ruleId: string | null;
    ruleName: string | null;
    pattern: string | null;
}

export function currentSite(
    config: Config,
    tab: { id?: number; url?: string } | null,
): CurrentSite {
    const tabId = tab?.id ?? null;
    const url = tab?.url ?? null;
    if (url === null) {
        return { tabId, url: null, ruleId: null, ruleName: null, pattern: null };
    }

    const match = ruleForUrl(url, config.rules);
    if (!match) {
        return { tabId, url, ruleId: null, ruleName: null, pattern: null };
    }

    return {
        tabId,
        url,
        ruleId: match.rule.id,
        ruleName: match.rule.name,
        pattern: match.pattern,
    };
}

export type ExemptionView =
    | { kind: 'none' }
    | { kind: 'other'; ruleId: string }
    | { kind: 'pending'; startsInSeconds: number }
    | { kind: 'active'; allowanceLeftSeconds: number };

export function exemptionView(
    runtime: Runtime,
    evaluation: Evaluation,
    tabId: number | null,
    now: number,
): ExemptionView {
    const exemption = runtime.exemption;
    if (!exemption) return { kind: 'none' };
    if (tabId === null || exemption.tabId !== tabId) {
        return { kind: 'other', ruleId: exemption.ruleId };
    }
    if (exemption.startsAt <= now) {
        return { kind: 'active', allowanceLeftSeconds: evaluation.exemptLeftSeconds };
    }
    return {
        kind: 'pending',
        startsInSeconds: Math.max(0, Math.ceil((exemption.startsAt - now) / 1_000)),
    };
}

export function progressFraction(used: number, budget: number): number {
    if (!Number.isFinite(budget) || budget <= 0) return used > 0 ? 1 : 0;
    return Math.max(0, Math.min(1, used / budget));
}

export interface RuleSummary {
    id: string;
    name: string;
    usedSeconds: number;
    budgetSeconds: number;
    remainingSeconds: number;
    fraction: number;
    blocked: boolean;
}

/** Enabled rules with today's usage, busiest first. */
export function ruleSummaries(config: Config, evaluation: Evaluation): RuleSummary[] {
    const rows: RuleSummary[] = [];
    for (const rule of config.rules) {
        if (!rule.enabled) continue;
        const status = evaluation.rules[rule.id];
        if (!status) continue;
        rows.push({
            id: rule.id,
            name: rule.name,
            usedSeconds: status.usedTodaySeconds,
            budgetSeconds: status.todayBudgetSeconds,
            remainingSeconds: status.remainingTodaySeconds,
            fraction: progressFraction(status.usedTodaySeconds, status.todayBudgetSeconds),
            blocked: status.block !== null,
        });
    }

    return rows.sort((a, b) => b.usedSeconds - a.usedSeconds || a.name.localeCompare(b.name));
}

export interface FocusView {
    active: boolean;
    remainingSeconds: number;
}

export function focusView(focus: Focus | null, now: number): FocusView {
    if (!focus || focus.endsAt <= now) return { active: false, remainingSeconds: 0 };
    return { active: true, remainingSeconds: Math.ceil((focus.endsAt - now) / 1_000) };
}

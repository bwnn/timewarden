/**
 * Pure weekly/group budget math.
 *
 * Everything here is derived from storage snapshots plus the current time so
 * the live status, the block state and the alarm schedule all agree on when a
 * budget runs out.
 */

import { findEnabledGroupForRule } from './groups';
import type { DailyUsage, DayOfWeek, DomainConfig, DomainUsage, SiteGroup } from './types';
import {
    formatDate,
    getCurrentPeriodDate,
    getDayOfWeekForDate,
    getEffectiveLimit,
    getEffectiveResetTime,
    parseTimeString,
} from './utils';

/** Which budget is the tightest for a rule. */
export type BudgetBinding = 'daily' | 'weekly' | 'group' | 'groupWeekly';

export interface BudgetInput {
    /** The rule being evaluated. */
    rule: DomainConfig;
    /** The rule's usage entry for its current period (null when unseen). */
    ruleUsage: DomainUsage | null;
    /** The full rolling usage history. */
    usage: DailyUsage[];
    /** All configured site groups. */
    groups: SiteGroup[];
    /**
     * Current period date ("YYYY-MM-DD") of every ENABLED configured rule.
     * Disabled rules are omitted, which is how they stay out of group sums.
     */
    periodDatesByRule: Record<string, string>;
    /** Day the weekly window starts on. */
    weekStartDay: DayOfWeek;
    /**
     * Seconds of active tracking that are not persisted yet, keyed by rule.
     * Only enabled, tracked rules belong here.
     */
    inFlightByRule?: Record<string, number>;
}

export interface BudgetResult {
    /** Smallest remaining time. May be negative when a budget is overspent. */
    remainingSeconds: number;
    /** Which budget produced `remainingSeconds`. Ties prefer the earlier budget. */
    binding: BudgetBinding;
    /** Total size of the binding budget. */
    limitSeconds: number;
    /** Remaining daily time from the period snapshot. */
    dailyRemainingSeconds: number;
    /** Remaining weekly time for this rule (null = no weekly limit). */
    weeklyRemainingSeconds: number | null;
    /** Remaining shared daily time for the rule's group (null = no group daily limit). */
    groupRemainingSeconds: number | null;
    /** Remaining shared weekly time for the rule's group (null = no group weekly limit). */
    groupWeeklyRemainingSeconds: number | null;
    /** The enabled group the rule belongs to, if any. */
    group: SiteGroup | null;
}

// ============================================================
// Date arithmetic
// ============================================================

/** Parse a "YYYY-MM-DD" string as a local calendar date. */
export function parseLocalDate(date: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) return null;
    const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return formatDate(parsed) === date ? parsed : null;
}

/**
 * The most recent `weekStartDay` on or before `periodDate`.
 * Uses local date arithmetic so DST and timezone offsets cannot shift the day.
 */
export function getWeekStartDate(periodDate: string, weekStartDay: DayOfWeek): string {
    const date = parseLocalDate(periodDate);
    const target = Number(weekStartDay);
    if (!date || !Number.isInteger(target) || target < 0 || target > 6) {
        return periodDate;
    }

    const diff = (date.getDay() - target + 7) % 7;
    date.setDate(date.getDate() - diff);
    return formatDate(date);
}

/**
 * The next weekly reset moment for a rule: the start of the next
 * `weekStartDay` period, at the rule's effective reset time for that weekday.
 *
 * A week starts with the *period* that begins on `weekStartDay`, so this reuses
 * the same reset-time resolution as `getCurrentPeriodDate`.
 */
export function getNextWeekStartReset(
    config: DomainConfig,
    globalResetTime: string,
    weekStartDay: DayOfWeek,
    now: Date = new Date(),
): Date | null {
    const periodDate = getCurrentPeriodDate(config, globalResetTime, now);
    const weekStart = getWeekStartDate(periodDate, weekStartDay);
    const next = parseLocalDate(weekStart);
    if (!next) return null;

    next.setDate(next.getDate() + 7);
    const day = String(next.getDay()) as DayOfWeek;
    const reset = parseTimeString(getEffectiveResetTime(config, day, globalResetTime));
    if (!reset) return null;

    next.setHours(reset.hours, reset.minutes, 0, 0);
    return next;
}

// ============================================================
// Usage sums
// ============================================================

/**
 * Total time a rule spent between `weekStart` and `currentPeriodDate`
 * (inclusive) across the stored usage history.
 */
export function ruleWeeklyUsage(
    usage: DailyUsage[],
    rule: string,
    weekStart: string,
    currentPeriodDate: string,
): number {
    let total = 0;
    for (const day of usage) {
        if (day.date < weekStart || day.date > currentPeriodDate) continue;
        const entry = day.domains.find((domain) => domain.domain === rule);
        if (entry) total += entry.timeSpentSeconds;
    }
    return total;
}

/**
 * Total time the group's enabled members spent in their own current periods.
 *
 * `periodDatesByRule` only contains enabled rules, so disabled members are
 * excluded automatically and members contribute from their own period date.
 */
export function groupDailyUsage(
    usage: DailyUsage[],
    group: SiteGroup,
    periodDatesByRule: Record<string, string>,
): number {
    let total = 0;
    for (const member of group.members) {
        const periodDate = periodDatesByRule[member];
        if (!periodDate) continue;
        const entry = usage
            .find((day) => day.date === periodDate)
            ?.domains.find((domain) => domain.domain === member);
        if (entry) total += entry.timeSpentSeconds;
    }
    return total;
}

/**
 * Total time the group's enabled members spent in the current week.
 *
 * Each member uses the week that contains its OWN current period, so members
 * with different reset times still contribute their own week.
 */
export function groupWeeklyUsage(
    usage: DailyUsage[],
    group: SiteGroup,
    periodDatesByRule: Record<string, string>,
    weekStartDay: DayOfWeek,
): number {
    let total = 0;
    for (const member of group.members) {
        const periodDate = periodDatesByRule[member];
        if (!periodDate) continue;
        const weekStart = getWeekStartDate(periodDate, weekStartDay);
        total += ruleWeeklyUsage(usage, member, weekStart, periodDate);
    }
    return total;
}

// ============================================================
// Budget computation
// ============================================================

/**
 * Map every enabled rule to its current period date.
 *
 * Disabled rules are deliberately omitted: group sums only walk this map, so a
 * disabled site never counts toward a group budget.
 */
export function buildPeriodDatesByRule(
    domains: readonly DomainConfig[],
    globalResetTime: string,
    now: Date = new Date(),
): Record<string, string> {
    const dates: Record<string, string> = {};
    for (const config of domains) {
        if (!config.enabled) continue;
        dates[config.domain] = getCurrentPeriodDate(config, globalResetTime, now);
    }
    return dates;
}

/**
 * Compute the effective remaining time for a rule.
 *
 * The result is the minimum of the rule's daily budget, its weekly budget, its
 * group's daily budget and its group's weekly budget. Ties prefer the earlier
 * budget in that order (`daily` > `weekly` > `group` > `groupWeekly`).
 */
export function computeBudget(input: BudgetInput): BudgetResult {
    const inFlight = input.inFlightByRule ?? {};
    const ruleInFlight = inFlight[input.rule.domain] ?? 0;
    const periodDate = input.periodDatesByRule[input.rule.domain];

    const dailyLimit =
        input.ruleUsage?.limitSeconds ??
        (periodDate
            ? getEffectiveLimit(input.rule, getDayOfWeekForDate(periodDate))
            : input.rule.dailyLimitSeconds);
    const dailySpent = input.ruleUsage?.timeSpentSeconds ?? 0;
    const dailyRemaining = dailyLimit - dailySpent - ruleInFlight;

    let weeklyRemaining: number | null = null;
    if (input.rule.weeklyLimitSeconds != null && periodDate) {
        const weekStart = getWeekStartDate(periodDate, input.weekStartDay);
        const weeklyUsed = ruleWeeklyUsage(input.usage, input.rule.domain, weekStart, periodDate);
        weeklyRemaining = input.rule.weeklyLimitSeconds - weeklyUsed - ruleInFlight;
    }

    const group = findEnabledGroupForRule(input.groups, input.rule.domain) ?? null;
    let groupRemaining: number | null = null;
    let groupWeeklyRemaining: number | null = null;

    if (group) {
        const groupInFlight = group.members.reduce(
            (total, member) => total + (inFlight[member] ?? 0),
            0,
        );

        if (group.dailyLimitSeconds != null) {
            groupRemaining =
                group.dailyLimitSeconds -
                groupDailyUsage(input.usage, group, input.periodDatesByRule) -
                groupInFlight;
        }

        if (group.weeklyLimitSeconds != null) {
            groupWeeklyRemaining =
                group.weeklyLimitSeconds -
                groupWeeklyUsage(input.usage, group, input.periodDatesByRule, input.weekStartDay) -
                groupInFlight;
        }
    }

    const candidates: Array<{ binding: BudgetBinding; remaining: number; limit: number }> = [
        { binding: 'daily', remaining: dailyRemaining, limit: dailyLimit },
    ];

    if (weeklyRemaining !== null) {
        candidates.push({
            binding: 'weekly',
            remaining: weeklyRemaining,
            limit: input.rule.weeklyLimitSeconds as number,
        });
    }
    if (groupRemaining !== null) {
        candidates.push({
            binding: 'group',
            remaining: groupRemaining,
            limit: group?.dailyLimitSeconds as number,
        });
    }
    if (groupWeeklyRemaining !== null) {
        candidates.push({
            binding: 'groupWeekly',
            remaining: groupWeeklyRemaining,
            limit: group?.weeklyLimitSeconds as number,
        });
    }

    let best = candidates[0];
    for (const candidate of candidates) {
        // Strictly smaller keeps the earlier budget on ties.
        if (candidate.remaining < best.remaining) best = candidate;
    }

    return {
        remainingSeconds: best.remaining,
        binding: best.binding,
        limitSeconds: best.limit,
        dailyRemainingSeconds: dailyRemaining,
        weeklyRemainingSeconds: weeklyRemaining,
        groupRemainingSeconds: groupRemaining,
        groupWeeklyRemainingSeconds: groupWeeklyRemaining,
        group,
    };
}

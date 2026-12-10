/**
 * The single evaluation pass: given config + stored days + runtime state and a
 * timestamp, decide every rule's budget, block and grace state, plus the next
 * moment any of it could change without a new browser event.
 *
 * Shared totals are built once (today's entry, this week's earlier days), then
 * each enabled rule is evaluated from them, so cost is O(rules + days).
 */

import type { BlockReason, Config, Day, Focus, Rule, RuleDay, Runtime, TrackReason } from './model';
import { nextThresholdAt } from './notify';
import { dayFor, nextResetMs, nextWeekResetMs, weekDates } from './periods';
import { matchingRules } from './rules';
import { isInBlockWindow, nextScheduleBoundary } from './schedule';

export interface EvalInput {
    config: Config;
    days: readonly Day[];
    runtime: Runtime;
    now: number;
}

export interface RuleStatus {
    ruleId: string;
    /** Includes in-flight seconds. */
    usedTodaySeconds: number;
    usedWeekSeconds: number;
    /** Snapshotted limit, or the config value when there is no entry today. */
    dailyLimitSeconds: number;
    weeklyLimitSeconds: number | null;
    todayBudgetSeconds: number;
    cappedByWeekly: boolean;
    remainingTodaySeconds: number;
    remainingWeekSeconds: number | null;
    tracking: TrackReason | null;
    /** Budget exhausted but shielded by grace. */
    grace: { endsAt: number } | null;
    block: { reason: BlockReason; until: number | null } | null;
}

export interface Evaluation {
    now: number;
    today: string;
    weekDates: string[];
    /** Enabled rules only. */
    rules: Record<string, RuleStatus>;
    /** Only while a session is active. */
    focus: Focus | null;
    exemption: { ruleId: string; tabId: number; active: boolean; startsAt: number } | null;
    /** Allowance minus today's exempt seconds and in-flight exempt time. */
    exemptLeftSeconds: number;
    /** Earliest future ms when any output could change with no new events. */
    nextChangeAt: number | null;
}

interface SharedTotals {
    today: string;
    weekDates: string[];
    todayDay: Day | null;
    earlierWeekSeconds: Record<string, number>;
    firedKeys: Map<string, Set<string>>;
}

function buildTotals(config: Config, days: readonly Day[], now: number): SharedTotals {
    const today = dayFor(now, config.settings.resetTime);
    const dates = weekDates(today, config.settings.weekStartDay);
    const daysByDate = new Map(days.map((day) => [day.date, day]));

    const earlierWeekSeconds: Record<string, number> = {};
    for (const date of dates) {
        if (date === today) continue;
        const day = daysByDate.get(date);
        if (!day) continue;
        for (const [ruleId, ruleDay] of Object.entries(day.rules)) {
            earlierWeekSeconds[ruleId] = (earlierWeekSeconds[ruleId] ?? 0) + ruleDay.seconds;
        }
    }

    // Daily keys only count for today; weekly keys for any day this week.
    const firedKeys = new Map<string, Set<string>>();
    for (const date of dates) {
        const day = daysByDate.get(date);
        if (!day) continue;
        for (const [ruleId, ruleDay] of Object.entries(day.rules)) {
            let keys = firedKeys.get(ruleId);
            if (!keys) {
                keys = new Set();
                firedKeys.set(ruleId, keys);
            }
            for (const key of ruleDay.notified) {
                if (date !== today && key.startsWith('daily:')) continue;
                keys.add(key);
            }
        }
    }

    return {
        today,
        weekDates: dates,
        todayDay: daysByDate.get(today) ?? null,
        earlierWeekSeconds,
        firedKeys,
    };
}

function inFlightSeconds(runtime: Runtime, ruleId: string, now: number): number {
    const tracking = runtime.tracking[ruleId];
    if (!tracking) return 0;
    return Math.max(0, (now - tracking.startedAt) / 1_000);
}

function evaluateRule(
    rule: Rule,
    totals: SharedTotals,
    config: Config,
    runtime: Runtime,
    now: number,
    focus: Focus | null,
): RuleStatus {
    const ruleDay: RuleDay | null = totals.todayDay?.rules[rule.id] ?? null;
    const earlier = totals.earlierWeekSeconds[rule.id] ?? 0;
    const inFlight = inFlightSeconds(runtime, rule.id, now);

    const dailyLimitSeconds = ruleDay?.limits.dailySeconds ?? rule.dailyLimitSeconds;
    const weeklyLimitSeconds = ruleDay ? ruleDay.limits.weeklySeconds : rule.weeklyLimitSeconds;

    const usedTodaySeconds = (ruleDay?.seconds ?? 0) + inFlight;
    const usedWeekSeconds = earlier + usedTodaySeconds;

    const weeklyLeftAtDayStart = weeklyLimitSeconds === null ? null : weeklyLimitSeconds - earlier;
    const todayBudgetSeconds =
        weeklyLeftAtDayStart === null
            ? dailyLimitSeconds
            : Math.min(dailyLimitSeconds, weeklyLeftAtDayStart);
    const cappedByWeekly =
        weeklyLeftAtDayStart !== null && weeklyLeftAtDayStart < dailyLimitSeconds;

    const remainingTodaySeconds = Math.max(0, todayBudgetSeconds - usedTodaySeconds);
    const remainingWeekSeconds =
        weeklyLimitSeconds === null ? null : Math.max(0, weeklyLimitSeconds - usedWeekSeconds);

    const graceRecord = runtime.grace[rule.id];
    const graceActive =
        graceRecord !== undefined && graceRecord.date === totals.today && now < graceRecord.endsAt;
    const exhausted = remainingTodaySeconds <= 0;

    let block: RuleStatus['block'] = null;
    let grace: RuleStatus['grace'] = null;

    if (exhausted && graceActive) {
        grace = { endsAt: graceRecord.endsAt };
    } else if (exhausted) {
        block = cappedByWeekly
            ? {
                  reason: 'weekly',
                  until: nextWeekResetMs(
                      now,
                      config.settings.resetTime,
                      config.settings.weekStartDay,
                  ),
              }
            : { reason: 'limit', until: nextResetMs(now, config.settings.resetTime) };
    }

    // Grace shields only the budget reasons: schedule and focus still apply.
    if (!block && rule.schedules.length > 0) {
        const window = isInBlockWindow(rule.schedules, new Date(now));
        if (window.active) block = { reason: 'schedule', until: window.endsAt.getTime() };
    }
    if (!block && focus) block = { reason: 'focus', until: focus.endsAt };

    const tracking = runtime.tracking[rule.id];

    return {
        ruleId: rule.id,
        usedTodaySeconds,
        usedWeekSeconds,
        dailyLimitSeconds,
        weeklyLimitSeconds,
        todayBudgetSeconds,
        cappedByWeekly,
        remainingTodaySeconds,
        remainingWeekSeconds,
        tracking: tracking ? tracking.reason : null,
        grace,
        block,
    };
}

function exemptionRemaining(
    config: Config,
    totals: SharedTotals,
    runtime: Runtime,
    now: number,
): number {
    const used = totals.todayDay?.exemptSeconds ?? 0;
    const exemption = runtime.exemption;
    const inFlight =
        exemption !== null && exemption.countingSince !== null
            ? Math.max(0, (now - exemption.countingSince) / 1_000)
            : 0;
    return Math.max(0, config.settings.exemption.allowanceSeconds - used - inFlight);
}

function earliestChange(
    config: Config,
    runtime: Runtime,
    now: number,
    statuses: Record<string, RuleStatus>,
    totals: SharedTotals,
    focus: Focus | null,
    exemptLeftSeconds: number,
): number | null {
    let next: number | null = null;
    const consider = (at: number | null | undefined): void => {
        if (at == null || !Number.isFinite(at) || at <= now) return;
        if (next === null || at < next) next = at;
    };

    for (const rule of config.rules) {
        if (!rule.enabled) continue;
        const status = statuses[rule.id];
        if (!status) continue;

        if (status.tracking !== null && status.block === null && status.grace === null) {
            consider(now + status.remainingTodaySeconds * 1_000);
            const fired = totals.firedKeys.get(rule.id) ?? EMPTY_KEYS;
            consider(nextThresholdAt(rule, config.settings, status, fired, now));
        }

        if (rule.schedules.length > 0) {
            const boundary = nextScheduleBoundary(rule.schedules, new Date(now));
            consider(boundary?.getTime());
        }
    }

    for (const grace of Object.values(runtime.grace)) {
        if (grace.date === totals.today) consider(grace.endsAt);
    }

    if (focus) consider(focus.endsAt);

    const exemption = runtime.exemption;
    if (exemption) {
        consider(exemption.startsAt);
        if (exemption.countingSince !== null && exemptLeftSeconds > 0) {
            consider(now + exemptLeftSeconds * 1_000);
        }
    }

    consider(nextResetMs(now, config.settings.resetTime));
    return next;
}

const EMPTY_KEYS: ReadonlySet<string> = new Set();

export function evaluate(input: EvalInput): Evaluation {
    const { config, days, runtime, now } = input;
    const totals = buildTotals(config, days, now);
    const focus = runtime.focus && runtime.focus.endsAt > now ? runtime.focus : null;

    const rules: Record<string, RuleStatus> = {};
    for (const rule of config.rules) {
        if (!rule.enabled) continue;
        rules[rule.id] = evaluateRule(rule, totals, config, runtime, now, focus);
    }

    const exemption = runtime.exemption;
    const exemptLeftSeconds = exemptionRemaining(config, totals, runtime, now);

    return {
        now,
        today: totals.today,
        weekDates: totals.weekDates,
        rules,
        focus,
        exemption: exemption
            ? {
                  ruleId: exemption.ruleId,
                  tabId: exemption.tabId,
                  active: exemption.startsAt <= now,
                  startsAt: exemption.startsAt,
              }
            : null,
        exemptLeftSeconds,
        nextChangeAt: earliestChange(config, runtime, now, rules, totals, focus, exemptLeftSeconds),
    };
}

/**
 * The most specific matching rule that is currently blocked, or null. A
 * blocked broader rule still blocks a URL whose own (more specific) rule is
 * not blocked.
 */
export function isUrlBlocked(
    url: string,
    config: Config,
    evaluation: Evaluation,
): { rule: Rule; reason: BlockReason } | null {
    for (const rule of matchingRules(url, config.rules)) {
        const status = evaluation.rules[rule.id];
        if (status?.block) return { rule, reason: status.block.reason };
    }
    return null;
}

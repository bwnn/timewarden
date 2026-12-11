/**
 * Minimal dashboard aggregation over a date range.
 *
 * The full dashboard (charts, sessions, insights) comes in the next PR; this
 * module already answers the one table it shows today.
 */

import type { Evaluation } from '$core/evaluate';
import type { Config, Day } from '$core/model';
import { addDays } from '$core/periods';

export const DASHBOARD_RANGES = [7, 14, 30] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

/** The last `days` local dates, oldest first, ending at `today`. */
export function rangeDates(today: string, days: number): string[] {
    const dates: string[] = [];
    for (let offset = days - 1; offset >= 0; offset -= 1) {
        dates.push(addDays(today, -offset));
    }
    return dates;
}

export interface RuleRow {
    id: string;
    name: string;
    patterns: string[];
    /** Includes in-flight time. */
    todaySeconds: number;
    totalSeconds: number;
    averageSeconds: number;
    blocks: number;
    enabled: boolean;
}

/** One row per configured rule, in config order. */
export function buildRuleRows(
    config: Config,
    days: readonly Day[],
    evaluation: Evaluation,
    rangeDays: number,
): RuleRow[] {
    const dates = rangeDates(evaluation.today, rangeDays);
    const byDate = new Map(days.map((day) => [day.date, day]));

    return config.rules.map((rule) => {
        const todayRuleDay = byDate.get(evaluation.today)?.rules[rule.id];
        let totalSeconds = 0;
        let blocks = 0;

        for (const date of dates) {
            if (date === evaluation.today) continue;
            const ruleDay = byDate.get(date)?.rules[rule.id];
            if (!ruleDay) continue;
            totalSeconds += ruleDay.seconds;
            blocks += ruleDay.blocks;
        }

        const status = evaluation.rules[rule.id];
        const todaySeconds = status?.usedTodaySeconds ?? todayRuleDay?.seconds ?? 0;

        return {
            id: rule.id,
            name: rule.name,
            patterns: [...rule.patterns],
            todaySeconds,
            totalSeconds: totalSeconds + todaySeconds,
            averageSeconds: rangeDays > 0 ? (totalSeconds + todaySeconds) / rangeDays : 0,
            blocks: blocks + (todayRuleDay?.blocks ?? 0),
            enabled: rule.enabled,
        };
    });
}

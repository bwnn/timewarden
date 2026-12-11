/**
 * Dashboard aggregation: pure functions over the config, the stored days and
 * the evaluation for the selected range.
 *
 * Today's in-flight seconds live in the evaluation, not in storage, so every
 * number that covers today folds `usedTodaySeconds` in exactly once. The
 * functions stay free of Svelte and browser APIs so they are unit-testable in
 * Node; the dashboard components only render their output.
 */

import type { Evaluation } from '$core/evaluate';
import { formatDate, formatDuration } from '$core/format';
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

interface RangePoint {
    date: string;
    /** ruleId -> seconds, with today's in-flight time folded in. */
    seconds: Map<string, number>;
}

interface RangeWindow {
    dates: string[];
    points: RangePoint[];
    ruleIds: string[];
    totals: Map<string, number>;
}

/**
 * One shared view of the selected range: every date in order, every rule id
 * seen in config or data, and today's seconds taken from the evaluation so
 * in-flight time is counted once and not on top of stored time.
 */
function buildRangeWindow(
    config: Config,
    days: readonly Day[],
    evaluation: Evaluation,
    rangeDays: number,
): RangeWindow {
    const dates = rangeDates(evaluation.today, rangeDays);
    const daysByDate = new Map(days.map((day) => [day.date, day]));

    const configured = config.rules.map((rule) => rule.id);
    const configuredSet = new Set(configured);
    const extra = new Set<string>();
    for (const date of dates) {
        const day = daysByDate.get(date);
        for (const id of Object.keys(day?.rules ?? {})) extra.add(id);
    }
    for (const id of Object.keys(evaluation.rules)) extra.add(id);

    const ruleIds = [...configured];
    for (const id of [...extra].sort()) {
        if (!configuredSet.has(id)) ruleIds.push(id);
    }

    const totals = new Map<string, number>();
    const points: RangePoint[] = dates.map((date) => {
        const day = daysByDate.get(date);
        const seconds = new Map<string, number>();
        for (const id of ruleIds) {
            const stored = day?.rules[id]?.seconds ?? 0;
            const status = date === evaluation.today ? evaluation.rules[id] : undefined;
            const value = status ? status.usedTodaySeconds : stored;
            seconds.set(id, value);
            totals.set(id, (totals.get(id) ?? 0) + value);
        }
        return { date, seconds };
    });

    return { dates, points, ruleIds, totals };
}

function ruleFor(config: Config, id: string) {
    return config.rules.find((rule) => rule.id === id) ?? null;
}

function chartLabel(config: Config, id: string): string {
    const rule = ruleFor(config, id);
    if (rule) return rule.name;
    return `Deleted rule ${id.slice(0, 8)}`;
}

export interface SiteShare {
    site: string;
    seconds: number;
    /** 0–1 of this rule's per-site total. */
    share: number;
}

export interface RuleRow {
    id: string;
    name: string;
    /** True for a rule id that only exists in stored days. */
    deleted: boolean;
    patterns: string[];
    enabled: boolean;
    totalSeconds: number;
    averageSeconds: number;
    sessions: number;
    longestSessionSeconds: number;
    visits: number;
    blocks: number;
    /** Includes in-flight time. */
    todaySeconds: number;
    /** Snapshot budget for enabled rules, else null (no meter). */
    todayBudgetSeconds: number | null;
    /** Per-site totals over the range, busiest first. */
    bySite: SiteShare[];
}

/** One row per configured rule plus every deleted rule id with data in range. */
export function buildRuleRows(
    config: Config,
    days: readonly Day[],
    evaluation: Evaluation,
    rangeDays: number,
): RuleRow[] {
    const window = buildRangeWindow(config, days, evaluation, rangeDays);
    const daysByDate = new Map(days.map((day) => [day.date, day]));
    const todayPoint = window.points[window.points.length - 1];

    return window.ruleIds.map((id) => {
        const rule = ruleFor(config, id);
        const bySiteTotals = new Map<string, number>();
        let sessions = 0;
        let longestSessionSeconds = 0;
        let visits = 0;
        let blocks = 0;

        for (const date of window.dates) {
            const ruleDay = daysByDate.get(date)?.rules[id];
            if (!ruleDay) continue;
            sessions += ruleDay.sessions;
            longestSessionSeconds = Math.max(longestSessionSeconds, ruleDay.longestSessionSeconds);
            visits += ruleDay.visits;
            blocks += ruleDay.blocks;
            for (const [site, seconds] of Object.entries(ruleDay.bySite)) {
                bySiteTotals.set(site, (bySiteTotals.get(site) ?? 0) + seconds);
            }
        }

        const siteSum = [...bySiteTotals.values()].reduce((sum, value) => sum + value, 0);
        const bySite = [...bySiteTotals.entries()]
            .map(([site, seconds]) => ({
                site,
                seconds,
                share: siteSum > 0 ? seconds / siteSum : 0,
            }))
            .sort((a, b) => b.seconds - a.seconds || a.site.localeCompare(b.site));

        const totalSeconds = window.totals.get(id) ?? 0;
        const status = evaluation.rules[id];

        return {
            id,
            name: rule?.name ?? 'Deleted rule',
            deleted: rule === null,
            patterns: rule ? [...rule.patterns] : [],
            enabled: rule?.enabled ?? false,
            totalSeconds,
            averageSeconds: rangeDays > 0 ? totalSeconds / rangeDays : 0,
            sessions,
            longestSessionSeconds,
            visits,
            blocks,
            todaySeconds: todayPoint?.seconds.get(id) ?? 0,
            todayBudgetSeconds: status ? status.todayBudgetSeconds : null,
            bySite,
        };
    });
}

export type RuleSort = 'total' | 'name';

/** Default: busiest first. Name sort is ascending; ties fall back to totals. */
export function sortRuleRows(rows: readonly RuleRow[], sort: RuleSort): RuleRow[] {
    const sorted = [...rows];
    if (sort === 'name') {
        sorted.sort(
            (a, b) =>
                a.name.localeCompare(b.name) ||
                b.totalSeconds - a.totalSeconds ||
                a.id.localeCompare(b.id),
        );
    } else {
        sorted.sort(
            (a, b) =>
                b.totalSeconds - a.totalSeconds ||
                a.name.localeCompare(b.name) ||
                a.id.localeCompare(b.id),
        );
    }
    return sorted;
}

export interface DashboardSummary {
    /** Every rule, including deleted ones, over every day in range. */
    totalSeconds: number;
    /** Total divided by the days in range, zero days included. */
    averageSeconds: number;
    /** Days where every rule with activity stayed within its snapshot limit. */
    daysWithinBudget: number;
    rangeDays: number;
    /** Sum of RuleDay.blocks over the range. */
    budgetBlocks: number;
}

export function buildSummary(
    config: Config,
    days: readonly Day[],
    evaluation: Evaluation,
    rangeDays: number,
): DashboardSummary {
    const window = buildRangeWindow(config, days, evaluation, rangeDays);
    const daysByDate = new Map(days.map((day) => [day.date, day]));

    let totalSeconds = 0;
    let budgetBlocks = 0;
    let daysWithinBudget = 0;

    for (const point of window.points) {
        let withinBudget = true;
        for (const [id, used] of point.seconds) {
            totalSeconds += used;
            const limits = daysByDate.get(point.date)?.rules[id]?.limits;
            if (used > 0 && limits && used > limits.dailySeconds) withinBudget = false;
        }
        const ruleDays = daysByDate.get(point.date)?.rules ?? {};
        for (const ruleDay of Object.values(ruleDays)) budgetBlocks += ruleDay.blocks;
        if (withinBudget) daysWithinBudget += 1;
    }

    return {
        totalSeconds,
        averageSeconds: rangeDays > 0 ? totalSeconds / rangeDays : 0,
        daysWithinBudget,
        rangeDays,
        budgetBlocks,
    };
}

export type ChartTone = 1 | 2 | 3 | 4 | 5;

export interface ChartSeries {
    /** A rule id, or `__other__` for the summed remainder. */
    id: string;
    label: string;
    tone: ChartTone;
    totalSeconds: number;
}

export interface ChartSegment {
    id: string;
    label: string;
    tone: ChartTone;
    seconds: number;
}

export interface ChartBar {
    date: string;
    /** "Mon, Jan 5" for tooltips and the table. */
    label: string;
    totalSeconds: number;
    /** One entry per series, in legend order; zeros included. */
    segments: ChartSegment[];
    /** Full spoken summary, for the focusable bar. */
    ariaLabel: string;
}

export interface DailyChartData {
    dates: string[];
    series: ChartSeries[];
    bars: ChartBar[];
    /** Y axis values including 0, ascending. */
    ticks: number[];
    /** Largest bar total in seconds. */
    maxSeconds: number;
    /** Indexes into `dates` that get an X label. */
    labelIndexes: number[];
}

const OTHER_ID = '__other__';
const TOP_SERIES = 4;

/** One bar per date, stacked by rule, with the top four rules then Other. */
export function buildDailyChart(
    config: Config,
    days: readonly Day[],
    evaluation: Evaluation,
    rangeDays: number,
): DailyChartData {
    const window = buildRangeWindow(config, days, evaluation, rangeDays);

    const ranked = [...window.totals.entries()]
        .filter(([, total]) => total > 0)
        .sort(
            (a, b) =>
                b[1] - a[1] ||
                chartLabel(config, a[0]).localeCompare(chartLabel(config, b[0])) ||
                a[0].localeCompare(b[0]),
        );

    const series: ChartSeries[] = ranked.slice(0, TOP_SERIES).map(([id, totalSeconds], index) => ({
        id,
        label: chartLabel(config, id),
        tone: (index + 1) as ChartTone,
        totalSeconds,
    }));

    const remainder = ranked.slice(TOP_SERIES);
    const remainderTotal = remainder.reduce((sum, [, total]) => sum + total, 0);
    if (remainderTotal > 0) {
        series.push({
            id: OTHER_ID,
            label: 'Other',
            tone: 5,
            totalSeconds: remainderTotal,
        });
    }

    let maxSeconds = 0;
    const bars: ChartBar[] = window.points.map((point) => {
        const segments: ChartSegment[] = series.map((entry) => {
            const seconds =
                entry.id === OTHER_ID
                    ? remainder.reduce((sum, [id]) => sum + (point.seconds.get(id) ?? 0), 0)
                    : (point.seconds.get(entry.id) ?? 0);
            return {
                id: entry.id,
                label: entry.label,
                tone: entry.tone,
                seconds,
            };
        });

        const total = segments.reduce((sum, segment) => sum + segment.seconds, 0);
        maxSeconds = Math.max(maxSeconds, total);
        const label = formatDate(point.date);
        const parts = segments
            .filter((segment) => segment.seconds > 0)
            .map((segment) => `${segment.label} ${formatDuration(segment.seconds, 'long')}`);
        const summary =
            total > 0
                ? `${formatDuration(total, 'long')}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`
                : 'no activity';

        return {
            date: point.date,
            label,
            totalSeconds: total,
            segments,
            ariaLabel: `${label}: ${summary}`,
        };
    });

    return {
        dates: window.dates,
        series,
        bars,
        ticks: niceScale(maxSeconds).ticks,
        maxSeconds,
        labelIndexes: xLabelIndexes(window.dates.length),
    };
}

const NICE_STEPS = [
    1, 2, 5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1_200, 1_800, 2_400, 3_600, 5_400, 7_200,
    10_800, 21_600, 43_200, 86_400, 172_800,
];

export interface AxisScale {
    /** Axis maximum, a whole number of steps above the data. */
    top: number;
    /** Values including 0, ascending. */
    ticks: number[];
}

/**
 * 3–4 round intervals above the baseline, so 4–5 gridline values including 0.
 * Steps are whole durations (seconds early on, then whole minutes).
 */
export function niceScale(maxSeconds: number): AxisScale {
    const target = Number.isFinite(maxSeconds) && maxSeconds > 0 ? maxSeconds : 3_600;
    const step = NICE_STEPS.find((candidate) => Math.ceil(target / candidate) <= 4) ?? 172_800;
    const top = Math.ceil(target / step) * step;
    const ticks: number[] = [];
    for (let value = 0; value <= top; value += step) ticks.push(value);
    return { top, ticks };
}

/** Which bar indexes get an X label: every bar up to 14 days, every fifth for 30. */
export function xLabelIndexes(count: number): number[] {
    if (count <= 0) return [];
    const every = count <= 7 ? 1 : count <= 14 ? 2 : 5;
    const indexes: number[] = [];
    for (let index = count - 1; index >= 0; index -= every) indexes.unshift(index);
    return indexes;
}

export type HourMetric = 'time' | 'sessions';

export interface HourCell {
    hour: number;
    seconds: number;
    sessions: number;
    /** The metric the row is currently showing. */
    value: number;
    /** "12 AM" … "11 PM". */
    label: string;
    /** Full spoken label for screen readers. */
    ariaLabel: string;
}

export interface HourOfDayData {
    cells: HourCell[];
    maxValue: number;
    totalValue: number;
}

/** "12 AM", "1 PM", … "11 PM". */
export function hourLabel(hour: number): string {
    const normal = ((hour % 24) + 24) % 24;
    if (normal === 0) return '12 AM';
    if (normal < 12) return `${normal} AM`;
    if (normal === 12) return '12 PM';
    return `${normal - 12} PM`;
}

/**
 * Sum the per-hour buckets over the range. Today's in-flight seconds are not
 * in `secondsByHour` yet, so they are added to the current hour to keep the
 * row consistent with the range total.
 */
export function buildHourOfDay(
    days: readonly Day[],
    evaluation: Evaluation,
    rangeDays: number,
    metric: HourMetric,
    ruleId: string | null,
): HourOfDayData {
    const dates = new Set(rangeDates(evaluation.today, rangeDays));
    const seconds = new Array<number>(24).fill(0);
    const sessions = new Array<number>(24).fill(0);

    for (const day of days) {
        if (!dates.has(day.date)) continue;
        for (const [id, ruleDay] of Object.entries(day.rules)) {
            if (ruleId !== null && id !== ruleId) continue;
            for (let hour = 0; hour < 24; hour += 1) {
                seconds[hour] += ruleDay.secondsByHour[hour] ?? 0;
                sessions[hour] += ruleDay.sessionsByHour[hour] ?? 0;
            }
        }
    }

    const todayDay = days.find((day) => day.date === evaluation.today);
    const currentHour = new Date(evaluation.now).getHours();
    for (const [id, status] of Object.entries(evaluation.rules)) {
        if (ruleId !== null && id !== ruleId) continue;
        const stored = todayDay?.rules[id]?.seconds ?? 0;
        const inFlight = Math.max(0, status.usedTodaySeconds - stored);
        seconds[currentHour] += inFlight;
    }

    let maxValue = 0;
    let totalValue = 0;
    const cells: HourCell[] = seconds.map((value, hour) => {
        const sessionCount = sessions[hour];
        const shown = metric === 'time' ? value : sessionCount;
        maxValue = Math.max(maxValue, shown);
        totalValue += shown;
        const label = hourLabel(hour);
        const spoken =
            metric === 'time'
                ? formatDuration(value, 'long')
                : `${sessionCount} ${sessionCount === 1 ? 'session' : 'sessions'}`;
        return {
            hour,
            seconds: value,
            sessions: sessionCount,
            value: shown,
            label,
            ariaLabel: `${label}: ${spoken}`,
        };
    });

    return { cells, maxValue, totalValue };
}

export interface ExemptionUsage {
    rangeSeconds: number;
    todaySeconds: number;
}

export function buildExemption(
    days: readonly Day[],
    evaluation: Evaluation,
    rangeDays: number,
): ExemptionUsage {
    const dates = new Set(rangeDates(evaluation.today, rangeDays));
    let rangeSeconds = 0;
    let todaySeconds = 0;
    for (const day of days) {
        if (!dates.has(day.date)) continue;
        rangeSeconds += day.exemptSeconds;
        if (day.date === evaluation.today) todaySeconds = day.exemptSeconds;
    }
    return { rangeSeconds, todaySeconds };
}

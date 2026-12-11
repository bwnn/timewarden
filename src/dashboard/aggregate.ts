/**
 * Dashboard aggregation: pure functions over the config, the stored days, the
 * live runtime and the evaluation for the selected range.
 *
 * Time comes from the sessions: a rule's seconds are its sessions, a session
 * in the stats is a run of contiguous stretches, and per-site totals group the
 * stretches by the pattern that matched. Today's in-flight time lives in
 * `runtime.open`, so it is folded in as one more range ending at `now` — not
 * added on top of stored time. Totals across rules use `unionSeconds` so a URL
 * matching two rules is not counted twice.
 *
 * The functions stay free of Svelte and browser APIs so they are unit-testable
 * in Node; the dashboard components only render their output.
 */

import type { Evaluation } from '$core/evaluate';
import { formatDate, formatDuration } from '$core/format';
import type { BlockReason, Config, Day, RuleDay, Runtime, Session, Visit } from '$core/model';
import { addDays, dayStartMs } from '$core/periods';
import {
    closeOpen,
    type Range,
    runs,
    type SessionRun,
    splitByHour,
    unionSeconds,
} from '$core/sessions';

export const DASHBOARD_RANGES = [7, 14, 30] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

/** Fixed order for the blocked-by-reason breakdown. */
const BLOCK_REASON_ORDER: readonly BlockReason[] = [
    'dailyLimit',
    'weeklyLimit',
    'blockedHours',
    'focus',
];

/** The last `days` local dates, oldest first, ending at `today`. */
export function rangeDates(today: string, days: number): string[] {
    const dates: string[] = [];
    for (let offset = days - 1; offset >= 0; offset -= 1) {
        dates.push(addDays(today, -offset));
    }
    return dates;
}

/** One day in the range, with today's in-flight stretches already folded in. */
interface DayEntry {
    date: string;
    /** ruleId -> seconds. */
    seconds: Map<string, number>;
    /** ruleId -> site -> seconds. */
    bySite: Map<string, Map<string, number>>;
    /** ruleId -> closed stretches (in-flight ones closed at `now` for today). */
    sessions: Map<string, Session[]>;
    /** Every stretch that day, for the union total across rules. */
    ranges: Range[];
    ruleDays: RuleDay[];
    /** Successful and blocked navigations that day. */
    visits: Visit[];
    /** Seconds covered by all rules on this day, overlaps counted once. */
    totalSeconds: number;
}

interface RangeWindow {
    dates: string[];
    entries: DayEntry[];
    ruleIds: string[];
    /** ruleId -> seconds over the range. */
    totals: Map<string, number>;
    /** Seconds covered by all rules in the range, overlaps counted once. */
    totalSeconds: number;
}

function addSession(entry: DayEntry, session: Session): void {
    const seconds = (session.end - session.start) / 1_000;
    if (seconds <= 0) return;

    entry.seconds.set(session.ruleId, (entry.seconds.get(session.ruleId) ?? 0) + seconds);

    let sites = entry.bySite.get(session.ruleId);
    if (!sites) {
        sites = new Map();
        entry.bySite.set(session.ruleId, sites);
    }
    sites.set(session.site, (sites.get(session.site) ?? 0) + seconds);

    let sessions = entry.sessions.get(session.ruleId);
    if (!sessions) {
        sessions = [];
        entry.sessions.set(session.ruleId, sessions);
    }
    sessions.push(session);
    entry.ranges.push({ start: session.start, end: session.end });
}

/** Every open stretch, clamped to today and closed at `now`. */
function inFlightSessions(config: Config, runtime: Runtime, evaluation: Evaluation): Session[] {
    const todayStart = dayStartMs(evaluation.today, config.settings.resetTime);
    const sessions: Session[] = [];
    for (const open of runtime.open) {
        const start = Math.max(open.start, todayStart);
        const session = closeOpen({ ...open, start }, evaluation.now);
        if (session) sessions.push(session);
    }
    return sessions;
}

/**
 * One shared view of the selected range: every date in order, every rule id
 * seen in config or data, the per-rule totals and the union total.
 */
function buildRangeWindow(
    config: Config,
    days: readonly Day[],
    runtime: Runtime,
    evaluation: Evaluation,
    rangeDays: number,
): RangeWindow {
    const dates = rangeDates(evaluation.today, rangeDays);
    const daysByDate = new Map(days.map((day) => [day.date, day]));
    const inFlight = inFlightSessions(config, runtime, evaluation);

    const configured = config.rules.map((rule) => rule.id);
    const configuredSet = new Set(configured);
    const extra = new Set<string>();

    const entries: DayEntry[] = dates.map((date) => {
        const day = daysByDate.get(date);
        const entry: DayEntry = {
            date,
            seconds: new Map(),
            bySite: new Map(),
            sessions: new Map(),
            ranges: [],
            ruleDays: day?.rules ?? [],
            visits: day?.visits ?? [],
            totalSeconds: 0,
        };

        for (const session of day?.sessions ?? []) addSession(entry, session);
        if (date === evaluation.today) {
            for (const session of inFlight) addSession(entry, session);
        }
        entry.totalSeconds = unionSeconds(entry.ranges);

        for (const id of entry.seconds.keys()) extra.add(id);
        for (const ruleDay of entry.ruleDays) extra.add(ruleDay.ruleId);
        return entry;
    });

    for (const id of Object.keys(evaluation.rules)) extra.add(id);

    const ruleIds = [...configured];
    for (const id of [...extra].sort()) {
        if (!configuredSet.has(id)) ruleIds.push(id);
    }

    const totals = new Map<string, number>();
    for (const entry of entries) {
        for (const [id, seconds] of entry.seconds) {
            totals.set(id, (totals.get(id) ?? 0) + seconds);
        }
    }

    const allRanges: Range[] = [];
    for (const entry of entries) allRanges.push(...entry.ranges);

    return { dates, entries, ruleIds, totals, totalSeconds: unionSeconds(allRanges) };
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
    /** Successful navigations into the rule over the range. */
    visits: number;
    /** Navigations redirected to the blocked page by the rule. */
    blocked: number;
    /** Blocked attempts by reason, fixed reason order. */
    blockedByReason: Array<{ reason: BlockReason; count: number }>;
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
    runtime: Runtime,
    evaluation: Evaluation,
    rangeDays: number,
): RuleRow[] {
    const window = buildRangeWindow(config, days, runtime, evaluation, rangeDays);
    const todayEntry = window.entries.find((entry) => entry.date === evaluation.today);

    return window.ruleIds.map((id) => {
        const rule = ruleFor(config, id);
        const status = evaluation.rules[id];

        const ruleSessions: Session[] = [];
        const bySiteTotals = new Map<string, number>();
        let successfulVisits = 0;
        let blocked = 0;
        const blockedCounts = new Map<BlockReason, number>();

        for (const entry of window.entries) {
            const sessions = entry.sessions.get(id);
            if (sessions) ruleSessions.push(...sessions);

            const sites = entry.bySite.get(id);
            if (sites) {
                for (const [site, seconds] of sites) {
                    bySiteTotals.set(site, (bySiteTotals.get(site) ?? 0) + seconds);
                }
            }

            for (const visit of entry.visits) {
                if (visit.blocked) {
                    if (visit.blocked.ruleId !== id) continue;
                    blocked += 1;
                    blockedCounts.set(
                        visit.blocked.reason,
                        (blockedCounts.get(visit.blocked.reason) ?? 0) + 1,
                    );
                } else if (visit.ruleIds.includes(id)) {
                    successfulVisits += 1;
                }
            }
        }

        const blockedByReason = BLOCK_REASON_ORDER.filter((reason) =>
            blockedCounts.has(reason),
        ).map((reason) => ({ reason, count: blockedCounts.get(reason) ?? 0 }));

        const ruleRuns: SessionRun[] = runs(ruleSessions);
        let longestSessionSeconds = 0;
        for (const run of ruleRuns) {
            longestSessionSeconds = Math.max(longestSessionSeconds, (run.end - run.start) / 1_000);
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

        return {
            id,
            name: rule?.name ?? 'Deleted rule',
            deleted: rule === null,
            patterns: rule ? [...rule.patterns] : [],
            enabled: rule?.enabled ?? false,
            totalSeconds,
            averageSeconds: rangeDays > 0 ? totalSeconds / rangeDays : 0,
            sessions: ruleRuns.length,
            longestSessionSeconds,
            visits: successfulVisits,
            blocked,
            blockedByReason,
            todaySeconds: todayEntry?.seconds.get(id) ?? 0,
            todayBudgetSeconds: rule?.enabled
                ? (status?.todayBudgetSeconds ?? rule.dailyLimitSeconds)
                : null,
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
    /** Days where every rule stayed within its snapshot limit and no budget block landed. */
    daysWithinBudget: number;
    rangeDays: number;
    /** Blocked attempts with a daily or weekly limit reason. */
    budgetBlocks: number;
}

export function buildSummary(
    config: Config,
    days: readonly Day[],
    runtime: Runtime,
    evaluation: Evaluation,
    rangeDays: number,
): DashboardSummary {
    const window = buildRangeWindow(config, days, runtime, evaluation, rangeDays);

    let budgetBlocks = 0;
    let daysWithinBudget = 0;

    for (const entry of window.entries) {
        let withinBudget = true;
        for (const ruleDay of entry.ruleDays) {
            const used = entry.seconds.get(ruleDay.ruleId) ?? 0;
            // Allow one second of rounding: "under the limit" stops just below it.
            if (!(used < ruleDay.dailyLimitSeconds - 1)) withinBudget = false;
        }
        for (const visit of entry.visits) {
            const reason = visit.blocked?.reason;
            if (reason === 'dailyLimit' || reason === 'weeklyLimit') {
                withinBudget = false;
                budgetBlocks += 1;
            }
        }
        if (withinBudget) daysWithinBudget += 1;
    }

    return {
        totalSeconds: window.totalSeconds,
        averageSeconds: rangeDays > 0 ? window.totalSeconds / rangeDays : 0,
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
    /** Seconds covered by every rule that day, overlaps counted once. */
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
    runtime: Runtime,
    evaluation: Evaluation,
    rangeDays: number,
): DailyChartData {
    const window = buildRangeWindow(config, days, runtime, evaluation, rangeDays);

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
    const bars: ChartBar[] = window.entries.map((entry) => {
        const segments: ChartSegment[] = series.map((chartSeries) => {
            const seconds =
                chartSeries.id === OTHER_ID
                    ? remainder.reduce((sum, [id]) => sum + (entry.seconds.get(id) ?? 0), 0)
                    : (entry.seconds.get(chartSeries.id) ?? 0);
            return {
                id: chartSeries.id,
                label: chartSeries.label,
                tone: chartSeries.tone,
                seconds,
            };
        });

        const total = entry.totalSeconds;
        maxSeconds = Math.max(maxSeconds, total);
        const label = formatDate(entry.date);
        const parts = segments
            .filter((segment) => segment.seconds > 0)
            .map((segment) => `${segment.label} ${formatDuration(segment.seconds, 'long')}`);
        const summary =
            total > 0
                ? `${formatDuration(total, 'long')}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`
                : 'no activity';

        return {
            date: entry.date,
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

function sessionsFor(window: RangeWindow, ruleId: string | null): Session[] {
    const sessions: Session[] = [];
    for (const entry of window.entries) {
        if (ruleId === null) {
            for (const ruleSessions of entry.sessions.values()) sessions.push(...ruleSessions);
        } else {
            const ruleSessions = entry.sessions.get(ruleId);
            if (ruleSessions) sessions.push(...ruleSessions);
        }
    }
    return sessions;
}

/** Add a stretch to the 24 per-hour range buckets it covers. */
function addRangeToHours(hourRanges: Range[][], session: Session): void {
    let cursor = session.start;
    while (cursor < session.end) {
        const date = new Date(cursor);
        const nextHour = new Date(
            date.getFullYear(),
            date.getMonth(),
            date.getDate(),
            date.getHours() + 1,
        ).getTime();
        const end = Math.min(session.end, nextHour);
        (hourRanges[date.getHours()] as Range[]).push({ start: cursor, end });
        cursor = end;
    }
}

/**
 * Sum the sessions over the range into hour-of-day buckets. Today's in-flight
 * stretches count from their start to `now`; a total across all rules is a
 * union, so overlapping rules are not counted twice. Session starts are run
 * starts, not stretches.
 */
export function buildHourOfDay(
    config: Config,
    days: readonly Day[],
    runtime: Runtime,
    evaluation: Evaluation,
    rangeDays: number,
    metric: HourMetric,
    ruleId: string | null,
): HourOfDayData {
    const window = buildRangeWindow(config, days, runtime, evaluation, rangeDays);
    const sessions = sessionsFor(window, ruleId);
    const seconds = new Array<number>(24).fill(0);

    if (ruleId === null) {
        const hourRanges: Range[][] = Array.from({ length: 24 }, () => []);
        for (const session of sessions) addRangeToHours(hourRanges, session);
        for (let hour = 0; hour < 24; hour += 1) {
            seconds[hour] = unionSeconds(hourRanges[hour] ?? []);
        }
    } else {
        for (const session of sessions) {
            for (const [hour, value] of splitByHour(session.start, session.end)) {
                seconds[hour] = (seconds[hour] ?? 0) + value;
            }
        }
    }

    const sessionStarts = new Array<number>(24).fill(0);
    for (const run of runs(sessions)) {
        const hour = new Date(run.start).getHours();
        sessionStarts[hour] = (sessionStarts[hour] ?? 0) + 1;
    }

    let maxValue = 0;
    let totalValue = 0;
    const cells: HourCell[] = seconds.map((value, hour) => {
        const sessionCount = sessionStarts[hour] ?? 0;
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

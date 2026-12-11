import { describe, expect, it } from 'vitest';
import { evaluate } from '$core/evaluate';
import type { Config, Day, Runtime, Session } from '$core/model';
import {
    at,
    makeConfig,
    makeDay,
    makeRule,
    makeRuleDay,
    makeRuntime,
    makeSession,
    makeVisit,
} from '../test/factories';
import {
    buildDailyChart,
    buildExemption,
    buildHourOfDay,
    buildRuleRows,
    buildSummary,
    hourLabel,
    niceScale,
    rangeDates,
    sortRuleRows,
    xLabelIndexes,
} from './aggregate';

const NOW = at(2026, 1, 16, 10, 0);
const TODAY = '2026-01-16';

/** One closed stretch on `date`, starting at local hour:minute. */
function sessionOn(
    date: string,
    ruleId: string,
    hour: number,
    minute: number,
    seconds: number,
    site = 'example.com',
): Session {
    const [year, month, day] = date.split('-').map(Number) as [number, number, number];
    const start = at(year, month, day, hour, minute);
    return makeSession(ruleId, start, start + seconds * 1_000, site);
}

function openSession(ruleId: string, seconds: number, site = 'example.com') {
    return {
        ruleId,
        site,
        reason: 'focused' as const,
        start: NOW - seconds * 1_000,
        lastSeen: NOW,
    };
}

function evaluateDays(config: Config, days: readonly Day[], runtime: Runtime = makeRuntime()) {
    return evaluate({ config, days, runtime, now: NOW });
}

describe('rangeDates', () => {
    it('returns the requested days oldest first, ending today', () => {
        expect(rangeDates(TODAY, 7)).toEqual([
            '2026-01-10',
            '2026-01-11',
            '2026-01-12',
            '2026-01-13',
            '2026-01-14',
            '2026-01-15',
            '2026-01-16',
        ]);
    });

    it('handles a single day and an empty range', () => {
        expect(rangeDates(TODAY, 1)).toEqual([TODAY]);
        expect(rangeDates(TODAY, 0)).toEqual([]);
    });
});

describe('buildRuleRows', () => {
    const rule = makeRule();
    const config = makeConfig([rule, makeRule({ id: 'rule-2', name: 'Other' })]);

    it('sums the range, visits and blocked attempts including in-flight time exactly once', () => {
        const days = [
            makeDay('2026-01-14', {
                rules: [makeRuleDay('rule-1')],
                sessions: [sessionOn('2026-01-14', 'rule-1', 9, 0, 100)],
                visits: [
                    makeVisit({ at: 1, ruleIds: ['rule-1'] }),
                    makeVisit({ at: 2, ruleIds: ['rule-1'] }),
                    makeVisit({ at: 3, ruleIds: ['rule-1'] }),
                    makeVisit({
                        at: 4,
                        ruleIds: ['rule-1'],
                        blocked: { ruleId: 'rule-1', reason: 'dailyLimit' },
                    }),
                ],
            }),
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 280)],
                visits: [
                    makeVisit({
                        at: 5,
                        ruleIds: ['rule-1'],
                        blocked: { ruleId: 'rule-1', reason: 'weeklyLimit' },
                    }),
                    makeVisit({
                        at: 6,
                        ruleIds: ['rule-1'],
                        blocked: { ruleId: 'rule-1', reason: 'weeklyLimit' },
                    }),
                ],
            }),
        ];
        const runtime = makeRuntime({ open: [openSession('rule-1', 20)] });
        const evaluation = evaluateDays(config, days, runtime);

        const rows = buildRuleRows(config, days, runtime, evaluation, 7);
        const first = rows[0];

        expect(rows).toHaveLength(2);
        expect(first?.id).toBe('rule-1');
        expect(first?.todaySeconds).toBe(300);
        expect(first?.totalSeconds).toBe(400);
        expect(first?.averageSeconds).toBeCloseTo(400 / 7);
        expect(first?.blocked).toBe(3);
        expect(first?.blockedByReason).toEqual([
            { reason: 'dailyLimit', count: 1 },
            { reason: 'weeklyLimit', count: 2 },
        ]);
        expect(first?.sessions).toBe(3);
        expect(first?.visits).toBe(3);
        expect(first?.longestSessionSeconds).toBe(280);
        expect(first?.todayBudgetSeconds).toBe(600);
        expect(first?.enabled).toBe(true);
        expect(first?.deleted).toBe(false);
    });

    it('joins contiguous stretches into one session', () => {
        const days = [
            makeDay(TODAY, {
                sessions: [
                    sessionOn(TODAY, 'rule-1', 9, 0, 60),
                    sessionOn(TODAY, 'rule-1', 9, 1, 60),
                    sessionOn(TODAY, 'rule-1', 9, 10, 60),
                ],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const row = buildRuleRows(config, days, makeRuntime(), evaluation, 7)[0];

        expect(row?.sessions).toBe(2);
        expect(row?.longestSessionSeconds).toBe(120);
    });

    it('ignores days outside the range', () => {
        const days = [
            makeDay('2026-01-01', {
                sessions: [sessionOn('2026-01-01', 'rule-1', 9, 0, 500)],
            }),
            makeDay(TODAY, { sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 60)] }),
        ];
        const evaluation = evaluateDays(config, days);

        const rows = buildRuleRows(config, days, makeRuntime(), evaluation, 7);

        expect(rows[0]?.totalSeconds).toBe(60);
    });

    it('keeps disabled rules with zero usage and no meter budget', () => {
        const disabled = makeRule({ id: 'rule-3', name: 'Off', enabled: false });
        const withDisabled = makeConfig([disabled]);
        const days = [makeDay(TODAY)];
        const evaluation = evaluateDays(withDisabled, days);

        const rows = buildRuleRows(withDisabled, days, makeRuntime(), evaluation, 7);

        expect(rows).toHaveLength(1);
        expect(rows[0]?.enabled).toBe(false);
        expect(rows[0]?.totalSeconds).toBe(0);
        expect(rows[0]?.todayBudgetSeconds).toBeNull();
    });

    it('lists deleted rules with their id, after configured rules and sorted by id', () => {
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('zzz-gone'), makeRuleDay('aaa-gone')],
                sessions: [
                    sessionOn(TODAY, 'zzz-gone', 9, 0, 60, 'gone.example'),
                    sessionOn(TODAY, 'zzz-gone', 9, 10, 60, 'gone.example'),
                    sessionOn(TODAY, 'zzz-gone', 9, 20, 60, 'gone.example'),
                    sessionOn(TODAY, 'zzz-gone', 9, 30, 60, 'gone.example'),
                    sessionOn(TODAY, 'aaa-gone', 9, 0, 60),
                ],
                visits: [
                    makeVisit({ at: 1, ruleIds: ['zzz-gone'] }),
                    makeVisit({ at: 2, ruleIds: ['zzz-gone'] }),
                    makeVisit({ at: 3, ruleIds: ['zzz-gone'] }),
                    makeVisit({ at: 4, ruleIds: ['zzz-gone'] }),
                    makeVisit({ at: 5, ruleIds: ['zzz-gone'] }),
                ],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const rows = buildRuleRows(config, days, makeRuntime(), evaluation, 7);
        const deleted = rows.filter((row) => row.deleted);

        expect(rows.slice(0, 2).map((row) => row.id)).toEqual(['rule-1', 'rule-2']);
        expect(deleted.map((row) => row.id)).toEqual(['aaa-gone', 'zzz-gone']);
        expect(deleted[1]?.name).toBe('Deleted rule');
        expect(deleted[1]?.patterns).toEqual([]);
        expect(deleted[1]?.enabled).toBe(false);
        expect(deleted[1]?.todayBudgetSeconds).toBeNull();
        expect(deleted[1]?.todaySeconds).toBe(240);
        expect(deleted[1]?.sessions).toBe(4);
        expect(deleted[1]?.visits).toBe(5);
        expect(deleted[1]?.longestSessionSeconds).toBe(60);
        expect(deleted[1]?.bySite).toEqual([{ site: 'gone.example', seconds: 240, share: 1 }]);
    });

    it('sums per-site seconds over the range with shares, busiest first', () => {
        const days = [
            makeDay('2026-01-15', {
                sessions: [
                    sessionOn('2026-01-15', 'rule-1', 9, 0, 60, 'example.com'),
                    sessionOn('2026-01-15', 'rule-1', 10, 0, 30, 'music.example.com'),
                ],
            }),
            makeDay(TODAY, {
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 10, 'example.com')],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const row = buildRuleRows(config, days, makeRuntime(), evaluation, 7)[0];

        expect(row?.bySite).toEqual([
            { site: 'example.com', seconds: 70, share: 0.7 },
            { site: 'music.example.com', seconds: 30, share: 0.3 },
        ]);
    });

    it('returns no rows for an empty range', () => {
        const days = [makeDay(TODAY)];
        const evaluation = evaluateDays(config, days);

        const rows = buildRuleRows(config, days, makeRuntime(), evaluation, 0);

        expect(rows.map((row) => row.totalSeconds)).toEqual([0, 0]);
    });
});

describe('sortRuleRows', () => {
    const rows = [
        {
            id: 'b',
            name: 'Bravo',
            deleted: false,
            patterns: [],
            enabled: true,
            totalSeconds: 10,
            averageSeconds: 0,
            sessions: 0,
            longestSessionSeconds: 0,
            visits: 0,
            blocked: 0,
            blockedByReason: [],
            todaySeconds: 0,
            todayBudgetSeconds: null,
            bySite: [],
        },
        {
            id: 'a',
            name: 'Alpha',
            deleted: false,
            patterns: [],
            enabled: true,
            totalSeconds: 10,
            averageSeconds: 0,
            sessions: 0,
            longestSessionSeconds: 0,
            visits: 0,
            blocked: 0,
            blockedByReason: [],
            todaySeconds: 0,
            todayBudgetSeconds: null,
            bySite: [],
        },
        {
            id: 'c',
            name: 'Charlie',
            deleted: false,
            patterns: [],
            enabled: true,
            totalSeconds: 30,
            averageSeconds: 0,
            sessions: 0,
            longestSessionSeconds: 0,
            visits: 0,
            blocked: 0,
            blockedByReason: [],
            todaySeconds: 0,
            todayBudgetSeconds: null,
            bySite: [],
        },
    ];

    it('sorts by total descending by default, then name', () => {
        expect(sortRuleRows(rows, 'total').map((row) => row.id)).toEqual(['c', 'a', 'b']);
    });

    it('sorts by name ascending', () => {
        expect(sortRuleRows(rows, 'name').map((row) => row.name)).toEqual([
            'Alpha',
            'Bravo',
            'Charlie',
        ]);
    });
});

describe('buildSummary', () => {
    const config = makeConfig([
        makeRule({ id: 'rule-1', name: 'One' }),
        makeRule({ id: 'rule-2', name: 'Two' }),
    ]);

    it('totals, averages over all days in range and sums budget blocks', () => {
        const days = [
            makeDay('2026-01-14', {
                rules: [makeRuleDay('rule-1')],
                sessions: [sessionOn('2026-01-14', 'rule-1', 9, 0, 300)],
                visits: [
                    makeVisit({
                        at: 1,
                        ruleIds: ['rule-1'],
                        blocked: { ruleId: 'rule-1', reason: 'dailyLimit' },
                    }),
                ],
            }),
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 60)],
                visits: [
                    makeVisit({
                        at: 2,
                        ruleIds: ['rule-1'],
                        blocked: { ruleId: 'rule-1', reason: 'weeklyLimit' },
                    }),
                    makeVisit({
                        at: 3,
                        ruleIds: ['rule-1'],
                        blocked: { ruleId: 'rule-1', reason: 'blockedHours' },
                    }),
                ],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const summary = buildSummary(config, days, makeRuntime(), evaluation, 7);

        expect(summary.totalSeconds).toBe(360);
        expect(summary.averageSeconds).toBeCloseTo(360 / 7);
        expect(summary.rangeDays).toBe(7);
        // Only the daily and weekly limit blocks count as budget blocks.
        expect(summary.budgetBlocks).toBe(2);
    });

    it('counts overlapping rules once in the combined total', () => {
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1'), makeRuleDay('rule-2')],
                sessions: [
                    sessionOn(TODAY, 'rule-1', 9, 0, 300),
                    sessionOn(TODAY, 'rule-2', 9, 0, 300),
                ],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const summary = buildSummary(config, days, makeRuntime(), evaluation, 1);
        const chart = buildDailyChart(config, days, makeRuntime(), evaluation, 1);
        const rows = buildRuleRows(config, days, makeRuntime(), evaluation, 1);

        expect(summary.totalSeconds).toBe(300);
        expect(chart.bars[0]?.totalSeconds).toBe(300);
        expect(chart.bars[0]?.segments.map((segment) => segment.seconds)).toEqual([300, 300]);
        expect(rows.map((row) => row.totalSeconds)).toEqual([300, 300]);
    });

    it('counts days within budget and ignores rules with no activity', () => {
        const days = [
            makeDay('2026-01-15', {
                rules: [makeRuleDay('rule-1'), makeRuleDay('rule-2')],
                sessions: [sessionOn('2026-01-15', 'rule-1', 9, 0, 500)],
            }),
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1'), makeRuleDay('rule-2')],
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 700)],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        expect(buildSummary(config, days, makeRuntime(), evaluation, 2).daysWithinBudget).toBe(1);
    });

    it('treats reaching the snapshot limit as outside budget', () => {
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 600)],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        expect(buildSummary(config, days, makeRuntime(), evaluation, 1).daysWithinBudget).toBe(0);
    });

    it('allows one second of rounding under the snapshot limit', () => {
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 598)],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        expect(buildSummary(config, days, makeRuntime(), evaluation, 1).daysWithinBudget).toBe(1);
    });

    it('marks a day outside budget when a budget block landed', () => {
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 60)],
                visits: [
                    makeVisit({
                        at: 1,
                        ruleIds: ['rule-1'],
                        blocked: { ruleId: 'rule-1', reason: 'dailyLimit' },
                    }),
                ],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const summary = buildSummary(config, days, makeRuntime(), evaluation, 1);

        expect(summary.daysWithinBudget).toBe(0);
        expect(summary.budgetBlocks).toBe(1);
    });

    it("lets today's in-flight time break the budget", () => {
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 590)],
            }),
        ];
        const runtime = makeRuntime({ open: [openSession('rule-1', 20)] });
        const evaluation = evaluateDays(config, days, runtime);

        const summary = buildSummary(config, days, runtime, evaluation, 1);

        expect(summary.daysWithinBudget).toBe(0);
        expect(summary.totalSeconds).toBe(610);
    });

    it('considers deleted rules with activity', () => {
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('gone')],
                sessions: [sessionOn(TODAY, 'gone', 9, 0, 700)],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        expect(buildSummary(config, days, makeRuntime(), evaluation, 1).daysWithinBudget).toBe(0);
    });

    it('counts empty days as within budget', () => {
        const evaluation = evaluateDays(config, []);

        const summary = buildSummary(config, [], makeRuntime(), evaluation, 7);

        expect(summary.daysWithinBudget).toBe(7);
        expect(summary.totalSeconds).toBe(0);
        expect(summary.averageSeconds).toBe(0);
    });
});

describe('buildDailyChart', () => {
    it("includes today's in-flight time once and builds one bar per day", () => {
        const config = makeConfig([makeRule()]);
        const days = [
            makeDay('2026-01-15', {
                sessions: [sessionOn('2026-01-15', 'rule-1', 9, 0, 100)],
            }),
            makeDay(TODAY, {
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 280)],
            }),
        ];
        const runtime = makeRuntime({ open: [openSession('rule-1', 20)] });
        const evaluation = evaluateDays(config, days, runtime);

        const chart = buildDailyChart(config, days, runtime, evaluation, 2);

        expect(chart.bars.map((bar) => bar.totalSeconds)).toEqual([100, 300]);
        expect(chart.bars[1]?.segments[0]?.seconds).toBe(300);
        expect(chart.maxSeconds).toBe(300);
        expect(chart.series).toHaveLength(1);
        expect(chart.bars[1]?.ariaLabel).toBe('Fri, Jan 16: 5 min (Example 5 min)');
    });

    it('keeps the top four rules and sums the rest as Other', () => {
        const rules = [
            makeRule({ id: 'r-1', name: 'One' }),
            makeRule({ id: 'r-2', name: 'Two' }),
            makeRule({ id: 'r-3', name: 'Three' }),
            makeRule({ id: 'r-4', name: 'Four' }),
            makeRule({ id: 'r-5', name: 'Five' }),
            makeRule({ id: 'r-6', name: 'Six' }),
        ];
        const config = makeConfig(rules);
        const seconds = [10, 20, 30, 40, 50, 60];
        const days = [
            makeDay(TODAY, {
                sessions: rules.map((rule, index) =>
                    sessionOn(TODAY, rule.id, 9, index, seconds[index] ?? 0),
                ),
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const chart = buildDailyChart(config, days, makeRuntime(), evaluation, 1);

        expect(chart.series.map((entry) => [entry.label, entry.tone])).toEqual([
            ['Six', 1],
            ['Five', 2],
            ['Four', 3],
            ['Three', 4],
            ['Other', 5],
        ]);
        expect(chart.series[4]?.totalSeconds).toBe(30);
        expect(chart.bars[0]?.segments).toHaveLength(5);
        expect(chart.bars[0]?.segments[4]?.seconds).toBe(30);
    });

    it('breaks ties in the top four deterministically by name', () => {
        const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
        const rules = names.map((name, index) =>
            makeRule({ id: `r-${index}`, name, dailyLimitSeconds: 3_600 }),
        );
        const config = makeConfig(rules);
        const days = [
            makeDay(TODAY, {
                sessions: rules.map((rule, index) => sessionOn(TODAY, rule.id, 9, index, 60)),
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const chart = buildDailyChart(config, days, makeRuntime(), evaluation, 1);

        expect(chart.series.map((entry) => entry.label)).toEqual([
            'Alpha',
            'Bravo',
            'Charlie',
            'Delta',
            'Other',
        ]);
    });

    it('thins X labels for a 30-day range', () => {
        const config = makeConfig([makeRule()]);
        const days = rangeDates(TODAY, 30).map((date) =>
            makeDay(date, { sessions: [sessionOn(date, 'rule-1', 9, 0, 60)] }),
        );
        const evaluation = evaluateDays(config, days);

        const chart = buildDailyChart(config, days, makeRuntime(), evaluation, 30);

        expect(chart.bars).toHaveLength(30);
        expect(chart.labelIndexes).toEqual([4, 9, 14, 19, 24, 29]);
    });

    it('handles an empty range', () => {
        const config = makeConfig([makeRule()]);
        const evaluation = evaluateDays(config, []);

        const chart = buildDailyChart(config, [], makeRuntime(), evaluation, 0);

        expect(chart.bars).toEqual([]);
        expect(chart.series).toEqual([]);
        expect(chart.labelIndexes).toEqual([]);
        expect(chart.ticks.length).toBeGreaterThanOrEqual(3);
    });

    it('labels a day without activity', () => {
        const config = makeConfig([makeRule()]);
        const days = [makeDay(TODAY)];
        const evaluation = evaluateDays(config, days);

        const chart = buildDailyChart(config, days, makeRuntime(), evaluation, 1);

        expect(chart.bars[0]?.ariaLabel).toBe('Fri, Jan 16: no activity');
        expect(chart.series).toEqual([]);
    });
});

describe('niceScale', () => {
    it('returns 3 to 5 round gridlines covering the maximum', () => {
        const cases = [0, 30, 100, 599, 3_599, 86_400, 500_000];
        for (const value of cases) {
            const scale = niceScale(value);
            expect(scale.top).toBeGreaterThanOrEqual(value);
            expect(scale.ticks.length).toBeGreaterThanOrEqual(3);
            expect(scale.ticks.length).toBeLessThanOrEqual(5);
            expect(scale.ticks[0]).toBe(0);
            expect(scale.ticks[scale.ticks.length - 1]).toBe(scale.top);
            const step = scale.ticks[1] - scale.ticks[0];
            for (const tick of scale.ticks) expect(tick % step).toBe(0);
        }
    });

    it('picks a readable step for short and long ranges', () => {
        expect(niceScale(100)).toEqual({ top: 120, ticks: [0, 30, 60, 90, 120] });
        expect(niceScale(0)).toEqual({ top: 3_600, ticks: [0, 900, 1_800, 2_700, 3_600] });
    });
});

describe('xLabelIndexes', () => {
    it('labels every day for a week', () => {
        expect(xLabelIndexes(7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    });

    it('labels every other day for two weeks, ending on the last day', () => {
        expect(xLabelIndexes(14)).toEqual([1, 3, 5, 7, 9, 11, 13]);
    });

    it('labels every fifth day for a month, ending on the last day', () => {
        expect(xLabelIndexes(30)).toEqual([4, 9, 14, 19, 24, 29]);
        expect(xLabelIndexes(0)).toEqual([]);
    });
});

describe('buildHourOfDay', () => {
    const config = makeConfig([
        makeRule({ id: 'rule-1', name: 'One' }),
        makeRule({ id: 'rule-2', name: 'Two' }),
    ]);

    it('splits sessions into hour buckets over the range and all rules', () => {
        const days = [
            makeDay('2026-01-15', {
                sessions: [
                    sessionOn('2026-01-15', 'rule-1', 9, 0, 3_600),
                    sessionOn('2026-01-15', 'rule-1', 10, 0, 1_800),
                    sessionOn('2026-01-15', 'rule-2', 10, 0, 600),
                ],
            }),
            makeDay(TODAY, {
                sessions: [sessionOn(TODAY, 'rule-1', 10, 0, 600)],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const data = buildHourOfDay(config, days, makeRuntime(), evaluation, 7, 'time', null);

        expect(data.cells[9]?.seconds).toBe(3_600);
        expect(data.cells[10]?.seconds).toBe(2_400);
        expect(data.cells[9]?.sessions).toBe(1);
        expect(data.cells[10]?.sessions).toBe(2);
        expect(data.maxValue).toBe(3_600);
        expect(data.totalValue).toBe(6_000);
    });

    it("puts today's in-flight seconds in their own hour", () => {
        const days = [
            makeDay(TODAY, {
                sessions: [sessionOn(TODAY, 'rule-1', 9, 0, 100)],
            }),
        ];
        const runtime = makeRuntime({ open: [openSession('rule-1', 20)] });
        const evaluation = evaluateDays(config, days, runtime);

        const data = buildHourOfDay(config, days, runtime, evaluation, 1, 'time', null);

        expect(data.cells[9]?.seconds).toBe(120);
        expect(data.cells[10]?.seconds).toBe(0);
    });

    it('counts session starts from runs', () => {
        const days = [
            makeDay(TODAY, {
                sessions: [
                    sessionOn(TODAY, 'rule-1', 8, 0, 60),
                    sessionOn(TODAY, 'rule-1', 8, 5, 60),
                    sessionOn(TODAY, 'rule-1', 8, 10, 60),
                ],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const data = buildHourOfDay(config, days, makeRuntime(), evaluation, 1, 'sessions', null);

        expect(data.cells[8]?.value).toBe(3);
        expect(data.maxValue).toBe(3);
        expect(data.cells[8]?.ariaLabel).toBe('8 AM: 3 sessions');
    });

    it('filters by rule and labels the columns for screen readers', () => {
        const days = [
            makeDay(TODAY, {
                sessions: [
                    sessionOn(TODAY, 'rule-1', 7, 0, 600),
                    sessionOn(TODAY, 'rule-2', 8, 0, 1_200),
                ],
            }),
        ];
        const evaluation = evaluateDays(config, days);

        const data = buildHourOfDay(config, days, makeRuntime(), evaluation, 1, 'time', 'rule-1');

        expect(data.cells[7]?.seconds).toBe(600);
        expect(data.cells[8]?.seconds).toBe(0);
        expect(data.cells[0]?.ariaLabel).toBe('12 AM: 0 s');
        expect(data.cells[7]?.ariaLabel).toBe('7 AM: 10 min');
    });
});

describe('hourLabel', () => {
    it('formats a 12-hour clock label', () => {
        expect(hourLabel(0)).toBe('12 AM');
        expect(hourLabel(1)).toBe('1 AM');
        expect(hourLabel(11)).toBe('11 AM');
        expect(hourLabel(12)).toBe('12 PM');
        expect(hourLabel(13)).toBe('1 PM');
        expect(hourLabel(23)).toBe('11 PM');
        expect(hourLabel(24)).toBe('12 AM');
    });
});

describe('buildExemption', () => {
    it('sums exempt seconds over the range and reports today', () => {
        const config = makeConfig([makeRule()]);
        const days = [
            makeDay('2026-01-01', { exemptSeconds: 999 }),
            makeDay('2026-01-10', { exemptSeconds: 60 }),
            makeDay(TODAY, { exemptSeconds: 30 }),
        ];
        const evaluation = evaluateDays(config, days);

        expect(buildExemption(days, evaluation, 7)).toEqual({
            rangeSeconds: 90,
            todaySeconds: 30,
        });
    });
});

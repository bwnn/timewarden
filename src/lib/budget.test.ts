import { describe, expect, it } from 'vitest';
import {
    type BudgetInput,
    computeBudget,
    getNextWeekStartReset,
    getWeekStartDate,
    groupDailyUsage,
    groupWeeklyUsage,
    ruleWeeklyUsage,
} from './budget';
import type { DailyUsage, DomainConfig, DomainUsage, SiteGroup } from './types';

function makeRule(overrides: Partial<DomainConfig> = {}): DomainConfig {
    return {
        domain: 'a.com',
        dailyLimitSeconds: 1800,
        weeklyLimitSeconds: null,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        pauseAllowanceSeconds: 300,
        pauseDelaySeconds: 0,
        maxPausesPerPeriod: 0,
        resetTime: null,
        dayOverrides: {},
        blockSchedules: [],
        useGlobalNotifications: true,
        ...overrides,
    };
}

function makeUsage(domain: string, timeSpentSeconds: number, limitSeconds = 1800): DomainUsage {
    return {
        domain,
        timeSpentSeconds,
        visitCount: 1,
        sessions: [],
        pausedSeconds: 0,
        pauseCount: 0,
        limitSeconds,
        resetTime: '00:00',
        notifications: {},
        blocked: false,
        blockedAt: null,
    };
}

function day(date: string, domains: DomainUsage[]): DailyUsage {
    return { date, domains };
}

function makeGroup(overrides: Partial<SiteGroup> = {}): SiteGroup {
    return {
        id: 'g1',
        name: 'Social',
        members: ['a.com', 'b.com'],
        dailyLimitSeconds: 1000,
        weeklyLimitSeconds: null,
        enabled: true,
        ...overrides,
    };
}

function budget(overrides: Partial<BudgetInput> = {}): BudgetInput {
    const rule = overrides.rule ?? makeRule();
    return {
        rule,
        ruleUsage: overrides.ruleUsage ?? null,
        usage: overrides.usage ?? [],
        groups: overrides.groups ?? [],
        periodDatesByRule: overrides.periodDatesByRule ?? { [rule.domain]: '2026-01-16' },
        weekStartDay: overrides.weekStartDay ?? '1',
        inFlightByRule: overrides.inFlightByRule,
    };
}

// ============================================================
// Week start
// ============================================================

describe('getWeekStartDate', () => {
    it('finds the most recent Monday on or before a date', () => {
        // 2026-01-12 is a Monday, 2026-01-18 a Sunday.
        expect(getWeekStartDate('2026-01-12', '1')).toBe('2026-01-12');
        expect(getWeekStartDate('2026-01-15', '1')).toBe('2026-01-12');
        expect(getWeekStartDate('2026-01-18', '1')).toBe('2026-01-12');
    });

    it('crosses a month boundary', () => {
        // 2026-03-01 is a Sunday; the Monday before is 2026-02-23.
        expect(getWeekStartDate('2026-03-01', '1')).toBe('2026-02-23');
    });

    it('crosses a year boundary', () => {
        // 2026-01-01 is a Thursday; the Monday before is 2025-12-29.
        expect(getWeekStartDate('2026-01-01', '1')).toBe('2025-12-29');
    });

    it('finds the most recent Sunday when the week starts on Sunday', () => {
        expect(getWeekStartDate('2026-01-11', '0')).toBe('2026-01-11');
        expect(getWeekStartDate('2026-01-15', '0')).toBe('2026-01-11');
        expect(getWeekStartDate('2026-01-17', '0')).toBe('2026-01-11');
    });

    it('crosses a year boundary with a Sunday start', () => {
        // 2026-01-01 is a Thursday; the Sunday before is 2025-12-28.
        expect(getWeekStartDate('2026-01-01', '0')).toBe('2025-12-28');
    });

    it('returns malformed input unchanged', () => {
        expect(getWeekStartDate('', '1')).toBe('');
        expect(getWeekStartDate('not-a-date', '1')).toBe('not-a-date');
    });
});

describe('getNextWeekStartReset', () => {
    it('returns the next Monday at the rule reset time', () => {
        const now = new Date(2026, 0, 15, 10, 0);
        const next = getNextWeekStartReset(makeRule(), '04:00', '1', now);

        expect(next).toEqual(new Date(2026, 0, 19, 4, 0));
    });

    it('returns the next Sunday when the week starts on Sunday', () => {
        const now = new Date(2026, 0, 15, 10, 0);
        const next = getNextWeekStartReset(makeRule(), '04:00', '0', now);

        expect(next).toEqual(new Date(2026, 0, 18, 4, 0));
    });

    it('handles a reset time that has not happened yet on the week start day', () => {
        // Monday 02:00 with a 04:00 reset is still Sunday's period.
        const now = new Date(2026, 0, 19, 2, 0);
        const next = getNextWeekStartReset(makeRule(), '04:00', '1', now);

        expect(next).toEqual(new Date(2026, 0, 19, 4, 0));
    });

    it('crosses a year boundary', () => {
        const now = new Date(2026, 11, 30, 12, 0);
        const next = getNextWeekStartReset(makeRule(), '00:00', '1', now);

        expect(next).toEqual(new Date(2027, 0, 4, 0, 0));
    });
});

// ============================================================
// Usage sums
// ============================================================

describe('ruleWeeklyUsage', () => {
    const usage = [
        day('2026-01-11', [makeUsage('a.com', 999)]), // before the week
        day('2026-01-12', [makeUsage('a.com', 100)]),
        day('2026-01-14', [makeUsage('a.com', 200), makeUsage('b.com', 50)]),
        day('2026-01-16', [makeUsage('a.com', 300)]),
        day('2026-01-17', [makeUsage('a.com', 888)]), // after the current period
    ];

    it('sums only days within the week and current period', () => {
        expect(ruleWeeklyUsage(usage, 'a.com', '2026-01-12', '2026-01-16')).toBe(600);
    });

    it('ignores other rules', () => {
        expect(ruleWeeklyUsage(usage, 'b.com', '2026-01-12', '2026-01-16')).toBe(50);
    });
});

describe('groupDailyUsage', () => {
    it('sums each member from its own current period date', () => {
        const group = makeGroup({ members: ['a.com', 'b.com', 'c.com'] });
        const usage = [
            day('2026-01-15', [makeUsage('a.com', 50), makeUsage('b.com', 200)]),
            day('2026-01-16', [makeUsage('a.com', 100), makeUsage('b.com', 999)]),
        ];

        // a.com is on the 16th, b.com on the 15th; the 999 entry for b.com on
        // the 16th is outside b.com's own current period and must be ignored.
        expect(
            groupDailyUsage(usage, group, {
                'a.com': '2026-01-16',
                'b.com': '2026-01-15',
            }),
        ).toBe(300);
    });

    it('excludes members that are not in the enabled period-date map', () => {
        const group = makeGroup();
        const usage = [day('2026-01-16', [makeUsage('a.com', 100), makeUsage('b.com', 700)])];

        expect(groupDailyUsage(usage, group, { 'a.com': '2026-01-16' })).toBe(100);
    });
});

describe('groupWeeklyUsage', () => {
    it('sums each member over the week containing its own current period', () => {
        const group = makeGroup();
        const usage = [
            day('2026-01-11', [makeUsage('a.com', 999)]),
            day('2026-01-12', [makeUsage('a.com', 100), makeUsage('b.com', 20)]),
            day('2026-01-15', [makeUsage('b.com', 200)]),
            day('2026-01-16', [makeUsage('a.com', 300)]),
        ];

        expect(
            groupWeeklyUsage(usage, group, { 'a.com': '2026-01-16', 'b.com': '2026-01-15' }, '1'),
        ).toBe(620);
    });
});

// ============================================================
// computeBudget
// ============================================================

describe('computeBudget', () => {
    it('uses the daily snapshot when it is the tightest budget', () => {
        const result = computeBudget(
            budget({
                ruleUsage: makeUsage('a.com', 600),
                usage: [day('2026-01-16', [makeUsage('a.com', 600)])],
            }),
        );

        expect(result.binding).toBe('daily');
        expect(result.remainingSeconds).toBe(1200);
        expect(result.limitSeconds).toBe(1800);
        expect(result.weeklyRemainingSeconds).toBeNull();
        expect(result.groupRemainingSeconds).toBeNull();
    });

    it('uses a tighter weekly budget', () => {
        const result = computeBudget(
            budget({
                rule: makeRule({ weeklyLimitSeconds: 1000 }),
                ruleUsage: makeUsage('a.com', 100),
                usage: [
                    day('2026-01-12', [makeUsage('a.com', 500)]),
                    day('2026-01-16', [makeUsage('a.com', 100)]),
                ],
            }),
        );

        expect(result.binding).toBe('weekly');
        expect(result.weeklyRemainingSeconds).toBe(400);
        expect(result.remainingSeconds).toBe(400);
        expect(result.limitSeconds).toBe(1000);
    });

    it('uses a tighter group daily budget', () => {
        const result = computeBudget(
            budget({
                groups: [makeGroup({ dailyLimitSeconds: 600 })],
                periodDatesByRule: { 'a.com': '2026-01-16', 'b.com': '2026-01-16' },
                usage: [day('2026-01-16', [makeUsage('a.com', 100), makeUsage('b.com', 300)])],
                ruleUsage: makeUsage('a.com', 100),
            }),
        );

        expect(result.binding).toBe('group');
        expect(result.groupRemainingSeconds).toBe(200);
        expect(result.remainingSeconds).toBe(200);
        expect(result.limitSeconds).toBe(600);
        expect(result.group?.name).toBe('Social');
    });

    it('uses a tighter group weekly budget', () => {
        const result = computeBudget(
            budget({
                groups: [makeGroup({ dailyLimitSeconds: 1000, weeklyLimitSeconds: 600 })],
                periodDatesByRule: { 'a.com': '2026-01-16', 'b.com': '2026-01-16' },
                usage: [
                    day('2026-01-12', [makeUsage('a.com', 400)]),
                    day('2026-01-16', [makeUsage('a.com', 100)]),
                ],
                ruleUsage: makeUsage('a.com', 100),
            }),
        );

        expect(result.binding).toBe('groupWeekly');
        expect(result.groupWeeklyRemainingSeconds).toBe(100);
        expect(result.remainingSeconds).toBe(100);
        expect(result.limitSeconds).toBe(600);
    });

    it('prefers daily over weekly on a tie', () => {
        // Daily remaining 1000; weekly remaining 1000 too.
        const result = computeBudget(
            budget({
                rule: makeRule({ weeklyLimitSeconds: 1000 }),
                ruleUsage: makeUsage('a.com', 800),
            }),
        );

        expect(result.dailyRemainingSeconds).toBe(1000);
        expect(result.weeklyRemainingSeconds).toBe(1000);
        expect(result.binding).toBe('daily');
    });

    it('prefers weekly over group on a tie', () => {
        const result = computeBudget(
            budget({
                rule: makeRule({ weeklyLimitSeconds: 1000 }),
                groups: [makeGroup({ dailyLimitSeconds: 1000 })],
                periodDatesByRule: { 'a.com': '2026-01-16', 'b.com': '2026-01-16' },
                usage: [day('2026-01-16', [makeUsage('a.com', 100)])],
                ruleUsage: makeUsage('a.com', 100),
            }),
        );

        expect(result.weeklyRemainingSeconds).toBe(900);
        expect(result.groupRemainingSeconds).toBe(900);
        expect(result.binding).toBe('weekly');
    });

    it('prefers group over groupWeekly on a tie', () => {
        const result = computeBudget(
            budget({
                groups: [makeGroup({ dailyLimitSeconds: 500, weeklyLimitSeconds: 500 })],
                periodDatesByRule: { 'a.com': '2026-01-16', 'b.com': '2026-01-16' },
                usage: [day('2026-01-16', [makeUsage('a.com', 100)])],
                ruleUsage: makeUsage('a.com', 100),
            }),
        );

        expect(result.groupRemainingSeconds).toBe(400);
        expect(result.groupWeeklyRemainingSeconds).toBe(400);
        expect(result.binding).toBe('group');
    });

    it('keeps disabled members out of group sums', () => {
        const result = computeBudget(
            budget({
                groups: [makeGroup({ dailyLimitSeconds: 500 })],
                // b.com is disabled, so it has no period date and contributes 0.
                periodDatesByRule: { 'a.com': '2026-01-16' },
                usage: [day('2026-01-16', [makeUsage('a.com', 100), makeUsage('b.com', 1000)])],
                ruleUsage: makeUsage('a.com', 100),
            }),
        );

        expect(result.groupRemainingSeconds).toBe(400);
    });

    it('ignores a disabled group entirely', () => {
        const result = computeBudget(
            budget({
                groups: [makeGroup({ dailyLimitSeconds: 10, enabled: false })],
                ruleUsage: makeUsage('a.com', 100),
            }),
        );

        expect(result.group).toBeNull();
        expect(result.binding).toBe('daily');
        expect(result.remainingSeconds).toBe(1700);
    });

    it('subtracts in-flight time from the daily budget', () => {
        const result = computeBudget(
            budget({
                ruleUsage: makeUsage('a.com', 500),
                inFlightByRule: { 'a.com': 100 },
            }),
        );

        expect(result.dailyRemainingSeconds).toBe(1200);
        expect(result.remainingSeconds).toBe(1200);
    });

    it('counts the combined in-flight time of every group member', () => {
        const result = computeBudget(
            budget({
                groups: [makeGroup({ dailyLimitSeconds: 1000 })],
                periodDatesByRule: { 'a.com': '2026-01-16', 'b.com': '2026-01-16' },
                usage: [day('2026-01-16', [makeUsage('a.com', 300)])],
                ruleUsage: makeUsage('a.com', 300),
                inFlightByRule: { 'a.com': 200, 'b.com': 100 },
            }),
        );

        expect(result.groupRemainingSeconds).toBe(400);
        expect(result.remainingSeconds).toBe(400);
    });

    it('uses different member period dates for the group daily sum', () => {
        const result = computeBudget(
            budget({
                groups: [makeGroup({ dailyLimitSeconds: 1000 })],
                periodDatesByRule: { 'a.com': '2026-01-16', 'b.com': '2026-01-15' },
                usage: [
                    day('2026-01-15', [makeUsage('b.com', 200)]),
                    day('2026-01-16', [makeUsage('a.com', 100), makeUsage('b.com', 999)]),
                ],
                ruleUsage: makeUsage('a.com', 100),
            }),
        );

        expect(result.groupRemainingSeconds).toBe(700);
    });

    it('reports negative remaining when a budget is overspent', () => {
        const result = computeBudget(
            budget({
                ruleUsage: makeUsage('a.com', 2000),
            }),
        );

        expect(result.remainingSeconds).toBe(-200);
    });
});

import { describe, expect, it } from 'vitest';
import { at, makeConfig, makeDay, makeRule, makeRuleDay, makeRuntime } from '../test/factories';
import { evaluate, isUrlBlocked } from './evaluate';
import type { Runtime } from './model';

const NOW = at(2026, 1, 16, 10, 0); // Friday 2026-01-16 10:00
const TODAY = '2026-01-16';

function tracking(startedAt: number): Runtime['tracking'] {
    return {
        'rule-1': {
            startedAt,
            sessionStartedAt: startedAt,
            reason: 'focused',
            site: 'example.com',
        },
    };
}

describe('budgets', () => {
    it('reports the remaining time while under the limit', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(100) })];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });
        const status = ev.rules['rule-1'];

        expect(ev.today).toBe(TODAY);
        expect(ev.weekDates).toEqual([
            '2026-01-12',
            '2026-01-13',
            '2026-01-14',
            '2026-01-15',
            '2026-01-16',
        ]);
        expect(status.usedTodaySeconds).toBe(100);
        expect(status.usedWeekSeconds).toBe(100);
        expect(status.dailyLimitSeconds).toBe(600);
        expect(status.weeklyLimitSeconds).toBeNull();
        expect(status.todayBudgetSeconds).toBe(600);
        expect(status.remainingTodaySeconds).toBe(500);
        expect(status.remainingWeekSeconds).toBeNull();
        expect(status.cappedByWeekly).toBe(false);
        expect(status.block).toBeNull();
        expect(status.tracking).toBeNull();
    });

    it('blocks with the limit reason until the next reset', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(600) })];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });

        expect(ev.rules['rule-1'].block).toEqual({
            reason: 'limit',
            until: at(2026, 1, 17, 0, 0),
        });
        expect(ev.rules['rule-1'].remainingTodaySeconds).toBe(0);
    });

    it('caps the day at the remaining weekly budget', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const todayLimits = { dailySeconds: 600, weeklySeconds: 1_000 };
        const days = [
            makeDay('2026-01-12', { 'rule-1': makeRuleDay(225) }),
            makeDay('2026-01-13', { 'rule-1': makeRuleDay(225) }),
            makeDay('2026-01-14', { 'rule-1': makeRuleDay(225) }),
            makeDay('2026-01-15', { 'rule-1': makeRuleDay(225) }),
            makeDay(TODAY, { 'rule-1': makeRuleDay(100, { limits: todayLimits }) }),
        ];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });
        const status = ev.rules['rule-1'];

        expect(status.usedWeekSeconds).toBe(1_000);
        expect(status.todayBudgetSeconds).toBe(100);
        expect(status.cappedByWeekly).toBe(true);
        expect(status.remainingTodaySeconds).toBe(0);
        expect(status.remainingWeekSeconds).toBe(0);
        expect(status.block).toEqual({ reason: 'weekly', until: at(2026, 1, 19, 0, 0) });
    });

    it('uses the day snapshot even when the config limit was raised', () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        const days = [
            makeDay(TODAY, {
                'rule-1': makeRuleDay(600, { limits: { dailySeconds: 600, weeklySeconds: null } }),
            }),
        ];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });
        const status = ev.rules['rule-1'];

        expect(status.dailyLimitSeconds).toBe(600);
        expect(status.todayBudgetSeconds).toBe(600);
        expect(status.block?.reason).toBe('limit');
    });

    it('shares one budget across all patterns of a rule', () => {
        const rule = makeRule({ patterns: ['example.com', '*.example.com'] });
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(600) })];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });

        expect(Object.keys(ev.rules)).toEqual(['rule-1']);
        expect(ev.rules['rule-1'].usedTodaySeconds).toBe(600);
        expect(ev.rules['rule-1'].block?.reason).toBe('limit');
    });

    it('counts in-flight time', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(580) })];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: makeRuntime({ tracking: tracking(NOW - 30_000) }),
            now: NOW,
        });
        const status = ev.rules['rule-1'];

        expect(status.usedTodaySeconds).toBe(610);
        expect(status.tracking).toBe('focused');
        expect(status.block?.reason).toBe('limit');
    });

    it('ignores config changes to the weekly limit during the day', () => {
        const rule = makeRule({ weeklyLimitSeconds: 5_000 });
        const days = [
            makeDay(TODAY, {
                'rule-1': makeRuleDay(10, { limits: { dailySeconds: 600, weeklySeconds: null } }),
            }),
        ];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });

        expect(ev.rules['rule-1'].weeklyLimitSeconds).toBeNull();
        expect(ev.rules['rule-1'].cappedByWeekly).toBe(false);
    });
});

describe('grace', () => {
    function graceRuntime(endsAt: number, date = TODAY): Runtime {
        return makeRuntime({ grace: { 'rule-1': { date, endsAt } } });
    }

    it('shields a limit block', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(600) })];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: graceRuntime(NOW + 30_000),
            now: NOW,
        });

        expect(ev.rules['rule-1'].block).toBeNull();
        expect(ev.rules['rule-1'].grace).toEqual({ endsAt: NOW + 30_000 });
    });

    it('shields a weekly block', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const days = [
            makeDay('2026-01-15', { 'rule-1': makeRuleDay(1_000) }),
            makeDay(TODAY, {
                'rule-1': makeRuleDay(0, {
                    limits: { dailySeconds: 600, weeklySeconds: 1_000 },
                }),
            }),
        ];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: graceRuntime(NOW + 30_000),
            now: NOW,
        });

        expect(ev.rules['rule-1'].cappedByWeekly).toBe(true);
        expect(ev.rules['rule-1'].block).toBeNull();
        expect(ev.rules['rule-1'].grace).not.toBeNull();
    });

    it('does not shield a schedule block', () => {
        const rule = makeRule({
            schedules: [{ id: 'w1', days: [5], start: '09:00', end: '17:00' }],
        });
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(600) })];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: graceRuntime(NOW + 30_000),
            now: NOW,
        });

        expect(ev.rules['rule-1'].grace).not.toBeNull();
        expect(ev.rules['rule-1'].block).toEqual({
            reason: 'schedule',
            until: at(2026, 1, 16, 17, 0),
        });
    });

    it('does not shield a focus block', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(600) })];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: makeRuntime({
                grace: { 'rule-1': { date: TODAY, endsAt: NOW + 30_000 } },
                focus: { startedAt: NOW, endsAt: NOW + 15 * 60_000 },
            }),
            now: NOW,
        });

        expect(ev.rules['rule-1'].block).toEqual({
            reason: 'focus',
            until: NOW + 15 * 60_000,
        });
    });

    it('ignores an expired grace and one from a previous day', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(600) })];

        const expired = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: graceRuntime(NOW - 1_000),
            now: NOW,
        });
        expect(expired.rules['rule-1'].block?.reason).toBe('limit');

        const yesterday = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: graceRuntime(NOW + 30_000, '2026-01-15'),
            now: NOW,
        });
        expect(yesterday.rules['rule-1'].block?.reason).toBe('limit');
        expect(yesterday.rules['rule-1'].grace).toBeNull();
    });
});

describe('focus and disabled rules', () => {
    it('never reports disabled rules', () => {
        const rule = makeRule({ enabled: false });
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(600) })];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });

        expect(ev.rules).toEqual({});
    });

    it('blocks every enabled rule while focus is active', () => {
        const a = makeRule({ id: 'a', patterns: ['a.com'] });
        const b = makeRule({ id: 'b', patterns: ['b.com'], dailyLimitSeconds: 3_600 });
        const endsAt = NOW + 25 * 60_000;
        const ev = evaluate({
            config: makeConfig([a, b]),
            days: [],
            runtime: makeRuntime({ focus: { startedAt: NOW, endsAt } }),
            now: NOW,
        });

        expect(ev.focus).toEqual({ startedAt: NOW, endsAt });
        expect(ev.rules.a.block).toEqual({ reason: 'focus', until: endsAt });
        expect(ev.rules.b.block).toEqual({ reason: 'focus', until: endsAt });
    });

    it('ignores an expired focus session', () => {
        const rule = makeRule();
        const ev = evaluate({
            config: makeConfig([rule]),
            days: [],
            runtime: makeRuntime({ focus: { startedAt: NOW - 60_000, endsAt: NOW - 1 } }),
            now: NOW,
        });

        expect(ev.focus).toBeNull();
        expect(ev.rules['rule-1'].block).toBeNull();
    });
});

describe('nextChangeAt', () => {
    it('picks the earliest future candidate', () => {
        const rule = makeRule({
            schedules: [{ id: 'w1', days: [5], start: '10:01', end: '10:02' }],
        });
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(480) })];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: makeRuntime({ tracking: tracking(NOW) }),
            now: NOW,
        });

        // The window starts 60 s from now; the budget runs out in 120 s.
        expect(ev.rules['rule-1'].remainingTodaySeconds).toBe(120);
        expect(ev.nextChangeAt).toBe(NOW + 60_000);
    });

    it('uses the next threshold crossing before the budget runs out', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(400) })];
        const ev = evaluate({
            config: makeConfig([rule], {
                notifications: {
                    enabled: true,
                    daily: [{ id: 'left', enabled: true, kind: 'timeLeft', value: 60 }],
                    weekly: [],
                },
            }),
            days,
            runtime: makeRuntime({ tracking: tracking(NOW) }),
            now: NOW,
        });

        // 200 s left; the 60 s threshold is crossed after 140 s.
        expect(ev.nextChangeAt).toBe(NOW + 140_000);
    });

    it('ignores past candidates', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(570) })];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: makeRuntime({
                tracking: tracking(NOW),
                grace: { 'rule-1': { date: TODAY, endsAt: NOW - 5_000 } },
            }),
            now: NOW,
        });

        // 30 s left, the past grace end does not win.
        expect(ev.nextChangeAt).toBe(NOW + 30_000);
    });

    it('does not expose a next change when nothing is pending', () => {
        const rule = makeRule({ enabled: false });
        const ev = evaluate({
            config: makeConfig([rule]),
            days: [],
            runtime: makeRuntime(),
            now: NOW,
        });

        // Only the next reset remains.
        expect(ev.nextChangeAt).toBe(at(2026, 1, 17, 0, 0));
    });
});

describe('day rollover at a custom reset time', () => {
    it('uses the previous date before the reset time', () => {
        const now = at(2026, 1, 16, 3, 30);
        const rule = makeRule();
        const days = [
            makeDay('2026-01-15', { 'rule-1': makeRuleDay(600) }),
            makeDay('2026-01-16', { 'rule-1': makeRuleDay(0) }),
        ];
        const ev = evaluate({
            config: makeConfig([rule], { resetTime: '04:00' }),
            days,
            runtime: makeRuntime(),
            now,
        });

        expect(ev.today).toBe('2026-01-15');
        expect(ev.rules['rule-1'].usedTodaySeconds).toBe(600);
        expect(ev.rules['rule-1'].block).toEqual({
            reason: 'limit',
            until: at(2026, 1, 16, 4, 0),
        });
    });
});

describe('exemption', () => {
    function exemptionRuntime(startsAt: number, countingSince: number | null): Runtime {
        return makeRuntime({
            exemption: {
                tabId: 7,
                url: 'https://example.com/page',
                ruleId: 'rule-1',
                startsAt,
                countingSince,
            },
        });
    }

    it('reports a pending exemption and its remaining allowance', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(100) }, 300)];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: exemptionRuntime(NOW + 10_000, null),
            now: NOW,
        });

        expect(ev.exemption).toEqual({
            ruleId: 'rule-1',
            tabId: 7,
            active: false,
            startsAt: NOW + 10_000,
        });
        expect(ev.exemptLeftSeconds).toBe(600);
        expect(ev.nextChangeAt).toBe(NOW + 10_000);
    });

    it('counts in-flight exempt time and marks an active exemption', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(100) }, 300)];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: exemptionRuntime(NOW - 100_000, NOW - 40_000),
            now: NOW,
        });

        expect(ev.exemption?.active).toBe(true);
        expect(ev.exemptLeftSeconds).toBe(560);
        expect(ev.nextChangeAt).toBe(NOW + 560_000);
    });

    it('defaults the allowance to settings when no day exists', () => {
        const ev = evaluate({
            config: makeConfig([makeRule()]),
            days: [],
            runtime: makeRuntime(),
            now: NOW,
        });

        expect(ev.exemption).toBeNull();
        expect(ev.exemptLeftSeconds).toBe(900);
    });
});

describe('isUrlBlocked', () => {
    it('returns the most specific blocked rule', () => {
        const shorts = makeRule({ id: 'shorts', patterns: ['youtube.com/shorts'] });
        const broad = makeRule({ id: 'broad', patterns: ['youtube.com'] });
        const days = [makeDay(TODAY, { shorts: makeRuleDay(600), broad: makeRuleDay(600) })];
        const config = makeConfig([shorts, broad]);
        const ev = evaluate({ config, days, runtime: makeRuntime(), now: NOW });

        expect(isUrlBlocked('https://youtube.com/shorts/x', config, ev)).toEqual({
            rule: shorts,
            reason: 'limit',
        });
    });

    it('falls back to a blocked less-specific rule', () => {
        const shorts = makeRule({ id: 'shorts', patterns: ['youtube.com/shorts'] });
        const broad = makeRule({ id: 'broad', patterns: ['youtube.com'] });
        const days = [makeDay(TODAY, { shorts: makeRuleDay(100), broad: makeRuleDay(600) })];
        const config = makeConfig([shorts, broad]);
        const ev = evaluate({ config, days, runtime: makeRuntime(), now: NOW });

        expect(isUrlBlocked('https://youtube.com/shorts/x', config, ev)).toEqual({
            rule: broad,
            reason: 'limit',
        });
    });

    it('returns null when no matching rule is blocked', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { 'rule-1': makeRuleDay(100) })];
        const config = makeConfig([rule]);
        const ev = evaluate({ config, days, runtime: makeRuntime(), now: NOW });

        expect(isUrlBlocked('https://example.com/', config, ev)).toBeNull();
        expect(isUrlBlocked('https://other.com/', config, ev)).toBeNull();
    });

    it('reports schedule and focus reasons', () => {
        const scheduled = makeRule({
            id: 'scheduled',
            patterns: ['scheduled.com'],
            schedules: [{ id: 'w1', days: [5], start: '09:00', end: '17:00' }],
        });
        const config = makeConfig([scheduled]);
        const ev = evaluate({ config, days: [], runtime: makeRuntime(), now: NOW });

        expect(isUrlBlocked('https://scheduled.com/x', config, ev)).toEqual({
            rule: scheduled,
            reason: 'schedule',
        });
    });
});

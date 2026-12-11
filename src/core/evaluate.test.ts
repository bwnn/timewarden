import { describe, expect, it } from 'vitest';
import {
    at,
    makeConfig,
    makeDay,
    makeRule,
    makeRuleDay,
    makeRuntime,
    makeSession,
    makeThreshold,
} from '../test/factories';
import { evaluate, isUrlBlocked } from './evaluate';
import type { Day, Runtime, Session } from './model';

const NOW = at(2026, 1, 16, 10, 0); // Friday 2026-01-16 10:00
const TODAY = '2026-01-16';

function tracked(startedAt: number): Runtime {
    return makeRuntime({
        open: [
            {
                ruleId: 'rule-1',
                site: 'example.com',
                reason: 'focused',
                start: startedAt,
                lastSeen: NOW,
            },
        ],
    });
}

function secondsOnDay(date: string, ruleId: string, seconds: number, session: Session[] = []): Day {
    return makeDay(date, {
        rules: [makeRuleDay(ruleId)],
        sessions: [makeSession(ruleId, 0, seconds * 1_000), ...session],
    });
}

describe('budgets', () => {
    it('reports the remaining time while under the limit', () => {
        const rule = makeRule();
        const days = [secondsOnDay(TODAY, 'rule-1', 100)];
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
        const days = [secondsOnDay(TODAY, 'rule-1', 600)];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });

        expect(ev.rules['rule-1'].block).toEqual({
            reason: 'dailyLimit',
            until: at(2026, 1, 17, 0, 0),
        });
        expect(ev.rules['rule-1'].remainingTodaySeconds).toBe(0);
    });

    it('caps the day at the remaining weekly budget', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const days = [
            secondsOnDay('2026-01-12', 'rule-1', 225),
            secondsOnDay('2026-01-13', 'rule-1', 225),
            secondsOnDay('2026-01-14', 'rule-1', 225),
            secondsOnDay('2026-01-15', 'rule-1', 225),
            makeDay(TODAY, {
                rules: [
                    makeRuleDay('rule-1', {
                        dailyLimitSeconds: 600,
                        weeklyLimitSeconds: 1_000,
                    }),
                ],
                sessions: [makeSession('rule-1', 0, 100_000)],
            }),
        ];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });
        const status = ev.rules['rule-1'];

        expect(status.usedWeekSeconds).toBe(1_000);
        expect(status.todayBudgetSeconds).toBe(100);
        expect(status.cappedByWeekly).toBe(true);
        expect(status.remainingTodaySeconds).toBe(0);
        expect(status.remainingWeekSeconds).toBe(0);
        expect(status.block).toEqual({ reason: 'weeklyLimit', until: at(2026, 1, 19, 0, 0) });
    });

    it('uses the day snapshot even when the config limit was raised', () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1', { dailyLimitSeconds: 600 })],
                sessions: [makeSession('rule-1', 0, 600_000)],
            }),
        ];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });
        const status = ev.rules['rule-1'];

        expect(status.dailyLimitSeconds).toBe(600);
        expect(status.todayBudgetSeconds).toBe(600);
        expect(status.block?.reason).toBe('dailyLimit');
    });

    it('shares one budget across all patterns of a rule', () => {
        const rule = makeRule({ patterns: ['example.com', '*.example.com'] });
        const days = [secondsOnDay(TODAY, 'rule-1', 600)];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });

        expect(Object.keys(ev.rules)).toEqual(['rule-1']);
        expect(ev.rules['rule-1'].usedTodaySeconds).toBe(600);
        expect(ev.rules['rule-1'].block?.reason).toBe('dailyLimit');
    });

    it('counts in-flight time from every open stretch', () => {
        const rule = makeRule();
        const days = [secondsOnDay(TODAY, 'rule-1', 580)];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: makeRuntime({
                open: [
                    {
                        ruleId: 'rule-1',
                        site: 'example.com',
                        reason: 'focused',
                        start: NOW - 20_000,
                        lastSeen: NOW,
                    },
                    {
                        ruleId: 'rule-1',
                        site: 'www.example.com',
                        reason: 'audible',
                        start: NOW - 10_000,
                        lastSeen: NOW,
                    },
                ],
            }),
            now: NOW,
        });
        const status = ev.rules['rule-1'];

        expect(status.usedTodaySeconds).toBe(610);
        expect(status.tracking).toBe('focused');
        expect(status.block?.reason).toBe('dailyLimit');
    });

    it('counts time on a URL matched by two rules toward both', () => {
        const broad = makeRule({ id: 'broad', patterns: ['youtube.com'] });
        const shorts = makeRule({ id: 'shorts', patterns: ['youtube.com/shorts'] });
        const start = NOW - 100_000;
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('broad'), makeRuleDay('shorts')],
                sessions: [
                    makeSession('broad', start, NOW, 'youtube.com'),
                    makeSession('shorts', start, NOW, 'youtube.com/shorts'),
                ],
            }),
        ];
        const ev = evaluate({
            config: makeConfig([broad, shorts]),
            days,
            runtime: makeRuntime(),
            now: NOW,
        });

        expect(ev.rules.broad.usedTodaySeconds).toBe(100);
        expect(ev.rules.shorts.usedTodaySeconds).toBe(100);
    });

    it('ignores config changes to the weekly limit during the day', () => {
        const rule = makeRule({ weeklyLimitSeconds: 5_000 });
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1', { weeklyLimitSeconds: null })],
                sessions: [makeSession('rule-1', 0, 10_000)],
            }),
        ];
        const ev = evaluate({ config: makeConfig([rule]), days, runtime: makeRuntime(), now: NOW });

        expect(ev.rules['rule-1'].weeklyLimitSeconds).toBeNull();
        expect(ev.rules['rule-1'].cappedByWeekly).toBe(false);
    });
});

describe('grace', () => {
    function graceRuntime(endsAt: number): Runtime {
        return makeRuntime({ grace: [{ ruleId: 'rule-1', endsAt }] });
    }

    it('shields a limit block', () => {
        const rule = makeRule();
        const days = [secondsOnDay(TODAY, 'rule-1', 600)];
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
            secondsOnDay('2026-01-15', 'rule-1', 1_000),
            makeDay(TODAY, {
                rules: [
                    makeRuleDay('rule-1', {
                        dailyLimitSeconds: 600,
                        weeklyLimitSeconds: 1_000,
                    }),
                ],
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
            blockedHours: [{ days: [5], start: '09:00', end: '17:00' }],
        });
        const days = [secondsOnDay(TODAY, 'rule-1', 600)];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: graceRuntime(NOW + 30_000),
            now: NOW,
        });

        expect(ev.rules['rule-1'].grace).not.toBeNull();
        expect(ev.rules['rule-1'].block).toEqual({
            reason: 'blockedHours',
            until: at(2026, 1, 16, 17, 0),
        });
    });

    it('does not shield a focus block', () => {
        const rule = makeRule();
        const days = [secondsOnDay(TODAY, 'rule-1', 600)];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: makeRuntime({
                grace: [{ ruleId: 'rule-1', endsAt: NOW + 30_000 }],
                focus: { startedAt: NOW, endsAt: NOW + 15 * 60_000 },
            }),
            now: NOW,
        });

        expect(ev.rules['rule-1'].block).toEqual({
            reason: 'focus',
            until: NOW + 15 * 60_000,
        });
    });

    it('ignores an expired grace', () => {
        const rule = makeRule();
        const days = [secondsOnDay(TODAY, 'rule-1', 600)];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: graceRuntime(NOW - 1_000),
            now: NOW,
        });

        expect(ev.rules['rule-1'].block?.reason).toBe('dailyLimit');
        expect(ev.rules['rule-1'].grace).toBeNull();
    });
});

describe('focus and disabled rules', () => {
    it('never reports disabled rules', () => {
        const rule = makeRule({ enabled: false });
        const days = [secondsOnDay(TODAY, 'rule-1', 600)];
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
            blockedHours: [{ days: [5], start: '10:01', end: '10:02' }],
        });
        const days = [secondsOnDay(TODAY, 'rule-1', 480)];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: tracked(NOW),
            now: NOW,
        });

        // The window starts 60 s from now; the budget runs out in 120 s.
        expect(ev.rules['rule-1'].remainingTodaySeconds).toBe(120);
        expect(ev.nextChangeAt).toBe(NOW + 60_000);
    });

    it('uses the next threshold crossing before the budget runs out', () => {
        const rule = makeRule();
        const days = [secondsOnDay(TODAY, 'rule-1', 400)];
        const ev = evaluate({
            config: makeConfig([rule], {
                notifications: {
                    enabled: true,
                    daily: [makeThreshold({ kind: 'timeLeft', value: 60 })],
                    weekly: [],
                },
            }),
            days,
            runtime: tracked(NOW),
            now: NOW,
        });

        // 200 s left; the 60 s threshold is crossed after 140 s.
        expect(ev.nextChangeAt).toBe(NOW + 140_000);
    });

    it('ignores past candidates', () => {
        const rule = makeRule();
        const days = [secondsOnDay(TODAY, 'rule-1', 570)];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: makeRuntime({
                open: [
                    {
                        ruleId: 'rule-1',
                        site: 'example.com',
                        reason: 'focused',
                        start: NOW,
                        lastSeen: NOW,
                    },
                ],
                grace: [{ ruleId: 'rule-1', endsAt: NOW - 5_000 }],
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
            secondsOnDay('2026-01-15', 'rule-1', 600),
            makeDay('2026-01-16', { rules: [makeRuleDay('rule-1')] }),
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
            reason: 'dailyLimit',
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
                startsAt,
                countingSince,
            },
        });
    }

    it('reports a pending exemption and its remaining allowance', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { rules: [makeRuleDay('rule-1')], exemptSeconds: 300 })];
        const ev = evaluate({
            config: makeConfig([rule]),
            days,
            runtime: exemptionRuntime(NOW + 10_000, null),
            now: NOW,
        });

        expect(ev.exemption).toEqual({
            tabId: 7,
            active: false,
            startsAt: NOW + 10_000,
        });
        expect(ev.exemptLeftSeconds).toBe(600);
        expect(ev.nextChangeAt).toBe(NOW + 10_000);
    });

    it('counts in-flight exempt time and marks an active exemption', () => {
        const rule = makeRule();
        const days = [makeDay(TODAY, { rules: [makeRuleDay('rule-1')], exemptSeconds: 300 })];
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
        const days = [
            makeDay(TODAY, {
                rules: [
                    makeRuleDay('shorts', { dailyLimitSeconds: 600 }),
                    makeRuleDay('broad', { dailyLimitSeconds: 600 }),
                ],
                sessions: [makeSession('shorts', 0, 600_000), makeSession('broad', 0, 600_000)],
            }),
        ];
        const config = makeConfig([shorts, broad]);
        const ev = evaluate({ config, days, runtime: makeRuntime(), now: NOW });

        expect(isUrlBlocked('https://youtube.com/shorts/x', config, ev)).toEqual({
            rule: shorts,
            reason: 'dailyLimit',
        });
    });

    it('falls back to a blocked less-specific rule', () => {
        const shorts = makeRule({ id: 'shorts', patterns: ['youtube.com/shorts'] });
        const broad = makeRule({ id: 'broad', patterns: ['youtube.com'] });
        const days = [
            makeDay(TODAY, {
                rules: [makeRuleDay('shorts'), makeRuleDay('broad')],
                sessions: [makeSession('shorts', 0, 100_000), makeSession('broad', 0, 600_000)],
            }),
        ];
        const config = makeConfig([shorts, broad]);
        const ev = evaluate({ config, days, runtime: makeRuntime(), now: NOW });

        expect(isUrlBlocked('https://youtube.com/shorts/x', config, ev)).toEqual({
            rule: broad,
            reason: 'dailyLimit',
        });
    });

    it('returns null when no matching rule is blocked', () => {
        const rule = makeRule();
        const days = [secondsOnDay(TODAY, 'rule-1', 100)];
        const config = makeConfig([rule]);
        const ev = evaluate({ config, days, runtime: makeRuntime(), now: NOW });

        expect(isUrlBlocked('https://example.com/', config, ev)).toBeNull();
        expect(isUrlBlocked('https://other.com/', config, ev)).toBeNull();
    });

    it('reports schedule and focus reasons', () => {
        const scheduled = makeRule({
            id: 'scheduled',
            patterns: ['scheduled.com'],
            blockedHours: [{ days: [5], start: '09:00', end: '17:00' }],
        });
        const config = makeConfig([scheduled]);
        const ev = evaluate({ config, days: [], runtime: makeRuntime(), now: NOW });

        expect(isUrlBlocked('https://scheduled.com/x', config, ev)).toEqual({
            rule: scheduled,
            reason: 'blockedHours',
        });
    });
});

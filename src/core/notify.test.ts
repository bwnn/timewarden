import { describe, expect, it } from 'vitest';
import { at, makeConfig, makeDay, makeRule, makeRuleDay, makeRuntime } from '../test/factories';
import { evaluate } from './evaluate';
import type { Day, Rule, Runtime, Settings, Threshold } from './model';
import { dueNotifications, graceMessage, nextThresholdAt, thresholdsFor } from './notify';

const NOW = at(2026, 1, 16, 10, 0);
const TODAY = '2026-01-16';

function track(): Runtime {
    return makeRuntime({
        tracking: {
            'rule-1': {
                startedAt: NOW,
                sessionStartedAt: NOW,
                reason: 'focused',
                site: 'example.com',
            },
        },
    });
}

function makeThresholds(
    daily: Threshold[],
    weekly: Threshold[] = [],
    enabled = true,
): { notifications: Settings['notifications'] } {
    return { notifications: { enabled, daily, weekly } };
}

function setup(options: {
    rule?: Rule;
    days?: Day[];
    runtime?: Runtime;
    notifications?: Settings['notifications'];
}) {
    const rule = options.rule ?? makeRule();
    const days = options.days ?? [makeDay(TODAY, { 'rule-1': makeRuleDay(400) })];
    const runtime = options.runtime ?? track();
    const config = makeConfig(
        [rule],
        options.notifications ? { notifications: options.notifications } : {},
    );
    const evaluation = evaluate({ config, days, runtime, now: NOW });
    return { config, days, evaluation };
}

describe('thresholdsFor', () => {
    it('filters disabled thresholds', () => {
        const rule = makeRule();
        const settings = makeConfig([], {
            notifications: {
                enabled: true,
                daily: [
                    { id: 'on', enabled: true, kind: 'timeLeft', value: 600 },
                    { id: 'off', enabled: false, kind: 'timeLeft', value: 300 },
                ],
                weekly: [],
            },
        }).settings;

        expect(thresholdsFor(rule, settings).daily.map((threshold) => threshold.id)).toEqual([
            'on',
        ]);
    });

    it('lets a per-rule list override the defaults, including an empty list', () => {
        const rule = makeRule({ notifications: { daily: [], weekly: undefined } });
        const settings = makeConfig([], {
            notifications: {
                enabled: true,
                daily: [{ id: 'default', enabled: true, kind: 'timeLeft', value: 600 }],
                weekly: [{ id: 'weekly-default', enabled: true, kind: 'timeLeft', value: 600 }],
            },
        }).settings;

        const result = thresholdsFor(rule, settings);
        expect(result.daily).toEqual([]);
        expect(result.weekly.map((threshold) => threshold.id)).toEqual(['weekly-default']);
    });
});

describe('dueNotifications', () => {
    it('fires a daily time-left threshold once', () => {
        const threshold = {
            id: 'left',
            enabled: true as const,
            kind: 'timeLeft' as const,
            value: 300,
        };
        const { config, days, evaluation } = setup({
            notifications: makeThresholds([threshold]).notifications,
        });

        const due = dueNotifications(config, days, evaluation);
        expect(due).toHaveLength(1);
        expect(due[0].ruleId).toBe('rule-1');
        expect(due[0].keys).toEqual(['daily:left']);
        expect(due[0].message).toBe('Example: 3 min left today');
    });

    it('fires a daily percent-used threshold', () => {
        const threshold = {
            id: 'pct',
            enabled: true as const,
            kind: 'percentUsed' as const,
            value: 50,
        };
        const { config, days, evaluation } = setup({
            days: [makeDay(TODAY, { 'rule-1': makeRuleDay(300) })],
            notifications: makeThresholds([threshold]).notifications,
        });

        expect(dueNotifications(config, days, evaluation)[0].keys).toEqual(['daily:pct']);
    });

    it('does not fire a percent threshold below its target', () => {
        const threshold = {
            id: 'pct',
            enabled: true as const,
            kind: 'percentUsed' as const,
            value: 50,
        };
        const { config, days, evaluation } = setup({
            days: [makeDay(TODAY, { 'rule-1': makeRuleDay(299) })],
            notifications: makeThresholds([threshold]).notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('fires a weekly percent threshold from this week', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const threshold = {
            id: 'wpct',
            enabled: true as const,
            kind: 'percentUsed' as const,
            value: 50,
        };
        const { config, days, evaluation } = setup({
            rule,
            days: [
                makeDay('2026-01-15', { 'rule-1': makeRuleDay(400) }),
                makeDay(TODAY, {
                    'rule-1': makeRuleDay(100, {
                        limits: { dailySeconds: 600, weeklySeconds: 1_000 },
                    }),
                }),
            ],
            notifications: makeThresholds([], [threshold]).notifications,
        });

        const due = dueNotifications(config, days, evaluation);
        expect(due).toHaveLength(1);
        expect(due[0].keys).toEqual(['weekly:wpct']);
        expect(due[0].message).toContain('left this week');
    });

    it('fires a threshold only once per day and week', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const { config, days, evaluation } = setup({
            rule,
            days: [
                makeDay('2026-01-15', {
                    'rule-1': makeRuleDay(400, {
                        notified: ['weekly:wleft'],
                    }),
                }),
                makeDay(TODAY, {
                    'rule-1': makeRuleDay(400, {
                        limits: { dailySeconds: 600, weeklySeconds: 1_000 },
                        notified: ['daily:dleft'],
                    }),
                }),
            ],
            notifications: makeThresholds(
                [{ id: 'dleft', enabled: true, kind: 'timeLeft', value: 300 }],
                [{ id: 'wleft', enabled: true, kind: 'timeLeft', value: 600 }],
            ).notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('uses an empty per-rule list to disable daily thresholds', () => {
        const rule = makeRule({ notifications: { daily: [] } });
        const { config, days, evaluation } = setup({
            rule,
            notifications: makeThresholds([
                { id: 'left', enabled: true, kind: 'timeLeft', value: 300 },
            ]).notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('ignores weekly thresholds for rules without a weekly limit', () => {
        const { config, days, evaluation } = setup({
            notifications: makeThresholds(
                [],
                [{ id: 'wleft', enabled: true, kind: 'timeLeft', value: 600 }],
            ).notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('sends one combined message when daily and weekly fire together', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const { config, days, evaluation } = setup({
            rule,
            days: [
                makeDay(TODAY, {
                    'rule-1': makeRuleDay(400, {
                        limits: { dailySeconds: 600, weeklySeconds: 1_000 },
                    }),
                }),
            ],
            notifications: makeThresholds(
                [{ id: 'dleft', enabled: true, kind: 'timeLeft', value: 300 }],
                [{ id: 'wleft', enabled: true, kind: 'timeLeft', value: 600 }],
            ).notifications,
        });

        const due = dueNotifications(config, days, evaluation);
        expect(due).toHaveLength(1);
        expect(due[0].keys).toEqual(['daily:dleft', 'weekly:wleft']);
        expect(due[0].message).toBe('Example: 3 min left today · 10 min left this week');
    });

    it('mentions the weekly cap in the daily message', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        // 700 s used earlier this week leaves 300 s today, less than the 600 s daily limit.
        const { config, days, evaluation } = setup({
            rule,
            days: [
                makeDay('2026-01-15', { 'rule-1': makeRuleDay(700) }),
                makeDay(TODAY, {
                    'rule-1': makeRuleDay(290, {
                        limits: { dailySeconds: 600, weeklySeconds: 1_000 },
                    }),
                }),
            ],
            notifications: makeThresholds([
                { id: 'dleft', enabled: true, kind: 'timeLeft', value: 300 },
            ]).notifications,
        });

        const due = dueNotifications(config, days, evaluation);
        expect(due).toHaveLength(1);
        expect(due[0].message).toContain("this week's allowance runs out first");
    });

    it('sends nothing while the master switch is off', () => {
        const { config, days, evaluation } = setup({
            notifications: makeThresholds(
                [{ id: 'left', enabled: true, kind: 'timeLeft', value: 300 }],
                [],
                false,
            ).notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('only notifies for tracked, unblocked rules', () => {
        const untracked = setup({
            runtime: makeRuntime(),
            notifications: makeThresholds([
                { id: 'left', enabled: true, kind: 'timeLeft', value: 300 },
            ]).notifications,
        });
        expect(dueNotifications(untracked.config, untracked.days, untracked.evaluation)).toEqual(
            [],
        );

        const blocked = setup({
            days: [makeDay(TODAY, { 'rule-1': makeRuleDay(600) })],
            notifications: makeThresholds([
                { id: 'left', enabled: true, kind: 'timeLeft', value: 300 },
            ]).notifications,
        });
        expect(dueNotifications(blocked.config, blocked.days, blocked.evaluation)).toEqual([]);
    });
});

describe('nextThresholdAt', () => {
    function statusFor(daySeconds: number) {
        const { config, evaluation } = setup({
            days: [makeDay(TODAY, { 'rule-1': makeRuleDay(daySeconds) })],
            notifications: makeThresholds([
                { id: 'left', enabled: true, kind: 'timeLeft', value: 60 },
                { id: 'pct', enabled: true, kind: 'percentUsed', value: 50 },
            ]).notifications,
        });
        return {
            rule: config.rules[0],
            settings: config.settings,
            status: evaluation.rules['rule-1'],
        };
    }

    it('returns the first future crossing', () => {
        const { rule, settings, status } = statusFor(200);
        // 400 s left: 50% used (300 s) in 100 s, 60 s left in 340 s.
        expect(nextThresholdAt(rule, settings, status, new Set(), NOW)).toBe(NOW + 100_000);
    });

    it('skips fired keys', () => {
        const { rule, settings, status } = statusFor(200);
        const fired = new Set(['daily:pct']);
        expect(nextThresholdAt(rule, settings, status, fired, NOW)).toBe(NOW + 340_000);
    });

    it('returns null when every crossing is in the past', () => {
        const { rule, settings, status } = statusFor(550);
        // 50 s left: both thresholds are already due.
        expect(nextThresholdAt(rule, settings, status, new Set(), NOW)).toBeNull();
    });

    it('includes weekly time-left crossings only with a weekly limit', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const { config, evaluation } = setup({
            rule,
            notifications: makeThresholds(
                [],
                [{ id: 'wleft', enabled: true, kind: 'timeLeft', value: 600 }],
            ).notifications,
        });
        const status = evaluation.rules['rule-1'];

        // 400 s used this week leaves 600 s, which is exactly the threshold: due now.
        expect(nextThresholdAt(rule, config.settings, status, new Set(), NOW)).toBeNull();
    });
});

describe('graceMessage', () => {
    it('reports the grace length in seconds', () => {
        expect(graceMessage(makeRule({ name: 'YouTube' }), 60)).toEqual({
            title: 'TimeWarden',
            message: "YouTube: time's up — blocking in 60 s",
        });
    });
});

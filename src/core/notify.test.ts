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
import { evaluate } from './evaluate';
import type { Day, Rule, Runtime, Settings, Threshold } from './model';
import { dueNotifications, graceMessage, nextThresholdAt, thresholdsFor } from './notify';

const NOW = at(2026, 1, 16, 10, 0);
const TODAY = '2026-01-16';

function track(): Runtime {
    return makeRuntime({
        open: [
            {
                ruleId: 'rule-1',
                site: 'example.com',
                reason: 'focused',
                start: NOW,
                lastSeen: NOW,
            },
        ],
    });
}

function dayWith(date: string, ruleId: string, seconds: number): Day {
    return makeDay(date, {
        rules: [makeRuleDay(ruleId)],
        sessions: [makeSession(ruleId, 0, seconds * 1_000)],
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
    const days = options.days ?? [dayWith(TODAY, 'rule-1', 400)];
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
                    makeThreshold({ enabled: true, kind: 'timeLeft', value: 600 }),
                    makeThreshold({ enabled: false, kind: 'timeLeft', value: 300 }),
                ],
                weekly: [],
            },
        }).settings;

        expect(thresholdsFor(rule, settings).daily).toEqual([
            { enabled: true, kind: 'timeLeft', value: 600 },
        ]);
    });

    it('lets a per-rule list override the defaults, including an empty list', () => {
        const rule = makeRule({ notifications: { daily: [], weekly: undefined } });
        const settings = makeConfig([], {
            notifications: {
                enabled: true,
                daily: [makeThreshold({ kind: 'timeLeft', value: 600 })],
                weekly: [makeThreshold({ kind: 'timeLeft', value: 1_800 })],
            },
        }).settings;

        const result = thresholdsFor(rule, settings);
        expect(result.daily).toEqual([]);
        expect(result.weekly.map((threshold) => threshold.value)).toEqual([1_800]);
    });
});

describe('dueNotifications', () => {
    it('fires a daily time-left threshold once', () => {
        const threshold = makeThreshold({ kind: 'timeLeft', value: 300 });
        const { config, days, evaluation } = setup({
            notifications: makeThresholds([threshold]).notifications,
        });

        const due = dueNotifications(config, days, evaluation);
        expect(due).toHaveLength(1);
        expect(due[0].ruleId).toBe('rule-1');
        expect(due[0].keys).toEqual(['daily:timeLeft:300']);
        expect(due[0].message).toBe('Example: 3 min left today');
    });

    it('fires a daily percent-used threshold', () => {
        const threshold = makeThreshold({ kind: 'percentUsed', value: 50 });
        const { config, days, evaluation } = setup({
            days: [dayWith(TODAY, 'rule-1', 300)],
            notifications: makeThresholds([threshold]).notifications,
        });

        expect(dueNotifications(config, days, evaluation)[0].keys).toEqual([
            'daily:percentUsed:50',
        ]);
    });

    it('does not fire a percent threshold below its target', () => {
        const threshold = makeThreshold({ kind: 'percentUsed', value: 50 });
        const { config, days, evaluation } = setup({
            days: [dayWith(TODAY, 'rule-1', 299)],
            notifications: makeThresholds([threshold]).notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('fires a weekly percent threshold from this week', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const threshold = makeThreshold({ kind: 'percentUsed', value: 50 });
        const { config, days, evaluation } = setup({
            rule,
            days: [
                dayWith('2026-01-15', 'rule-1', 400),
                makeDay(TODAY, {
                    rules: [
                        makeRuleDay('rule-1', {
                            dailyLimitSeconds: 600,
                            weeklyLimitSeconds: 1_000,
                        }),
                    ],
                    sessions: [makeSession('rule-1', 0, 100_000)],
                }),
            ],
            notifications: makeThresholds([], [threshold]).notifications,
        });

        const due = dueNotifications(config, days, evaluation);
        expect(due).toHaveLength(1);
        expect(due[0].keys).toEqual(['weekly:percentUsed:50']);
        expect(due[0].message).toContain('left this week');
    });

    it('fires a threshold only once per day and week', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const { config, days, evaluation } = setup({
            rule,
            days: [
                makeDay('2026-01-15', {
                    rules: [makeRuleDay('rule-1', { notified: ['weekly:timeLeft:600'] })],
                    sessions: [makeSession('rule-1', 0, 400_000)],
                }),
                makeDay(TODAY, {
                    rules: [
                        makeRuleDay('rule-1', {
                            dailyLimitSeconds: 600,
                            weeklyLimitSeconds: 1_000,
                            notified: ['daily:timeLeft:300'],
                        }),
                    ],
                    sessions: [makeSession('rule-1', 0, 400_000)],
                }),
            ],
            notifications: makeThresholds(
                [makeThreshold({ kind: 'timeLeft', value: 300 })],
                [makeThreshold({ kind: 'timeLeft', value: 600 })],
            ).notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('uses an empty per-rule list to disable daily thresholds', () => {
        const rule = makeRule({ notifications: { daily: [] } });
        const { config, days, evaluation } = setup({
            rule,
            notifications: makeThresholds([makeThreshold({ kind: 'timeLeft', value: 300 })])
                .notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('ignores weekly thresholds for rules without a weekly limit', () => {
        const { config, days, evaluation } = setup({
            notifications: makeThresholds([], [makeThreshold({ kind: 'timeLeft', value: 600 })])
                .notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('sends one combined message when daily and weekly fire together', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        const { config, days, evaluation } = setup({
            rule,
            days: [
                makeDay(TODAY, {
                    rules: [
                        makeRuleDay('rule-1', {
                            dailyLimitSeconds: 600,
                            weeklyLimitSeconds: 1_000,
                        }),
                    ],
                    sessions: [makeSession('rule-1', 0, 400_000)],
                }),
            ],
            notifications: makeThresholds(
                [makeThreshold({ kind: 'timeLeft', value: 300 })],
                [makeThreshold({ kind: 'timeLeft', value: 600 })],
            ).notifications,
        });

        const due = dueNotifications(config, days, evaluation);
        expect(due).toHaveLength(1);
        expect(due[0].keys).toEqual(['daily:timeLeft:300', 'weekly:timeLeft:600']);
        expect(due[0].message).toBe('Example: 3 min left today · 10 min left this week');
    });

    it('mentions the weekly cap in the daily message', () => {
        const rule = makeRule({ weeklyLimitSeconds: 1_000 });
        // 700 s used earlier this week leaves 300 s today, less than the 600 s daily limit.
        const { config, days, evaluation } = setup({
            rule,
            days: [
                dayWith('2026-01-15', 'rule-1', 700),
                makeDay(TODAY, {
                    rules: [
                        makeRuleDay('rule-1', {
                            dailyLimitSeconds: 600,
                            weeklyLimitSeconds: 1_000,
                        }),
                    ],
                    sessions: [makeSession('rule-1', 0, 290_000)],
                }),
            ],
            notifications: makeThresholds([makeThreshold({ kind: 'timeLeft', value: 300 })])
                .notifications,
        });

        const due = dueNotifications(config, days, evaluation);
        expect(due).toHaveLength(1);
        expect(due[0].message).toContain("this week's allowance runs out first");
    });

    it('sends nothing while the master switch is off', () => {
        const { config, days, evaluation } = setup({
            notifications: makeThresholds(
                [makeThreshold({ kind: 'timeLeft', value: 300 })],
                [],
                false,
            ).notifications,
        });

        expect(dueNotifications(config, days, evaluation)).toEqual([]);
    });

    it('only notifies for tracked, unblocked rules', () => {
        const untracked = setup({
            runtime: makeRuntime(),
            notifications: makeThresholds([makeThreshold({ kind: 'timeLeft', value: 300 })])
                .notifications,
        });
        expect(dueNotifications(untracked.config, untracked.days, untracked.evaluation)).toEqual(
            [],
        );

        const blocked = setup({
            days: [dayWith(TODAY, 'rule-1', 600)],
            notifications: makeThresholds([makeThreshold({ kind: 'timeLeft', value: 300 })])
                .notifications,
        });
        expect(dueNotifications(blocked.config, blocked.days, blocked.evaluation)).toEqual([]);
    });
});

describe('nextThresholdAt', () => {
    function statusFor(daySeconds: number) {
        const { config, evaluation } = setup({
            days: [dayWith(TODAY, 'rule-1', daySeconds)],
            notifications: makeThresholds([
                makeThreshold({ kind: 'timeLeft', value: 60 }),
                makeThreshold({ kind: 'percentUsed', value: 50 }),
            ]).notifications,
        });
        return {
            rule: config.rules[0] as Rule,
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
        const fired = new Set(['daily:percentUsed:50']);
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
            days: [
                makeDay(TODAY, {
                    rules: [
                        makeRuleDay('rule-1', {
                            dailyLimitSeconds: 600,
                            weeklyLimitSeconds: 1_000,
                        }),
                    ],
                    sessions: [makeSession('rule-1', 0, 300_000)],
                }),
            ],
            notifications: makeThresholds([], [makeThreshold({ kind: 'timeLeft', value: 600 })])
                .notifications,
        });
        const status = evaluation.rules['rule-1'];

        // 700 s left this week; the 600 s threshold is crossed after 100 s.
        expect(nextThresholdAt(rule, config.settings, status, new Set(), NOW)).toBe(NOW + 100_000);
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

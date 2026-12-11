import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '$core/defaults';
import type { Settings, Weekday } from '$core/model';
import type { FieldError } from '$core/validate';
import { at, makeDay, makeRule, makeSession } from '../test/factories';
import {
    blockedHoursLabel,
    blockedHoursWindowLabel,
    DEFAULT_WEEKLY_LIMIT_SECONDS,
    draftFromRule,
    errorAt,
    errorsByRow,
    firstErrorUnder,
    limitSummary,
    ruleFromDraft,
    usedTodaySeconds,
    weekdaysLabel,
} from './draft';

const DEFAULTS: Settings['notifications'] = structuredClone(DEFAULT_SETTINGS.notifications);

describe('draftFromRule', () => {
    it('reads weekly limits and default notification lists', () => {
        const rule = makeRule({ weeklyLimitSeconds: 7_200 });
        const draft = draftFromRule(rule, DEFAULTS);

        expect(draft.weeklyEnabled).toBe(true);
        expect(draft.weeklySeconds).toBe(7_200);
        expect(draft.dailyMode).toBe('default');
        expect(draft.weeklyMode).toBe('default');
        expect(draft.dailyCustom).toEqual(DEFAULTS.daily);
        expect(draft.weeklyCustom).toEqual(DEFAULTS.weekly);
        expect(draft.rule).not.toBe(rule);
    });

    it('treats a missing weekly limit as disabled with a usable default', () => {
        const draft = draftFromRule(makeRule(), DEFAULTS);
        expect(draft.weeklyEnabled).toBe(false);
        expect(draft.weeklySeconds).toBe(DEFAULT_WEEKLY_LIMIT_SECONDS);
    });

    it('treats an override, including an empty one, as custom', () => {
        const rule = makeRule({ notifications: { daily: [], weekly: [] } });
        const draft = draftFromRule(rule, DEFAULTS);

        expect(draft.dailyMode).toBe('custom');
        expect(draft.dailyCustom).toEqual([]);
        expect(draft.weeklyMode).toBe('custom');
    });

    it('does not share the threshold or pattern arrays with the rule', () => {
        const rule = makeRule();
        const draft = draftFromRule(rule, DEFAULTS);
        draft.rule.patterns.push('other.test');
        draft.dailyCustom.push({ enabled: true, kind: 'timeLeft', value: 60 });

        expect(rule.patterns).toEqual(['example.com']);
        expect(DEFAULTS.daily).toHaveLength(1);
    });
});

describe('ruleFromDraft', () => {
    it('writes the weekly toggle and drops it when off', () => {
        const draft = draftFromRule(makeRule(), DEFAULTS);
        draft.weeklyEnabled = true;
        draft.weeklySeconds = 9_000;
        expect(ruleFromDraft(draft).weeklyLimitSeconds).toBe(9_000);

        draft.weeklyEnabled = false;
        expect(ruleFromDraft(draft).weeklyLimitSeconds).toBeNull();
    });

    it('keeps "use defaults" as undefined and writes custom lists', () => {
        const draft = draftFromRule(makeRule(), DEFAULTS);
        expect(ruleFromDraft(draft).notifications).toEqual({});

        draft.dailyMode = 'custom';
        draft.dailyCustom = [{ enabled: true, kind: 'percentUsed', value: 80 }];
        draft.weeklyEnabled = true;
        draft.weeklyMode = 'custom';
        draft.weeklyCustom = [];

        expect(ruleFromDraft(draft).notifications).toEqual({
            daily: [{ enabled: true, kind: 'percentUsed', value: 80 }],
            weekly: [],
        });
    });

    it('ignores a weekly override without a weekly limit', () => {
        const draft = draftFromRule(makeRule(), DEFAULTS);
        draft.weeklyMode = 'custom';
        draft.weeklyCustom = [];
        draft.weeklyEnabled = false;

        expect(ruleFromDraft(draft).notifications).toEqual({});
    });

    it('returns a detached copy', () => {
        const draft = draftFromRule(makeRule(), DEFAULTS);
        const rule = ruleFromDraft(draft);
        rule.patterns.push('other.test');
        draft.rule.blockedHours.push({ days: [1], start: '09:00', end: '10:00' });

        expect(ruleFromDraft(draft).patterns).toEqual(['example.com']);
        expect(rule.patterns).toEqual(['example.com', 'other.test']);
    });
});

describe('field errors', () => {
    const errors: FieldError[] = [
        { path: 'settings.resetTime', message: 'Use HH:MM.' },
        { path: 'rules.0.patterns.1', message: 'This is not a valid site pattern.' },
        { path: 'rules.0.patterns', message: 'Add at least one pattern.' },
    ];

    it('finds exact and nested paths', () => {
        expect(errorAt(errors, 'settings.resetTime')).toBe('Use HH:MM.');
        expect(errorAt(errors, 'settings.graceSeconds')).toBeUndefined();
        expect(firstErrorUnder(errors, 'rules.0')).toBe('This is not a valid site pattern.');
        expect(firstErrorUnder(errors, 'rules.1')).toBeUndefined();
    });

    it('builds one message per row and leaves others empty', () => {
        expect(errorsByRow(errors, 'rules.0.patterns', 3)).toEqual([
            undefined,
            'This is not a valid site pattern.',
            undefined,
        ]);
    });
});

describe('weekdaysLabel', () => {
    const label = (days: Weekday[]): string => weekdaysLabel(days);

    it('names the common cases', () => {
        expect(label([])).toBe('No days');
        expect(label([0, 1, 2, 3, 4, 5, 6])).toBe('Every day');
        expect(label([1, 2, 3, 4, 5])).toBe('Mon–Fri');
        expect(label([0, 6])).toBe('Sun, Sat');
        expect(label([3])).toBe('Wed');
        expect(label([1, 2, 5, 6])).toBe('Mon, Tue, Fri, Sat');
    });

    it('does not depend on input order or duplicates', () => {
        expect(label([5, 3, 4, 3])).toBe('Wed–Fri');
    });
});

describe('blocked hours summaries', () => {
    it('includes days, times and a midnight note', () => {
        expect(
            blockedHoursWindowLabel({ days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' }),
        ).toBe('Mon–Fri 09:00–17:00');
        expect(blockedHoursWindowLabel({ days: [0], start: '22:00', end: '06:00' })).toBe(
            'Sun 22:00–06:00 (next day)',
        );
    });

    it('covers the empty list and several windows', () => {
        expect(blockedHoursLabel([])).toBe('No blocked hours');
        expect(
            blockedHoursLabel([
                { days: [1], start: '09:00', end: '10:00' },
                { days: [6], start: '12:00', end: '13:00' },
            ]),
        ).toBe('Mon 09:00–10:00 · Sat 12:00–13:00');
    });
});

describe('limitSummary', () => {
    it('shows the daily limit and an optional weekly one', () => {
        expect(limitSummary(makeRule({ dailyLimitSeconds: 3_600 }))).toBe('Daily 1h');
        expect(limitSummary(makeRule({ dailyLimitSeconds: 90, weeklyLimitSeconds: 7_200 }))).toBe(
            'Daily 1m · Weekly 2h',
        );
    });
});

describe('usedTodaySeconds', () => {
    const start = at(2026, 1, 16, 9, 0);
    const day = makeDay('2026-01-16', {
        sessions: [makeSession('rule-1', start, start + 120_000)],
    });
    const evaluation = { today: '2026-01-16', rules: {} };

    it('prefers the evaluation and falls back to the stored sessions', () => {
        expect(
            usedTodaySeconds(
                [day],
                { today: '2026-01-16', rules: { 'rule-1': { usedTodaySeconds: 200 } } },
                'rule-1',
            ),
        ).toBe(200);
        expect(usedTodaySeconds([day], evaluation, 'rule-1')).toBe(120);
        expect(usedTodaySeconds([day], evaluation, 'missing')).toBe(0);
    });
});

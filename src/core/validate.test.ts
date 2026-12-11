import { describe, expect, it } from 'vitest';
import { makeConfig, makeRule, makeSettings, makeThreshold } from '../test/factories';
import type { Rule, Settings } from './model';
import { validateConfig, validateRule, validateSettings } from './validate';

describe('validateRule', () => {
    it('accepts a good rule', () => {
        const result = validateRule(makeRule(), []);
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.value.name).toBe('Example');
    });

    it('normalizes patterns and drops duplicates inside the rule', () => {
        const result = validateRule(
            makeRule({ patterns: [' https://WWW.Example.com/Shorts/ ', 'example.com'] }),
            [],
        );
        expect(result.ok).toBe(true);
        if (result.ok)
            expect(result.value.patterns).toEqual(['www.example.com/shorts', 'example.com']);
    });

    it('rejects a non-object', () => {
        const result = validateRule('nope', []);
        expect(result).toEqual({
            ok: false,
            errors: [{ path: '', message: 'Rule must be an object.' }],
        });
    });

    const ruleCases: Array<[string, Partial<Rule>, string]> = [
        ['an empty name', { name: '  ' }, 'name'],
        ['a long name', { name: 'x'.repeat(41) }, 'name'],
        ['no patterns', { patterns: [] }, 'patterns'],
        ['an invalid pattern', { patterns: ['not a pattern'] }, 'patterns.0'],
        ['a tiny daily limit', { dailyLimitSeconds: 30 }, 'dailyLimitSeconds'],
        ['a tiny weekly limit', { weeklyLimitSeconds: 30 }, 'weeklyLimitSeconds'],
        [
            'a bad blocked-hours end',
            { blockedHours: [{ days: [1], start: '09:00', end: 'nope' }] },
            'blockedHours.0.end',
        ],
        [
            'a zero-length blocked-hours window',
            { blockedHours: [{ days: [1], start: '09:00', end: '09:00' }] },
            'blockedHours.0.end',
        ],
        [
            'a blocked-hours window without days',
            { blockedHours: [{ days: [], start: '09:00', end: '10:00' }] },
            'blockedHours.0.days',
        ],
        ['an empty rule id', { id: '' }, 'id'],
        [
            'a bad threshold value',
            {
                notifications: {
                    daily: [makeThreshold({ kind: 'percentUsed', value: 0 })],
                },
            },
            'notifications.daily.0.value',
        ],
        [
            'a bad threshold kind',
            {
                notifications: {
                    weekly: [
                        // Deliberately wrong kind for the type; validation must reject it.
                        makeThreshold({ kind: 'nope' as 'timeLeft', value: 60 }),
                    ],
                },
            },
            'notifications.weekly.0.kind',
        ],
    ];

    it.each(ruleCases)('rejects %s', (_label, overrides, path) => {
        const result = validateRule(makeRule(overrides), []);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.errors.map((error) => error.path)).toContain(path);
    });

    it('rejects a duplicate threshold in one list', () => {
        const result = validateRule(
            makeRule({
                notifications: {
                    daily: [
                        makeThreshold({ kind: 'timeLeft', value: 600 }),
                        makeThreshold({ kind: 'timeLeft', value: 600 }),
                    ],
                },
            }),
            [],
        );
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors).toContainEqual({
                path: 'notifications.daily.1',
                message: 'This threshold is already in the list.',
            });
        }
    });

    it('allows the same value with a different kind', () => {
        const result = validateRule(
            makeRule({
                notifications: {
                    daily: [
                        makeThreshold({ kind: 'timeLeft', value: 600 }),
                        makeThreshold({ kind: 'percentUsed', value: 60 }),
                    ],
                },
            }),
            [],
        );
        expect(result.ok).toBe(true);
    });

    it('rejects a pattern that belongs to another rule', () => {
        const other = makeRule({ id: 'other', patterns: ['example.com'] });
        const result = validateRule(makeRule({ id: 'mine' }), [other]);

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors).toEqual([
                { path: 'patterns.0', message: 'This pattern already belongs to another rule.' },
            ]);
        }
    });

    it('ignores the rule itself when checking uniqueness', () => {
        const existing = makeRule({ id: 'mine' });
        expect(validateRule(existing, [existing]).ok).toBe(true);
    });

    it('drops unknown properties', () => {
        const input = { ...makeRule(), extra: 'ignored' };
        const result = validateRule(input, []);
        expect(result.ok).toBe(true);
        if (result.ok) expect('extra' in result.value).toBe(false);
    });
});

describe('validateSettings', () => {
    it('accepts the defaults', () => {
        expect(validateSettings(makeSettings()).ok).toBe(true);
    });

    const settingsCases: Array<[string, Partial<Settings>, string]> = [
        ['a loose reset time', { resetTime: '4:00' }, 'resetTime'],
        ['an invalid weekday', { weekStartDay: 7 as Settings['weekStartDay'] }, 'weekStartDay'],
        ['a negative grace', { graceSeconds: -1 }, 'graceSeconds'],
        ['a huge grace', { graceSeconds: 3_601 }, 'graceSeconds'],
        [
            'a huge allowance',
            { exemption: { allowanceSeconds: 7_201, delaySeconds: 10 } },
            'exemption.allowanceSeconds',
        ],
        [
            'a long delay',
            { exemption: { allowanceSeconds: 900, delaySeconds: 61 } },
            'exemption.delaySeconds',
        ],
        ['an unknown theme', { theme: 'blue' as Settings['theme'] }, 'theme'],
        [
            'a bad default threshold',
            {
                notifications: {
                    enabled: true,
                    daily: [makeThreshold({ kind: 'timeLeft', value: 1 })],
                    weekly: [],
                },
            },
            'notifications.daily.0.value',
        ],
    ];

    it.each(settingsCases)('rejects %s', (_label, overrides, path) => {
        const result = validateSettings(makeSettings(overrides));
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.errors.map((error) => error.path)).toContain(path);
    });

    it('rejects a duplicate default threshold', () => {
        const result = validateSettings(
            makeSettings({
                notifications: {
                    enabled: true,
                    daily: [
                        makeThreshold({ kind: 'timeLeft', value: 600 }),
                        makeThreshold({ kind: 'timeLeft', value: 600 }),
                    ],
                    weekly: [],
                },
            }),
        );
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors).toContainEqual({
                path: 'notifications.daily.1',
                message: 'This threshold is already in the list.',
            });
        }
    });

    it('requires both default threshold lists', () => {
        const settings = makeSettings();
        const input = {
            ...settings,
            notifications: { enabled: true, daily: [] },
        };
        const result = validateSettings(input);
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors.map((error) => error.path)).toContain('notifications.weekly');
        }
    });

    it('accepts an empty threshold list', () => {
        const result = validateSettings(
            makeSettings({ notifications: { enabled: true, daily: [], weekly: [] } }),
        );
        expect(result.ok).toBe(true);
    });
});

describe('validateConfig', () => {
    it('accepts a good config', () => {
        const result = validateConfig(makeConfig([makeRule()]));
        expect(result.ok).toBe(true);
    });

    it('rejects duplicate rule ids', () => {
        const first = makeRule({ id: 'same', patterns: ['one.com'] });
        const second = makeRule({ id: 'same', patterns: ['two.com'] });
        const result = validateConfig({ rules: [first, second], settings: makeSettings() });

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors.map((error) => error.path)).toContain('rules.1.id');
        }
    });

    it('rejects duplicate patterns across rules', () => {
        const first = makeRule({ id: 'one', patterns: ['example.com'] });
        const second = makeRule({ id: 'two', patterns: ['example.com'] });
        const result = validateConfig({ rules: [first, second], settings: makeSettings() });

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors.map((error) => error.path)).toContain('rules.1.patterns.0');
        }
    });

    it('rejects a duplicate threshold through the whole config', () => {
        const rule = makeRule({
            notifications: {
                daily: [
                    makeThreshold({ kind: 'percentUsed', value: 80 }),
                    makeThreshold({ kind: 'percentUsed', value: 80 }),
                ],
            },
        });
        const result = validateConfig(makeConfig([rule]));

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors).toContainEqual({
                path: 'rules.0.notifications.daily.1',
                message: 'This threshold is already in the list.',
            });
        }
    });

    it('reports settings errors with a settings prefix', () => {
        const result = validateConfig({
            rules: [],
            settings: makeSettings({ resetTime: '99:99' }),
        });

        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.errors.map((error) => error.path)).toContain('settings.resetTime');
        }
    });

    it('rejects a missing rules list', () => {
        const result = validateConfig({ settings: makeSettings() });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.errors[0].path).toBe('rules');
    });

    it('keeps a valid threshold through the round trip', () => {
        const rule = makeRule({
            notifications: { daily: [makeThreshold({ kind: 'timeLeft', value: 600 })] },
        });
        const result = validateConfig(makeConfig([rule]));
        expect(result.ok).toBe(true);
        if (result.ok)
            expect(result.value.rules[0].notifications.daily).toEqual([
                { enabled: true, kind: 'timeLeft', value: 600 },
            ]);
    });
});

import { describe, expect, it } from 'vitest';
import { evaluate } from '$core/evaluate';
import { at, makeConfig, makeDay, makeRule, makeRuleDay, makeRuntime } from '../test/factories';
import { buildRuleRows, rangeDates } from './aggregate';

const NOW = at(2026, 1, 16, 10, 0);
const TODAY = '2026-01-16';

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
});

describe('buildRuleRows', () => {
    const rule = makeRule();
    const config = makeConfig([rule, makeRule({ id: 'rule-2', name: 'Other' })]);

    it('sums the range, blocks and today, including in-flight time', () => {
        const days = [
            makeDay('2026-01-14', { 'rule-1': makeRuleDay(100, { blocks: 1 }) }),
            makeDay('2026-01-16', { 'rule-1': makeRuleDay(280, { blocks: 2 }) }),
        ];
        const evaluation = evaluate({
            config,
            days,
            runtime: makeRuntime({
                tracking: {
                    'rule-1': {
                        startedAt: NOW - 20_000,
                        sessionStartedAt: NOW - 20_000,
                        reason: 'focused',
                        site: 'example.com',
                    },
                },
            }),
            now: NOW,
        });

        const rows = buildRuleRows(config, days, evaluation, 7);
        const first = rows[0];

        expect(rows).toHaveLength(2);
        expect(first.id).toBe('rule-1');
        expect(first.todaySeconds).toBe(300);
        expect(first.totalSeconds).toBe(400);
        expect(first.averageSeconds).toBeCloseTo(400 / 7);
        expect(first.blocks).toBe(3);
        expect(first.enabled).toBe(true);
    });

    it('ignores days outside the range', () => {
        const days = [
            makeDay('2026-01-01', { 'rule-1': makeRuleDay(500) }),
            makeDay('2026-01-16', { 'rule-1': makeRuleDay(60) }),
        ];
        const evaluation = evaluate({ config, days, runtime: makeRuntime(), now: NOW });

        const rows = buildRuleRows(config, days, evaluation, 7);

        expect(rows[0].totalSeconds).toBe(60);
    });

    it('keeps disabled rules with zero usage', () => {
        const disabled = makeRule({ id: 'rule-3', name: 'Off', enabled: false });
        const withDisabled = makeConfig([disabled]);
        const evaluation = evaluate({
            config: withDisabled,
            days: [makeDay(TODAY)],
            runtime: makeRuntime(),
            now: NOW,
        });

        const rows = buildRuleRows(withDisabled, [makeDay(TODAY)], evaluation, 7);

        expect(rows).toHaveLength(1);
        expect(rows[0].enabled).toBe(false);
        expect(rows[0].totalSeconds).toBe(0);
    });
});

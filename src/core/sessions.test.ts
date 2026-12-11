import { describe, expect, it } from 'vitest';
import { at, makeDay, makeSession } from '../test/factories';
import {
    closeOpen,
    ruleSeconds,
    runs,
    sessionSeconds,
    splitByHour,
    unionSeconds,
} from './sessions';

describe('splitByHour', () => {
    it('keeps an interval inside one hour in that hour', () => {
        expect(splitByHour(at(2026, 12, 7, 9, 10), at(2026, 12, 7, 9, 20))).toEqual([[9, 600]]);
    });

    it('splits an interval across an hour boundary', () => {
        const start = at(2026, 12, 7, 9, 59) + 50_000;
        const end = at(2026, 12, 7, 10, 0) + 10_000;
        expect(splitByHour(start, end)).toEqual([
            [9, 10],
            [10, 10],
        ]);
    });

    it('wraps past midnight into hour 0', () => {
        const start = at(2026, 12, 7, 23, 59);
        const end = at(2026, 12, 8, 0, 1);
        expect(splitByHour(start, end)).toEqual([
            [23, 60],
            [0, 60],
        ]);
    });

    it('returns nothing for an empty interval', () => {
        const t = at(2026, 12, 7, 9, 0);
        expect(splitByHour(t, t)).toEqual([]);
    });
});

describe('sessionSeconds / ruleSeconds', () => {
    const start = at(2026, 1, 5, 9, 0);

    it('sums every stretch', () => {
        expect(
            sessionSeconds([
                makeSession('rule-1', start, start + 30_000),
                makeSession('rule-1', start + 60_000, start + 90_000),
            ]),
        ).toBe(60);
    });

    it('only counts the requested rule in a day', () => {
        const day = makeDay('2026-01-05', {
            sessions: [
                makeSession('rule-1', start, start + 30_000),
                makeSession('rule-2', start, start + 120_000),
            ],
        });
        expect(ruleSeconds(day, 'rule-1')).toBe(30);
        expect(ruleSeconds(day, 'rule-2')).toBe(120);
        expect(ruleSeconds(day, 'missing')).toBe(0);
        expect(ruleSeconds(null, 'rule-1')).toBe(0);
    });
});

describe('runs', () => {
    const start = at(2026, 1, 5, 9, 0);

    it('joins stretches that start exactly where the previous ended', () => {
        expect(
            runs([
                makeSession('rule-1', start, start + 30_000, 'a.test'),
                makeSession('rule-1', start + 30_000, start + 60_000, 'b.test'),
            ]),
        ).toEqual([{ ruleId: 'rule-1', start, end: start + 60_000 }]);
    });

    it('starts a new run after a gap and sorts by start', () => {
        expect(
            runs([
                makeSession('rule-1', start + 60_000, start + 90_000),
                makeSession('rule-1', start, start + 30_000),
                makeSession('rule-2', start + 10_000, start + 20_000),
            ]),
        ).toEqual([
            { ruleId: 'rule-1', start, end: start + 30_000 },
            { ruleId: 'rule-2', start: start + 10_000, end: start + 20_000 },
            { ruleId: 'rule-1', start: start + 60_000, end: start + 90_000 },
        ]);
    });

    it('never joins stretches of different rules', () => {
        expect(
            runs([
                makeSession('rule-1', start, start + 30_000),
                makeSession('rule-2', start + 30_000, start + 60_000),
            ]),
        ).toHaveLength(2);
    });
});

describe('unionSeconds', () => {
    const start = at(2026, 1, 5, 9, 0);

    it('counts overlapping ranges once', () => {
        expect(
            unionSeconds([
                { start, end: start + 60_000 },
                { start: start + 30_000, end: start + 90_000 },
            ]),
        ).toBe(90);
    });

    it('merges touching and disjoint ranges', () => {
        expect(
            unionSeconds([
                { start, end: start + 30_000 },
                { start: start + 30_000, end: start + 60_000 },
                { start: start + 120_000, end: start + 150_000 },
            ]),
        ).toBe(90);
    });

    it('is zero without ranges', () => {
        expect(unionSeconds([])).toBe(0);
    });
});

describe('closeOpen', () => {
    const start = at(2026, 1, 5, 9, 0);
    const open = {
        ruleId: 'rule-1',
        site: 'example.com',
        reason: 'focused' as const,
        start,
        lastSeen: start,
    };

    it('closes a running stretch at the given end', () => {
        expect(closeOpen(open, start + 30_000)).toEqual({
            ruleId: 'rule-1',
            site: 'example.com',
            start,
            end: start + 30_000,
        });
    });

    it('returns null when nothing elapsed', () => {
        expect(closeOpen(open, start)).toBeNull();
        expect(closeOpen(open, start - 1_000)).toBeNull();
    });
});

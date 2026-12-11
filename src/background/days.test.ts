import { describe, expect, it } from 'vitest';
import { at } from '../test/factories';
import { splitByHour } from './days';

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

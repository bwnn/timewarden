import { describe, expect, it } from 'vitest';
import { at } from '../test/factories';
import { BLOCK_COPY, GENERIC_BLOCK_COPY, untilLabel } from './block';

describe('block copy', () => {
    it('has a heading, explanation and short label for every reason', () => {
        for (const reason of ['dailyLimit', 'weeklyLimit', 'blockedHours', 'focus'] as const) {
            const copy = BLOCK_COPY[reason];
            expect(copy.heading.length).toBeGreaterThan(0);
            expect(copy.explanation.length).toBeGreaterThan(0);
            expect(copy.short.length).toBeGreaterThan(0);
            expect(copy.heading).not.toBe(GENERIC_BLOCK_COPY.heading);
        }
    });

    it('gives every reason its own heading', () => {
        const headings = new Set(Object.values(BLOCK_COPY).map((copy) => copy.heading));
        expect(headings.size).toBe(4);
    });
});

describe('untilLabel', () => {
    const now = at(2026, 1, 16, 10, 0);

    it('shows only the clock time later the same day', () => {
        expect(untilLabel(at(2026, 1, 16, 14, 5), now)).toBe('14:05');
    });

    it('adds the date when the reset is on another day', () => {
        expect(untilLabel(at(2026, 1, 17, 14, 5), now)).toBe('Sat, Jan 17, 14:05');
    });

    it('returns null without an end time', () => {
        expect(untilLabel(null, now)).toBeNull();
    });
});

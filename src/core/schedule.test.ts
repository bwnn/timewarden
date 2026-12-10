import { beforeAll, describe, expect, it } from 'vitest';
import { at } from '../test/factories';
import type { BlockSchedule, Weekday } from './model';
import { isInBlockWindow, nextScheduleBoundary } from './schedule';

function schedule(days: Weekday[], start: string, end: string): BlockSchedule {
    return { id: `${days.join('')}-${start}-${end}`, days, start, end };
}

function endsAtOf(state: ReturnType<typeof isInBlockWindow>): Date | null {
    return state.active ? state.endsAt : null;
}

describe('isInBlockWindow', () => {
    beforeAll(() => {
        // The DST cases assume America/New_York (EST/EDT), pinned by setup.
        expect(new Date(at(2026, 1, 15, 12, 0)).getTimezoneOffset()).toBe(300);
        expect(new Date(at(2026, 7, 15, 12, 0)).getTimezoneOffset()).toBe(240);
    });

    it('returns inactive for an empty list', () => {
        expect(isInBlockWindow([], new Date(at(2026, 1, 5, 10, 0)))).toEqual({ active: false });
    });

    it('blocks inside a same-day window and reports its end', () => {
        const windows = [schedule([1, 2, 3, 4, 5], '09:00', '17:00')];

        expect(isInBlockWindow(windows, new Date(at(2026, 1, 5, 8, 59)))).toEqual({
            active: false,
        });
        expect(isInBlockWindow(windows, new Date(at(2026, 1, 5, 16, 59)))).toEqual({
            active: true,
            endsAt: new Date(at(2026, 1, 5, 17, 0)),
        });
    });

    it('is blocked exactly at the start and not exactly at the end', () => {
        const windows = [schedule([1], '09:00', '17:00')];

        expect(endsAtOf(isInBlockWindow(windows, new Date(at(2026, 1, 5, 9, 0))))).toEqual(
            new Date(at(2026, 1, 5, 17, 0)),
        );
        expect(isInBlockWindow(windows, new Date(at(2026, 1, 5, 17, 0)))).toEqual({
            active: false,
        });
    });

    it('does not block on a day that is not listed', () => {
        const windows = [schedule([1, 2, 3, 4, 5], '09:00', '17:00')];

        expect(isInBlockWindow(windows, new Date(at(2026, 1, 10, 10, 0)))).toEqual({
            active: false,
        });
        expect(isInBlockWindow(windows, new Date(at(2026, 1, 11, 10, 0)))).toEqual({
            active: false,
        });
        expect(isInBlockWindow(windows, new Date(at(2026, 1, 6, 10, 0))).active).toBe(true);
    });

    it('treats a window ending earlier than it starts as crossing midnight', () => {
        const windows = [schedule([5], '22:00', '02:00')];

        expect(endsAtOf(isInBlockWindow(windows, new Date(at(2026, 1, 9, 23, 0))))).toEqual(
            new Date(at(2026, 1, 10, 2, 0)),
        );
        expect(endsAtOf(isInBlockWindow(windows, new Date(at(2026, 1, 10, 1, 30))))).toEqual(
            new Date(at(2026, 1, 10, 2, 0)),
        );
        expect(isInBlockWindow(windows, new Date(at(2026, 1, 10, 2, 0)))).toEqual({
            active: false,
        });
        expect(isInBlockWindow(windows, new Date(at(2026, 1, 8, 23, 0)))).toEqual({
            active: false,
        });
    });

    it('blocks exactly at the start of a cross-midnight window', () => {
        const windows = [schedule([5], '22:00', '02:00')];

        expect(endsAtOf(isInBlockWindow(windows, new Date(at(2026, 1, 9, 22, 0))))).toEqual(
            new Date(at(2026, 1, 10, 2, 0)),
        );
    });

    it('extends to the end of an overlapping stretch', () => {
        const windows = [schedule([1], '09:00', '12:00'), schedule([1], '11:00', '14:00')];

        expect(endsAtOf(isInBlockWindow(windows, new Date(at(2026, 1, 5, 10, 0))))).toEqual(
            new Date(at(2026, 1, 5, 14, 0)),
        );
        expect(endsAtOf(isInBlockWindow(windows, new Date(at(2026, 1, 5, 13, 0))))).toEqual(
            new Date(at(2026, 1, 5, 14, 0)),
        );
    });

    it('merges back-to-back windows into one stretch', () => {
        const windows = [schedule([1], '09:00', '12:00'), schedule([1], '12:00', '17:00')];

        expect(endsAtOf(isInBlockWindow(windows, new Date(at(2026, 1, 5, 11, 0))))).toEqual(
            new Date(at(2026, 1, 5, 17, 0)),
        );
        expect(endsAtOf(isInBlockWindow(windows, new Date(at(2026, 1, 5, 12, 0))))).toEqual(
            new Date(at(2026, 1, 5, 17, 0)),
        );
        expect(isInBlockWindow(windows, new Date(at(2026, 1, 5, 17, 0)))).toEqual({
            active: false,
        });
    });

    it('handles a DST spring-forward day', () => {
        const windows = [schedule([0], '01:00', '04:00')];

        const state = isInBlockWindow(windows, new Date(at(2026, 3, 8, 3, 30)));
        expect(state.active).toBe(true);
        expect(endsAtOf(state)).toEqual(new Date(at(2026, 3, 8, 4, 0)));
        expect(endsAtOf(state)?.getTimezoneOffset()).toBe(240);

        expect(isInBlockWindow(windows, new Date(at(2026, 3, 8, 0, 59)))).toEqual({
            active: false,
        });
        expect(isInBlockWindow(windows, new Date(at(2026, 3, 8, 4, 0)))).toEqual({ active: false });
    });

    it('handles a DST fall-back day', () => {
        const windows = [schedule([0], '00:30', '02:30')];

        const state = isInBlockWindow(windows, new Date(at(2026, 11, 1, 1, 45)));
        expect(state.active).toBe(true);
        expect(endsAtOf(state)).toEqual(new Date(at(2026, 11, 1, 2, 30)));
        expect(endsAtOf(state)?.getTimezoneOffset()).toBe(300);
        expect(isInBlockWindow(windows, new Date(at(2026, 11, 1, 2, 30)))).toEqual({
            active: false,
        });
    });

    it('ignores invalid windows', () => {
        const invalid: BlockSchedule[] = [
            { id: 'no-days', days: [], start: '09:00', end: '17:00' },
            { id: 'zero-length', days: [1], start: '09:00', end: '09:00' },
            { id: 'bad-start', days: [1], start: 'nope', end: '17:00' },
            { id: 'bad-end', days: [1], start: '09:00', end: '25:00' },
        ];

        expect(isInBlockWindow(invalid, new Date(at(2026, 1, 5, 10, 0)))).toEqual({
            active: false,
        });
    });
});

describe('nextScheduleBoundary', () => {
    it('returns null when there are no windows', () => {
        expect(nextScheduleBoundary([], new Date(at(2026, 1, 5, 10, 0)))).toBeNull();
        expect(
            nextScheduleBoundary(
                [{ id: 'x', days: [], start: '09:00', end: '17:00' }],
                new Date(at(2026, 1, 5, 10, 0)),
            ),
        ).toBeNull();
    });

    it('returns the next start before the window and the end inside it', () => {
        const windows = [schedule([1, 2, 3, 4, 5], '09:00', '17:00')];

        expect(nextScheduleBoundary(windows, new Date(at(2026, 1, 5, 8, 0)))).toEqual(
            new Date(at(2026, 1, 5, 9, 0)),
        );
        expect(nextScheduleBoundary(windows, new Date(at(2026, 1, 5, 12, 0)))).toEqual(
            new Date(at(2026, 1, 5, 17, 0)),
        );
    });

    it("returns the next day when today's window is over", () => {
        const windows = [schedule([1, 2, 3, 4, 5], '09:00', '17:00')];

        expect(nextScheduleBoundary(windows, new Date(at(2026, 1, 5, 18, 0)))).toEqual(
            new Date(at(2026, 1, 6, 9, 0)),
        );
    });

    it('returns the next week for a weekly window', () => {
        const windows = [schedule([1], '09:00', '17:00')];

        expect(nextScheduleBoundary(windows, new Date(at(2026, 1, 5, 18, 0)))).toEqual(
            new Date(at(2026, 1, 12, 9, 0)),
        );
    });

    it('returns the end of a contiguous stretch', () => {
        const chained = [schedule([1], '09:00', '12:00'), schedule([1], '12:00', '17:00')];

        expect(nextScheduleBoundary(chained, new Date(at(2026, 1, 5, 10, 0)))).toEqual(
            new Date(at(2026, 1, 5, 17, 0)),
        );
    });

    it('handles cross-midnight windows', () => {
        const windows = [schedule([5], '22:00', '02:00')];

        expect(nextScheduleBoundary(windows, new Date(at(2026, 1, 9, 20, 0)))).toEqual(
            new Date(at(2026, 1, 9, 22, 0)),
        );
        expect(nextScheduleBoundary(windows, new Date(at(2026, 1, 9, 23, 0)))).toEqual(
            new Date(at(2026, 1, 10, 2, 0)),
        );
    });

    it('returns the next boundary across a DST change', () => {
        const windows = [schedule([6], '22:00', '03:00')];

        const next = nextScheduleBoundary(windows, new Date(at(2026, 3, 7, 23, 0)));
        expect(next).toEqual(new Date(at(2026, 3, 8, 3, 0)));
        expect(next?.getTimezoneOffset()).toBe(240);
    });
});

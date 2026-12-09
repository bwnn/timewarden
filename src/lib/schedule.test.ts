import { beforeAll, describe, expect, it } from 'vitest';
import { isInBlockWindow, nextScheduleBoundary } from './schedule';
import type { BlockSchedule, DayOfWeek } from './types';

// Pin the timezone before any Date is built: the DST cases below assume
// America/New_York (EST/EDT).
process.env.TZ = 'America/New_York';

function schedule(days: DayOfWeek[], start: string, end: string): BlockSchedule {
    return { id: `${days.join('')}-${start}-${end}`, days, start, end };
}

/** Local wall-clock date, months 1-based. */
function at(year: number, month: number, day: number, hours: number, minutes: number): Date {
    return new Date(year, month - 1, day, hours, minutes);
}

function endsAtOf(state: ReturnType<typeof isInBlockWindow>): Date | null {
    return state.active ? state.endsAt : null;
}

describe('isInBlockWindow', () => {
    beforeAll(() => {
        // Guard against silently running these tests in another timezone.
        expect(at(2026, 1, 15, 12, 0).getTimezoneOffset()).toBe(300); // EST
        expect(at(2026, 7, 15, 12, 0).getTimezoneOffset()).toBe(240); // EDT
    });

    it('returns inactive for an empty schedule list', () => {
        expect(isInBlockWindow([], at(2026, 1, 5, 10, 0))).toEqual({ active: false });
    });

    it('blocks inside a same-day window and reports its end', () => {
        const windows = [schedule(['1', '2', '3', '4', '5'], '09:00', '17:00')];

        expect(isInBlockWindow(windows, at(2026, 1, 5, 8, 59))).toEqual({ active: false });
        expect(isInBlockWindow(windows, at(2026, 1, 5, 16, 59))).toEqual({
            active: true,
            endsAt: at(2026, 1, 5, 17, 0),
        });
    });

    it('is blocked exactly at the start and not exactly at the end', () => {
        const windows = [schedule(['1'], '09:00', '17:00')];

        expect(endsAtOf(isInBlockWindow(windows, at(2026, 1, 5, 9, 0)))).toEqual(
            at(2026, 1, 5, 17, 0),
        );
        expect(isInBlockWindow(windows, at(2026, 1, 5, 17, 0))).toEqual({ active: false });
    });

    it('does not block on a day that is not listed', () => {
        const windows = [schedule(['1', '2', '3', '4', '5'], '09:00', '17:00')];

        // Saturday 2026-01-10
        expect(isInBlockWindow(windows, at(2026, 1, 10, 10, 0))).toEqual({ active: false });
        // Sunday 2026-01-11
        expect(isInBlockWindow(windows, at(2026, 1, 11, 10, 0))).toEqual({ active: false });
        // Tuesday 2026-01-06
        expect(isInBlockWindow(windows, at(2026, 1, 6, 10, 0)).active).toBe(true);
    });

    it('treats a window ending earlier than it starts as crossing midnight', () => {
        const windows = [schedule(['5'], '22:00', '02:00')]; // Friday night

        // Friday 2026-01-09 23:00 -> ends Saturday 02:00
        expect(endsAtOf(isInBlockWindow(windows, at(2026, 1, 9, 23, 0)))).toEqual(
            at(2026, 1, 10, 2, 0),
        );
        // Saturday 2026-01-10 01:30 (the next day) -> same window
        expect(endsAtOf(isInBlockWindow(windows, at(2026, 1, 10, 1, 30)))).toEqual(
            at(2026, 1, 10, 2, 0),
        );
        // Saturday 02:00 exactly -> over
        expect(isInBlockWindow(windows, at(2026, 1, 10, 2, 0))).toEqual({ active: false });
        // Saturday midday -> over
        expect(isInBlockWindow(windows, at(2026, 1, 10, 12, 0))).toEqual({ active: false });
        // Thursday night -> not listed
        expect(isInBlockWindow(windows, at(2026, 1, 8, 23, 0))).toEqual({ active: false });
    });

    it('blocks exactly at the start of a cross-midnight window', () => {
        const windows = [schedule(['5'], '22:00', '02:00')];

        expect(endsAtOf(isInBlockWindow(windows, at(2026, 1, 9, 22, 0)))).toEqual(
            at(2026, 1, 10, 2, 0),
        );
    });

    it('extends to the end of an overlapping stretch', () => {
        const windows = [schedule(['1'], '09:00', '12:00'), schedule(['1'], '11:00', '14:00')];

        expect(endsAtOf(isInBlockWindow(windows, at(2026, 1, 5, 10, 0)))).toEqual(
            at(2026, 1, 5, 14, 0),
        );
        expect(endsAtOf(isInBlockWindow(windows, at(2026, 1, 5, 13, 0)))).toEqual(
            at(2026, 1, 5, 14, 0),
        );
    });

    it('merges back-to-back windows into one stretch', () => {
        const windows = [schedule(['1'], '09:00', '12:00'), schedule(['1'], '12:00', '17:00')];

        expect(endsAtOf(isInBlockWindow(windows, at(2026, 1, 5, 11, 0)))).toEqual(
            at(2026, 1, 5, 17, 0),
        );
        expect(endsAtOf(isInBlockWindow(windows, at(2026, 1, 5, 12, 0)))).toEqual(
            at(2026, 1, 5, 17, 0),
        );
        expect(isInBlockWindow(windows, at(2026, 1, 5, 17, 0))).toEqual({ active: false });
    });

    it('handles a DST spring-forward day', () => {
        // Sunday 2026-03-08: 02:00 EST jumps to 03:00 EDT.
        const windows = [schedule(['0'], '01:00', '04:00')];

        const state = isInBlockWindow(windows, at(2026, 3, 8, 3, 30));
        expect(state.active).toBe(true);
        expect(endsAtOf(state)).toEqual(at(2026, 3, 8, 4, 0));
        // 03:30 EDT -> 04:00 EDT is 30 real minutes, not 30 + 60.
        expect(endsAtOf(state)?.getTimezoneOffset()).toBe(240);

        // Before the window starts (01:00 EST) it is not blocked.
        expect(isInBlockWindow(windows, at(2026, 3, 8, 0, 59))).toEqual({ active: false });
        // 04:00 EDT is the (exclusive) end.
        expect(isInBlockWindow(windows, at(2026, 3, 8, 4, 0))).toEqual({ active: false });
    });

    it('handles a DST fall-back day', () => {
        // Sunday 2026-11-01: 02:00 EDT falls back to 01:00 EST.
        const windows = [schedule(['0'], '00:30', '02:30')];

        const state = isInBlockWindow(windows, at(2026, 11, 1, 1, 45));
        expect(state.active).toBe(true);
        expect(endsAtOf(state)).toEqual(at(2026, 11, 1, 2, 30));
        // The end lands after the transition, so it is EST.
        expect(endsAtOf(state)?.getTimezoneOffset()).toBe(300);
        expect(isInBlockWindow(windows, at(2026, 11, 1, 2, 30))).toEqual({ active: false });
    });

    it('ignores invalid windows', () => {
        const invalid: BlockSchedule[] = [
            { id: 'no-days', days: [], start: '09:00', end: '17:00' },
            { id: 'zero-length', days: ['1'], start: '09:00', end: '09:00' },
            { id: 'bad-start', days: ['1'], start: 'nope', end: '17:00' },
            { id: 'bad-end', days: ['1'], start: '09:00', end: '25:00' },
        ];

        expect(isInBlockWindow(invalid, at(2026, 1, 5, 10, 0))).toEqual({ active: false });
    });
});

describe('nextScheduleBoundary', () => {
    it('returns null when there are no windows', () => {
        expect(nextScheduleBoundary([], at(2026, 1, 5, 10, 0))).toBeNull();
        expect(
            nextScheduleBoundary(
                [{ id: 'x', days: [], start: '09:00', end: '17:00' }],
                at(2026, 1, 5, 10, 0),
            ),
        ).toBeNull();
    });

    it('returns the next start before the window and the end inside it', () => {
        const windows = [schedule(['1', '2', '3', '4', '5'], '09:00', '17:00')];

        expect(nextScheduleBoundary(windows, at(2026, 1, 5, 8, 0))).toEqual(at(2026, 1, 5, 9, 0));
        expect(nextScheduleBoundary(windows, at(2026, 1, 5, 12, 0))).toEqual(at(2026, 1, 5, 17, 0));
    });

    it("returns the next day when today's window is over", () => {
        const windows = [schedule(['1', '2', '3', '4', '5'], '09:00', '17:00')];

        expect(nextScheduleBoundary(windows, at(2026, 1, 5, 18, 0))).toEqual(at(2026, 1, 6, 9, 0));
    });

    it('returns the next week for a weekly window', () => {
        const windows = [schedule(['1'], '09:00', '17:00')];

        // Monday 2026-01-05 after the window -> next Monday 2026-01-12
        expect(nextScheduleBoundary(windows, at(2026, 1, 5, 18, 0))).toEqual(at(2026, 1, 12, 9, 0));
    });

    it('returns the end of the contiguous stretch for overlapping windows', () => {
        const chained = [schedule(['1'], '09:00', '12:00'), schedule(['1'], '12:00', '17:00')];

        expect(nextScheduleBoundary(chained, at(2026, 1, 5, 10, 0))).toEqual(at(2026, 1, 5, 17, 0));
    });

    it('handles cross-midnight windows', () => {
        const windows = [schedule(['5'], '22:00', '02:00')];

        expect(nextScheduleBoundary(windows, at(2026, 1, 9, 20, 0))).toEqual(at(2026, 1, 9, 22, 0));
        expect(nextScheduleBoundary(windows, at(2026, 1, 9, 23, 0))).toEqual(at(2026, 1, 10, 2, 0));
    });

    it('returns the next boundary across a DST change', () => {
        // Saturday night before the spring-forward day (2026-03-08).
        const windows = [schedule(['6'], '22:00', '03:00')];

        const next = nextScheduleBoundary(windows, at(2026, 3, 7, 23, 0));
        // Ends at 03:00 local on Sunday, which is EDT.
        expect(next).toEqual(at(2026, 3, 8, 3, 0));
        expect(next?.getTimezoneOffset()).toBe(240);
    });
});

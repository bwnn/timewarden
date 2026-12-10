import { describe, expect, it } from 'vitest';
import { at } from '../test/factories';
import {
    addDays,
    dayFor,
    dayStartMs,
    isValidTimeOfDay,
    nextResetMs,
    nextWeekResetMs,
    parseIsoDate,
    parseTimeOfDay,
    weekDates,
    weekdayOf,
    weekStartDate,
} from './periods';

const HOUR = 3_600_000;

describe('parseTimeOfDay', () => {
    it('parses strict HH:MM', () => {
        expect(parseTimeOfDay('00:00')).toEqual({ hours: 0, minutes: 0 });
        expect(parseTimeOfDay('23:59')).toEqual({ hours: 23, minutes: 59 });
        expect(isValidTimeOfDay('04:30')).toBe(true);
    });

    it('rejects loose or impossible times', () => {
        for (const value of ['4:30', '24:00', '12:60', 'noon', '', '12:5']) {
            expect(parseTimeOfDay(value)).toBeNull();
            expect(isValidTimeOfDay(value)).toBe(false);
        }
    });
});

describe('dayFor', () => {
    it('returns the same date after the reset time', () => {
        expect(dayFor(at(2026, 1, 15, 5, 0), '04:00')).toBe('2026-01-15');
    });

    it('returns the previous date before the reset time', () => {
        expect(dayFor(at(2026, 1, 15, 3, 0), '04:00')).toBe('2026-01-14');
        expect(dayFor(at(2026, 1, 1, 0, 0), '00:00')).toBe('2026-01-01');
    });

    it('starts a day exactly at the reset time', () => {
        expect(dayFor(at(2026, 1, 15, 4, 0), '04:00')).toBe('2026-01-15');
    });

    it('handles a reset time skipped by spring-forward', () => {
        // 02:00 does not exist on 2026-03-08; the local date resolves to 03:00.
        expect(dayFor(at(2026, 3, 8, 1, 30), '02:00')).toBe('2026-03-07');
        expect(dayFor(at(2026, 3, 8, 3, 30), '02:00')).toBe('2026-03-08');
    });

    it('handles the repeated hour on fall-back', () => {
        // 01:30 happens twice; the first (EDT) is before the 02:00 reset.
        expect(dayFor(at(2026, 11, 1, 1, 30), '02:00')).toBe('2026-10-31');
        expect(dayFor(at(2026, 11, 1, 2, 30), '02:00')).toBe('2026-11-01');
    });
});

describe('dayStartMs / nextResetMs', () => {
    it('resolves the start of a day at the reset time', () => {
        expect(dayStartMs('2026-01-15', '04:00')).toBe(at(2026, 1, 15, 4, 0));
    });

    it('returns the next reset, today before it and tomorrow after it', () => {
        expect(nextResetMs(at(2026, 1, 15, 3, 0), '04:00')).toBe(at(2026, 1, 15, 4, 0));
        expect(nextResetMs(at(2026, 1, 15, 5, 0), '04:00')).toBe(at(2026, 1, 16, 4, 0));
    });

    it('keeps the wall-clock reset across the DST changes', () => {
        // Spring forward: 2026-03-08 02:00 is skipped, so the day starts at 03:00.
        expect(dayStartMs('2026-03-08', '02:00')).toBe(at(2026, 3, 8, 3, 0));
        expect(dayStartMs('2026-03-09', '02:00') - dayStartMs('2026-03-08', '02:00')).toBe(
            23 * HOUR,
        );

        // Fall back: 2026-11-01 02:00 is EST; the day containing the change is 25 h.
        expect(dayStartMs('2026-11-01', '02:00')).toBe(at(2026, 11, 1, 2, 0));
        expect(dayStartMs('2026-11-01', '02:00') - dayStartMs('2026-10-31', '02:00')).toBe(
            25 * HOUR,
        );
    });
});

describe('date arithmetic', () => {
    it('adds days across month and DST boundaries', () => {
        expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
        expect(addDays('2026-03-07', 1)).toBe('2026-03-08');
        expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
        expect(addDays('2026-01-05', -1)).toBe('2026-01-04');
    });

    it('reports weekdays and rejects rolled-over dates', () => {
        expect(weekdayOf('2026-01-05')).toBe(1);
        expect(weekdayOf('2026-01-11')).toBe(0);
        expect(parseIsoDate('2026-02-31')).toBeNull();
        expect(parseIsoDate('2026-02-28')).not.toBeNull();
    });
});

describe('weekStartDate / weekDates', () => {
    const thursday = '2026-01-08';

    it.each([
        [1 as const, '2026-01-05'],
        [0 as const, '2026-01-04'],
        [3 as const, '2026-01-07'],
        [5 as const, '2026-01-02'],
        [6 as const, '2026-01-03'],
        [4 as const, '2026-01-08'],
    ])('week starting on %i begins at %s', (weekStartDay, expected) => {
        expect(weekStartDate(thursday, weekStartDay)).toBe(expected);
    });

    it('includes dates from the week start through the given date', () => {
        expect(weekDates(thursday, 1)).toEqual([
            '2026-01-05',
            '2026-01-06',
            '2026-01-07',
            '2026-01-08',
        ]);
        expect(weekDates('2026-01-05', 1)).toEqual(['2026-01-05']);
    });
});

describe('nextWeekResetMs', () => {
    it('returns the next week start at the reset time', () => {
        // Friday 2026-01-16 with a Monday week start -> Monday 2026-01-19.
        expect(nextWeekResetMs(at(2026, 1, 16, 10, 0), '00:00', 1)).toBe(at(2026, 1, 19, 0, 0));
        expect(nextWeekResetMs(at(2026, 1, 16, 10, 0), '04:00', 1)).toBe(at(2026, 1, 19, 4, 0));
    });

    it('works when today is the week start', () => {
        expect(nextWeekResetMs(at(2026, 1, 19, 10, 0), '00:00', 1)).toBe(at(2026, 1, 26, 0, 0));
    });
});

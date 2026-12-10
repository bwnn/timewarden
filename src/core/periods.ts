/**
 * Day and week math in local time.
 *
 * Every date is a "YYYY-MM-DD" string naming the local calendar date a period
 * started on. Dates are resolved through `new Date(y, m, d, hh, mm)` and never
 * by adding 24 hours of milliseconds, so DST days keep the wall-clock reset
 * time and week arithmetic cannot drift by an hour.
 */

import type { Weekday } from './model';

/** Parse "HH:MM" (strict 24-hour form). */
export function parseTimeOfDay(time: string): { hours: number; minutes: number } | null {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
    if (!match) return null;
    return { hours: Number(match[1]), minutes: Number(match[2]) };
}

export function isValidTimeOfDay(time: string): boolean {
    return parseTimeOfDay(time) !== null;
}

/** Local "YYYY-MM-DD" for a Date. */
export function isoDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/** Parse "YYYY-MM-DD" as a local date; rejects rolled-over dates like 02-31. */
export function parseIsoDate(date: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) return null;
    const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return isoDate(parsed) === date ? parsed : null;
}

function requireIsoDate(date: string): Date {
    const parsed = parseIsoDate(date);
    if (!parsed) throw new Error(`Invalid date: ${date}`);
    return parsed;
}

function resetParts(resetTime: string): { hours: number; minutes: number } {
    return parseTimeOfDay(resetTime) ?? { hours: 0, minutes: 0 };
}

/**
 * The date of the day that contains `nowMs`: before today's reset time the
 * current day is still yesterday's.
 */
export function dayFor(nowMs: number, resetTime: string): string {
    const reset = resetParts(resetTime);
    const now = new Date(nowMs);
    const startOfToday = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        reset.hours,
        reset.minutes,
    ).getTime();

    if (nowMs < startOfToday) {
        now.setDate(now.getDate() - 1);
    }
    return isoDate(now);
}

/** The ms timestamp at which `date`'s period starts. */
export function dayStartMs(date: string, resetTime: string): number {
    const reset = resetParts(resetTime);
    const parsed = requireIsoDate(date);
    return new Date(
        parsed.getFullYear(),
        parsed.getMonth(),
        parsed.getDate(),
        reset.hours,
        reset.minutes,
    ).getTime();
}

/** Start of the day after the one containing `nowMs`. */
export function nextResetMs(nowMs: number, resetTime: string): number {
    return dayStartMs(addDays(dayFor(nowMs, resetTime), 1), resetTime);
}

export function addDays(date: string, n: number): string {
    const parsed = requireIsoDate(date);
    parsed.setDate(parsed.getDate() + n);
    return isoDate(parsed);
}

export function weekdayOf(date: string): Weekday {
    return requireIsoDate(date).getDay() as Weekday;
}

/** The latest `weekStartDay` on or before `date`. */
export function weekStartDate(date: string, weekStartDay: Weekday): string {
    const parsed = requireIsoDate(date);
    const diff = (parsed.getDay() - weekStartDay + 7) % 7;
    return addDays(date, -diff);
}

/** Dates from the week start through `date`, inclusive. */
export function weekDates(date: string, weekStartDay: Weekday): string[] {
    const dates: string[] = [];
    let cursor = weekStartDate(date, weekStartDay);
    while (cursor <= date) {
        dates.push(cursor);
        cursor = addDays(cursor, 1);
    }
    return dates;
}

/** Start of the next week at the reset time. */
export function nextWeekResetMs(nowMs: number, resetTime: string, weekStartDay: Weekday): number {
    const today = dayFor(nowMs, resetTime);
    const nextWeekStart = addDays(weekStartDate(today, weekStartDay), 7);
    return dayStartMs(nextWeekStart, resetTime);
}

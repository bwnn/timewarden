/**
 * Blocked-hours schedule logic.
 *
 * A `BlockSchedule` repeats on every listed day, from `start` until `end`, in
 * local time. Windows are half-open: `[start, end)`. A window whose end is at
 * or before its start crosses midnight, starting on a listed day and ending on
 * the following day. `start === end` is invalid and ignored here.
 *
 * All dates are built with `new Date(year, month, day, hours, minutes)`, which
 * resolves the local wall-clock time (DST gaps collapse, repeated hours use the
 * first occurrence). Never add 24 hours in milliseconds: on a DST day that
 * would shift every following window by an hour.
 */

import type { BlockSchedule, DayOfWeek } from './types';
import { parseTimeString } from './utils';

/**
 * Days generated before "today". One is enough: a window is shorter than 24
 * hours, so any window containing now starts no earlier than yesterday.
 */
const LOOKBACK_DAYS = 1;

/**
 * Days generated after "today". Ten covers a full week plus enough room for
 * the longest possible chain (ten windows, each shorter than a day), so both
 * the next start and the end of a contiguous stretch are always visible.
 */
const LOOKAHEAD_DAYS = 10;

/** Result of {@link isInBlockWindow}. */
export type BlockWindowState = { active: true; endsAt: Date } | { active: false };

interface Interval {
    start: Date;
    end: Date;
}

function minutesOfDay(hours: number, minutes: number): number {
    return hours * 60 + minutes;
}

/**
 * Build every window occurrence around `now`, including ones that started
 * before today (a cross-midnight window from yesterday) and ones that end
 * after the horizon (a chained stretch that runs past it).
 */
function buildIntervals(schedules: readonly BlockSchedule[], now: Date): Interval[] {
    const intervals: Interval[] = [];
    if (!Array.isArray(schedules)) return intervals;

    for (const schedule of schedules) {
        if (!schedule || !Array.isArray(schedule.days) || schedule.days.length === 0) continue;

        const startTime = parseTimeString(schedule.start);
        const endTime = parseTimeString(schedule.end);
        if (!startTime || !endTime) continue;

        const startMinutes = minutesOfDay(startTime.hours, startTime.minutes);
        const endMinutes = minutesOfDay(endTime.hours, endTime.minutes);
        // `start === end` is an invalid window; `end < start` crosses midnight.
        if (startMinutes === endMinutes) continue;
        const crossesMidnight = endMinutes < startMinutes;

        for (let offset = -LOOKBACK_DAYS; offset <= LOOKAHEAD_DAYS; offset += 1) {
            const start = new Date(
                now.getFullYear(),
                now.getMonth(),
                now.getDate() + offset,
                startTime.hours,
                startTime.minutes,
            );

            // The weekday comes from the locally resolved start date, so a
            // window is attributed to the day it actually starts on.
            const day = String(start.getDay()) as DayOfWeek;
            if (!schedule.days.includes(day)) continue;

            const end = crossesMidnight
                ? new Date(
                      now.getFullYear(),
                      now.getMonth(),
                      now.getDate() + offset + 1,
                      endTime.hours,
                      endTime.minutes,
                  )
                : new Date(
                      now.getFullYear(),
                      now.getMonth(),
                      now.getDate() + offset,
                      endTime.hours,
                      endTime.minutes,
                  );

            intervals.push({ start, end });
        }
    }

    return intervals;
}

/**
 * Merge overlapping and back-to-back intervals into contiguous stretches.
 * `next.start <= current.end` merges, so 09:00-12:00 followed by 12:00-17:00
 * becomes one stretch ending at 17:00.
 */
function mergeIntervals(intervals: Interval[]): Interval[] {
    const sorted = [...intervals].sort((a, b) => a.start.getTime() - b.start.getTime());
    const merged: Interval[] = [];

    for (const interval of sorted) {
        const current = merged[merged.length - 1];
        if (current && interval.start.getTime() <= current.end.getTime()) {
            if (interval.end.getTime() > current.end.getTime()) {
                current.end = interval.end;
            }
            continue;
        }
        merged.push({ start: interval.start, end: interval.end });
    }

    return merged;
}

/**
 * Whether `now` falls inside a blocked-hours window.
 *
 * When windows overlap or chain, the reported `endsAt` is the end of the whole
 * contiguous blocked stretch, not just the current window.
 */
export function isInBlockWindow(schedules: readonly BlockSchedule[], now: Date): BlockWindowState {
    if (!Array.isArray(schedules) || schedules.length === 0) return { active: false };

    const nowMs = now.getTime();
    for (const interval of mergeIntervals(buildIntervals(schedules, now))) {
        if (nowMs >= interval.start.getTime() && nowMs < interval.end.getTime()) {
            return { active: true, endsAt: interval.end };
        }
    }

    return { active: false };
}

/**
 * The next moment a window starts or ends, or null when no valid window is
 * configured.
 *
 * While a block is active this is the end of the current contiguous stretch:
 * windows that merely overlap do not cause a state change. While nothing is
 * blocked this is the next window start.
 */
export function nextScheduleBoundary(schedules: readonly BlockSchedule[], now: Date): Date | null {
    if (!Array.isArray(schedules) || schedules.length === 0) return null;

    const state = isInBlockWindow(schedules, now);
    if (state.active) return state.endsAt;

    const nowMs = now.getTime();
    let next: Date | null = null;
    for (const interval of buildIntervals(schedules, now)) {
        if (interval.start.getTime() > nowMs && (next === null || interval.start < next)) {
            next = interval.start;
        }
    }

    return next;
}

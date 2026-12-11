/**
 * Blocked-hours schedule logic.
 *
 * A window repeats on every listed day from `start` until `end`, in local
 * time, half-open `[start, end)`. `end <= start` crosses midnight. Windows
 * that overlap or touch are merged, so the reported end is the end of the
 * whole blocked stretch.
 *
 * Dates are always built with `new Date(y, m, d, hh, mm)`; adding 24 hours
 * would shift windows by an hour on DST days.
 */

import type { BlockedHours, Weekday } from './model';
import { parseTimeOfDay } from './periods';

/** One day is enough: a window shorter than 24 h starts no earlier. */
const LOOKBACK_DAYS = 1;

/** A full week plus room for the longest chain of windows. */
const LOOKAHEAD_DAYS = 10;

export type BlockWindowState = { active: true; endsAt: Date } | { active: false };

interface Interval {
    start: Date;
    end: Date;
}

function minutesOfDay(hours: number, minutes: number): number {
    return hours * 60 + minutes;
}

function buildIntervals(blockedHours: readonly BlockedHours[], now: Date): Interval[] {
    const intervals: Interval[] = [];

    for (const window of blockedHours) {
        if (!window || window.days.length === 0) continue;

        const startTime = parseTimeOfDay(window.start);
        const endTime = parseTimeOfDay(window.end);
        if (!startTime || !endTime) continue;

        const startMinutes = minutesOfDay(startTime.hours, startTime.minutes);
        const endMinutes = minutesOfDay(endTime.hours, endTime.minutes);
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

            // The weekday of the locally resolved start, so a cross-midnight
            // window belongs to the day it starts on.
            if (!window.days.includes(start.getDay() as Weekday)) continue;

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

/** Merge overlapping and back-to-back intervals into contiguous stretches. */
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

/** Whether `now` falls inside a blocked-hours window. */
export function isInBlockWindow(
    blockedHours: readonly BlockedHours[],
    now: Date,
): BlockWindowState {
    if (blockedHours.length === 0) return { active: false };

    const nowMs = now.getTime();
    for (const interval of mergeIntervals(buildIntervals(blockedHours, now))) {
        if (nowMs >= interval.start.getTime() && nowMs < interval.end.getTime()) {
            return { active: true, endsAt: interval.end };
        }
    }

    return { active: false };
}

/**
 * The next moment a window starts or ends, or null when no valid window is
 * configured. While blocked this is the end of the current stretch.
 */
export function nextScheduleBoundary(
    blockedHours: readonly BlockedHours[],
    now: Date,
): Date | null {
    if (blockedHours.length === 0) return null;

    const state = isInBlockWindow(blockedHours, now);
    if (state.active) return state.endsAt;

    const nowMs = now.getTime();
    let next: Date | null = null;
    for (const interval of buildIntervals(blockedHours, now)) {
        if (interval.start.getTime() > nowMs && (next === null || interval.start < next)) {
            next = interval.start;
        }
    }

    return next;
}

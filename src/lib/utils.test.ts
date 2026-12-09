import { describe, expect, it } from 'vitest';
import type { DayOfWeek, DomainConfig } from './types';
import {
    formatBadgeText,
    formatDate,
    formatLimitSeconds,
    formatTimePrecise,
    formatTimeRemaining,
    getCurrentPeriodDate,
    getDayName,
    getDayOfWeekForDate,
    getDayShortName,
    getEffectiveLimit,
    getEffectiveResetTime,
    getProgressColor,
    getUsagePercent,
    isValidTimeString,
    parseTimeString,
} from './utils';

function makeConfig(overrides: Partial<DomainConfig> = {}): DomainConfig {
    return {
        domain: 'example.com',
        dailyLimitSeconds: 1800,
        weeklyLimitSeconds: null,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        pauseAllowanceSeconds: 300,
        pauseDelaySeconds: 0,
        maxPausesPerPeriod: 0,
        resetTime: null,
        dayOverrides: {},
        blockSchedules: [],
        useGlobalNotifications: true,
        ...overrides,
    };
}

const SUNDAY = '0' as DayOfWeek;
const MONDAY = '1' as DayOfWeek;

describe('time formatting', () => {
    it('formatTimeRemaining handles hours, minutes and seconds', () => {
        expect(formatTimeRemaining(0)).toBe('0s');
        expect(formatTimeRemaining(-5)).toBe('0s');
        expect(formatTimeRemaining(59.9)).toBe('59s');
        expect(formatTimeRemaining(60)).toBe('1m');
        expect(formatTimeRemaining(3599)).toBe('59m');
        expect(formatTimeRemaining(3600)).toBe('1h 0m');
        expect(formatTimeRemaining(3661)).toBe('1h 1m');
    });

    it('formatTimePrecise pads minutes and seconds', () => {
        expect(formatTimePrecise(0)).toBe('0:00');
        expect(formatTimePrecise(5)).toBe('0:05');
        expect(formatTimePrecise(65)).toBe('1:05');
        expect(formatTimePrecise(3600)).toBe('1:00:00');
        expect(formatTimePrecise(3661)).toBe('1:01:01');
        expect(formatTimePrecise(-10)).toBe('0:00');
    });

    it('formatLimitSeconds omits zero parts', () => {
        expect(formatLimitSeconds(0)).toBe('0s');
        expect(formatLimitSeconds(30)).toBe('30s');
        expect(formatLimitSeconds(90)).toBe('1m');
        expect(formatLimitSeconds(3599)).toBe('59m');
        expect(formatLimitSeconds(3600)).toBe('1h');
        expect(formatLimitSeconds(3660)).toBe('1h 1m');
    });

    it('formatBadgeText switches to h:mm above an hour', () => {
        expect(formatBadgeText(3600, true)).toBe('!');
        expect(formatBadgeText(0, false)).toBe('0m');
        expect(formatBadgeText(59, false)).toBe('0m');
        expect(formatBadgeText(60, false)).toBe('1m');
        expect(formatBadgeText(3599, false)).toBe('59m');
        expect(formatBadgeText(3600, false)).toBe('1:00');
        expect(formatBadgeText(5400, false)).toBe('1:30');
    });
});

describe('date helpers', () => {
    it('formatDate uses local time and zero-pads', () => {
        expect(formatDate(new Date(2026, 0, 5))).toBe('2026-01-05');
        expect(formatDate(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
    });

    it('parseTimeString parses valid HH:MM only', () => {
        expect(parseTimeString('00:00')).toEqual({ hours: 0, minutes: 0 });
        expect(parseTimeString('9:05')).toEqual({ hours: 9, minutes: 5 });
        expect(parseTimeString('23:59')).toEqual({ hours: 23, minutes: 59 });
        expect(parseTimeString('24:00')).toBeNull();
        expect(parseTimeString('12:60')).toBeNull();
        expect(parseTimeString('1:2')).toBeNull();
        expect(parseTimeString('ab:cd')).toBeNull();
        expect(parseTimeString('')).toBeNull();
    });

    it('isValidTimeString mirrors parseTimeString', () => {
        expect(isValidTimeString('04:30')).toBe(true);
        expect(isValidTimeString('4:30')).toBe(true);
        expect(isValidTimeString('4:3')).toBe(false);
        expect(isValidTimeString('25:00')).toBe(false);
    });

    it('getDayName and getDayShortName map DayOfWeek values', () => {
        expect(getDayName('0')).toBe('Sunday');
        expect(getDayName('6')).toBe('Saturday');
        expect(getDayShortName('3')).toBe('Wed');
    });
});

describe('effective settings resolution', () => {
    it('prefers the day override reset time', () => {
        const config = makeConfig({
            resetTime: '05:00',
            dayOverrides: { [MONDAY]: { resetTime: '09:30' } },
        });
        expect(getEffectiveResetTime(config, MONDAY, '00:00')).toBe('09:30');
        expect(getEffectiveResetTime(config, SUNDAY, '00:00')).toBe('05:00');
    });

    it('falls back from domain reset time to the global reset time', () => {
        expect(getEffectiveResetTime(makeConfig({ resetTime: '06:15' }), MONDAY, '00:00')).toBe(
            '06:15',
        );
        expect(getEffectiveResetTime(makeConfig({ resetTime: null }), MONDAY, '02:00')).toBe(
            '02:00',
        );
    });

    it('prefers the day override limit, otherwise the domain limit', () => {
        const config = makeConfig({
            dailyLimitSeconds: 1800,
            dayOverrides: { [MONDAY]: { limitSeconds: 600 } },
        });
        expect(getEffectiveLimit(config, MONDAY)).toBe(600);
        expect(getEffectiveLimit(config, SUNDAY)).toBe(1800);
    });

    it('keeps a zero day-override limit', () => {
        const config = makeConfig({ dayOverrides: { [MONDAY]: { limitSeconds: 0 } } });
        expect(getEffectiveLimit(config, MONDAY)).toBe(0);
    });
});

describe('getCurrentPeriodDate', () => {
    it('uses yesterday when before a custom reset time', () => {
        const config = makeConfig({ resetTime: '04:00' });
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 0, 15, 3, 0))).toBe(
            '2026-01-14',
        );
    });

    it('uses today at or after the custom reset time', () => {
        const config = makeConfig({ resetTime: '04:00' });
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 0, 15, 4, 0))).toBe(
            '2026-01-15',
        );
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 0, 15, 23, 59))).toBe(
            '2026-01-15',
        );
    });

    it('treats a midnight reset as the start of the same day', () => {
        const config = makeConfig({ resetTime: null });
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 0, 15, 0, 0))).toBe(
            '2026-01-15',
        );
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 0, 14, 23, 59))).toBe(
            '2026-01-14',
        );
    });

    it('handles the spring-forward DST day', () => {
        const config = makeConfig({ resetTime: '08:00' });
        // 2026-03-08 is the US spring-forward day (02:00 -> 03:00 local).
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 2, 8, 6, 0))).toBe(
            '2026-03-07',
        );
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 2, 8, 9, 0))).toBe(
            '2026-03-08',
        );
    });

    it('handles the fall-back DST day', () => {
        const config = makeConfig({ resetTime: '08:00' });
        // 2026-11-01 is the US fall-back day.
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 10, 1, 7, 0))).toBe(
            '2026-10-31',
        );
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 10, 1, 8, 30))).toBe(
            '2026-11-01',
        );
    });

    it('falls back to today when the reset time is invalid', () => {
        const config = makeConfig({ resetTime: 'not-a-time' });
        expect(getCurrentPeriodDate(config, '00:00', new Date(2026, 0, 15, 3, 0))).toBe(
            '2026-01-15',
        );
    });

    it('resolves the reset time using the weekday of "now"', () => {
        // The override for today's weekday decides whether today's period has
        // started. That is correct: per-day reset times are boundaries, so the
        // period active at 09:00 on Sunday is the one that started on Saturday.
        const config = makeConfig({
            resetTime: '05:00',
            dayOverrides: { [SUNDAY]: { resetTime: '10:00' } },
        });
        // 2026-01-18 is a Sunday; 09:00 is before the Sunday override.
        const periodDate = getCurrentPeriodDate(config, '00:00', new Date(2026, 0, 18, 9, 0));
        expect(periodDate).toBe('2026-01-17');

        // Per-day limit/reset snapshots must use the weekday of the PERIOD
        // date (Saturday), not of "now" (Sunday) — see getOrCreateDomainUsage.
        expect(getDayOfWeekForDate(periodDate)).toBe('6');
    });
});

describe('getDayOfWeekForDate', () => {
    it('parses YYYY-MM-DD as a local calendar date', () => {
        expect(getDayOfWeekForDate('2026-01-18')).toBe('0'); // Sunday
        expect(getDayOfWeekForDate('2026-01-17')).toBe('6'); // Saturday
        expect(getDayOfWeekForDate('2026-01-19')).toBe('1'); // Monday
        expect(getDayOfWeekForDate('2026-12-31')).toBe('4'); // Thursday
    });

    it('is unaffected by the current timezone offset', () => {
        // vitest.setup pins TZ to America/New_York; midnight UTC on the 18th is
        // still the 17th locally, so parsing must not go through UTC.
        expect(getDayOfWeekForDate('2026-01-18')).toBe('0');
    });

    it('rejects malformed or rolled-over dates and falls back to today', () => {
        const today = String(new Date().getDay());
        expect(getDayOfWeekForDate('not-a-date')).toBe(today);
        expect(getDayOfWeekForDate('2026-02-31')).toBe(today);
        expect(getDayOfWeekForDate('2026-1-5')).toBe(today);
    });
});

describe('progress helpers', () => {
    it('getUsagePercent clamps to 0-100 and treats a zero limit as full', () => {
        expect(getUsagePercent(0, 100)).toBe(0);
        expect(getUsagePercent(50, 100)).toBe(50);
        expect(getUsagePercent(150, 100)).toBe(100);
        expect(getUsagePercent(30, 0)).toBe(100);
        expect(getUsagePercent(30, -1)).toBe(100);
    });

    it('getProgressColor maps remaining percentage to colours', () => {
        expect(getProgressColor(0, 100)).toBe('green');
        expect(getProgressColor(74, 100)).toBe('green');
        expect(getProgressColor(75, 100)).toBe('yellow');
        expect(getProgressColor(89, 100)).toBe('yellow');
        expect(getProgressColor(90, 100)).toBe('red');
        expect(getProgressColor(100, 100)).toBe('red');
        expect(getProgressColor(0, 0)).toBe('red');
    });
});

import { describe, expect, it } from 'vitest';
import { at } from '../test/factories';
import {
    formatAxisDuration,
    formatBadge,
    formatCountdown,
    formatDate,
    formatDuration,
    formatShortDate,
    formatTime,
} from './format';

describe('formatCountdown', () => {
    it('ticks as a clock under a day', () => {
        expect(formatCountdown(59)).toBe('0:59');
        expect(formatCountdown(7_509)).toBe('2:05:09');
        expect(formatCountdown(86_399)).toBe('23:59:59');
    });

    it('shows days and hours from one day on', () => {
        expect(formatCountdown(86_400)).toBe('1d');
        expect(formatCountdown(251_892)).toBe('2d 21h');
        expect(formatCountdown(2 * 86_400 + 22 * 3_600 + 59)).toBe('2d 22h');
    });
});

describe('formatDuration', () => {
    it('formats the short style', () => {
        expect(formatDuration(3_905, 'short')).toBe('1h 5m');
        expect(formatDuration(3_600, 'short')).toBe('1h');
        expect(formatDuration(2_700, 'short')).toBe('45m');
        expect(formatDuration(30, 'short')).toBe('30s');
        expect(formatDuration(0, 'short')).toBe('0s');
    });

    it('formats the long style', () => {
        expect(formatDuration(5_400, 'long')).toBe('1 h 30 min');
        expect(formatDuration(3_600, 'long')).toBe('1 h');
        expect(formatDuration(2_700, 'long')).toBe('45 min');
        expect(formatDuration(30, 'long')).toBe('30 s');
    });

    it('formats the clock style', () => {
        expect(formatDuration(3_909, 'clock')).toBe('1:05:09');
        expect(formatDuration(309, 'clock')).toBe('5:09');
        expect(formatDuration(0, 'clock')).toBe('0:00');
    });

    it('floors and clamps invalid or negative input', () => {
        expect(formatDuration(119.9, 'short')).toBe('1m');
        expect(formatDuration(-5, 'short')).toBe('0s');
        expect(formatDuration(Number.NaN, 'short')).toBe('0s');
    });
});

describe('formatAxisDuration', () => {
    it('keeps the seconds of a mixed duration for gridlines', () => {
        expect(formatAxisDuration(30)).toBe('30s');
        expect(formatAxisDuration(90)).toBe('1m 30s');
        expect(formatAxisDuration(240)).toBe('4m');
        expect(formatAxisDuration(5_400)).toBe('1h 30m');
        expect(formatAxisDuration(3_600)).toBe('1h');
        expect(formatAxisDuration(0)).toBe('0s');
    });
});

describe('formatBadge', () => {
    it('stays within four characters', () => {
        expect(formatBadge(3_600)).toBe('1h');
        expect(formatBadge(7_200)).toBe('2h');
        expect(formatBadge(2_700)).toBe('45m');
        expect(formatBadge(30)).toBe('30s');
        expect(formatBadge(0)).toBe('0s');
        for (const seconds of [0, 30, 59, 60, 3_599, 3_600, 86_399]) {
            expect(formatBadge(seconds).length).toBeLessThanOrEqual(4);
        }
    });
});

describe('formatTime', () => {
    it('formats local wall-clock HH:MM', () => {
        expect(formatTime(at(2026, 1, 5, 4, 5))).toBe('04:05');
        expect(formatTime(new Date(at(2026, 11, 1, 2, 30)))).toBe('02:30');
    });
});

describe('formatDate', () => {
    it('formats calendar dates for dashboard labels', () => {
        expect(formatDate('2026-01-05')).toBe('Mon, Jan 5');
        expect(formatDate('2026-11-01')).toBe('Sun, Nov 1');
    });

    it('returns malformed input untouched', () => {
        expect(formatDate('not a date')).toBe('not a date');
    });
});

describe('formatShortDate', () => {
    it('formats a compact chart-axis label', () => {
        expect(formatShortDate('2026-01-05')).toBe('Jan 5');
        expect(formatShortDate('2026-11-01')).toBe('Nov 1');
        expect(formatShortDate('not a date')).toBe('not a date');
    });
});

import { describe, expect, it } from 'vitest';
import {
    clampFocusMinutes,
    extendFocus,
    extendFocusBy,
    focusBadgeText,
    isFocusActive,
    MAX_FOCUS_MINUTES,
    MIN_FOCUS_MINUTES,
    remainingFocusMs,
} from './focus';
import type { Focus } from './model';

const MINUTE = 60_000;
const START = 1_700_000_000_000;

function makeFocus(overrides: Partial<Focus> = {}): Focus {
    return { startedAt: START, endsAt: START + 25 * MINUTE, ...overrides };
}

describe('clampFocusMinutes', () => {
    it('keeps durations inside the supported range', () => {
        expect(clampFocusMinutes(25)).toBe(25);
        expect(clampFocusMinutes(MIN_FOCUS_MINUTES)).toBe(MIN_FOCUS_MINUTES);
        expect(clampFocusMinutes(MAX_FOCUS_MINUTES)).toBe(MAX_FOCUS_MINUTES);
    });

    it('clamps out-of-range durations', () => {
        expect(clampFocusMinutes(1)).toBe(MIN_FOCUS_MINUTES);
        expect(clampFocusMinutes(0)).toBe(MIN_FOCUS_MINUTES);
        expect(clampFocusMinutes(-90)).toBe(MIN_FOCUS_MINUTES);
        expect(clampFocusMinutes(10_000)).toBe(MAX_FOCUS_MINUTES);
    });

    it('floors fractions and falls back to the minimum for non-finite input', () => {
        expect(clampFocusMinutes(25.9)).toBe(25);
        expect(clampFocusMinutes(Number.NaN)).toBe(MIN_FOCUS_MINUTES);
        expect(clampFocusMinutes(Number.POSITIVE_INFINITY)).toBe(MIN_FOCUS_MINUTES);
    });
});

describe('isFocusActive', () => {
    it('is active before the end time and inactive at or after it', () => {
        const focus = makeFocus();
        expect(isFocusActive(focus, START)).toBe(true);
        expect(isFocusActive(focus, focus.endsAt - 1)).toBe(true);
        expect(isFocusActive(focus, focus.endsAt)).toBe(false);
        expect(isFocusActive(focus, focus.endsAt + 1)).toBe(false);
    });

    it('is inactive without a session', () => {
        expect(isFocusActive(null, START)).toBe(false);
        expect(isFocusActive(undefined, START)).toBe(false);
    });
});

describe('extendFocusBy', () => {
    it('adds the minutes on top of the current end', () => {
        const current = makeFocus();
        const now = START + 5 * MINUTE;
        expect(extendFocusBy(current, 25, now)).toEqual({
            startedAt: START,
            endsAt: current.endsAt + 25 * MINUTE,
        });
    });

    it('caps the end at the longest session from now', () => {
        const current = makeFocus({ endsAt: START + MAX_FOCUS_MINUTES * MINUTE });
        expect(extendFocusBy(current, 25, START)).toEqual(current);
    });

    it('starts a session when none is running', () => {
        expect(extendFocusBy(null, 25, START)).toEqual({
            startedAt: START,
            endsAt: START + 25 * MINUTE,
        });
    });
});

describe('extendFocus', () => {
    it('starts a fresh session when none is active', () => {
        expect(extendFocus(null, 50, START)).toEqual({
            startedAt: START,
            endsAt: START + 50 * MINUTE,
        });
        expect(extendFocus(undefined, 50, START)).toEqual({
            startedAt: START,
            endsAt: START + 50 * MINUTE,
        });
    });

    it('extends a running session from now and keeps its start', () => {
        const current = makeFocus();
        const now = START + 10 * MINUTE;
        expect(extendFocus(current, 90, now)).toEqual({
            startedAt: START,
            endsAt: now + 90 * MINUTE,
        });
    });

    it('never shortens a running session', () => {
        const current = makeFocus();
        expect(extendFocus(current, 15, START)).toEqual(current);
    });

    it('replaces an expired session instead of extending it', () => {
        const current = makeFocus();
        const now = current.endsAt + MINUTE;
        expect(extendFocus(current, 15, now)).toEqual({
            startedAt: now,
            endsAt: now + 15 * MINUTE,
        });
    });

    it('clamps the requested duration', () => {
        expect(extendFocus(null, 1, START).endsAt).toBe(START + MIN_FOCUS_MINUTES * MINUTE);
        expect(extendFocus(null, 10_000, START).endsAt).toBe(START + MAX_FOCUS_MINUTES * MINUTE);
    });
});

describe('remainingFocusMs', () => {
    it('counts down to zero and stays there', () => {
        const focus = makeFocus();
        expect(remainingFocusMs(focus, START)).toBe(25 * MINUTE);
        expect(remainingFocusMs(focus, START + 10 * MINUTE)).toBe(15 * MINUTE);
        expect(remainingFocusMs(focus, focus.endsAt + 5 * MINUTE)).toBe(0);
        expect(remainingFocusMs(null, START)).toBe(0);
    });
});

describe('focusBadgeText', () => {
    it('shows whole minutes rounded to the nearest', () => {
        const focus = makeFocus();
        expect(focusBadgeText(focus, START)).toBe('25m');
        expect(focusBadgeText(focus, focus.endsAt - 1)).toBe('<1m');
        expect(focusBadgeText(focus, START + 10 * MINUTE)).toBe('15m');
    });

    it('is empty without an active session', () => {
        const focus = makeFocus();
        expect(focusBadgeText(focus, focus.endsAt)).toBe('');
        expect(focusBadgeText(null, START)).toBe('');
    });
});

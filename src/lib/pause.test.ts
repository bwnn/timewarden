import { describe, expect, it } from 'vitest';
import {
    canStartPause,
    clampMaxPauses,
    nextPauseCountdownTick,
    pauseCountdownLabel,
    pausesLeft,
} from './pause';

describe('canStartPause', () => {
    it('allows unlimited pauses when the cap is 0', () => {
        expect(canStartPause(0, 0)).toBe(true);
        expect(canStartPause(999, 0)).toBe(true);
    });

    it('allows pauses below the cap', () => {
        expect(canStartPause(0, 1)).toBe(true);
        expect(canStartPause(2, 3)).toBe(true);
    });

    it('refuses pauses at or above the cap', () => {
        expect(canStartPause(1, 1)).toBe(false);
        expect(canStartPause(4, 3)).toBe(false);
    });
});

describe('pausesLeft', () => {
    it('reports 0 when the cap is unlimited', () => {
        expect(pausesLeft(5, 0)).toBe(0);
    });

    it('never goes below zero', () => {
        expect(pausesLeft(1, 3)).toBe(2);
        expect(pausesLeft(5, 3)).toBe(0);
    });
});

describe('clampMaxPauses', () => {
    it('clamps into 0..20 and floors fractions', () => {
        expect(clampMaxPauses(-2)).toBe(0);
        expect(clampMaxPauses(2.9)).toBe(2);
        expect(clampMaxPauses(25)).toBe(20);
        expect(clampMaxPauses(Number.NaN)).toBe(0);
    });
});

describe('pause countdown', () => {
    it('counts down one second at a time and finishes at zero', () => {
        expect(nextPauseCountdownTick(10)).toEqual({ remaining: 9, done: false });
        expect(nextPauseCountdownTick(2)).toEqual({ remaining: 1, done: false });
        expect(nextPauseCountdownTick(1)).toEqual({ remaining: 0, done: true });
        expect(nextPauseCountdownTick(0)).toEqual({ remaining: 0, done: true });
    });

    it('formats the announced label without going negative', () => {
        expect(pauseCountdownLabel(10)).toBe('Pausing in 10s…');
        expect(pauseCountdownLabel(0)).toBe('Pausing in 0s…');
        expect(pauseCountdownLabel(-3)).toBe('Pausing in 0s…');
    });
});

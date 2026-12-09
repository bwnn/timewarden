import { describe, expect, it } from 'vitest';
import type { PersistedPauseState } from '$lib/types';
import { chargeablePauseSeconds, resolveRestoredPause } from './runtime-state';

function makePause(overrides: Partial<PersistedPauseState> = {}): PersistedPauseState {
    return {
        pausedAt: 1_000_000,
        previousPausedSeconds: 60,
        allowanceSeconds: 300,
        periodDate: '2026-01-15',
        ...overrides,
    };
}

describe('resolveRestoredPause', () => {
    it('resumes when allowance remains and re-arms the original alarm', () => {
        const pause = makePause();
        // 240s of allowance left; only 100s elapsed while the page was asleep
        expect(resolveRestoredPause(pause, pause.pausedAt + 100_000)).toEqual({
            action: 'resume',
            alarmAt: pause.pausedAt + 240_000,
        });
    });

    it('ends at exactly the remaining allowance and charges exactly that', () => {
        const pause = makePause();
        expect(resolveRestoredPause(pause, pause.pausedAt + 240_000)).toEqual({
            action: 'end',
            chargeSeconds: 240,
        });
    });

    it('caps the charge at the remaining allowance when the page slept past it', () => {
        const pause = makePause();
        expect(resolveRestoredPause(pause, pause.pausedAt + 10_000_000)).toEqual({
            action: 'end',
            chargeSeconds: 240,
        });
    });

    it('ends immediately with a zero charge when no allowance remains', () => {
        const pause = makePause({ previousPausedSeconds: 300 });
        expect(resolveRestoredPause(pause, pause.pausedAt)).toEqual({
            action: 'end',
            chargeSeconds: 0,
        });
    });

    it('tolerates a clock that moved backwards', () => {
        const pause = makePause();
        expect(resolveRestoredPause(pause, pause.pausedAt - 5_000)).toEqual({
            action: 'resume',
            alarmAt: pause.pausedAt + 240_000,
        });
    });
});

describe('chargeablePauseSeconds', () => {
    it('charges elapsed time up to the remaining allowance', () => {
        const pause = makePause();
        expect(chargeablePauseSeconds(pause, pause.pausedAt + 30_000)).toBe(30);
        expect(chargeablePauseSeconds(pause, pause.pausedAt + 999_000)).toBe(240);
        expect(chargeablePauseSeconds(makePause({ previousPausedSeconds: 300 }), 0)).toBe(0);
    });
});

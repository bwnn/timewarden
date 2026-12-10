import { describe, expect, it } from 'vitest';
import type { PersistedPauseState } from '$lib/types';
import {
    chargeablePauseSeconds,
    normalizeFocusState,
    normalizePersistedGrace,
    resolveRestoredPause,
    shouldRedirectForGrace,
} from './runtime-state';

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

describe('shouldRedirectForGrace', () => {
    it('redirects when the grace still belongs to the current period', () => {
        expect(shouldRedirectForGrace('2026-01-15', '2026-01-15')).toBe(true);
    });

    it('does not redirect when the period reset during the grace', () => {
        expect(shouldRedirectForGrace('2026-01-15', '2026-01-16')).toBe(false);
    });
});

describe('normalizePersistedGrace', () => {
    it('keeps entries that carry a period date', () => {
        const normalized = normalizePersistedGrace({
            'a.example': { endsAt: 2_000_000, periodDate: '2026-01-15' },
        });

        expect([...normalized]).toEqual([
            ['a.example', { endsAt: 2_000_000, periodDate: '2026-01-15' }],
        ]);
    });

    it('drops legacy bare-timestamp entries, whose period date is unknown', () => {
        const normalized = normalizePersistedGrace({
            'legacy.example': 2_000_000,
            'ok.example': { endsAt: 3_000_000, periodDate: '2026-01-16' },
        });

        expect([...normalized.keys()]).toEqual(['ok.example']);
    });

    it('drops entries with a missing or unusable period date', () => {
        const normalized = normalizePersistedGrace({
            'no-date.example': { endsAt: 2_000_000 },
            'empty-date.example': { endsAt: 2_000_000, periodDate: '' },
            'nan-ends.example': { endsAt: Number.NaN, periodDate: '2026-01-15' },
            'null.example': null,
            'string.example': 'nope',
        });

        expect(normalized.size).toBe(0);
    });

    it('tolerates a missing or corrupt record', () => {
        expect(normalizePersistedGrace(undefined).size).toBe(0);
        expect(normalizePersistedGrace(null).size).toBe(0);
        expect(normalizePersistedGrace([1, 2, 3]).size).toBe(0);
        expect(normalizePersistedGrace('nope').size).toBe(0);
    });
});

describe('normalizeFocusState', () => {
    it('keeps a valid session', () => {
        expect(normalizeFocusState({ startedAt: 1_000, endsAt: 61_000 })).toEqual({
            startedAt: 1_000,
            endsAt: 61_000,
        });
    });

    it('drops sessions with missing or non-finite timestamps', () => {
        expect(normalizeFocusState({ startedAt: 1_000 })).toBeNull();
        expect(normalizeFocusState({ endsAt: 61_000 })).toBeNull();
        expect(normalizeFocusState({ startedAt: Number.NaN, endsAt: 61_000 })).toBeNull();
        expect(
            normalizeFocusState({ startedAt: 1_000, endsAt: Number.POSITIVE_INFINITY }),
        ).toBeNull();
        expect(normalizeFocusState({ startedAt: '1000', endsAt: '2000' })).toBeNull();
    });

    it('drops empty or backwards intervals', () => {
        expect(normalizeFocusState({ startedAt: 5_000, endsAt: 5_000 })).toBeNull();
        expect(normalizeFocusState({ startedAt: 5_000, endsAt: 4_000 })).toBeNull();
    });

    it('tolerates a missing or corrupt record', () => {
        expect(normalizeFocusState(undefined)).toBeNull();
        expect(normalizeFocusState(null)).toBeNull();
        expect(normalizeFocusState([1, 2, 3])).toBeNull();
        expect(normalizeFocusState('nope')).toBeNull();
    });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DomainConfig, DomainUsage, GlobalSettings } from '$lib/types';

type StorageData = Record<string, unknown>;

const storageData: StorageData = {};

/**
 * Minimal in-memory `browser.storage.local` with an async API, so
 * read-modify-write cycles can interleave the same way they do in Firefox.
 */
const fakeStorage = {
    async get(keys: string[]): Promise<StorageData> {
        // Yield once so concurrent operations can interleave without the mutex.
        await Promise.resolve();
        const result: StorageData = {};
        for (const key of keys) {
            if (key in storageData) result[key] = structuredClone(storageData[key]);
        }
        return result;
    },
    async set(items: StorageData): Promise<void> {
        await Promise.resolve();
        for (const [key, value] of Object.entries(items)) {
            storageData[key] = structuredClone(value);
        }
    },
};

// Background modules reference the global `browser` at call time, so the stub
// must exist before they are imported.
(globalThis as unknown as { browser: unknown }).browser = {
    storage: { local: fakeStorage },
};

const {
    clearPersistedRuntimeStateExceptFocus,
    getOrCreateDomainUsage,
    getRuntimeState,
    setPersistedFocusState,
    setPersistedGraceEnd,
    setPersistedPauseState,
    updateDomainUsage,
} = await import('./storage-manager');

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

function makeUsage(overrides: Partial<DomainUsage> = {}): DomainUsage {
    return {
        domain: 'example.com',
        timeSpentSeconds: 0,
        visitCount: 0,
        sessions: [],
        pausedSeconds: 0,
        pauseCount: 0,
        limitSeconds: 1800,
        resetTime: '00:00',
        notifications: {},
        blocked: false,
        blockedAt: null,
        ...overrides,
    };
}

const settings: GlobalSettings = {
    resetTime: '00:00',
    notificationsEnabled: true,
    gracePeriodSeconds: 60,
    theme: 'system',
    weekStartDay: '1',
    notificationRules: [],
};

function seed(usage: DomainUsage[] = [makeUsage()]): void {
    storageData.domains = [makeConfig()];
    storageData.settings = { ...settings };
    storageData.usage = [{ date: '2026-01-15', domains: usage }];
}

beforeEach(() => {
    for (const key of Object.keys(storageData)) delete storageData[key];
});

afterEach(() => {
    vi.useRealTimers();
});

describe('storage mutex', () => {
    it('applies two concurrent updateDomainUsage calls', async () => {
        seed();

        await Promise.all([
            updateDomainUsage('example.com', '2026-01-15', (u) => {
                u.visitCount += 1;
                u.timeSpentSeconds += 10;
                return u;
            }),
            updateDomainUsage('example.com', '2026-01-15', (u) => {
                u.visitCount += 1;
                u.timeSpentSeconds += 5;
                return u;
            }),
        ]);

        const usage = storageData.usage as Array<{ domains: DomainUsage[] }>;
        expect(usage[0].domains[0].visitCount).toBe(2);
        expect(usage[0].domains[0].timeSpentSeconds).toBe(15);
    });

    it('applies concurrent runtimeState writes to both pauses and grace', async () => {
        await Promise.all([
            setPersistedPauseState('a.example', {
                pausedAt: 1000,
                previousPausedSeconds: 0,
                allowanceSeconds: 300,
                periodDate: '2026-01-15',
            }),
            setPersistedGraceEnd('b.example', { endsAt: 2_000_000, periodDate: '2026-01-15' }),
            setPersistedPauseState('c.example', {
                pausedAt: 1500,
                previousPausedSeconds: 10,
                allowanceSeconds: 300,
                periodDate: '2026-01-15',
            }),
        ]);

        const runtime = await getRuntimeState();
        expect(Object.keys(runtime.pauses ?? {}).sort()).toEqual(['a.example', 'c.example']);
        expect(runtime.grace).toEqual({
            'b.example': { endsAt: 2_000_000, periodDate: '2026-01-15' },
        });
    });

    it('clears one pause without disturbing another', async () => {
        const pause = {
            pausedAt: 1000,
            previousPausedSeconds: 0,
            allowanceSeconds: 300,
            periodDate: '2026-01-15',
        };
        await setPersistedPauseState('a.example', pause);
        await setPersistedPauseState('b.example', pause);
        await setPersistedPauseState('a.example', null);

        const runtime = await getRuntimeState();
        expect(runtime.pauses).toEqual({ 'b.example': pause });
    });
});

describe('focus persistence', () => {
    const focus = { startedAt: 1_000_000, endsAt: 2_500_000 };

    it('round-trips the focus session and leaves pauses alone', async () => {
        await setPersistedPauseState('a.example', {
            pausedAt: 1000,
            previousPausedSeconds: 0,
            allowanceSeconds: 300,
            periodDate: '2026-01-15',
        });

        await setPersistedFocusState(focus);
        expect((await getRuntimeState()).focus).toEqual(focus);
        expect(Object.keys((await getRuntimeState()).pauses ?? {})).toEqual(['a.example']);

        await setPersistedFocusState(null);
        expect((await getRuntimeState()).focus).toBeUndefined();
    });

    it('clears pause and grace bookkeeping on import but keeps focus', async () => {
        await setPersistedPauseState('a.example', {
            pausedAt: 1000,
            previousPausedSeconds: 0,
            allowanceSeconds: 300,
            periodDate: '2026-01-15',
        });
        await setPersistedGraceEnd('b.example', {
            endsAt: 2_000_000,
            periodDate: '2026-01-15',
        });
        await setPersistedFocusState(focus);

        await clearPersistedRuntimeStateExceptFocus();

        const runtime = await getRuntimeState();
        expect(runtime.focus).toEqual(focus);
        expect(runtime.pauses).toBeUndefined();
        expect(runtime.grace).toBeUndefined();
    });

    it('drops an invalid focus record instead of preserving it', async () => {
        storageData.runtimeState = {
            focus: { startedAt: Number.NaN, endsAt: 2_500_000 },
            pauses: {},
        };

        await clearPersistedRuntimeStateExceptFocus();

        expect((await getRuntimeState()).focus).toBeUndefined();
    });
});

describe('getOrCreateDomainUsage', () => {
    it('snapshots the limit using the weekday of the period date', async () => {
        // Sunday 2026-01-18 09:00 local with a 10:00 reset is still Saturday's
        // period (2026-01-17). The Saturday override must be used, not Sunday's.
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 0, 18, 9, 0));

        const config = makeConfig({
            resetTime: '10:00',
            dailyLimitSeconds: 1800,
            dayOverrides: {
                '6': { limitSeconds: 600, resetTime: '08:00' },
            },
        });
        storageData.domains = [config];
        storageData.settings = { ...settings };

        const { usage, date } = await getOrCreateDomainUsage(config, settings);

        expect(date).toBe('2026-01-17');
        expect(usage.limitSeconds).toBe(600);
        expect(usage.resetTime).toBe('08:00');
        expect(usage.pauseCount).toBe(0);
    });
});

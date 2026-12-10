import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALARM_PREFIX } from '$lib/constants';
import type { DomainConfig, DomainUsage, GlobalSettings, SiteGroup } from '$lib/types';

type StorageData = Record<string, unknown>;

const storageData: StorageData = {};

const fakeStorage = {
    async get(keys?: string | string[] | null): Promise<StorageData> {
        await Promise.resolve();
        if (keys == null) return structuredClone(storageData);
        const list = Array.isArray(keys) ? keys : [keys];
        const result: StorageData = {};
        for (const key of list) {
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
    async remove(keys: string | string[]): Promise<void> {
        for (const key of Array.isArray(keys) ? keys : [keys]) delete storageData[key];
    },
    async clear(): Promise<void> {
        for (const key of Object.keys(storageData)) delete storageData[key];
    },
};

/** Alarms recorded by the fake browser API, name -> scheduled time. */
const alarms = new Map<string, number>();

const noopEvent = { addListener() {} };

(globalThis as unknown as { browser: unknown }).browser = {
    storage: { local: fakeStorage },
    runtime: { getURL: (path: string) => `moz-extension://test/${path}` },
    alarms: {
        create(name: string, info: { when?: number }) {
            alarms.set(name, info.when ?? Date.now());
        },
        async clear(name: string): Promise<boolean> {
            return alarms.delete(name);
        },
        async get(name: string) {
            const scheduledTime = alarms.get(name);
            return scheduledTime === undefined ? undefined : { name, scheduledTime };
        },
        async getAll() {
            return [...alarms].map(([name, scheduledTime]) => ({ name, scheduledTime }));
        },
        onAlarm: noopEvent,
    },
    tabs: {
        async query(): Promise<unknown[]> {
            return [];
        },
        async update(): Promise<void> {},
        onUpdated: noopEvent,
        onActivated: noopEvent,
        onRemoved: noopEvent,
    },
    windows: { WINDOW_ID_NONE: -1, getAll: async () => [], onFocusChanged: noopEvent },
    idle: {
        queryState: async () => 'active',
        onStateChanged: noopEvent,
        setDetectionInterval() {},
    },
    notifications: {
        create: async () => 'notification-id',
        clear: async () => true,
        onClicked: noopEvent,
    },
};

const { handleResetAlarm } = await import('./reset-manager');
const { activeTracking } = await import('./tab-tracker');

const DOMAIN = 'example.com';
const PEER = 'other.com';

function makeConfig(domain: string): DomainConfig {
    return {
        domain,
        dailyLimitSeconds: 1800,
        weeklyLimitSeconds: null,
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        pauseAllowanceSeconds: 300,
        pauseDelaySeconds: 0,
        maxPausesPerPeriod: 0,
        resetTime: '00:00',
        dayOverrides: {},
        blockSchedules: [],
        useGlobalNotifications: true,
    };
}

function makeUsage(domain: string, timeSpentSeconds: number): DomainUsage {
    return {
        domain,
        timeSpentSeconds,
        visitCount: 1,
        sessions: [],
        pausedSeconds: 0,
        pauseCount: 0,
        limitSeconds: 1800,
        resetTime: '00:00',
        notifications: {},
        blocked: false,
        blockedAt: null,
    };
}

const settings: GlobalSettings = {
    resetTime: '00:00',
    notificationsEnabled: false,
    gracePeriodSeconds: 60,
    theme: 'system',
    weekStartDay: '1',
    notificationRules: [],
};

const group: SiteGroup = {
    id: 'group-1',
    name: 'Social',
    members: [DOMAIN, PEER],
    dailyLimitSeconds: 500,
    weeklyLimitSeconds: null,
    enabled: true,
};

beforeEach(() => {
    for (const key of Object.keys(storageData)) delete storageData[key];
    alarms.clear();
    activeTracking.clear();
    vi.useFakeTimers();
});

afterEach(() => {
    activeTracking.clear();
    vi.useRealTimers();
});

describe('handleResetAlarm', () => {
    it('re-arms the limit alarms of tracked group peers after a peer resets', async () => {
        // Just after the peer's midnight reset. Its old period usage still
        // counts against the group before the reset, not after.
        vi.setSystemTime(new Date(2026, 0, 16, 0, 0, 30));

        storageData.domains = [makeConfig(DOMAIN), makeConfig(PEER)];
        storageData.settings = { ...settings };
        storageData.groups = [group];
        storageData.usage = [
            { date: '2026-01-15', domains: [makeUsage(PEER, 300)] },
            { date: '2026-01-16', domains: [makeUsage(DOMAIN, 200)] },
        ];

        // The domain under test is tracked; its limit alarm was armed against
        // the exhausted group budget and is now stale.
        activeTracking.set(DOMAIN, { startedAt: Date.now(), reason: 'focused', tabs: new Map() });
        alarms.set(`${ALARM_PREFIX.LIMIT_REACHED}${DOMAIN}`, Date.now());

        const onReevaluate = vi.fn();
        await handleResetAlarm(PEER, onReevaluate);

        // The peer's new period returns 300s to the shared budget (500 - 200),
        // so the tracked domain's alarm is rebuilt at that remaining time.
        expect(alarms.get(`${ALARM_PREFIX.LIMIT_REACHED}${DOMAIN}`)).toBe(Date.now() + 300 * 1000);
        expect(onReevaluate).toHaveBeenCalledOnce();
    });
});

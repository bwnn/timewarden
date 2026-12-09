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

/** Tabs redirected by `browser.tabs.update`. */
let redirectedTabs: Array<{ tabId: number; url: string }> = [];

/** Open tabs returned by `browser.tabs.query`. */
let openTabs: Array<{ id: number; url: string }> = [];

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
        onAlarm: { addListener() {} },
    },
    tabs: {
        async query(): Promise<unknown[]> {
            return openTabs;
        },
        async update(tabId: number, props: { url?: string }): Promise<void> {
            redirectedTabs.push({ tabId, url: String(props.url) });
        },
        onUpdated: { addListener() {} },
        onActivated: { addListener() {} },
        onRemoved: { addListener() {} },
    },
    windows: {
        WINDOW_ID_NONE: -1,
        async getAll(): Promise<unknown[]> {
            return [];
        },
        onFocusChanged: { addListener() {} },
    },
    idle: {
        async queryState(): Promise<string> {
            return 'active';
        },
        onStateChanged: { addListener() {} },
        setDetectionInterval() {},
    },
    notifications: {
        async create(): Promise<string> {
            return 'notification-id';
        },
        async clear(): Promise<boolean> {
            return true;
        },
        onClicked: { addListener() {} },
    },
};

const {
    blockDomain,
    cancelGracePeriod,
    checkNavigationBlock,
    consumeImmediateGroupBlock,
    enforceExistingBlocks,
    getBlockedPageUrl,
    getRuleBlockState,
    handleGraceEndAlarm,
    isDomainInGracePeriod,
    redirectExhaustedGroupMembers,
    restoreGraceState,
    startGracePeriod,
} = await import('./block-manager');
const { getRuntimeState } = await import('./storage-manager');
const { setActiveFocus } = await import('./focus-state');
const { activeTracking, refreshTrackedDomains, tabDomainMap } = await import('./tab-tracker');
const { handleLimitAlarm, runSerialized, shouldEnforceLimitAlarm } = await import('./timer-engine');

const DOMAIN = 'example.com';

function makeConfig(overrides: Partial<DomainConfig> = {}): DomainConfig {
    return {
        domain: DOMAIN,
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
        ...overrides,
    };
}

function makeUsage(overrides: Partial<DomainUsage> = {}): DomainUsage {
    return {
        domain: DOMAIN,
        timeSpentSeconds: 1800,
        visitCount: 3,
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

/** Seed two consecutive periods: 2026-01-15 (old) and 2026-01-16 (current). */
function seedPeriods(): void {
    storageData.domains = [makeConfig()];
    storageData.settings = { ...settings };
    storageData.groups = [];
    storageData.usage = [
        { date: '2026-01-15', domains: [makeUsage()] },
        { date: '2026-01-16', domains: [makeUsage()] },
    ];
}

function makeGroup(overrides: Partial<SiteGroup> = {}): SiteGroup {
    return {
        id: 'group-1',
        name: 'Social',
        members: [DOMAIN, 'other.com'],
        dailyLimitSeconds: 500,
        weeklyLimitSeconds: null,
        enabled: true,
        ...overrides,
    };
}

/** Weekly usage for a rule: 100 seconds on each day from the 12th to the 16th. */
function seedWeek(rule: string, overrides: Partial<DomainConfig> = {}): void {
    storageData.domains = [makeConfig({ domain: rule, ...overrides })];
    storageData.settings = { ...settings };
    storageData.groups = [];
    const days = ['2026-01-12', '2026-01-13', '2026-01-14', '2026-01-15', '2026-01-16'];
    storageData.usage = days.map((date) => ({
        date,
        domains: [makeUsage({ domain: rule, timeSpentSeconds: 100, limitSeconds: 1800 })],
    }));
}

function usageFor(date: string): DomainUsage {
    const usage = storageData.usage as Array<{ date: string; domains: DomainUsage[] }>;
    const daily = usage.find((d) => d.date === date);
    return daily?.domains.find((d) => d.domain === DOMAIN) as DomainUsage;
}

beforeEach(() => {
    for (const key of Object.keys(storageData)) delete storageData[key];
    alarms.clear();
    redirectedTabs = [];
    openTabs = [];
    tabDomainMap.clear();
    activeTracking.clear();
    vi.useFakeTimers();
});

afterEach(async () => {
    setActiveFocus(null);
    activeTracking.clear();
    await cancelGracePeriod(DOMAIN);
    await cancelGracePeriod('other.com');
    vi.useRealTimers();
});

describe('blockDomain', () => {
    it('blocks and redirects the current period when no period date is given', async () => {
        seedPeriods();
        tabDomainMap.set(7, DOMAIN);
        vi.setSystemTime(new Date(2026, 0, 16, 9, 0));

        await blockDomain(DOMAIN);

        expect(usageFor('2026-01-16').blocked).toBe(true);
        expect(usageFor('2026-01-15').blocked).toBe(false);
        expect(redirectedTabs).toEqual([
            { tabId: 7, url: `moz-extension://test/blocked.html?domain=${DOMAIN}` },
        ]);
    });

    it('marks only the old period when the grace belongs to a period that reset', async () => {
        seedPeriods();
        tabDomainMap.set(7, DOMAIN);
        vi.setSystemTime(new Date(2026, 0, 16, 9, 0));

        await blockDomain(DOMAIN, '2026-01-15');

        expect(usageFor('2026-01-15').blocked).toBe(true);
        expect(usageFor('2026-01-16').blocked).toBe(false);
        expect(redirectedTabs).toEqual([]);
    });

    it('redirects tabs matching the blocked rule through a more specific rule', async () => {
        seedPeriods();
        // This tab is tracked under `example.com/shorts`, but blocking the
        // broader `example.com` rule must still redirect it.
        tabDomainMap.set(7, 'example.com/shorts');
        openTabs = [{ id: 7, url: 'https://example.com/shorts/abc' }];
        vi.setSystemTime(new Date(2026, 0, 16, 9, 0));

        await blockDomain(DOMAIN);

        const originalUrl = 'https://example.com/shorts/abc';
        expect(redirectedTabs).toEqual([
            {
                tabId: 7,
                url: `moz-extension://test/blocked.html?domain=${DOMAIN}&from=${encodeURIComponent(originalUrl)}`,
            },
        ]);
    });
});

describe('grace periods and resets', () => {
    it('does not block the new period when a grace spans the reset', async () => {
        seedPeriods();

        // 23:59:30 on Jan 15 with a 60s grace ending at 00:00:30 on Jan 16
        vi.setSystemTime(new Date(2026, 0, 15, 23, 59, 30));
        await startGracePeriod(DOMAIN);
        expect(alarms.has(`grace-end-${DOMAIN}`)).toBe(true);

        vi.setSystemTime(new Date(2026, 0, 16, 0, 0, 31));
        await handleGraceEndAlarm(`grace-end-${DOMAIN}`);

        expect(usageFor('2026-01-15').blocked).toBe(true);
        expect(usageFor('2026-01-16').blocked).toBe(false);
        expect(redirectedTabs).toEqual([]);
        // The alarm fired, so it is gone and its persisted entry is cleared.
        expect((await getRuntimeState()).grace).toEqual({});
    });

    it('restores an expired grace into the period it was started in only', async () => {
        seedPeriods();
        vi.setSystemTime(new Date(2026, 0, 16, 8, 0));
        storageData.runtimeState = {
            grace: { [DOMAIN]: { endsAt: Date.now() - 1000, periodDate: '2026-01-15' } },
        };

        await restoreGraceState();

        expect(usageFor('2026-01-15').blocked).toBe(true);
        expect(usageFor('2026-01-16').blocked).toBe(false);
        expect(redirectedTabs).toEqual([]);
    });

    it('drops legacy bare-timestamp grace entries instead of blocking', async () => {
        seedPeriods();
        // A legacy entry has no known period date; blocking would be a guess.
        storageData.runtimeState = { grace: { [DOMAIN]: 1_000_000 } };
        vi.setSystemTime(new Date(2026, 0, 16, 8, 0));

        await restoreGraceState();

        expect(usageFor('2026-01-15').blocked).toBe(false);
        expect(usageFor('2026-01-16').blocked).toBe(false);
        expect(redirectedTabs).toEqual([]);
        const runtime = storageData.runtimeState as { grace?: Record<string, unknown> };
        expect(runtime.grace?.[DOMAIN]).toBeUndefined();
    });
});

describe('getBlockedPageUrl', () => {
    it('adds an encoded from parameter for real navigations', () => {
        const from = 'https://example.com/shorts/abc?x=1&y=2';

        expect(getBlockedPageUrl(DOMAIN, from)).toBe(
            `moz-extension://test/blocked.html?domain=${DOMAIN}&from=${encodeURIComponent(from)}`,
        );
    });

    it('drops missing or non-http(s) from values', () => {
        const expected = `moz-extension://test/blocked.html?domain=${DOMAIN}`;

        expect(getBlockedPageUrl(DOMAIN)).toBe(expected);
        expect(getBlockedPageUrl(DOMAIN, 'about:blank')).toBe(expected);
        expect(getBlockedPageUrl(DOMAIN, 'moz-extension://test/blocked.html')).toBe(expected);
    });
});

describe('getRuleBlockState', () => {
    function seedWithWindows(windows: DomainConfig['blockSchedules']): void {
        seedPeriods();
        storageData.domains = [makeConfig({ blockSchedules: windows })];
    }

    it('reports a schedule block with the window end', async () => {
        // Friday 2026-01-16 10:00, inside a Friday 09:00-17:00 window.
        seedWithWindows([{ id: 'w1', days: ['5'], start: '09:00', end: '17:00' }]);
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'schedule',
            until: new Date(2026, 0, 16, 17, 0).toISOString(),
        });
    });

    it('returns null outside a window and when the rule is disabled', async () => {
        seedWithWindows([{ id: 'w1', days: ['5'], start: '09:00', end: '17:00' }]);
        vi.setSystemTime(new Date(2026, 0, 16, 18, 0));
        expect(await getRuleBlockState(DOMAIN)).toBeNull();

        storageData.domains = [
            makeConfig({
                enabled: false,
                blockSchedules: [{ id: 'w', days: ['5'], start: '00:00', end: '23:59' }],
            }),
        ];
        expect(await getRuleBlockState(DOMAIN)).toBeNull();
    });

    it('prefers the limit block and reports the next reset', async () => {
        seedWithWindows([{ id: 'w1', days: ['5'], start: '09:00', end: '17:00' }]);
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [makeUsage({ blocked: true, blockedAt: '2026-01-16T09:00:00.000Z' })],
            },
        ];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'limit',
            until: new Date(2026, 0, 17, 0, 0).toISOString(),
        });
    });

    it('reports a focus block for an enabled rule until focus ends', async () => {
        seedWithWindows([]);
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        setActiveFocus({
            startedAt: Date.now(),
            endsAt: new Date(2026, 0, 16, 10, 25).getTime(),
        });

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'focus',
            until: new Date(2026, 0, 16, 10, 25).toISOString(),
        });
    });

    it('keeps schedule above focus', async () => {
        seedWithWindows([{ id: 'w1', days: ['5'], start: '09:00', end: '17:00' }]);
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        setActiveFocus({
            startedAt: Date.now(),
            endsAt: new Date(2026, 0, 16, 10, 25).getTime(),
        });

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'schedule',
            until: new Date(2026, 0, 16, 17, 0).toISOString(),
        });
    });

    it('keeps the limit above schedule and focus', async () => {
        seedWithWindows([{ id: 'w1', days: ['5'], start: '09:00', end: '17:00' }]);
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [makeUsage({ blocked: true, blockedAt: '2026-01-16T09:00:00.000Z' })],
            },
        ];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        setActiveFocus({
            startedAt: Date.now(),
            endsAt: new Date(2026, 0, 16, 10, 25).getTime(),
        });

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'limit',
            until: new Date(2026, 0, 17, 0, 0).toISOString(),
        });
    });

    it('does not block an expired focus session', async () => {
        seedWithWindows([]);
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        setActiveFocus({
            startedAt: new Date(2026, 0, 16, 9, 0).getTime(),
            endsAt: new Date(2026, 0, 16, 9, 25).getTime(),
        });

        expect(await getRuleBlockState(DOMAIN)).toBeNull();
    });

    it('reports a weekly block until the next week start', async () => {
        seedWeek(DOMAIN, { weeklyLimitSeconds: 300 });
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'weekly',
            until: new Date(2026, 0, 19, 0, 0).toISOString(),
        });
    });

    it('reports a group block until the earliest member reset', async () => {
        storageData.domains = [makeConfig(), makeConfig({ domain: 'other.com' })];
        storageData.settings = { ...settings };
        storageData.groups = [makeGroup()];
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [
                    makeUsage({ timeSpentSeconds: 200 }),
                    makeUsage({ domain: 'other.com', timeSpentSeconds: 300 }),
                ],
            },
        ];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'group',
            until: new Date(2026, 0, 17, 0, 0).toISOString(),
        });
    });

    it('prefers weekly over group', async () => {
        seedWeek(DOMAIN, { weeklyLimitSeconds: 300 });
        (storageData.domains as DomainConfig[]).push(makeConfig({ domain: 'other.com' }));
        storageData.groups = [makeGroup({ dailyLimitSeconds: 100 })];
        const current = (storageData.usage as Array<{ date: string; domains: DomainUsage[] }>).find(
            (day) => day.date === '2026-01-16',
        );
        current?.domains.push(
            makeUsage({ domain: 'other.com', timeSpentSeconds: 50, limitSeconds: 1800 }),
        );
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'weekly',
            until: new Date(2026, 0, 19, 0, 0).toISOString(),
        });
    });

    /** Mark today's (2026-01-16) usage for DOMAIN as blocked, with overrides. */
    function blockToday(overrides: Partial<DomainUsage> = {}): void {
        const current = (storageData.usage as Array<{ date: string; domains: DomainUsage[] }>).find(
            (day) => day.date === '2026-01-16',
        );
        const index = current?.domains.findIndex((d) => d.domain === DOMAIN) ?? -1;
        if (current && index >= 0) {
            current.domains[index] = {
                ...(current.domains[index] as DomainUsage),
                blocked: true,
                blockedAt: '2026-01-16T09:00:00.000Z',
                ...overrides,
            };
        }
    }

    it('keeps the limit above weekly when the daily limit ran out', async () => {
        seedWeek(DOMAIN, { weeklyLimitSeconds: 300 });
        blockToday({ timeSpentSeconds: 1800 });
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'limit',
            until: new Date(2026, 0, 17, 0, 0).toISOString(),
        });
    });

    it('names the weekly budget when it caused the stored block', async () => {
        // Daily usage (100s) is well under the daily limit; the weekly limit ran out.
        seedWeek(DOMAIN, { weeklyLimitSeconds: 300 });
        blockToday();
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'weekly',
            until: new Date(2026, 0, 19, 0, 0).toISOString(),
        });
    });

    it('names the group budget when it caused the stored block', async () => {
        storageData.domains = [makeConfig(), makeConfig({ domain: 'other.com' })];
        storageData.settings = { ...settings };
        storageData.groups = [makeGroup()];
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [
                    makeUsage({ timeSpentSeconds: 200 }),
                    makeUsage({ domain: 'other.com', timeSpentSeconds: 300 }),
                ],
            },
        ];
        blockToday();
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'group',
            until: new Date(2026, 0, 17, 0, 0).toISOString(),
        });
    });

    it('keeps a stored block as a limit block once no budget is exhausted', async () => {
        // Blocked earlier by the group, then the group limit was raised.
        storageData.domains = [makeConfig(), makeConfig({ domain: 'other.com' })];
        storageData.settings = { ...settings };
        storageData.groups = [makeGroup({ dailyLimitSeconds: 3600 })];
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [
                    makeUsage({ timeSpentSeconds: 200 }),
                    makeUsage({ domain: 'other.com', timeSpentSeconds: 300 }),
                ],
            },
        ];
        blockToday();
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'limit',
            until: new Date(2026, 0, 17, 0, 0).toISOString(),
        });
    });

    it('keeps group above schedule', async () => {
        storageData.domains = [
            makeConfig({
                blockSchedules: [{ id: 'w1', days: ['5'], start: '09:00', end: '17:00' }],
            }),
            makeConfig({ domain: 'other.com' }),
        ];
        storageData.settings = { ...settings };
        storageData.groups = [makeGroup()];
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [
                    makeUsage({ timeSpentSeconds: 200 }),
                    makeUsage({ domain: 'other.com', timeSpentSeconds: 300 }),
                ],
            },
        ];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'group',
            until: new Date(2026, 0, 17, 0, 0).toISOString(),
        });
    });

    it('keeps weekly above schedule', async () => {
        seedWeek(DOMAIN, {
            weeklyLimitSeconds: 300,
            blockSchedules: [{ id: 'w1', days: ['5'], start: '09:00', end: '17:00' }],
        });
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        expect(await getRuleBlockState(DOMAIN)).toEqual({
            reason: 'weekly',
            until: new Date(2026, 0, 19, 0, 0).toISOString(),
        });
    });
});

describe('grace shielding', () => {
    const WATCH_URL = 'https://example.com/watch';

    /** The blocked page URL a navigation to WATCH_URL should be sent to. */
    function blockedPage(rule: string, url: string): string {
        return `moz-extension://test/blocked.html?domain=${rule}&from=${encodeURIComponent(url)}`;
    }

    /** A Friday 09:00-17:00 window; the seeded "now" is Friday 10:00. */
    const FRIDAY_WINDOW: DomainConfig['blockSchedules'] = [
        { id: 'w1', days: ['5'], start: '09:00', end: '17:00' },
    ];

    function seedExhaustedGroup(window: DomainConfig['blockSchedules']): void {
        storageData.domains = [
            makeConfig({ blockSchedules: window }),
            makeConfig({ domain: 'other.com' }),
        ];
        storageData.settings = { ...settings };
        storageData.groups = [makeGroup()];
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [
                    makeUsage({ timeSpentSeconds: 200 }),
                    makeUsage({ domain: 'other.com', timeSpentSeconds: 300 }),
                ],
            },
        ];
    }

    it('still shields a plain budget block with no window or focus', async () => {
        seedWeek(DOMAIN, { weeklyLimitSeconds: 300 });
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        await refreshTrackedDomains();
        await startGracePeriod(DOMAIN);

        expect(await checkNavigationBlock(1, WATCH_URL)).toBeNull();
    });

    it('blocks a rule in grace inside an active window when its weekly budget ran out', async () => {
        seedWeek(DOMAIN, { weeklyLimitSeconds: 300, blockSchedules: FRIDAY_WINDOW });
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        await refreshTrackedDomains();
        await startGracePeriod(DOMAIN);

        expect(isDomainInGracePeriod(DOMAIN)).toBe(true);
        // The shielded budget reason is gone, the window is not.
        expect(await getRuleBlockState(DOMAIN, undefined, { skipBudgetReasons: true })).toEqual({
            reason: 'schedule',
            until: new Date(2026, 0, 16, 17, 0).toISOString(),
        });
        expect(await checkNavigationBlock(1, WATCH_URL)).toBe(blockedPage(DOMAIN, WATCH_URL));
    });

    it('blocks a rule in grace inside an active window when its group budget ran out', async () => {
        seedExhaustedGroup(FRIDAY_WINDOW);
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        await refreshTrackedDomains();
        await startGracePeriod(DOMAIN);

        expect(await checkNavigationBlock(1, WATCH_URL)).toBe(blockedPage(DOMAIN, WATCH_URL));
    });

    it('blocks a rule in grace during focus when its weekly budget ran out', async () => {
        seedWeek(DOMAIN, { weeklyLimitSeconds: 300 });
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        await refreshTrackedDomains();
        setActiveFocus({
            startedAt: Date.now(),
            endsAt: new Date(2026, 0, 16, 10, 25).getTime(),
        });
        await startGracePeriod(DOMAIN);

        expect(await checkNavigationBlock(1, WATCH_URL)).toBe(blockedPage(DOMAIN, WATCH_URL));
    });

    it('redirects a shielded rule inside a window on startup', async () => {
        seedWeek(DOMAIN, { weeklyLimitSeconds: 300, blockSchedules: FRIDAY_WINDOW });
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        openTabs = [{ id: 7, url: WATCH_URL }];
        await startGracePeriod(DOMAIN);

        await enforceExistingBlocks();

        expect(redirectedTabs).toEqual([{ tabId: 7, url: blockedPage(DOMAIN, WATCH_URL) }]);
    });
});

describe('enforceExistingBlocks', () => {
    it('redirects tabs of rules in an active window', async () => {
        storageData.domains = [
            makeConfig({
                blockSchedules: [{ id: 'w1', days: ['5'], start: '09:00', end: '17:00' }],
            }),
        ];
        storageData.settings = { ...settings };
        storageData.usage = [{ date: '2026-01-16', domains: [makeUsage()] }];
        openTabs = [{ id: 7, url: 'https://example.com/watch' }];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        await enforceExistingBlocks();

        expect(redirectedTabs).toEqual([
            {
                tabId: 7,
                url: `moz-extension://test/blocked.html?domain=${DOMAIN}&from=${encodeURIComponent('https://example.com/watch')}`,
            },
        ]);
    });

    it('redirects tabs of enabled rules while focus mode is active', async () => {
        seedPeriods();
        openTabs = [{ id: 7, url: 'https://example.com/watch' }];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        setActiveFocus({
            startedAt: Date.now(),
            endsAt: new Date(2026, 0, 16, 10, 25).getTime(),
        });

        await enforceExistingBlocks();

        expect(redirectedTabs).toEqual([
            {
                tabId: 7,
                url: `moz-extension://test/blocked.html?domain=${DOMAIN}&from=${encodeURIComponent('https://example.com/watch')}`,
            },
        ]);
    });

    it('redirects group members whose shared budget is exhausted', async () => {
        storageData.domains = [makeConfig(), makeConfig({ domain: 'other.com' })];
        storageData.settings = { ...settings };
        storageData.groups = [makeGroup()];
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [
                    makeUsage({ timeSpentSeconds: 200 }),
                    makeUsage({ domain: 'other.com', timeSpentSeconds: 300 }),
                ],
            },
        ];
        openTabs = [{ id: 9, url: 'https://other.com/page' }];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        await enforceExistingBlocks();

        expect(redirectedTabs).toEqual([
            {
                tabId: 9,
                url: `moz-extension://test/blocked.html?domain=other.com&from=${encodeURIComponent('https://other.com/page')}`,
            },
        ]);
    });
});

describe('group spillover', () => {
    function seedExhaustedGroup(): void {
        storageData.domains = [makeConfig(), makeConfig({ domain: 'other.com' })];
        storageData.settings = { ...settings };
        storageData.groups = [makeGroup()];
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [
                    makeUsage({ timeSpentSeconds: 200 }),
                    makeUsage({ domain: 'other.com', timeSpentSeconds: 300 }),
                ],
            },
        ];
    }

    it('redirects another member of an exhausted group', async () => {
        seedExhaustedGroup();
        openTabs = [{ id: 9, url: 'https://other.com/page' }];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        await redirectExhaustedGroupMembers(DOMAIN);

        expect(redirectedTabs).toEqual([
            {
                tabId: 9,
                url: `moz-extension://test/blocked.html?domain=other.com&from=${encodeURIComponent('https://other.com/page')}`,
            },
        ]);
    });

    it('does not redirect a member in its own grace period', async () => {
        seedExhaustedGroup();
        openTabs = [{ id: 9, url: 'https://other.com/page' }];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));

        await startGracePeriod('other.com');
        await redirectExhaustedGroupMembers(DOMAIN);

        expect(redirectedTabs).toEqual([]);
    });

    it('does nothing when a rule only hit its own daily limit', async () => {
        storageData.domains = [makeConfig(), makeConfig({ domain: 'other.com' })];
        storageData.settings = { ...settings };
        // Plenty of shared budget left: only the source rule's own limit ran out.
        storageData.groups = [makeGroup({ dailyLimitSeconds: 10_000 })];
        storageData.usage = [
            {
                date: '2026-01-16',
                domains: [
                    makeUsage({ timeSpentSeconds: 1800 }),
                    makeUsage({ domain: 'other.com', timeSpentSeconds: 100 }),
                ],
            },
        ];
        openTabs = [{ id: 9, url: 'https://other.com/page' }];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        activeTracking.set('other.com', {
            startedAt: Date.now(),
            reason: 'focused',
            tabs: new Map(),
        });

        await redirectExhaustedGroupMembers(DOMAIN);

        expect(redirectedTabs).toEqual([]);
        expect(consumeImmediateGroupBlock('other.com')).toBe(false);
    });

    it('redirects and marks a tracked peer when the shared daily budget ran out', async () => {
        seedExhaustedGroup();
        openTabs = [{ id: 9, url: 'https://other.com/page' }];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        activeTracking.set('other.com', {
            startedAt: Date.now(),
            reason: 'audible',
            tabs: new Map(),
        });

        await redirectExhaustedGroupMembers(DOMAIN);

        expect(redirectedTabs).toEqual([
            {
                tabId: 9,
                url: `moz-extension://test/blocked.html?domain=other.com&from=${encodeURIComponent('https://other.com/page')}`,
            },
        ]);
        expect(consumeImmediateGroupBlock('other.com')).toBe(true);
    });

    it('spills over when only the shared weekly budget ran out', async () => {
        seedExhaustedGroup();
        storageData.groups = [makeGroup({ dailyLimitSeconds: null, weeklyLimitSeconds: 100 })];
        openTabs = [{ id: 9, url: 'https://other.com/page' }];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        activeTracking.set('other.com', {
            startedAt: Date.now(),
            reason: 'audible',
            tabs: new Map(),
        });

        await redirectExhaustedGroupMembers(DOMAIN);

        expect(redirectedTabs).toHaveLength(1);
        expect(consumeImmediateGroupBlock('other.com')).toBe(true);
    });
});

describe('limit alarm', () => {
    /** Seed a roomy (not exhausted) rule with a tracked session. */
    function seedTrackedBudget(usedSeconds: number): void {
        storageData.domains = [makeConfig()];
        storageData.settings = { ...settings };
        storageData.groups = [];
        storageData.usage = [
            { date: '2026-01-16', domains: [makeUsage({ timeSpentSeconds: usedSeconds })] },
        ];
        vi.setSystemTime(new Date(2026, 0, 16, 10, 0));
        activeTracking.set(DOMAIN, { startedAt: Date.now(), reason: 'focused', tabs: new Map() });
    }

    it('enforces only at or below the stale boundary', () => {
        expect(shouldEnforceLimitAlarm(-30)).toBe(true);
        expect(shouldEnforceLimitAlarm(0)).toBe(true);
        expect(shouldEnforceLimitAlarm(1)).toBe(true);
        expect(shouldEnforceLimitAlarm(1.5)).toBe(false);
        expect(shouldEnforceLimitAlarm(600)).toBe(false);
    });

    it('re-arms instead of blocking when the budget grew back', async () => {
        seedTrackedBudget(100);

        await handleLimitAlarm(`${ALARM_PREFIX.LIMIT_REACHED}${DOMAIN}`);
        // The handler is enqueued; this no-op is queued behind it.
        await runSerialized(async () => {});

        expect(isDomainInGracePeriod(DOMAIN)).toBe(false);
        expect(usageFor('2026-01-16').blocked).toBe(false);
        expect(redirectedTabs).toEqual([]);
        expect(alarms.get(`${ALARM_PREFIX.LIMIT_REACHED}${DOMAIN}`)).toBe(Date.now() + 1700 * 1000);
    });

    it('starts grace when the budget is still exhausted', async () => {
        seedTrackedBudget(1800);

        await handleLimitAlarm(`${ALARM_PREFIX.LIMIT_REACHED}${DOMAIN}`);
        await runSerialized(async () => {});

        expect(isDomainInGracePeriod(DOMAIN)).toBe(true);
    });
});

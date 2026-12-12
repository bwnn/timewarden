import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backupToJson, buildBackup } from '../core/backup';
import type { Config, Day, OpenSession, RuleDay, Runtime } from '../core/model';
import { addDays } from '../core/periods';
import { ruleSeconds } from '../core/sessions';
import { HISTORY_KEY, RUNTIME_KEY, TODAY_KEY } from '../core/storage';
import {
    at,
    makeConfig,
    makeDay,
    makeRule,
    makeRuleDay,
    makeRuntime,
    makeSession,
    makeSettings,
    makeThreshold,
    makeVisit,
} from '../test/factories';
import { type FakeBrowser, type FakeTab, installFakeBrowser } from '../test/fake-browser';
import { createEngine, type Engine } from './engine';

const MONDAY = at(2026, 1, 5, 9, 0);
const TODAY = '2026-01-05';

let browser: FakeBrowser;
let engine: Engine | null = null;
let clock = MONDAY;

interface BootOptions {
    config: Config;
    tabs?: Array<Partial<FakeTab>>;
    today?: Day;
    history?: Day[];
    runtime?: Runtime;
}

async function boot({
    config,
    tabs = [],
    today,
    history = [],
    runtime,
}: BootOptions): Promise<FakeTab[]> {
    const items: Record<string, unknown> = { config };
    if (today) items[TODAY_KEY] = today;
    if (history.length > 0) items[HISTORY_KEY] = history;
    if (runtime) items[RUNTIME_KEY] = runtime;
    await browser.storage.local.set(items);

    const created: FakeTab[] = [];
    for (const tab of tabs) {
        created.push(
            await browser.tabs.create({
                url: 'about:blank',
                active: false,
                audible: false,
                windowId: 1,
                ...tab,
            }),
        );
    }

    engine = createEngine({ now: () => clock });
    await engine.startup();
    return created;
}

/** Fresh browser + fresh engine; for tests that need several scenarios. */
async function reboot(options: BootOptions, start = MONDAY): Promise<FakeTab[]> {
    engine?.dispose();
    engine = null;
    browser.reset();
    clock = start;
    return boot(options);
}

function expectEngine(): Engine {
    if (!engine) throw new Error('engine not booted');
    return engine;
}

function storedRuntime(): Runtime {
    return browser.storageData.get(RUNTIME_KEY) as Runtime;
}

function storedToday(): Day | undefined {
    return browser.storageData.get(TODAY_KEY) as Day | undefined;
}

function storedHistory(): Day[] {
    return (browser.storageData.get(HISTORY_KEY) as Day[] | undefined) ?? [];
}

function storedDay(date: string): Day | undefined {
    const today = storedToday();
    if (today?.date === date) return today;
    return storedHistory().find((day) => day.date === date);
}

function storedRuleDay(ruleId: string, date = TODAY): RuleDay | undefined {
    return storedDay(date)?.rules.find((ruleDay) => ruleDay.ruleId === ruleId);
}

function storedSeconds(ruleId: string, date = TODAY): number {
    return ruleSeconds(storedDay(date) ?? null, ruleId);
}

function openFor(ruleId: string): OpenSession | undefined {
    return storedRuntime().open.find((open) => open.ruleId === ruleId);
}

function advance(seconds: number): void {
    clock += seconds * 1_000;
}

async function navigate(tabId: number, url: string): Promise<void> {
    await browser.tabs.update(tabId, { url });
    await expectEngine().tabUpdated(tabId, { url });
}

beforeEach(() => {
    vi.useFakeTimers();
    browser = installFakeBrowser();
    clock = MONDAY;
    engine = null;
});

afterEach(() => {
    engine?.dispose();
    vi.useRealTimers();
});

describe('tracking', () => {
    it('stops at the next flush when the browser lost focus without an event', async () => {
        const rule = makeRule({ patterns: ['example.com'] });
        await boot({
            config: makeConfig([rule], { resetTime: '00:00' }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });
        expect(openFor(rule.id)).toBeDefined();

        advance(30);
        browser.windowFocused = false;
        await expectEngine().flushNow();

        expect(storedRuntime().open).toEqual([]);
    });

    it('tracks the focused tab on a rule and records the stretch on focus switch', async () => {
        const rule = makeRule({ patterns: ['example.com'] });
        const [tab] = await boot({
            config: makeConfig([rule], { resetTime: '00:00' }),
            tabs: [{ url: 'https://example.com/watch', active: true }],
        });

        expect(openFor(rule.id)).toMatchObject({
            reason: 'focused',
            site: 'example.com',
            start: MONDAY,
        });

        advance(30);
        const other = await browser.tabs.create({ url: 'https://elsewhere.test/', windowId: 1 });
        await expectEngine().tabActivated({ tabId: other.id as number, windowId: 1 });

        expect(storedRuntime().open).toEqual([]);
        expect(storedSeconds(rule.id)).toBeCloseTo(30);
        expect(storedToday()?.sessions).toEqual([
            makeSession(rule.id, MONDAY, MONDAY + 30_000, 'example.com'),
        ]);
        expect(tab.id).toBeDefined();
    });

    it('keeps counting an audible tab while the focused tab is elsewhere, and while idle', async () => {
        const focusedRule = makeRule({ id: 'focused', patterns: ['focused.test'] });
        const audibleRule = makeRule({ id: 'audible', patterns: ['audible.test'] });
        const [, audibleTab] = await boot({
            config: makeConfig([focusedRule, audibleRule]),
            tabs: [
                { url: 'https://focused.test/', active: true },
                { url: 'https://audible.test/play', audible: true },
            ],
        });

        expect(
            storedRuntime()
                .open.map((open) => open.ruleId)
                .sort(),
        ).toEqual(['audible', 'focused']);

        advance(10);
        await expectEngine().idleChanged('idle');

        expect(storedRuntime().open.map((open) => open.ruleId)).toEqual(['audible']);
        expect(storedSeconds('focused')).toBeCloseTo(10);

        advance(10);
        await expectEngine().flushNow();
        // Flushing moves `lastSeen`, not the recorded day.
        expect(openFor('audible')?.lastSeen).toBe(clock);
        expect(storedToday()?.sessions).toEqual([
            makeSession('focused', MONDAY, MONDAY + 10_000, 'focused.test'),
        ]);

        await expectEngine().tabRemoved(audibleTab.id as number);
        expect(storedSeconds('audible')).toBeCloseTo(20);
    });

    it('splits a rule stretch when the tab switches to another site of the rule', async () => {
        const rule = makeRule({ patterns: ['a.test', 'b.test'], dailyLimitSeconds: 3_600 });
        const [tab] = await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'https://a.test/', active: true }],
        });

        advance(40);
        await navigate(tab.id as number, 'https://b.test/page');
        advance(40);

        const other = await browser.tabs.create({ url: 'https://elsewhere.test/', windowId: 1 });
        await expectEngine().tabActivated({ tabId: other.id as number, windowId: 1 });

        expect(storedSeconds(rule.id)).toBeCloseTo(80);
        expect(storedToday()?.sessions).toEqual([
            makeSession(rule.id, MONDAY, MONDAY + 40_000, 'a.test'),
            makeSession(rule.id, MONDAY + 40_000, MONDAY + 80_000, 'b.test'),
        ]);
    });

    it('opens and records a session for every rule matching the URL', async () => {
        const broad = makeRule({
            id: 'broad',
            patterns: ['youtube.com'],
            dailyLimitSeconds: 3_600,
        });
        const shorts = makeRule({
            id: 'shorts',
            patterns: ['youtube.com/shorts'],
            dailyLimitSeconds: 3_600,
        });
        const [tab] = await boot({
            config: makeConfig([broad, shorts]),
            tabs: [{ url: 'https://youtube.com/shorts/abc', active: true }],
        });

        expect(openFor('broad')?.site).toBe('youtube.com');
        expect(openFor('shorts')?.site).toBe('youtube.com/shorts');

        advance(60);
        const other = await browser.tabs.create({ url: 'https://elsewhere.test/', windowId: 1 });
        await expectEngine().tabActivated({ tabId: other.id as number, windowId: 1 });

        expect(storedSeconds('broad')).toBeCloseTo(60);
        expect(storedSeconds('shorts')).toBeCloseTo(60);
        expect(storedToday()?.sessions).toEqual([
            makeSession('shorts', MONDAY, MONDAY + 60_000, 'youtube.com/shorts'),
            makeSession('broad', MONDAY, MONDAY + 60_000, 'youtube.com'),
        ]);
        expect(tab.id).toBeDefined();
    });

    it('closes a stale persisted session at its lastSeen and starts fresh', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        const open: OpenSession = {
            ruleId: rule.id,
            site: 'example.com',
            reason: 'focused',
            start: MONDAY - 60_000,
            lastSeen: MONDAY - 30_000,
        };
        await boot({
            config: makeConfig([rule]),
            runtime: makeRuntime({ open: [open] }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        expect(storedToday()?.sessions).toEqual([
            makeSession(rule.id, open.start, open.lastSeen, 'example.com'),
        ]);
        expect(storedSeconds(rule.id)).toBeCloseTo(30);
        expect(openFor(rule.id)?.start).toBe(clock);
    });
});

describe('budget blocks and grace', () => {
    it('runs grace when the budget runs out while tracked, then blocks and redirects', async () => {
        const rule = makeRule({ dailyLimitSeconds: 60 });
        const [tab] = await boot({
            config: makeConfig([rule], { graceSeconds: 60 }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(60);
        await expectEngine().flushNow();

        const runtime = storedRuntime();
        expect(runtime.open).toEqual([]);
        expect(runtime.grace).toHaveLength(1);
        expect(runtime.grace[0]?.ruleId).toBe(rule.id);
        expect(runtime.grace[0]?.endsAt).toBe(MONDAY + 120_000);
        expect(browser.notificationList.map((n) => n.message)).toContain(
            "Example: time's up — blocking in 60 s",
        );
        expect(storedSeconds(rule.id)).toBeCloseTo(60);
        expect(browser.badgeColor).toBe('#dc2626');

        clock = runtime.grace[0]?.endsAt as number;
        await expectEngine().alarm('tick');

        expect(storedRuleDay(rule.id)?.ruleId).toBe(rule.id);
        expect(storedDay(TODAY)?.visits).toEqual([]);
        expect(browser.tabMap.get(tab.id as number)?.url).toContain(
            `blocked.html?rule=${rule.id}&url=${encodeURIComponent('https://example.com/')}`,
        );
    });

    it('blocks immediately when graceSeconds is 0', async () => {
        const rule = makeRule({ dailyLimitSeconds: 60 });
        await boot({
            config: makeConfig([rule], { graceSeconds: 0 }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(61);
        await expectEngine().reconcileNow();

        expect(storedRuntime().open).toEqual([]);
        expect(storedDay(TODAY)?.visits).toEqual([]);
        expect(browser.badgeText).toBe('');
    });

    it('starts grace once per rule per day and caps it at the next reset', async () => {
        clock = at(2026, 1, 5, 23, 58);
        const rule = makeRule({ dailyLimitSeconds: 30 });
        await boot({
            config: makeConfig([rule], { graceSeconds: 3_600, resetTime: '00:00' }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(30);
        await expectEngine().flushNow();

        const grace = storedRuntime().grace;
        expect(grace).toEqual([{ ruleId: rule.id, endsAt: at(2026, 1, 6, 0, 0) }]);

        advance(10);
        await expectEngine().reconcileNow();
        expect(storedRuntime().grace).toEqual(grace);
    });

    it('redirects navigations to a blocked rule and lets a blocked broader rule win', async () => {
        const wildcard = makeRule({ id: 'wild', patterns: ['*.example.com'] });
        const path = makeRule({ id: 'path', patterns: ['allowed.test/path'] });
        const [tab] = await boot({
            config: makeConfig([wildcard, path]),
            today: makeDay(TODAY, {
                rules: [makeRuleDay('wild', { dailyLimitSeconds: 600 })],
                sessions: [makeSession('wild', 0, 600_000)],
            }),
            tabs: [{ url: 'about:blank', active: true }],
        });

        await navigate(tab.id as number, 'https://allowed.test/path/x');
        expect(browser.tabMap.get(tab.id as number)?.url).toBe('https://allowed.test/path/x');

        await navigate(tab.id as number, 'https://example.com/allowed');
        expect(browser.tabMap.get(tab.id as number)?.url).toContain('blocked.html?rule=wild');

        const extensionTab = await browser.tabs.create({
            url: 'moz-extension://fake/blocked.html',
            active: true,
            windowId: 1,
        });
        await expectEngine().tabUpdated(extensionTab.id as number, {
            url: 'moz-extension://fake/blocked.html',
        });
        expect(browser.tabMap.get(extensionTab.id as number)?.url).toBe(
            'moz-extension://fake/blocked.html',
        );
    });

    it('blocks when a blocked-hours window starts and unblocks when it ends', async () => {
        const rule = makeRule({
            blockedHours: [{ days: [1], start: '09:00', end: '10:00' }],
        });
        clock = at(2026, 1, 5, 8, 59);
        const [tab] = await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });
        expect(openFor(rule.id)).toBeDefined();

        clock = at(2026, 1, 5, 9, 0);
        await expectEngine().alarm('tick');

        expect(storedRuntime().open).toEqual([]);
        // A block that starts while the tab sits still is not a navigation.
        expect(storedDay(TODAY)?.visits).toEqual([]);
        expect(browser.tabMap.get(tab.id as number)?.url).toContain('blocked.html?rule=');

        clock = at(2026, 1, 5, 10, 0);
        await expectEngine().alarm('tick');

        const fresh = await browser.tabs.create({ url: 'about:blank', active: true });
        await expectEngine().tabActivated({ tabId: fresh.id as number, windowId: 1 });
        await navigate(fresh.id as number, 'https://example.com/');
        expect(browser.tabMap.get(fresh.id as number)?.url).toBe('https://example.com/');
    });

    it('re-arms the tick alarm when it fires before the change it was set for', async () => {
        const rule = makeRule({
            blockedHours: [{ days: [1], start: '09:00', end: '10:00' }],
        });
        clock = at(2026, 1, 5, 8, 59);
        await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });
        const boundary = at(2026, 1, 5, 9, 0);
        expect(browser.alarmMap.get('tick')?.scheduledTime).toBe(boundary);

        // Firefox drops a one-shot alarm once it fires, sometimes a few ms early.
        browser.alarmMap.delete('tick');
        clock = boundary - 5;
        await expectEngine().alarm('tick');

        expect(browser.alarmMap.get('tick')?.scheduledTime).toBe(boundary);
    });
});

describe('focus', () => {
    it('blocks every rule, stops tracking, extends and ends', async () => {
        const first = makeRule({ id: 'first', patterns: ['first.test'] });
        const second = makeRule({ id: 'second', patterns: ['second.test'] });
        const [tab] = await boot({
            config: makeConfig([first, second]),
            tabs: [{ url: 'https://first.test/', active: true }],
        });
        expect(openFor(first.id)).toBeDefined();

        await expectEngine().message({ type: 'focus.start', minutes: 15 });
        let runtime = storedRuntime();
        expect(runtime.open).toEqual([]);
        expect(runtime.focus?.endsAt).toBe(MONDAY + 15 * 60_000);
        expect(browser.tabMap.get(tab.id as number)?.url).toContain('blocked.html?rule=');
        expect(browser.badgeColor).toBe('#7c3aed');

        advance(5 * 60);
        await expectEngine().message({ type: 'focus.extend' });
        runtime = storedRuntime();
        // Extend adds 25 minutes on top of the current end.
        expect(runtime.focus?.endsAt).toBe(MONDAY + 40 * 60_000);

        await expectEngine().message({ type: 'focus.end' });
        expect(storedRuntime().focus).toBeNull();

        const fresh = await browser.tabs.create({ url: 'https://first.test/', active: true });
        await expectEngine().tabActivated({ tabId: fresh.id as number, windowId: 1 });
        await navigate(fresh.id as number, 'https://first.test/');
        expect(openFor(first.id)).toBeDefined();
    });
});

describe('exemption', () => {
    it('waits for the delay, stops counting toward the rules and charges the allowance', async () => {
        const rule = makeRule({ patterns: ['example.com'] });
        const [tab] = await boot({
            config: makeConfig([rule], {
                exemption: { allowanceSeconds: 900, delaySeconds: 10 },
            }),
            tabs: [{ url: 'https://example.com/watch', active: true }],
        });
        const tabId = tab.id as number;

        advance(5);
        await expectEngine().reconcileNow();
        expect(openFor(rule.id)).toBeDefined();

        const reply = await expectEngine().message({ type: 'exempt.start', tabId });
        expect(reply).toEqual({ ok: true });
        expect(storedRuntime().exemption?.startsAt).toBe(clock + 10_000);
        expect('ruleId' in (storedRuntime().exemption ?? {})).toBe(false);

        clock = MONDAY + 10_000;
        await expectEngine().reconcileNow();
        expect(openFor(rule.id)).toBeDefined();

        clock = MONDAY + 15_000;
        await expectEngine().reconcileNow();
        expect(storedRuntime().open).toEqual([]);
        expect(storedSeconds(rule.id)).toBeCloseTo(15);
        expect(storedRuntime().exemption?.countingSince).toBe(clock);

        advance(30);
        await expectEngine().flushNow();
        expect(storedToday()?.exemptSeconds).toBeCloseTo(30);
        expect(storedRuntime().exemption).not.toBeNull();

        await navigate(tabId, 'https://elsewhere.test/');
        expect(storedRuntime().exemption).toBeNull();
        expect(storedSeconds(rule.id)).toBeCloseTo(15);
    });

    it('ends when the allowance runs out', async () => {
        const rule = makeRule({ patterns: ['example.com'] });
        const [tab] = await boot({
            config: makeConfig([rule], {
                exemption: { allowanceSeconds: 20, delaySeconds: 0 },
            }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        await expectEngine().message({ type: 'exempt.start', tabId: tab.id as number });
        expect(storedRuntime().exemption).not.toBeNull();

        advance(20);
        await expectEngine().flushNow();

        expect(storedRuntime().exemption).toBeNull();
        expect(storedToday()?.exemptSeconds).toBeCloseTo(20);
    });

    it('refuses to start when blocked, in grace, out of allowance or already exempt', async () => {
        const scheduled = makeRule({
            patterns: ['example.com'],
            blockedHours: [{ days: [1], start: '09:00', end: '10:00' }],
        });
        const [scheduledTab] = await reboot(
            {
                config: makeConfig([scheduled]),
                tabs: [{ url: 'https://example.com/', active: true }],
            },
            at(2026, 1, 5, 8, 59),
        );
        clock = at(2026, 1, 5, 9, 0);
        expect(
            await expectEngine().message({
                type: 'exempt.start',
                tabId: scheduledTab.id as number,
            }),
        ).toEqual({ ok: false, reason: 'blocked' });

        const short = makeRule({ dailyLimitSeconds: 60 });
        const [graceTab] = await reboot({
            config: makeConfig([short], { graceSeconds: 60 }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });
        advance(60);
        await expectEngine().flushNow();
        expect(
            await expectEngine().message({ type: 'exempt.start', tabId: graceTab.id as number }),
        ).toEqual({ ok: false, reason: 'in-grace' });

        const [brokeTab] = await reboot({
            config: makeConfig([makeRule()], {
                exemption: { allowanceSeconds: 0, delaySeconds: 0 },
            }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });
        expect(
            await expectEngine().message({ type: 'exempt.start', tabId: brokeTab.id as number }),
        ).toEqual({ ok: false, reason: 'no-allowance' });

        const [tab] = await reboot({
            config: makeConfig([makeRule()]),
            tabs: [
                { url: 'https://example.com/', active: true },
                { url: 'https://elsewhere.test/' },
            ],
        });
        expect(
            await expectEngine().message({ type: 'exempt.start', tabId: tab.id as number }),
        ).toEqual({ ok: true });
        expect(
            await expectEngine().message({ type: 'exempt.start', tabId: tab.id as number }),
        ).toEqual({ ok: false, reason: 'already-exempt' });

        const untracked = await browser.tabs.create({
            url: 'https://elsewhere.test/',
            windowId: 1,
        });
        await expectEngine().message({ type: 'exempt.end' });
        expect(
            await expectEngine().message({
                type: 'exempt.start',
                tabId: untracked.id as number,
            }),
        ).toEqual({ ok: false, reason: 'not-tracked-site' });
    });
});

describe('notifications', () => {
    it('fires each threshold once per day and not again after a restart', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        const settings = makeSettings({
            notifications: {
                enabled: true,
                daily: [makeThreshold({ kind: 'timeLeft', value: 600 })],
                weekly: [],
            },
        });
        await boot({
            config: { rules: [rule], settings },
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(3_000);
        await expectEngine().alarm('tick');

        expect(browser.notificationList).toHaveLength(1);
        expect(browser.notificationList[0]?.message).toBe('Example: 10 min left today');
        expect(browser.notificationList[0]?.iconUrl).toBe(
            browser.runtime.getURL('icons/icon-128.png'),
        );
        expect(storedRuleDay(rule.id)?.notified).toEqual(['daily:timeLeft:600']);

        await expectEngine().flushNow();
        engine?.dispose();
        engine = createEngine({ now: () => clock });
        await engine.startup();
        expect(browser.notificationList).toHaveLength(1);
    });
});

describe('day rollover', () => {
    it('keeps tracking into the new day with a new snapshot and prunes old days', async () => {
        const rule = makeRule({ dailyLimitSeconds: 600 });
        const config = makeConfig([rule], { resetTime: '00:00' });
        const oldDays: Day[] = [];
        for (let offset = 40; offset >= 1; offset -= 1) {
            oldDays.push(makeDay(addDays(TODAY, -offset)));
        }

        clock = at(2026, 1, 5, 23, 59);
        await boot({
            config,
            history: oldDays,
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(30);
        await expectEngine().configChanged({
            ...config,
            rules: [{ ...rule, dailyLimitSeconds: 900 }],
        });
        advance(60);
        await expectEngine().flushNow();

        expect(storedSeconds(rule.id, '2026-01-05')).toBeCloseTo(60);
        expect(storedRuleDay(rule.id, '2026-01-05')?.dailyLimitSeconds).toBe(600);
        expect(storedToday()?.date).toBe('2026-01-06');
        expect(storedRuleDay(rule.id, '2026-01-06')?.dailyLimitSeconds).toBe(900);
        expect(openFor(rule.id)).toBeDefined();

        advance(30);
        const other = await browser.tabs.create({ url: 'https://elsewhere.test/', windowId: 1 });
        await expectEngine().tabActivated({ tabId: other.id as number, windowId: 1 });
        expect(storedSeconds(rule.id, '2026-01-06')).toBeCloseTo(60);

        expect(storedHistory().length).toBeLessThanOrEqual(34);
        expect(storedHistory().map((day) => day.date)).toContain('2026-01-05');
    });

    it('splits time at the reset when the page restarts just after it', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        clock = at(2026, 1, 5, 23, 59, 40);
        await boot({
            config: makeConfig([rule], { resetTime: '00:00' }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(10);
        await expectEngine().flushNow();

        // The event page unloads at 23:59:50 and wakes at 00:00:10.
        engine?.dispose();
        advance(20);
        engine = createEngine({ now: () => clock });
        await engine.startup();
        await engine.flushNow();

        // Close the session that was reopened at the boundary.
        const other = await browser.tabs.create({ url: 'https://elsewhere.test/', windowId: 1 });
        await engine.tabActivated({ tabId: other.id as number, windowId: 1 });

        expect(storedSeconds(rule.id, '2026-01-05')).toBeCloseTo(20);
        expect(storedSeconds(rule.id, '2026-01-06')).toBeCloseTo(10);
    });

    it("clears the previous day's grace and exemption when it wakes after the reset", async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        const yesterday = '2026-01-04';
        await boot({
            config: makeConfig([rule]),
            today: makeDay(yesterday, { exemptSeconds: 120 }),
            runtime: makeRuntime({
                grace: [{ ruleId: rule.id, endsAt: at(2026, 1, 4, 23, 0) }],
                exemption: {
                    tabId: 99,
                    url: 'https://example.com/',
                    startsAt: at(2026, 1, 4, 22, 0),
                    countingSince: null,
                },
            }),
        });

        expect(storedToday()?.date).toBe(TODAY);
        expect(storedHistory().map((day) => day.date)).toContain(yesterday);
        expect(storedRuntime().grace).toEqual([]);
        expect(storedRuntime().exemption).toBeNull();
    });

    it('splits a live session at the reset when the day changes', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        clock = at(2026, 1, 5, 3, 59, 30);
        await boot({
            config: makeConfig([rule], { resetTime: '04:00' }),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(60);
        const other = await browser.tabs.create({ url: 'https://elsewhere.test/', windowId: 1 });
        await expectEngine().tabActivated({ tabId: other.id as number, windowId: 1 });

        expect(storedSeconds(rule.id, '2026-01-04')).toBeCloseTo(30);
        expect(storedSeconds(rule.id, '2026-01-05')).toBeCloseTo(30);
        expect(storedToday()?.date).toBe('2026-01-05');
    });

    it('keeps in-flight time when the background restarts', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(30);
        await expectEngine().flushNow();

        engine?.dispose();
        advance(20);
        engine = createEngine({ now: () => clock });
        await engine.startup();
        expect(openFor(rule.id)).toBeDefined();

        const other = await browser.tabs.create({ url: 'https://elsewhere.test/', windowId: 1 });
        await engine.tabActivated({ tabId: other.id as number, windowId: 1 });

        expect(storedRuntime().open).toEqual([]);
        expect(storedSeconds(rule.id)).toBeCloseTo(50);
    });

    it('credits nothing past the last flush after a browser restart', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(30);
        await expectEngine().flushNow();
        expect(storedSeconds(rule.id)).toBeCloseTo(0);

        // Browser closed for two hours, then reopened with the tab restored.
        engine?.dispose();
        browser.restartBrowser();
        advance(2 * 3_600);
        engine = createEngine({ now: () => clock });
        await engine.startup();

        expect(openFor(rule.id)?.start).toBe(clock);
        expect(storedSeconds(rule.id)).toBeCloseTo(30);
        expect(storedToday()?.sessions).toHaveLength(1);
    });

    it('credits nothing past the last flush after the machine slept', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(30);
        await expectEngine().flushNow();

        engine?.dispose();
        advance(20 * 60);
        engine = createEngine({ now: () => clock });
        await engine.startup();

        expect(storedSeconds(rule.id)).toBeCloseTo(30);
        expect(openFor(rule.id)?.start).toBe(clock);
    });
});

describe('visit log', () => {
    it('logs one visit with the full URL and the entered rule ids', async () => {
        const rule = makeRule({ patterns: ['example.com'], dailyLimitSeconds: 3_600 });
        const [tab] = await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'about:blank', active: true }],
        });

        await navigate(tab.id as number, 'https://example.com/watch?v=1#comments');

        const visits = storedDay(TODAY)?.visits ?? [];
        expect(visits).toEqual([
            {
                at: MONDAY,
                url: 'https://example.com/watch?v=1#comments',
                ruleIds: [rule.id],
            },
        ]);
        expect(storedRuleDay(rule.id)?.ruleId).toBe(rule.id);
    });

    it('logs nothing when moving within the same rule', async () => {
        const rule = makeRule({ patterns: ['example.com'], dailyLimitSeconds: 3_600 });
        const [tab] = await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'about:blank', active: true }],
        });

        await navigate(tab.id as number, 'https://example.com/watch?v=1');
        await navigate(tab.id as number, 'https://example.com/watch?v=2');

        expect(storedDay(TODAY)?.visits).toHaveLength(1);
    });

    it('logs only the newly entered rule when a more specific path matches', async () => {
        const broad = makeRule({
            id: 'broad',
            patterns: ['youtube.com'],
            dailyLimitSeconds: 3_600,
        });
        const shorts = makeRule({
            id: 'shorts',
            patterns: ['youtube.com/shorts'],
            dailyLimitSeconds: 3_600,
        });
        const [tab] = await boot({
            config: makeConfig([broad, shorts]),
            tabs: [{ url: 'about:blank', active: true }],
        });

        await navigate(tab.id as number, 'https://youtube.com/watch?v=1');
        await navigate(tab.id as number, 'https://youtube.com/shorts/abc');

        const visits = storedDay(TODAY)?.visits ?? [];
        expect(visits).toHaveLength(2);
        expect(visits[1]?.ruleIds).toEqual(['shorts']);
        expect(storedRuleDay('shorts')?.ruleId).toBe('shorts');
    });

    it('logs a blocked visit with the daily limit reason and redirects', async () => {
        const rule = makeRule({ dailyLimitSeconds: 60 });
        const [tab] = await boot({
            config: makeConfig([rule]),
            today: makeDay(TODAY, {
                rules: [makeRuleDay(rule.id, { dailyLimitSeconds: 60 })],
                sessions: [makeSession(rule.id, 0, 60_000)],
            }),
            tabs: [{ url: 'about:blank', active: true }],
        });

        await navigate(tab.id as number, 'https://example.com/watch?x=1#frag');

        const visits = storedDay(TODAY)?.visits ?? [];
        expect(visits).toHaveLength(1);
        expect(visits[0]?.url).toBe('https://example.com/watch?x=1#frag');
        expect(visits[0]?.blocked).toEqual({ ruleId: rule.id, reason: 'dailyLimit' });
        expect(browser.tabMap.get(tab.id as number)?.url).toContain('blocked.html?rule=');
    });

    it('logs a blocked visit with the weekly limit reason', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600, weeklyLimitSeconds: 60 });
        const yesterday = '2026-01-04';
        const [tab] = await boot({
            config: makeConfig([rule], { weekStartDay: 0 }),
            history: [
                makeDay(yesterday, {
                    sessions: [
                        makeSession(rule.id, at(2026, 1, 4, 9, 0), at(2026, 1, 4, 9, 0) + 120_000),
                    ],
                }),
            ],
            tabs: [{ url: 'about:blank', active: true }],
        });

        await navigate(tab.id as number, 'https://example.com/');

        expect(storedDay(TODAY)?.visits[0]?.blocked).toEqual({
            ruleId: rule.id,
            reason: 'weeklyLimit',
        });
    });

    it('logs a blocked visit with the blocked hours reason', async () => {
        clock = at(2026, 1, 5, 9, 30);
        const rule = makeRule({
            blockedHours: [{ days: [1], start: '09:00', end: '10:00' }],
        });
        const [tab] = await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'about:blank', active: true }],
        });

        await navigate(tab.id as number, 'https://example.com/');

        expect(storedDay(TODAY)?.visits[0]?.blocked).toEqual({
            ruleId: rule.id,
            reason: 'blockedHours',
        });
    });

    it('logs a blocked visit with the focus reason', async () => {
        const rule = makeRule();
        await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'about:blank', active: true }],
        });
        await expectEngine().message({ type: 'focus.start', minutes: 15 });

        const tab = await browser.tabs.create({ url: 'about:blank', active: true });
        await expectEngine().tabActivated({ tabId: tab.id as number, windowId: 1 });
        await navigate(tab.id as number, 'https://example.com/');

        expect(storedDay(TODAY)?.visits[0]?.blocked).toEqual({
            ruleId: rule.id,
            reason: 'focus',
        });
    });
});

describe('block starts', () => {
    it('logs no visit and creates no day entry for a rule without activity', async () => {
        const used = makeRule({ id: 'used', patterns: ['example.com'] });
        const untouched = makeRule({ id: 'untouched', patterns: ['other.test'] });
        await boot({
            config: makeConfig([used, untouched]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(10);
        await expectEngine().message({ type: 'focus.start', minutes: 30 });

        expect(storedDay(TODAY)?.visits).toEqual([]);
        expect(storedRuleDay('untouched')).toBeUndefined();
    });
});

describe('config changes and import', () => {
    it('stops tracking when a rule is disabled and ignores an invalid config', async () => {
        const rule = makeRule({ patterns: ['example.com'] });
        const config = makeConfig([rule]);
        await boot({ config, tabs: [{ url: 'https://example.com/', active: true }] });

        await expectEngine().configChanged({ rules: 'not a list' });
        expect(openFor(rule.id)).toBeDefined();

        advance(10);
        await expectEngine().configChanged({
            ...config,
            rules: [{ ...rule, enabled: false }],
        });
        expect(storedRuntime().open).toEqual([]);
        expect(storedSeconds(rule.id)).toBeCloseTo(10);
    });

    it('imports config, keeps focus and replaces days only when asked', async () => {
        const before = makeConfig([makeRule({ id: 'before', patterns: ['example.com'] })]);
        await boot({ config: before, tabs: [{ url: 'https://example.com/', active: true }] });
        await expectEngine().message({ type: 'focus.start', minutes: 15 });

        const imported = makeConfig([makeRule({ id: 'after', patterns: ['imported.test'] })], {
            graceSeconds: 5,
        });
        const importedDays = [makeDay('2026-01-01'), makeDay('2026-01-02')];
        const json = backupToJson(buildBackup(imported, importedDays, clock));

        const reply = await expectEngine().message({
            type: 'backup.import',
            json,
            includeDays: true,
        });
        expect(reply).toEqual({ ok: true, rules: 1, days: 2 });
        expect(
            (browser.storageData.get('config') as Config).rules.map((candidate) => candidate.id),
        ).toEqual(['after']);
        expect(storedRuntime().focus).not.toBeNull();
        expect(storedHistory().map((day) => day.date)).toEqual(['2026-01-01', '2026-01-02']);
        expect(storedToday()?.date).toBe(TODAY);

        const kept = await expectEngine().message({
            type: 'backup.import',
            json,
            includeDays: false,
        });
        expect(kept).toEqual({ ok: true, rules: 1, days: 3 });
        expect(storedHistory().map((day) => day.date)).toEqual(['2026-01-01', '2026-01-02']);
    });

    it('splits backup history into today and earlier days', async () => {
        const rule = makeRule({ id: 'imported', patterns: ['imported.test'] });
        const config = makeConfig([rule]);
        const history = [
            makeDay('2026-01-03', {
                rules: [makeRuleDay('imported')],
                sessions: [makeSession('imported', 0, 60_000)],
            }),
            makeDay(TODAY, {
                rules: [makeRuleDay('imported')],
                sessions: [makeSession('imported', 0, 120_000)],
                visits: [
                    makeVisit({ at: 1, url: 'https://imported.test/a', ruleIds: ['imported'] }),
                    makeVisit({
                        at: 2,
                        url: 'https://imported.test/b?q=1#x',
                        ruleIds: ['imported'],
                    }),
                    makeVisit({ at: 3, url: 'https://imported.test/c', ruleIds: ['imported'] }),
                    makeVisit({ at: 4, url: 'https://imported.test/d', ruleIds: ['imported'] }),
                ],
            }),
        ];
        await boot({ config });
        clock = at(2026, 1, 5, 12, 0);

        const reply = await expectEngine().message({
            type: 'backup.import',
            json: backupToJson(buildBackup(config, history, clock)),
            includeDays: true,
        });

        expect(reply).toEqual({ ok: true, rules: 1, days: 2 });
        expect(storedHistory().map((day) => day.date)).toEqual(['2026-01-03']);
        expect(storedToday()?.date).toBe(TODAY);
        expect(storedSeconds('imported')).toBeCloseTo(120);
        expect(storedDay(TODAY)?.visits).toHaveLength(4);
        expect(storedDay(TODAY)?.visits[1]?.url).toBe('https://imported.test/b?q=1#x');
    });

    it('charges unflushed exempt time and prunes imported days to the cap', async () => {
        const rule = makeRule({ patterns: ['example.com'] });
        const config = makeConfig([rule], {
            exemption: { allowanceSeconds: 900, delaySeconds: 0 },
        });
        const [tab] = await boot({
            config,
            tabs: [{ url: 'https://example.com/', active: true }],
        });
        await expectEngine().message({ type: 'exempt.start', tabId: tab?.id as number });
        advance(20);

        const days: Day[] = [];
        for (let offset = 50; offset >= 1; offset -= 1) days.push(makeDay(addDays(TODAY, -offset)));
        days.push(makeDay(TODAY));
        const json = backupToJson(buildBackup(config, days, clock));
        await expectEngine().message({ type: 'backup.import', json, includeDays: false });
        expect(storedToday()?.exemptSeconds).toBeCloseTo(20);

        const imported = await expectEngine().message({
            type: 'backup.import',
            json,
            includeDays: true,
        });
        expect(imported).toEqual({ ok: true, rules: 1, days: 51 });
        expect(storedHistory().length).toBeLessThanOrEqual(34);
        expect(storedHistory().length + 1).toBeLessThanOrEqual(35);
    });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backupToJson, buildBackup } from '../core/backup';
import type { Config, Day, RuleDay, Runtime } from '../core/model';
import { addDays } from '../core/periods';
import { dayKey, RUNTIME_KEY } from '../core/storage';
import { at, makeConfig, makeDay, makeRule, makeRuleDay, makeSettings } from '../test/factories';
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
    days?: Day[];
}

async function boot({ config, tabs = [], days = [] }: BootOptions): Promise<FakeTab[]> {
    const items: Record<string, unknown> = { config };
    for (const day of days) items[dayKey(day.date)] = day;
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

function storedDay(date = TODAY): Day | undefined {
    return browser.storageData.get(dayKey(date)) as Day | undefined;
}

function storedRuleDay(ruleId: string, date = TODAY): RuleDay | undefined {
    return storedDay(date)?.rules[ruleId];
}

function dayKeys(): string[] {
    return [...browser.storageData.keys()].filter((key) => key.startsWith('day:')).sort();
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
    it('tracks the focused tab on a rule and flushes when another tab is focused', async () => {
        const rule = makeRule({ patterns: ['example.com'] });
        const [tab] = await boot({
            config: makeConfig([rule], { resetTime: '00:00' }),
            tabs: [{ url: 'https://example.com/watch', active: true }],
        });

        expect(storedRuntime().tracking[rule.id]).toMatchObject({
            reason: 'focused',
            site: 'example.com',
        });
        expect(storedRuleDay(rule.id)?.sessions).toBe(1);

        advance(30);
        const other = await browser.tabs.create({ url: 'https://elsewhere.test/', windowId: 1 });
        await expectEngine().tabActivated({ tabId: other.id as number, windowId: 1 });

        const day = storedRuleDay(rule.id);
        expect(storedRuntime().tracking).toEqual({});
        expect(day?.seconds).toBeCloseTo(30);
        expect(day?.bySite['example.com']).toBeCloseTo(30);
        expect(day?.secondsByHour[9]).toBeCloseTo(30);
        expect(tab.id).toBeDefined();
    });

    it('keeps counting an audible tab while the focused tab is elsewhere, and while idle', async () => {
        const focusedRule = makeRule({ id: 'focused', patterns: ['focused.test'] });
        const audibleRule = makeRule({ id: 'audible', patterns: ['audible.test'] });
        await boot({
            config: makeConfig([focusedRule, audibleRule]),
            tabs: [
                { url: 'https://focused.test/', active: true },
                { url: 'https://audible.test/play', audible: true },
            ],
        });

        expect(Object.keys(storedRuntime().tracking).sort()).toEqual(['audible', 'focused']);

        advance(10);
        await expectEngine().idleChanged('idle');

        expect(Object.keys(storedRuntime().tracking)).toEqual(['audible']);
        expect(storedRuleDay('focused')?.seconds).toBeCloseTo(10);

        advance(10);
        await expectEngine().flushNow();
        expect(storedRuleDay('audible')?.seconds).toBeCloseTo(20);
    });

    it('shares one budget between the patterns of a rule', async () => {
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

        const day = storedRuleDay(rule.id);
        expect(day?.seconds).toBeCloseTo(80);
        expect(day?.bySite['a.test']).toBeCloseTo(40);
        expect(day?.bySite['b.test']).toBeCloseTo(40);
        expect(day?.sessions).toBe(1);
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
        expect(runtime.tracking).toEqual({});
        expect(runtime.grace[rule.id]?.date).toBe(TODAY);
        expect(browser.notificationList.map((n) => n.message)).toContain(
            "Example: time's up — blocking in 60 s",
        );
        expect(storedRuleDay(rule.id)?.seconds).toBeCloseTo(60);
        expect(browser.badgeColor).toBe('#dc2626');

        clock = runtime.grace[rule.id]?.endsAt as number;
        await expectEngine().alarm('tick');

        const day = storedRuleDay(rule.id);
        expect(day?.blocks).toBe(1);
        expect(day?.firstBlockedAt).toBe(clock);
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

        expect(storedRuntime().tracking).toEqual({});
        expect(storedRuleDay(rule.id)?.blocks).toBe(1);
        expect(browser.badgeText).toBe('');
    });

    it('redirects navigations to a blocked rule and lets a blocked broader rule win', async () => {
        const wildcard = makeRule({ id: 'wild', patterns: ['*.example.com'] });
        const path = makeRule({ id: 'path', patterns: ['allowed.test/path'] });
        const blockedDay = makeRuleDay(600, {
            limits: { dailySeconds: 600, weeklySeconds: null },
        });
        const [tab] = await boot({
            config: makeConfig([wildcard, path]),
            days: [makeDay(TODAY, { wild: blockedDay })],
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

    it('blocks when a schedule window starts and unblocks when it ends', async () => {
        const rule = makeRule({
            schedules: [{ id: 's', days: [1], start: '09:00', end: '10:00' }],
        });
        clock = at(2026, 1, 5, 8, 59);
        const [tab] = await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });
        expect(storedRuntime().tracking[rule.id]).toBeDefined();

        clock = at(2026, 1, 5, 9, 0);
        await expectEngine().alarm('tick');

        expect(storedRuntime().tracking).toEqual({});
        // Schedule blocks are not counted as budget blocks.
        expect(storedRuleDay(rule.id)?.blocks).toBe(0);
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
            schedules: [{ id: 's', days: [1], start: '09:00', end: '10:00' }],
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
        expect(storedRuntime().tracking[first.id]).toBeDefined();

        await expectEngine().message({ type: 'focus.start', minutes: 15 });
        let runtime = storedRuntime();
        expect(runtime.tracking).toEqual({});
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
        expect(storedRuntime().tracking[first.id]).toBeDefined();
    });
});

describe('exemption', () => {
    it('waits for the delay, stops counting toward the rule and charges the allowance', async () => {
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
        expect(storedRuntime().tracking[rule.id]).toBeDefined();

        const reply = await expectEngine().message({ type: 'exempt.start', tabId });
        expect(reply).toEqual({ ok: true });
        expect(storedRuntime().exemption?.startsAt).toBe(clock + 10_000);

        clock = MONDAY + 10_000;
        await expectEngine().reconcileNow();
        expect(storedRuntime().tracking[rule.id]).toBeDefined();

        clock = MONDAY + 15_000;
        await expectEngine().reconcileNow();
        expect(storedRuntime().tracking).toEqual({});
        expect(storedRuleDay(rule.id)?.seconds).toBeCloseTo(15);
        expect(storedRuntime().exemption?.countingSince).toBe(clock);

        advance(30);
        await expectEngine().flushNow();
        expect(storedDay()?.exemptSeconds).toBeCloseTo(30);
        expect(storedRuntime().exemption).not.toBeNull();

        await navigate(tabId, 'https://elsewhere.test/');
        expect(storedRuntime().exemption).toBeNull();
        expect(storedRuleDay(rule.id)?.seconds).toBeCloseTo(15);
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
        expect(storedDay()?.exemptSeconds).toBeCloseTo(20);
    });

    it('refuses to start when blocked, in grace, out of allowance or already exempt', async () => {
        const scheduled = makeRule({
            patterns: ['example.com'],
            schedules: [{ id: 's', days: [1], start: '09:00', end: '10:00' }],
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
                daily: [{ id: 'ten', enabled: true, kind: 'timeLeft', value: 600 }],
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
        expect(storedRuleDay(rule.id)?.notified).toEqual(['daily:ten']);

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
            days: oldDays,
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(30);
        await expectEngine().configChanged({
            ...config,
            rules: [{ ...rule, dailyLimitSeconds: 900 }],
        });
        advance(60);
        await expectEngine().flushNow();

        expect(storedDay('2026-01-05')?.rules[rule.id]?.seconds).toBeCloseTo(60);
        expect(storedDay('2026-01-05')?.rules[rule.id]?.limits.dailySeconds).toBe(600);
        expect(storedDay('2026-01-06')?.rules[rule.id]?.limits.dailySeconds).toBe(900);
        expect(storedDay('2026-01-06')?.rules[rule.id]?.sessions).toBe(1);
        expect(storedDay('2026-01-06')?.rules[rule.id]?.seconds).toBeCloseTo(30);
        expect(storedRuntime().tracking[rule.id]).toBeDefined();
        expect(dayKeys().length).toBeLessThanOrEqual(35);
        expect(dayKeys()).toContain(dayKey('2026-01-05'));
        expect(dayKeys()).toContain(dayKey('2026-01-06'));
    });

    it('splits time at the reset when the page restarts just after it', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        clock = at(2026, 1, 5, 23, 59) + 40_000;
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

        expect(storedDay('2026-01-05')?.rules[rule.id]?.seconds).toBeCloseTo(20);
        expect(storedDay('2026-01-06')?.rules[rule.id]?.seconds).toBeCloseTo(10);
    });

    it('keeps in-flight time when the background restarts', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        const [tab] = await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(30);
        await expectEngine().flushNow();
        expect(storedRuleDay(rule.id)?.seconds).toBeCloseTo(30);

        engine?.dispose();
        advance(20);
        engine = createEngine({ now: () => clock });
        await engine.startup();
        expect(storedRuntime().tracking[rule.id]).toBeDefined();

        const other = await browser.tabs.create({ url: 'https://elsewhere.test/', windowId: 1 });
        await engine.tabActivated({ tabId: other.id as number, windowId: 1 });

        expect(storedRuntime().tracking).toEqual({});
        expect(storedRuleDay(rule.id)?.seconds).toBeCloseTo(50);
        expect(storedRuleDay(rule.id)?.sessions).toBe(1);
        expect(tab.id).toBeDefined();
    });

    it('credits nothing past the last flush after a browser restart', async () => {
        const rule = makeRule({ dailyLimitSeconds: 3_600 });
        await boot({
            config: makeConfig([rule]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(30);
        await expectEngine().flushNow();
        expect(storedRuleDay(rule.id)?.seconds).toBeCloseTo(30);

        // Browser closed for two hours, then reopened with the tab restored.
        engine?.dispose();
        browser.restartBrowser();
        advance(2 * 3_600);
        engine = createEngine({ now: () => clock });
        await engine.startup();

        const tracking = storedRuntime().tracking[rule.id];
        expect(tracking?.startedAt).toBe(clock);
        expect(storedRuleDay(rule.id)?.seconds).toBeCloseTo(30);
        expect(storedRuleDay(rule.id)?.sessions).toBe(2);
        expect(storedRuleDay(rule.id)?.longestSessionSeconds).toBeCloseTo(30);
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

        expect(storedRuleDay(rule.id)?.seconds).toBeCloseTo(30);
        expect(storedRuntime().tracking[rule.id]?.startedAt).toBe(clock);
    });
});

describe('block counting', () => {
    it('does not count focus blocks or create day entries for them', async () => {
        const used = makeRule({ id: 'used', patterns: ['example.com'] });
        const untouched = makeRule({ id: 'untouched', patterns: ['other.test'] });
        await boot({
            config: makeConfig([used, untouched]),
            tabs: [{ url: 'https://example.com/', active: true }],
        });

        advance(10);
        await expectEngine().message({ type: 'focus.start', minutes: 30 });

        expect(storedRuleDay('used')?.blocks).toBe(0);
        expect(storedRuleDay('untouched')).toBeUndefined();
    });
});

describe('config changes and import', () => {
    it('stops tracking when a rule is disabled and ignores an invalid config', async () => {
        const rule = makeRule({ patterns: ['example.com'] });
        const config = makeConfig([rule]);
        await boot({ config, tabs: [{ url: 'https://example.com/', active: true }] });

        await expectEngine().configChanged({ rules: 'not a list' });
        expect(storedRuntime().tracking[rule.id]).toBeDefined();

        advance(10);
        await expectEngine().configChanged({
            ...config,
            rules: [{ ...rule, enabled: false }],
        });
        expect(storedRuntime().tracking).toEqual({});
        expect(storedRuleDay(rule.id)?.seconds).toBeCloseTo(10);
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
        expect(dayKeys()).toEqual([dayKey('2026-01-01'), dayKey('2026-01-02')]);

        const kept = await expectEngine().message({
            type: 'backup.import',
            json,
            includeDays: false,
        });
        expect(kept).toEqual({ ok: true, rules: 1, days: 2 });
        expect(dayKeys()).toEqual([dayKey('2026-01-01'), dayKey('2026-01-02')]);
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
        days.push(makeDay(TODAY, {}, 0));
        const json = backupToJson(buildBackup(config, days, clock));
        await expectEngine().message({ type: 'backup.import', json, includeDays: false });
        expect(storedDay()?.exemptSeconds).toBeCloseTo(20);

        await expectEngine().message({ type: 'backup.import', json, includeDays: true });
        expect(dayKeys().length).toBeLessThanOrEqual(35);
    });
});

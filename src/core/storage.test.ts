import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeConfig, makeDay, makeRule, makeRuleDay } from '../test/factories';
import { installFakeBrowser } from '../test/fake-browser';
import { DEFAULT_CONFIG } from './defaults';
import type { Runtime } from './model';
import {
    CONFIG_KEY,
    dayKey,
    emptyDay,
    emptyRuleDay,
    loadConfig,
    loadDays,
    loadRuntime,
    onStorageChange,
    RUNTIME_KEY,
    removeDays,
    saveConfig,
    saveDays,
    saveRuntime,
} from './storage';

const fake = installFakeBrowser();

beforeEach(() => {
    fake.reset();
});

describe('config', () => {
    it('returns a deep copy of the defaults when storage is empty', async () => {
        const config = await loadConfig();
        expect(config).toEqual(DEFAULT_CONFIG);

        config.rules.push(makeRule());
        expect((await loadConfig()).rules).toEqual([]);
    });

    it('round-trips a saved config', async () => {
        const config = makeConfig([makeRule({ name: 'Saved' })]);
        await saveConfig(config);
        expect(await loadConfig()).toEqual(config);
        expect(fake.storageData.get(CONFIG_KEY)).toEqual(config);
    });
});

describe('runtime', () => {
    it('returns an empty runtime when storage is empty', async () => {
        expect(await loadRuntime()).toEqual({
            tracking: {},
            exemption: null,
            grace: {},
            focus: null,
        });
    });

    it('round-trips a saved runtime', async () => {
        const runtime: Runtime = {
            tracking: {
                'rule-1': {
                    startedAt: 1_000,
                    sessionStartedAt: 1_000,
                    reason: 'audible',
                    site: 'example.com',
                },
            },
            exemption: {
                tabId: 3,
                url: 'https://example.com/',
                ruleId: 'rule-1',
                startsAt: 2_000,
                countingSince: null,
            },
            grace: { 'rule-2': { date: '2026-01-16', endsAt: 9_000 } },
            focus: { startedAt: 1_000, endsAt: 2_000 },
        };
        await saveRuntime(runtime);
        expect(await loadRuntime()).toEqual(runtime);
        expect(fake.storageData.get(RUNTIME_KEY)).toEqual(runtime);
    });
});

describe('days', () => {
    it('builds day storage keys', () => {
        expect(dayKey('2026-01-16')).toBe('day:2026-01-16');
    });

    it('saves and loads days sorted by date', async () => {
        const later = makeDay('2026-01-16', { 'rule-1': makeRuleDay(10) });
        const earlier = makeDay('2026-01-15', { 'rule-1': makeRuleDay(20) });

        await saveDays([later, earlier]);
        expect(await loadDays()).toEqual([earlier, later]);
    });

    it('loads only the requested dates', async () => {
        await saveDays([makeDay('2026-01-15'), makeDay('2026-01-16')]);

        const days = await loadDays(['2026-01-16', '2026-01-20']);
        expect(days.map((day) => day.date)).toEqual(['2026-01-16']);
    });

    it('removes days and ignores unrelated keys', async () => {
        await saveDays([makeDay('2026-01-15'), makeDay('2026-01-16')]);
        await fake.storage.local.set({ config: makeConfig([]) });

        await removeDays(['2026-01-15']);
        expect((await loadDays()).map((day) => day.date)).toEqual(['2026-01-16']);
        expect(await loadConfig()).toEqual(makeConfig([]));
    });

    it('creates empty days and snapshots limits', () => {
        expect(emptyDay('2026-01-16')).toEqual({
            date: '2026-01-16',
            rules: {},
            exemptSeconds: 0,
        });

        const rule = makeRule({ id: 'r', dailyLimitSeconds: 900, weeklyLimitSeconds: 5_000 });
        const ruleDay = emptyRuleDay(rule);
        expect(ruleDay.seconds).toBe(0);
        expect(ruleDay.limits).toEqual({ dailySeconds: 900, weeklySeconds: 5_000 });
        expect(ruleDay.secondsByHour).toHaveLength(24);
        expect(ruleDay.sessionsByHour).toHaveLength(24);
        expect(ruleDay.notified).toEqual([]);
    });
});

describe('onStorageChange', () => {
    it('reports config, runtime and day changes', async () => {
        const callback = vi.fn();
        const unsubscribe = onStorageChange(callback);

        const config = makeConfig([makeRule()]);
        await saveConfig(config);
        expect(callback).toHaveBeenLastCalledWith({ config });

        const runtime = await loadRuntime();
        await saveRuntime(runtime);
        expect(callback).toHaveBeenLastCalledWith({ runtime });

        const day = makeDay('2026-01-16');
        await saveDays([day]);
        expect(callback).toHaveBeenLastCalledWith({ days: [day] });

        unsubscribe();
    });

    it('ignores unrelated keys and other storage areas', async () => {
        const callback = vi.fn();
        const unsubscribe = onStorageChange(callback);

        await fake.storage.local.set({ somethingElse: 1 });
        expect(callback).not.toHaveBeenCalled();

        fake.storage.onChanged.emit({ [CONFIG_KEY]: { newValue: makeConfig([]) } }, 'sync');
        expect(callback).not.toHaveBeenCalled();

        unsubscribe();
    });

    it('stops after unsubscribing', async () => {
        const callback = vi.fn();
        const unsubscribe = onStorageChange(callback);
        unsubscribe();

        await saveConfig(makeConfig([]));
        expect(callback).not.toHaveBeenCalled();
    });

    it('reports each changed day separately in one event', async () => {
        const callback = vi.fn();
        const unsubscribe = onStorageChange(callback);

        const first = makeDay('2026-01-15');
        const second = makeDay('2026-01-16');
        await saveDays([first, second]);

        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledWith({ days: [first, second] });

        unsubscribe();
    });
});

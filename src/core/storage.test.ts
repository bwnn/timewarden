import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeConfig, makeDay, makeRule, makeRuleDay, makeRuntime } from '../test/factories';
import { installFakeBrowser } from '../test/fake-browser';
import { DEFAULT_CONFIG } from './defaults';
import {
    CONFIG_KEY,
    emptyDay,
    emptyRuleDay,
    HISTORY_KEY,
    loadConfig,
    loadHistory,
    loadRuntime,
    loadToday,
    onStorageChange,
    RUNTIME_KEY,
    saveConfig,
    saveHistory,
    saveRuntime,
    saveToday,
    TODAY_KEY,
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
            open: [],
            exemption: null,
            grace: [],
            focus: null,
        });
    });

    it('round-trips a saved runtime', async () => {
        const runtime = makeRuntime({
            open: [
                {
                    ruleId: 'rule-1',
                    site: 'example.com',
                    reason: 'audible',
                    start: 1_000,
                    lastSeen: 2_000,
                },
            ],
            exemption: {
                tabId: 3,
                url: 'https://example.com/',
                startsAt: 2_000,
                countingSince: null,
            },
            grace: [{ ruleId: 'rule-2', endsAt: 9_000 }],
            focus: { startedAt: 1_000, endsAt: 2_000 },
        });
        await saveRuntime(runtime);
        expect(await loadRuntime()).toEqual(runtime);
        expect(fake.storageData.get(RUNTIME_KEY)).toEqual(runtime);
    });
});

describe('days', () => {
    it('loads no today when storage is empty', async () => {
        expect(await loadToday()).toBeNull();
        expect(await loadHistory()).toEqual([]);
    });

    it('saves and loads today', async () => {
        const day = makeDay('2026-01-16', {
            rules: [makeRuleDay('rule-1', { visits: 2 })],
            sessions: [],
            exemptSeconds: 10,
        });
        await saveToday(day);
        expect(await loadToday()).toEqual(day);
        expect(fake.storageData.get(TODAY_KEY)).toEqual(day);
    });

    it('saves history sorted by date and loads it back', async () => {
        const later = makeDay('2026-01-16');
        const earlier = makeDay('2026-01-15');
        await saveHistory([later, earlier]);
        expect(fake.storageData.get(HISTORY_KEY)).toEqual([earlier, later]);
        expect(await loadHistory()).toEqual([earlier, later]);
    });

    it('keeps today and history as separate keys', async () => {
        await saveToday(makeDay('2026-01-16'));
        await saveHistory([makeDay('2026-01-15')]);
        expect(fake.storageData.has(TODAY_KEY)).toBe(true);
        expect(fake.storageData.has(HISTORY_KEY)).toBe(true);
    });

    it('creates empty days and snapshots limits', () => {
        expect(emptyDay('2026-01-16')).toEqual({
            date: '2026-01-16',
            rules: [],
            sessions: [],
            exemptSeconds: 0,
        });

        const rule = makeRule({ id: 'r', dailyLimitSeconds: 900, weeklyLimitSeconds: 5_000 });
        expect(emptyRuleDay(rule)).toEqual({
            ruleId: 'r',
            dailyLimitSeconds: 900,
            weeklyLimitSeconds: 5_000,
            visits: 0,
            blocks: 0,
            notified: [],
        });
    });
});

describe('onStorageChange', () => {
    it('reports config, runtime, today and history changes', async () => {
        const callback = vi.fn();
        const unsubscribe = onStorageChange(callback);

        const config = makeConfig([makeRule()]);
        await saveConfig(config);
        expect(callback).toHaveBeenLastCalledWith({ config });

        const runtime = await loadRuntime();
        await saveRuntime(runtime);
        expect(callback).toHaveBeenLastCalledWith({ runtime });

        const today = makeDay('2026-01-16');
        await saveToday(today);
        expect(callback).toHaveBeenLastCalledWith({ today });

        const history = [makeDay('2026-01-15')];
        await saveHistory(history);
        expect(callback).toHaveBeenLastCalledWith({ history });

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
});

import { beforeEach, describe, expect, it } from 'vitest';
import {
    loadConfig,
    loadDays,
    loadRuntime,
    saveConfig,
    saveDays,
    saveRuntime,
} from '$core/storage';
import { at, makeConfig, makeDay, makeRule, makeRuleDay, makeRuntime } from '../test/factories';
import { installFakeBrowser } from '../test/fake-browser';
import { applyChanges, evaluateData, mergeDays } from './store-data';

const TODAY = '2026-01-16';
const fake = installFakeBrowser();

beforeEach(() => {
    fake.reset();
});

describe('mergeDays', () => {
    it('keeps the list sorted and replaces a date that changed', () => {
        const oldDay = makeDay('2026-01-16', { 'rule-1': makeRuleDay(100) });
        const merged = mergeDays(
            [oldDay, makeDay('2026-01-14')],
            [makeDay('2026-01-15'), makeDay('2026-01-16', { 'rule-1': makeRuleDay(200) })],
        );

        expect(merged.map((day) => day.date)).toEqual(['2026-01-14', '2026-01-15', '2026-01-16']);
        expect(merged[2].rules['rule-1'].seconds).toBe(200);
    });

    it('leaves the current list alone when nothing changed', () => {
        const days = [makeDay('2026-01-16')];
        expect(mergeDays(days, [])).toEqual(days);
    });
});

describe('applyChanges', () => {
    it('replaces only the keys present in the change set', () => {
        const config = makeConfig([makeRule()]);
        const runtime = makeRuntime();
        const days = [makeDay('2026-01-16')];

        const next = applyChanges(
            { config, runtime, days },
            { runtime: { ...runtime, focus: { startedAt: 1, endsAt: 2 } } },
        );

        expect(next.config).toBe(config);
        expect(next.days).toBe(days);
        expect(next.runtime.focus).toEqual({ startedAt: 1, endsAt: 2 });
    });

    it('merges changed days instead of dropping the rest', () => {
        const days = [makeDay('2026-01-14'), makeDay(TODAY, { 'rule-1': makeRuleDay(10) })];
        const next = applyChanges(
            { config: makeConfig([]), runtime: makeRuntime(), days },
            { days: [makeDay(TODAY, { 'rule-1': makeRuleDay(90) })] },
        );

        expect(next.days).toHaveLength(2);
        expect(next.days[1].rules['rule-1'].seconds).toBe(90);
    });

    it('drops days whose keys were removed', async () => {
        const days = [makeDay('2026-01-14'), makeDay('2026-01-15'), makeDay(TODAY)];
        const next = applyChanges(
            { config: makeConfig([]), runtime: makeRuntime(), days },
            { removedDays: ['2026-01-14', '2026-01-15'] },
        );
        expect(next.days.map((day) => day.date)).toEqual([TODAY]);
    });

    it('reports removed day keys from storage events', async () => {
        await saveDays([makeDay('2026-01-14')]);
        const { onStorageChange } = await import('$core/storage');
        const seen: string[][] = [];
        const stop = onStorageChange((change) => {
            if (change.removedDays) seen.push(change.removedDays);
        });
        await browser.storage.local.remove('day:2026-01-14');
        stop();
        expect(seen).toEqual([['2026-01-14']]);
    });
});

describe('evaluateData', () => {
    it('evaluates storage data with in-flight tracking', () => {
        const now = at(2026, 1, 16, 10, 0);
        const rule = makeRule();
        const data = {
            config: makeConfig([rule]),
            days: [makeDay(TODAY, { 'rule-1': makeRuleDay(580) })],
            runtime: makeRuntime({
                tracking: {
                    'rule-1': {
                        startedAt: now - 30_000,
                        sessionStartedAt: now - 30_000,
                        reason: 'focused',
                        site: 'example.com',
                    },
                },
            }),
        };

        const evaluation = evaluateData(data, now);

        expect(evaluation.today).toBe(TODAY);
        expect(evaluation.rules['rule-1'].usedTodaySeconds).toBe(610);
        expect(evaluation.rules['rule-1'].block?.reason).toBe('limit');
    });

    it('evaluates the config, runtime and days the store loads from storage', async () => {
        const now = at(2026, 1, 16, 10, 0);
        const config = makeConfig([makeRule()]);
        const runtime = makeRuntime({
            focus: { startedAt: now - 60_000, endsAt: now + 60_000 },
        });
        await saveConfig(config);
        await saveRuntime(runtime);
        await saveDays([makeDay(TODAY, { 'rule-1': makeRuleDay(120) })]);

        const evaluation = evaluateData(
            {
                config: await loadConfig(),
                runtime: await loadRuntime(),
                days: await loadDays(),
            },
            now,
        );

        expect(evaluation.rules['rule-1'].usedTodaySeconds).toBe(120);
        expect(evaluation.rules['rule-1'].block?.reason).toBe('focus');
        expect(evaluation.focus).not.toBeNull();
    });
});

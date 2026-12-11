import { beforeEach, describe, expect, it } from 'vitest';
import {
    loadConfig,
    loadHistory,
    loadRuntime,
    loadToday,
    saveConfig,
    saveHistory,
    saveRuntime,
    saveToday,
} from '$core/storage';
import {
    at,
    makeConfig,
    makeDay,
    makeRule,
    makeRuleDay,
    makeRuntime,
    makeSession,
} from '../test/factories';
import { installFakeBrowser } from '../test/fake-browser';
import { applyChanges, dayList, evaluateData } from './store-data';

const TODAY = '2026-01-16';
const fake = installFakeBrowser();

beforeEach(() => {
    fake.reset();
});

describe('dayList', () => {
    it('merges history and today by date, oldest first', () => {
        const merged = dayList(makeDay(TODAY), [makeDay('2026-01-15'), makeDay('2026-01-14')]);

        expect(merged.map((day) => day.date)).toEqual(['2026-01-14', '2026-01-15', '2026-01-16']);
    });

    it('lets today replace a history day with the same date', () => {
        const today = makeDay(TODAY, { exemptSeconds: 60 });
        const merged = dayList(today, [makeDay(TODAY, { exemptSeconds: 1 })]);

        expect(merged).toHaveLength(1);
        expect(merged[0]?.exemptSeconds).toBe(60);
    });

    it('works without a today day', () => {
        expect(dayList(null, [makeDay('2026-01-15')])).toEqual([makeDay('2026-01-15')]);
    });
});

describe('applyChanges', () => {
    it('replaces only the keys present in the change set', () => {
        const config = makeConfig([makeRule()]);
        const runtime = makeRuntime();
        const today = makeDay(TODAY);
        const history = [makeDay('2026-01-15')];

        const next = applyChanges(
            { config, runtime, today, history },
            { runtime: { ...runtime, focus: { startedAt: 1, endsAt: 2 } } },
        );

        expect(next.config).toBe(config);
        expect(next.today).toBe(today);
        expect(next.history).toBe(history);
        expect(next.runtime.focus).toEqual({ startedAt: 1, endsAt: 2 });
    });

    it('applies today and history changes independently', () => {
        const next = applyChanges(
            { config: makeConfig([]), runtime: makeRuntime(), today: null, history: [] },
            { today: makeDay(TODAY), history: [makeDay('2026-01-15')] },
        );

        expect(next.today?.date).toBe(TODAY);
        expect(next.history.map((day) => day.date)).toEqual(['2026-01-15']);
    });

    it('reports the new history array from a storage event', async () => {
        await saveHistory([makeDay('2026-01-14')]);
        const { onStorageChange } = await import('$core/storage');
        const seen: string[][] = [];
        const stop = onStorageChange((change) => {
            if (change.history) seen.push(change.history.map((day) => day.date));
        });
        await saveHistory([makeDay('2026-01-14'), makeDay('2026-01-15')]);
        stop();
        expect(seen).toEqual([['2026-01-14', '2026-01-15']]);
    });
});

describe('evaluateData', () => {
    it('evaluates sessions with in-flight tracking', () => {
        const now = at(2026, 1, 16, 10, 0);
        const start = at(2026, 1, 16, 9, 0);
        const data = {
            config: makeConfig([makeRule()]),
            today: makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [makeSession('rule-1', start, start + 580_000)],
            }),
            history: [],
            runtime: makeRuntime({
                open: [
                    {
                        ruleId: 'rule-1',
                        site: 'example.com',
                        reason: 'focused',
                        start: now - 30_000,
                        lastSeen: now,
                    },
                ],
            }),
        };

        const evaluation = evaluateData(data, now);

        expect(evaluation.today).toBe(TODAY);
        expect(evaluation.rules['rule-1']?.usedTodaySeconds).toBe(610);
        expect(evaluation.rules['rule-1']?.block?.reason).toBe('dailyLimit');
    });

    it('evaluates the config, runtime and days the store loads from storage', async () => {
        const now = at(2026, 1, 16, 10, 0);
        const config = makeConfig([makeRule()]);
        const runtime = makeRuntime({
            focus: { startedAt: now - 60_000, endsAt: now + 60_000 },
        });
        const start = at(2026, 1, 16, 9, 0);
        await saveConfig(config);
        await saveRuntime(runtime);
        await saveToday(
            makeDay(TODAY, {
                rules: [makeRuleDay('rule-1')],
                sessions: [makeSession('rule-1', start, start + 120_000)],
            }),
        );
        await saveHistory([makeDay('2026-01-15')]);

        const today = await loadToday();
        const evaluation = evaluateData(
            {
                config: await loadConfig(),
                runtime: await loadRuntime(),
                today,
                history: await loadHistory(),
            },
            now,
        );

        expect(evaluation.rules['rule-1']?.usedTodaySeconds).toBe(120);
        expect(evaluation.rules['rule-1']?.block?.reason).toBe('focus');
        expect(evaluation.focus).not.toBeNull();
    });
});

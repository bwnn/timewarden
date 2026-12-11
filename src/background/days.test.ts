import { beforeEach, describe, expect, it } from 'vitest';
import { addDays } from '../core/periods';
import { HISTORY_KEY, loadToday, saveHistory, saveToday, TODAY_KEY } from '../core/storage';
import { at, makeDay, makeRule, makeSession, makeVisit } from '../test/factories';
import { installFakeBrowser } from '../test/fake-browser';
import { DayStore } from './days';

const fake = installFakeBrowser();

beforeEach(() => {
    fake.reset();
});

function store(): DayStore {
    const rule = makeRule();
    return new DayStore((ruleId) => (ruleId === rule.id ? rule : undefined));
}

describe('DayStore', () => {
    it('creates an empty today when storage is empty', async () => {
        const days = store();
        await days.load('2026-01-05');

        expect(days.todayDay()).toEqual(makeDay('2026-01-05'));
        expect(days.days()).toEqual([makeDay('2026-01-05')]);
    });

    it('keeps an earlier stored today for the engine to roll over', async () => {
        await saveToday(makeDay('2026-01-04'));
        await saveHistory([makeDay('2026-01-03')]);

        const days = store();
        expect(await days.load('2026-01-05')).toBe('2026-01-04');
        days.rollover('2026-01-05');

        expect(days.days().map((day) => day.date)).toEqual([
            '2026-01-03',
            '2026-01-04',
            '2026-01-05',
        ]);
    });

    it('rolls a stored today from a later date straight to the given date', async () => {
        await saveToday(makeDay('2026-01-06'));

        const days = store();
        expect(await days.load('2026-01-05')).toBe('2026-01-05');
        expect(days.todayDay().date).toBe('2026-01-05');
    });

    it('splits a recorded stretch at the reset boundary', async () => {
        const days = store();
        await days.load('2026-01-05');

        days.record(
            makeSession('rule-1', at(2026, 1, 5, 3, 59, 30), at(2026, 1, 5, 4, 0, 30)),
            '04:00',
        );

        const history = days.days();
        const oldDay = history.find((day) => day.date === '2026-01-04');
        const today = days.todayDay();
        expect(oldDay?.sessions).toEqual([
            makeSession('rule-1', at(2026, 1, 5, 3, 59, 30), at(2026, 1, 5, 4, 0)),
        ]);
        expect(today.sessions).toEqual([
            makeSession('rule-1', at(2026, 1, 5, 4, 0), at(2026, 1, 5, 4, 0, 30)),
        ]);
        expect(today.rules).toEqual([
            {
                ruleId: 'rule-1',
                dailyLimitSeconds: 600,
                weeklyLimitSeconds: null,
                notified: [],
            },
        ]);
    });

    it('drops stretches older than the kept range', async () => {
        const days = store();
        await days.load('2026-01-05');

        days.record(makeSession('rule-1', at(2025, 1, 1), at(2025, 1, 2)), '00:00');

        expect(days.days()).toEqual([makeDay('2026-01-05')]);
    });

    it('rolls over and keeps the newest 34 finished days', async () => {
        const days = store();
        const oldHistory = [];
        for (let offset = 40; offset >= 1; offset -= 1) {
            oldHistory.push(makeDay(addDays('2026-01-05', -offset)));
        }
        days.replace(makeDay('2026-01-05'), oldHistory);

        days.rollover('2026-01-06');

        const history = days.days().slice(0, -1);
        expect(history).toHaveLength(34);
        expect(history.at(-1)?.date).toBe('2026-01-05');
        expect(days.todayDay().date).toBe('2026-01-06');
    });

    it('persists only the changed keys', async () => {
        const days = store();
        await days.load('2026-01-05');

        const rule = makeRule();
        days.addVisit(makeVisit({ url: 'https://example.com/watch?x=1#top' }), [rule]);
        await days.persist();

        expect(fake.storageData.has(TODAY_KEY)).toBe(true);
        expect(fake.storageData.has(HISTORY_KEY)).toBe(false);
        expect((await loadToday())?.visits[0]?.url).toBe('https://example.com/watch?x=1#top');
        expect((await loadToday())?.rules[0]?.ruleId).toBe(rule.id);
    });
});

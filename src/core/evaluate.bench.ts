import { test } from 'vitest';
import { makeSettings } from '../test/factories';
import type { EvalInput } from './evaluate';
import { evaluate } from './evaluate';
import type { Config, Day, Rule, Runtime } from './model';
import { addDays } from './periods';

const RULE_COUNT = 1_000;
const PATTERNS_PER_RULE = 3;
const DAY_COUNT = 30;
const TRACKED_COUNT = 20;
const NOW = new Date(2026, 0, 16, 10, 0).getTime();
const TODAY = '2026-01-16';

function buildRules(): Rule[] {
    return Array.from({ length: RULE_COUNT }, (_, index) => {
        const host = `site${index}.com`;
        return {
            id: `rule-${index}`,
            name: `Rule ${index}`,
            patterns: [host, `*.${host}`, `${host}/watch`],
            enabled: true,
            dailyLimitSeconds: 3_600,
            weeklyLimitSeconds: index % 2 === 0 ? 25_200 : null,
            blockedHours: [],
            notifications: {},
        };
    });
}

function buildDays(rules: readonly Rule[]): Day[] {
    const dates: string[] = [];
    for (let offset = DAY_COUNT - 1; offset >= 0; offset -= 1) {
        dates.push(addDays(TODAY, -offset));
    }

    return dates.map((date, dateIndex) => {
        const ruleDays: Day['rules'] = [];
        const sessions: Day['sessions'] = [];
        for (const [ruleIndex, rule] of rules.entries()) {
            const seconds = (ruleIndex * 7 + dateIndex * 13) % 1_800;
            ruleDays.push({
                ruleId: rule.id,
                dailyLimitSeconds: rule.dailyLimitSeconds,
                weeklyLimitSeconds: rule.weeklyLimitSeconds,
                visits: dateIndex % 4,
                blocks: 0,
                notified: [],
            });
            sessions.push({
                ruleId: rule.id,
                site: rule.patterns[0] as string,
                start: NOW - seconds * 1_000 - 60_000,
                end: NOW - 60_000,
            });
        }
        return { date, rules: ruleDays, sessions, exemptSeconds: 0 };
    });
}

function buildInput(): EvalInput {
    const rules = buildRules();
    const open: Runtime['open'] = [];
    for (const rule of rules.slice(0, TRACKED_COUNT)) {
        open.push({
            ruleId: rule.id,
            site: rule.patterns[0] as string,
            reason: 'focused',
            start: NOW - 120_000,
            lastSeen: NOW - 30_000,
        });
    }

    const config: Config = { rules, settings: makeSettings() };
    const runtime: Runtime = { open, exemption: null, grace: [], focus: null };
    return { config, days: buildDays(rules), runtime, now: NOW };
}

test(`evaluate: ${RULE_COUNT} rules x ${PATTERNS_PER_RULE} patterns, ${DAY_COUNT} days, ${TRACKED_COUNT} tracked`, async ({
    bench,
}) => {
    const input = buildInput();
    await bench('evaluate()', () => {
        evaluate(input);
    }).run();
});

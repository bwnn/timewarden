/**
 * Shared factories for core tests. Test-only code.
 */

import { DEFAULT_SETTINGS } from '../core/defaults';
import type { Config, Day, Rule, RuleDay, Runtime, Settings, Threshold } from '../core/model';

/** Local wall-clock timestamp; months are 1-based. */
export function at(year: number, month: number, day: number, hours = 0, minutes = 0): number {
    return new Date(year, month - 1, day, hours, minutes).getTime();
}

export function makeThreshold(overrides: Partial<Threshold> = {}): Threshold {
    return { id: 'threshold-1', enabled: true, kind: 'timeLeft', value: 600, ...overrides };
}

export function makeRule(overrides: Partial<Rule> = {}): Rule {
    return {
        id: 'rule-1',
        name: 'Example',
        patterns: ['example.com'],
        enabled: true,
        dailyLimitSeconds: 600,
        weeklyLimitSeconds: null,
        schedules: [],
        notifications: {},
        createdAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    };
}

export function makeRuleDay(seconds = 0, overrides: Partial<RuleDay> = {}): RuleDay {
    return {
        seconds,
        bySite: {},
        visits: 0,
        limits: { dailySeconds: 600, weeklySeconds: null },
        notified: [],
        blocks: 0,
        firstBlockedAt: null,
        sessions: 0,
        longestSessionSeconds: 0,
        secondsByHour: new Array<number>(24).fill(0),
        sessionsByHour: new Array<number>(24).fill(0),
        ...overrides,
    };
}

export function makeDay(date: string, rules: Record<string, RuleDay> = {}, exemptSeconds = 0): Day {
    return { date, rules, exemptSeconds };
}

export function makeSettings(overrides: Partial<Settings> = {}): Settings {
    const base = structuredClone(DEFAULT_SETTINGS);
    return {
        ...base,
        ...overrides,
        exemption: { ...base.exemption, ...overrides.exemption },
        notifications: { ...base.notifications, ...overrides.notifications },
    };
}

export function makeConfig(rules: Rule[], overrides: Partial<Settings> = {}): Config {
    return { rules, settings: makeSettings(overrides) };
}

export function makeRuntime(overrides: Partial<Runtime> = {}): Runtime {
    return { tracking: {}, exemption: null, grace: {}, focus: null, ...overrides };
}

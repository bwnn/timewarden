/**
 * Shared factories for core tests. Test-only code.
 */

import { DEFAULT_SETTINGS } from '../core/defaults';
import type {
    Config,
    Day,
    Rule,
    RuleDay,
    Runtime,
    Session,
    Settings,
    Threshold,
    Visit,
} from '../core/model';

/** Local wall-clock timestamp; months are 1-based. */
export function at(
    year: number,
    month: number,
    day: number,
    hours = 0,
    minutes = 0,
    seconds = 0,
): number {
    return new Date(year, month - 1, day, hours, minutes, seconds).getTime();
}

export function makeThreshold(overrides: Partial<Threshold> = {}): Threshold {
    return { enabled: true, kind: 'timeLeft', value: 600, ...overrides };
}

export function makeRule(overrides: Partial<Rule> = {}): Rule {
    return {
        id: 'rule-1',
        name: 'Example',
        patterns: ['example.com'],
        enabled: true,
        dailyLimitSeconds: 600,
        weeklyLimitSeconds: null,
        blockedHours: [],
        notifications: {},
        ...overrides,
    };
}

export function makeRuleDay(ruleId = 'rule-1', overrides: Partial<RuleDay> = {}): RuleDay {
    return {
        ruleId,
        dailyLimitSeconds: 600,
        weeklyLimitSeconds: null,
        notified: [],
        ...overrides,
    };
}

export function makeVisit(overrides: Partial<Visit> = {}): Visit {
    return {
        at: 0,
        url: 'https://example.com/',
        ruleIds: ['rule-1'],
        ...overrides,
    };
}

export function makeSession(
    ruleId: string,
    start: number,
    end: number,
    site = 'example.com',
): Session {
    return { ruleId, site, start, end };
}

export interface MakeDayOptions {
    rules?: RuleDay[];
    sessions?: Session[];
    visits?: Visit[];
    exemptSeconds?: number;
}

export function makeDay(date: string, options: MakeDayOptions = {}): Day {
    return {
        date,
        exemptSeconds: options.exemptSeconds ?? 0,
        rules: options.rules ?? [],
        sessions: options.sessions ?? [],
        visits: options.visits ?? [],
    };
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
    return { open: [], exemption: null, grace: [], focus: null, ...overrides };
}

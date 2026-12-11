/**
 * Typed access to `browser.storage.local`.
 *
 * One writer per key: the UI writes `config`, the background writes `runtime`
 * and `day:*` (the background also writes config during a backup import, after
 * it has stopped tracking). `day:` keys hold at most 35 entries.
 */

import { DEFAULT_CONFIG } from './defaults';
import type { Config, Day, Rule, RuleDay, Runtime } from './model';

export const CONFIG_KEY = 'config';
export const RUNTIME_KEY = 'runtime';
export const DAY_PREFIX = 'day:';

export function dayKey(date: string): string {
    return `${DAY_PREFIX}${date}`;
}

function emptyRuntime(): Runtime {
    return { tracking: {}, exemption: null, grace: {}, focus: null };
}

export async function loadConfig(): Promise<Config> {
    const items = await browser.storage.local.get(CONFIG_KEY);
    const stored = items[CONFIG_KEY];
    if (stored === undefined) return structuredClone(DEFAULT_CONFIG);
    return stored as Config;
}

export async function saveConfig(config: Config): Promise<void> {
    await browser.storage.local.set({ [CONFIG_KEY]: config });
}

export async function loadRuntime(): Promise<Runtime> {
    const items = await browser.storage.local.get(RUNTIME_KEY);
    const stored = items[RUNTIME_KEY];
    if (stored === undefined) return emptyRuntime();
    return stored as Runtime;
}

export async function saveRuntime(runtime: Runtime): Promise<void> {
    await browser.storage.local.set({ [RUNTIME_KEY]: runtime });
}

function isDayEntry(key: string): boolean {
    return key.startsWith(DAY_PREFIX);
}

function asDays(items: Record<string, unknown>): Day[] {
    return Object.entries(items)
        .filter(([key]) => isDayEntry(key))
        .map(([, value]) => value as Day)
        .sort((a, b) => a.date.localeCompare(b.date));
}

/** All day entries (sorted by date) or only the requested dates. */
export async function loadDays(dates?: string[]): Promise<Day[]> {
    const keys = dates ? dates.map(dayKey) : null;
    const items = await browser.storage.local.get(keys);
    return asDays(items);
}

export async function saveDays(days: Day[]): Promise<void> {
    const items: Record<string, unknown> = {};
    for (const day of days) items[dayKey(day.date)] = day;
    await browser.storage.local.set(items);
}

export async function removeDays(dates: string[]): Promise<void> {
    if (dates.length === 0) return;
    await browser.storage.local.remove(dates.map(dayKey));
}

export interface StorageChangeSet {
    config?: Config;
    runtime?: Runtime;
    days?: Day[];
    /** Dates whose day key was removed (an import that replaces history). */
    removedDays?: string[];
}

/** Subscribe to local changes; returns an unsubscribe function. */
export function onStorageChange(callback: (change: StorageChangeSet) => void): () => void {
    const listener = (
        changes: Record<string, browser.storage.StorageChange>,
        areaName: string,
    ): void => {
        if (areaName !== 'local') return;

        const update: StorageChangeSet = {};
        const config = changes[CONFIG_KEY];
        if (config?.newValue !== undefined) update.config = config.newValue as Config;

        const runtime = changes[RUNTIME_KEY];
        if (runtime?.newValue !== undefined) update.runtime = runtime.newValue as Runtime;

        const days: Day[] = [];
        const removedDays: string[] = [];
        for (const [key, change] of Object.entries(changes)) {
            if (!isDayEntry(key)) continue;
            if (change.newValue === undefined) {
                removedDays.push(key.slice(DAY_PREFIX.length));
            } else {
                days.push(change.newValue as Day);
            }
        }
        if (days.length > 0) update.days = days;
        if (removedDays.length > 0) update.removedDays = removedDays;

        if (Object.keys(update).length === 0) return;
        callback(update);
    };

    browser.storage.onChanged.addListener(listener);
    return () => browser.storage.onChanged.removeListener(listener);
}

export function emptyDay(date: string): Day {
    return { date, rules: {}, exemptSeconds: 0 };
}

/** A rule's empty counters, with today's limits snapshotted from the rule. */
export function emptyRuleDay(rule: Rule): RuleDay {
    return {
        seconds: 0,
        bySite: {},
        visits: 0,
        limits: {
            dailySeconds: rule.dailyLimitSeconds,
            weeklySeconds: rule.weeklyLimitSeconds,
        },
        notified: [],
        blocks: 0,
        firstBlockedAt: null,
        sessions: 0,
        longestSessionSeconds: 0,
        secondsByHour: new Array<number>(24).fill(0),
        sessionsByHour: new Array<number>(24).fill(0),
    };
}

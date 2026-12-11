/**
 * Typed access to `browser.storage.local`.
 *
 * One writer per key: the UI writes `config`, the background writes `runtime`,
 * `today` and `history` (the background also writes config during a backup
 * import, after it has stopped tracking).
 *
 * Two day keys instead of one: `today` changes on every visit and session end,
 * while `history` only changes at rollover or import. One big key would rewrite
 * the whole history and broadcast old+new copies on every visit.
 */

import { DEFAULT_CONFIG } from './defaults';
import type { Config, Day, Rule, RuleDay, Runtime } from './model';

export const CONFIG_KEY = 'config';
export const RUNTIME_KEY = 'runtime';
export const TODAY_KEY = 'today';
export const HISTORY_KEY = 'history';

function emptyRuntime(): Runtime {
    return { open: [], exemption: null, grace: [], focus: null };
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

export async function loadToday(): Promise<Day | null> {
    const items = await browser.storage.local.get(TODAY_KEY);
    const stored = items[TODAY_KEY];
    return stored === undefined ? null : (stored as Day);
}

export async function saveToday(day: Day): Promise<void> {
    await browser.storage.local.set({ [TODAY_KEY]: day });
}

/** Finished days, oldest first. */
export async function loadHistory(): Promise<Day[]> {
    const items = await browser.storage.local.get(HISTORY_KEY);
    const stored = items[HISTORY_KEY];
    if (!Array.isArray(stored)) return [];
    return [...(stored as Day[])].sort((a, b) => a.date.localeCompare(b.date));
}

export async function saveHistory(days: readonly Day[]): Promise<void> {
    const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
    await browser.storage.local.set({ [HISTORY_KEY]: sorted });
}

export interface StorageChangeSet {
    config?: Config;
    runtime?: Runtime;
    today?: Day;
    history?: Day[];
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

        const today = changes[TODAY_KEY];
        if (today?.newValue !== undefined) update.today = today.newValue as Day;

        const history = changes[HISTORY_KEY];
        if (history?.newValue !== undefined) update.history = history.newValue as Day[];

        if (Object.keys(update).length === 0) return;
        callback(update);
    };

    browser.storage.onChanged.addListener(listener);
    return () => browser.storage.onChanged.removeListener(listener);
}

export function emptyDay(date: string): Day {
    return { date, exemptSeconds: 0, rules: [], sessions: [] };
}

/** A rule's empty counters, with today's limits snapshotted from the rule. */
export function emptyRuleDay(rule: Rule): RuleDay {
    return {
        ruleId: rule.id,
        dailyLimitSeconds: rule.dailyLimitSeconds,
        weeklyLimitSeconds: rule.weeklyLimitSeconds,
        visits: 0,
        blocks: 0,
        notified: [],
    };
}

/**
 * Storage Manager — all CRUD operations for browser.storage.local.
 *
 * Manages:
 * - Domain configurations (add, update, remove, list)
 * - Daily usage data (get/create/update with 30-day rolling cap)
 * - Global settings
 * - Lazy usage entry creation (only when a tracked domain is visited)
 * - Period limit/reset time snapshots (immutable once created)
 */

import { DEFAULT_STORAGE, MAX_USAGE_DAYS } from '$lib/constants';
import { CURRENT_SCHEMA_VERSION, migrateData } from '$lib/migrations';
import type {
    DailyUsage,
    DomainConfig,
    DomainUsage,
    FocusState,
    GlobalSettings,
    PersistedGraceState,
    PersistedPauseState,
    RuntimeState,
    SiteGroup,
    StorageSchema,
} from '$lib/types';
import {
    getCurrentPeriodDate,
    getDayOfWeekForDate,
    getEffectiveLimit,
    getEffectiveResetTime,
} from '$lib/utils';
import { normalizeFocusState } from './runtime-state';

// ============================================================
// Core Storage Access
// ============================================================

/**
 * Load the full storage schema, merging with defaults for missing keys.
 * Handles corrupt or missing storage gracefully by falling back to defaults.
 */
export async function loadStorage(): Promise<StorageSchema> {
    try {
        const result = await browser.storage.local.get([
            'domains',
            'usage',
            'settings',
            'groups',
            'runtimeState',
        ]);

        // Validate and sanitize each field — fall back to defaults if corrupt
        const domains = Array.isArray(result.domains)
            ? (result.domains as StorageSchema['domains'])
            : [...DEFAULT_STORAGE.domains];

        const usage = Array.isArray(result.usage)
            ? (result.usage as StorageSchema['usage'])
            : [...DEFAULT_STORAGE.usage];

        const groups = Array.isArray(result.groups)
            ? (result.groups as StorageSchema['groups'])
            : [...DEFAULT_STORAGE.groups];

        const settings =
            result.settings &&
            typeof result.settings === 'object' &&
            !Array.isArray(result.settings)
                ? { ...DEFAULT_STORAGE.settings, ...(result.settings as Partial<GlobalSettings>) }
                : { ...DEFAULT_STORAGE.settings };

        const runtimeState =
            result.runtimeState &&
            typeof result.runtimeState === 'object' &&
            !Array.isArray(result.runtimeState)
                ? (result.runtimeState as RuntimeState)
                : undefined;

        return { domains, usage, settings, groups, runtimeState };
    } catch (err) {
        console.error('[TimeWarden] Storage load failed, using defaults:', err);
        return {
            domains: [...DEFAULT_STORAGE.domains],
            usage: [...DEFAULT_STORAGE.usage],
            settings: { ...DEFAULT_STORAGE.settings },
            groups: [...DEFAULT_STORAGE.groups],
        };
    }
}

/**
 * Save partial storage data. Logs errors but does not throw to prevent
 * cascading failures in the tracking engine.
 */
export async function saveStorage(data: Partial<StorageSchema>): Promise<void> {
    try {
        await browser.storage.local.set(data);
    } catch (err) {
        console.error('[TimeWarden] Storage save failed:', err);
        throw err; // Re-throw so callers can handle if needed
    }
}

// ============================================================
// Serialized Storage Mutations (mutex)
// ============================================================

/**
 * Module-level promise-chain mutex.
 *
 * `browser.storage.local` has no transactions, and the usage array /
 * runtimeState object are read-modify-written as a whole. Callers are not all
 * funneled through the timer engine's reevaluation queue, so concurrent
 * mutations would otherwise clobber each other. Every read-modify-write of
 * `usage` and `runtimeState` must run through this chain; plain reads do not.
 *
 * Never call another mutex-taking function from inside `fn` — that would
 * deadlock.
 */
let storageMutex: Promise<void> = Promise.resolve();

function withStorageMutex<T>(fn: () => Promise<T>): Promise<T> {
    // Run even if the previous mutation failed, then release the chain.
    const result = storageMutex.then(fn, fn);
    storageMutex = result.then(
        () => undefined,
        () => undefined,
    );
    return result;
}

// ============================================================
// Schema Versioning
// ============================================================

/** Top-level storage.local key holding the schema version. */
export const SCHEMA_VERSION_KEY = 'schemaVersion';

/** Keys that make up the persisted data covered by the schema version. */
const MIGRATION_KEYS = [
    'domains',
    'usage',
    'settings',
    'groups',
    'runtimeState',
    SCHEMA_VERSION_KEY,
];

/**
 * Bring persisted data up to `CURRENT_SCHEMA_VERSION`.
 *
 * Must run inside the mutex before anything else reads storage during
 * initialization. Data written before versioning has no `schemaVersion` key
 * and is treated as version 1 — today's shape. Writes back only when a
 * migration ran or the key was missing, so ordinary startups do no writes.
 */
export function runStorageMigrations(): Promise<void> {
    return withStorageMutex(async () => {
        const raw = await browser.storage.local.get(MIGRATION_KEYS);
        const keyMissing = !(SCHEMA_VERSION_KEY in raw);
        const storedVersion =
            typeof raw[SCHEMA_VERSION_KEY] === 'number' ? (raw[SCHEMA_VERSION_KEY] as number) : 1;

        const migrated = migrateData(raw, storedVersion);

        // Nothing to persist when the stored data was already current.
        if (!keyMissing && migrated.version === storedVersion) return;

        if (
            typeof migrated.data !== 'object' ||
            migrated.data === null ||
            Array.isArray(migrated.data)
        ) {
            throw new Error('Storage migration produced data that is not an object.');
        }

        await browser.storage.local.set({
            ...(migrated.data as Record<string, unknown>),
            [SCHEMA_VERSION_KEY]: migrated.version,
        });

        if (migrated.version !== storedVersion) {
            console.log(
                `[TimeWarden] Migrated storage from schema version ${storedVersion} to ${migrated.version}`,
            );
        } else {
            console.log(`[TimeWarden] Initialized schema version ${CURRENT_SCHEMA_VERSION}`);
        }
    });
}

/**
 * Replace domains, settings, usage and groups in a single storage write.
 * Runs inside the mutex so no tracking update can interleave.
 */
export function replaceStorageData(data: {
    domains: DomainConfig[];
    settings: GlobalSettings;
    usage: DailyUsage[];
    groups: SiteGroup[];
}): Promise<void> {
    return withStorageMutex(() =>
        saveStorage({
            domains: data.domains,
            settings: data.settings,
            usage: data.usage,
            groups: data.groups,
        }),
    );
}

/**
 * Drop all persisted pause and grace bookkeeping in one write while keeping an
 * active focus session. In-memory and alarm clearing is owned by
 * timer-engine / block-manager.
 *
 * Used by backup import: a fresh backup must not be able to cancel focus mode
 * early. Pauses and grace periods are rebuilt from scratch instead.
 */
export function clearPersistedRuntimeStateExceptFocus(): Promise<void> {
    return withStorageMutex(async () => {
        const runtime = await getRuntimeState();
        const focus = normalizeFocusState(runtime.focus);
        await saveStorage({ runtimeState: focus ? { focus } : {} });
    });
}

// ============================================================
// Runtime State (survives event-page restarts)
// ============================================================

/**
 * Read the persisted runtime state. Plain read — no mutex needed.
 * Returns an empty object when the key is missing or corrupt.
 */
export async function getRuntimeState(): Promise<RuntimeState> {
    try {
        const result = await browser.storage.local.get(['runtimeState']);
        const raw = result.runtimeState;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
        return raw as RuntimeState;
    } catch (err) {
        console.error('[TimeWarden] Runtime state load failed:', err);
        return {};
    }
}

/**
 * Persist (or clear, when `state` is null) a domain's pause bookkeeping.
 */
export function setPersistedPauseState(
    domain: string,
    state: PersistedPauseState | null,
): Promise<void> {
    return withStorageMutex(async () => {
        const runtime = await getRuntimeState();
        const pauses = { ...(runtime.pauses ?? {}) };
        if (state) {
            pauses[domain] = state;
        } else {
            delete pauses[domain];
        }
        await saveStorage({ runtimeState: { ...runtime, pauses } });
    });
}

/**
 * Persist (or clear, when `grace` is null) a domain's grace-period state.
 */
export function setPersistedGraceEnd(
    domain: string,
    grace: PersistedGraceState | null,
): Promise<void> {
    return withStorageMutex(async () => {
        const runtime = await getRuntimeState();
        const entries = { ...(runtime.grace ?? {}) };
        if (grace) {
            entries[domain] = grace;
        } else {
            delete entries[domain];
        }
        await saveStorage({ runtimeState: { ...runtime, grace: entries } });
    });
}

/**
 * Persist (or clear, when `focus` is null) the global focus session, leaving
 * pause and grace bookkeeping untouched.
 */
export function setPersistedFocusState(focus: FocusState | null): Promise<void> {
    return withStorageMutex(async () => {
        const runtime = await getRuntimeState();
        const next: RuntimeState = { ...runtime };
        if (focus) {
            next.focus = focus;
        } else {
            delete next.focus;
        }
        await saveStorage({ runtimeState: next });
    });
}

// ============================================================
// Domain Configuration CRUD
// ============================================================

/**
 * Get all configured domains.
 */
export async function getDomainConfigs(): Promise<DomainConfig[]> {
    const storage = await loadStorage();
    return storage.domains;
}

/**
 * Get a single domain config by hostname.
 */
export async function getDomainConfig(domain: string): Promise<DomainConfig | null> {
    const domains = await getDomainConfigs();
    return domains.find((d) => d.domain === domain) ?? null;
}

/**
 * Get all tracked domain hostnames (enabled only).
 */
export async function getTrackedDomains(): Promise<string[]> {
    const domains = await getDomainConfigs();
    return domains.filter((d) => d.enabled).map((d) => d.domain);
}

/**
 * Save or update a domain configuration.
 * If the domain already exists, it will be replaced.
 * If it's new, it will be appended.
 */
export async function saveDomainConfig(config: DomainConfig): Promise<void> {
    const storage = await loadStorage();
    const index = storage.domains.findIndex((d) => d.domain === config.domain);

    if (index >= 0) {
        storage.domains[index] = config;
    } else {
        storage.domains.push(config);
    }

    await saveStorage({ domains: storage.domains });
}

/**
 * Remove a domain configuration entirely.
 */
export async function removeDomainConfig(domain: string): Promise<void> {
    const storage = await loadStorage();
    storage.domains = storage.domains.filter((d) => d.domain !== domain);
    await saveStorage({ domains: storage.domains });
}

// ============================================================
// Site Group CRUD
// ============================================================

/** Get all configured site groups. */
export async function getGroups(): Promise<SiteGroup[]> {
    const storage = await loadStorage();
    return storage.groups;
}

/** Get a single site group by id. */
export async function getGroup(id: string): Promise<SiteGroup | null> {
    const groups = await getGroups();
    return groups.find((group) => group.id === id) ?? null;
}

/** Save or replace a site group by id. */
export async function saveGroup(group: SiteGroup): Promise<void> {
    const storage = await loadStorage();
    const index = storage.groups.findIndex((g) => g.id === group.id);

    if (index >= 0) {
        storage.groups[index] = group;
    } else {
        storage.groups.push(group);
    }

    await saveStorage({ groups: storage.groups });
}

/** Remove a site group by id. */
export async function removeGroup(id: string): Promise<void> {
    const storage = await loadStorage();
    storage.groups = storage.groups.filter((group) => group.id !== id);
    await saveStorage({ groups: storage.groups });
}

/**
 * Drop a removed rule from every group's member list, so a deleted site can
 * never keep contributing to — or blocking through — a stale group.
 */
export async function removeDomainFromGroups(domain: string): Promise<void> {
    const storage = await loadStorage();
    let changed = false;

    const groups = storage.groups.map((group) => {
        if (!group.members.includes(domain)) return group;
        changed = true;
        return { ...group, members: group.members.filter((member) => member !== domain) };
    });

    if (changed) await saveStorage({ groups });
}

// ============================================================
// Usage Data
// ============================================================

/**
 * Get usage for a specific date.
 */
export async function getDailyUsage(date: string): Promise<DailyUsage | null> {
    const storage = await loadStorage();
    return storage.usage.find((u) => u.date === date) ?? null;
}

/**
 * Get domain usage within a specific daily period.
 */
export async function getDomainUsage(domain: string, date: string): Promise<DomainUsage | null> {
    const daily = await getDailyUsage(date);
    if (!daily) return null;
    return daily.domains.find((d) => d.domain === domain) ?? null;
}

/**
 * Get or create the DomainUsage entry for a domain in its current period.
 * This is the main entry point for the tracking engine.
 *
 * On first visit of a period, snapshots the effective limit and reset time
 * as immutable values for this period.
 */
export function getOrCreateDomainUsage(
    config: DomainConfig,
    globalSettings: GlobalSettings,
): Promise<{ usage: DomainUsage; date: string; isNew: boolean }> {
    return withStorageMutex(() => getOrCreateDomainUsageImpl(config, globalSettings));
}

/** Actual get-or-create logic. Must run while holding the storage mutex. */
async function getOrCreateDomainUsageImpl(
    config: DomainConfig,
    globalSettings: GlobalSettings,
): Promise<{ usage: DomainUsage; date: string; isNew: boolean }> {
    const date = getCurrentPeriodDate(config, globalSettings.resetTime);
    const storage = await loadStorage();

    // Find or create daily usage entry
    let daily = storage.usage.find((u) => u.date === date);
    let dailyIsNew = false;

    if (!daily) {
        daily = { date, domains: [] };
        storage.usage.push(daily);
        dailyIsNew = true;

        // Enforce 30-day rolling cap
        while (storage.usage.length > MAX_USAGE_DAYS) {
            storage.usage.shift(); // Remove oldest
        }

        // Sort by date
        storage.usage.sort((a, b) => a.date.localeCompare(b.date));
    }

    // Find or create domain usage within the daily entry
    let domainUsage = daily.domains.find((d) => d.domain === config.domain);
    let isNew = false;

    if (!domainUsage) {
        // Snapshot the effective limit and reset time for this period.
        // The weekday must come from the PERIOD date, not "today": before a
        // custom reset time the period date is yesterday, and per-day
        // overrides apply to that day.
        const day = getDayOfWeekForDate(date);
        const effectiveLimit = getEffectiveLimit(config, day);
        const effectiveResetTime = getEffectiveResetTime(config, day, globalSettings.resetTime);

        domainUsage = {
            domain: config.domain,
            timeSpentSeconds: 0,
            visitCount: 0,
            sessions: [],
            pausedSeconds: 0,
            pauseCount: 0,
            limitSeconds: effectiveLimit,
            resetTime: effectiveResetTime,
            notifications: {},
            blocked: false,
            blockedAt: null,
        };

        daily.domains.push(domainUsage);
        isNew = true;
    }

    if (dailyIsNew || isNew) {
        await saveStorage({ usage: storage.usage });
    }

    return { usage: domainUsage, date, isNew };
}

/**
 * Update a domain's usage data within its current period.
 * The updater function receives the current usage and returns the modified version.
 */
export function updateDomainUsage(
    domain: string,
    date: string,
    updater: (usage: DomainUsage) => DomainUsage,
): Promise<void> {
    return withStorageMutex(() => updateDomainUsageImpl(domain, date, updater));
}

/** Actual update logic. Must run while holding the storage mutex. */
async function updateDomainUsageImpl(
    domain: string,
    date: string,
    updater: (usage: DomainUsage) => DomainUsage,
): Promise<void> {
    const storage = await loadStorage();
    const daily = storage.usage.find((u) => u.date === date);
    if (!daily) return;

    const index = daily.domains.findIndex((d) => d.domain === domain);
    if (index < 0) return;

    daily.domains[index] = updater(daily.domains[index]);
    await saveStorage({ usage: storage.usage });
}

/**
 * Get usage data for a date range (for dashboard).
 */
export async function getUsageRange(days: number): Promise<DailyUsage[]> {
    const storage = await loadStorage();
    // usage is sorted by date, newest last — return the last N entries
    return storage.usage.slice(-days);
}

// ============================================================
// Global Settings
// ============================================================

/**
 * Get global settings.
 */
export async function getGlobalSettings(): Promise<GlobalSettings> {
    const storage = await loadStorage();
    return storage.settings;
}

/**
 * Save global settings (full replace).
 */
export async function saveGlobalSettings(settings: GlobalSettings): Promise<void> {
    await saveStorage({ settings });
}

// ============================================================
// Utility: Check if domain is currently in a blocked state
// ============================================================

/**
 * Check blocked state for a domain in its current period.
 */
export async function isDomainBlocked(
    config: DomainConfig,
    globalSettings: GlobalSettings,
): Promise<boolean> {
    const date = getCurrentPeriodDate(config, globalSettings.resetTime);
    const usage = await getDomainUsage(config.domain, date);
    return usage?.blocked ?? false;
}

/**
 * Get all domains that are currently blocked.
 */
export async function getBlockedDomains(): Promise<string[]> {
    const storage = await loadStorage();
    const blocked: string[] = [];

    for (const config of storage.domains) {
        if (!config.enabled) continue;
        const date = getCurrentPeriodDate(config, storage.settings.resetTime);
        const daily = storage.usage.find((u) => u.date === date);
        const domainUsage = daily?.domains.find((d) => d.domain === config.domain);
        if (domainUsage?.blocked) {
            blocked.push(config.domain);
        }
    }

    return blocked;
}

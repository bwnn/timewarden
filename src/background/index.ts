/**
 * TimeWarden — Background Service Worker Entry Point
 *
 * Orchestrates all background modules:
 * - Tab Tracker: tab lifecycle events, shared in-memory state
 * - Timer Engine: time tracking state machine, session recording
 * - Reset Manager: per-domain reset scheduling
 * - Storage Manager: all persistent data CRUD
 * - Notification Manager: browser notification dispatch
 * - Block Manager: grace period, tab redirection, navigation interception
 * - Message handling for UI communication
 *
 * This module wires the modules together, registers lifecycle
 * handlers, and dispatches alarms.
 */

import { domainForAlarm, isFocusEndAlarm, isScheduleAlarm } from '$lib/alarm-names';
import { type BackupFile, buildBackup, mergeImportedUsage, parseBackup } from '$lib/backup';
import { ALARM_PREFIX } from '$lib/constants';
import { validateGroup } from '$lib/groups';
import type {
    BlockedStatusResponse,
    BlockReason,
    DomainConfig,
    FocusStateResponse,
    GlobalSettings,
    Message,
} from '$lib/types';

/** Alarm name for periodic badge text refresh */
const BADGE_REFRESH_ALARM = 'badge-refresh';

/**
 * storage.session key guarding visit recovery. Firefox unloads idle event
 * pages and reloads them on the next event, so initialization runs many times
 * per browser session. Counting every open tab as a visit each time would
 * inflate visit counts; this flag makes it happen once per browser session
 * (storage.session is cleared on browser restart).
 */
const VISITS_RECOVERED_KEY = 'visitsRecoveredThisSession';

import { getCurrentPeriodDate } from '$lib/utils';
import {
    clearAllGracePeriods,
    enforceExistingBlocks,
    getRuleBlockState,
    handleGraceEndAlarm,
    handleNavigationCheck,
    isGraceEndAlarm,
    restoreGraceState,
} from './block-manager';
import { endFocus, getFocusStateResponse, restoreFocusState, startFocus } from './focus-manager';
import { initNotificationClickHandler } from './notification-manager';
import {
    checkMissedResets,
    handleResetAlarm,
    scheduleAllResets,
    scheduleNextReset,
} from './reset-manager';
import {
    handleScheduleAlarm,
    rescheduleAllScheduleAlarms,
    rescheduleScheduleAlarm,
} from './schedule-manager';
import {
    clearPersistedRuntimeStateExceptFocus,
    getDomainConfig,
    getDomainConfigs,
    getDomainUsage,
    getGlobalSettings,
    getGroups,
    loadStorage,
    removeDomainConfig,
    removeDomainFromGroups,
    removeGroup,
    replaceStorageData,
    runStorageMigrations,
    saveDomainConfig,
    saveGlobalSettings,
    saveGroup,
} from './storage-manager';
import {
    activeTracking,
    initTabTracker,
    recoverTabState,
    refreshTrackedDomains,
} from './tab-tracker';
import {
    clearAllPauses,
    flushActiveTracking,
    flushActiveTrackingImpl,
    getAllDomainStatus,
    getStatusForDomain,
    handleLimitAlarm,
    handleNotificationAlarm,
    handlePauseEndAlarm,
    handleVisit,
    isPauseEndAlarm,
    persistAllTracking,
    rescheduleTrackingAlarms,
    restorePauseState,
    runSerialized,
    scheduleReevaluation,
    stopAllTracking,
    togglePause as togglePauseImpl,
    updateBadge,
} from './timer-engine';

// ============================================================
// Initialization
// ============================================================

/**
 * Memoized in-flight (or completed) initialization. Module load, onStartup
 * and onInstalled can fire close together; all callers must await the SAME
 * run so event listeners are registered exactly once.
 */
let initPromise: Promise<void> | null = null;

/** Event listeners are registered once per event-page lifetime. */
let listenersRegistered = false;

/**
 * Full initialization sequence.
 * Called on install, startup, and event-page restart.
 */
function initialize(): Promise<void> {
    if (!initPromise) {
        initPromise = runInitialization().catch((err) => {
            console.error('[TimeWarden] Initialization failed:', err);
            // Release the memo so a later event can retry, and schedule one.
            initPromise = null;
            setTimeout(() => {
                initialize();
            }, 5000);
        });
    }
    return initPromise;
}

async function runInitialization(): Promise<void> {
    // Upgrade persisted data before ANY other storage read in this module.
    await runStorageMigrations();

    const storage = await loadStorage();
    console.log('[TimeWarden] Background initializing', {
        domains: storage.domains.length,
        usageDays: storage.usage.length,
    });

    // 1. Register listeners exactly once (also guards against double
    //    registration if initialization is ever re-entered)
    if (!listenersRegistered) {
        initTabTracker({
            onStateChange: () => scheduleReevaluation(),
            onVisit: (domain) => {
                // Enqueued into the serialized reevaluation queue —
                // no .catch needed since the queue handles errors internally
                handleVisit(domain);
            },
        });

        // 2. Initialize notification click handling
        initNotificationClickHandler();

        // 3. Register navigation interception for blocked domains
        browser.tabs.onUpdated.addListener(handleNavigationCheck);

        listenersRegistered = true;
    }

    // 4. Restore pause, grace and focus state persisted before the previous
    //    event-page unload. MUST happen before recovering tabs/reevaluating:
    //    an expired pause is charged, an expired grace blocks immediately,
    //    an expired focus is cleared, and a still-active pause/grace/focus
    //    keeps the affected domains out of tracking.
    await restorePauseState();
    await restoreGraceState();
    await restoreFocusState();

    // 5. Refresh the tracked domains cache
    await refreshTrackedDomains();

    // 6. Recover tab state from all open tabs. Visits are counted only once
    //    per browser session: event-page unloads re-run this initialization,
    //    and counting every open tab again would inflate visit counts.
    await recoverTabState(await shouldCountRecoveredVisits());

    // 7. Check for missed resets (browser may have been closed during a reset)
    await checkMissedResets();

    // 8. Schedule reset alarms for all domains
    await scheduleAllResets();

    // 9. Schedule blocked-hours boundary alarms for all domains
    await rescheduleAllScheduleAlarms();

    // 10. Enforce existing blocks (redirect open tabs of blocked or scheduled domains)
    await enforceExistingBlocks();

    // 11. Schedule periodic badge refresh / tracking flush (every 30 seconds)
    browser.alarms.create(BADGE_REFRESH_ALARM, { periodInMinutes: 0.5 });

    // 12. Reevaluate all domains to start tracking if applicable
    scheduleReevaluation();

    // 13. Initial badge update
    updateBadge().catch((err) => console.error('[TimeWarden] Initial badge update error:', err));

    console.log('[TimeWarden] Background initialized');
}

/**
 * Whether this initialization should count open tabs as visits.
 *
 * Returns true at most once per browser session. Anything unexpected
 * (missing/unavailable storage.session) means "don't count" — an inflated
 * visit count is worse than a missed one.
 */
async function shouldCountRecoveredVisits(): Promise<boolean> {
    try {
        const stored = await browser.storage.session.get(VISITS_RECOVERED_KEY);
        if (stored[VISITS_RECOVERED_KEY]) return false;
        await browser.storage.session.set({ [VISITS_RECOVERED_KEY]: true });
        return true;
    } catch (err) {
        console.warn('[TimeWarden] Session storage unavailable, not counting visits:', err);
        return false;
    }
}

/**
 * Rebuild the threshold alarms of every currently-tracked domain.
 * Called after settings/domain configs that notification rules come from change.
 */
async function rescheduleTrackedDomainAlarms(): Promise<void> {
    for (const [domain, tracking] of activeTracking) {
        if (tracking.startedAt == null) continue;
        await rescheduleTrackingAlarms(domain);
    }
}

// ============================================================
// Backup Import
// ============================================================

/**
 * Apply a backup that the caller has already parsed and validated.
 * Never trusts the UI: the JSON is re-parsed before this runs.
 *
 * Must run inside the timer engine's serialized queue (via `runSerialized`),
 * so no tracking transition can interleave with the replacement.
 */
async function applyImportedBackup(
    backup: BackupFile,
    includeUsage: boolean,
): Promise<{ success: true; domainCount: number; usageDays: number }> {
    // 1. Flush in-flight time, then stop every session so no tracking write
    //    can land after the replacement below.
    await flushActiveTrackingImpl();
    await stopAllTracking();

    // 2. Drop every pause and grace period: memory, alarms and persisted
    //    runtime state. An active focus session survives the import — a
    //    backup must never be a way out of focus mode.
    await clearAllPauses();
    await clearAllGracePeriods();
    await clearPersistedRuntimeStateExceptFocus();

    // 3. Replace domains, settings and usage in ONE mutex-protected write.
    //    Imported history never overwrites a domain's current period.
    const current = await loadStorage();
    const currentPeriodDates = computeCurrentPeriodDates(current.domains, current.settings);
    const usage = includeUsage
        ? mergeImportedUsage(current.usage, backup.data.usage, currentPeriodDates)
        : current.usage;

    await replaceStorageData({
        domains: backup.data.domains,
        settings: backup.data.settings,
        usage,
        groups: backup.data.groups,
    });

    // 4. Rebuild runtime state from the new configuration.
    await clearOrphanedAlarms(backup.data.domains);
    await refreshTrackedDomains();
    await recoverTabState(false);
    await scheduleAllResets();
    await rescheduleAllScheduleAlarms();
    await enforceExistingBlocks();
    scheduleReevaluation();
    await updateBadge().catch((err) => {
        console.error('[TimeWarden] Badge update after import error:', err);
    });

    console.log(
        `[TimeWarden] Imported backup: ${backup.data.domains.length} domains, ` +
            `${usage.length} usage days (history ${includeUsage ? 'merged' : 'kept'})`,
    );

    return {
        success: true,
        domainCount: backup.data.domains.length,
        usageDays: usage.length,
    };
}

/** Map the period date of every currently-configured domain. */
function computeCurrentPeriodDates(
    domains: DomainConfig[],
    settings: GlobalSettings,
): Record<string, string> {
    const dates: Record<string, string> = {};
    for (const config of domains) {
        dates[config.domain] = getCurrentPeriodDate(config, settings.resetTime);
    }
    return dates;
}

/**
 * Clear reset and threshold alarms for domains that no longer exist (or are
 * disabled) after an import. Alarms of surviving domains are left alone.
 */
async function clearOrphanedAlarms(domains: DomainConfig[]): Promise<void> {
    const enabled = new Set(domains.filter((d) => d.enabled).map((d) => d.domain));
    const alarms = await browser.alarms.getAll();

    await Promise.all(
        alarms
            .filter((alarm) => {
                const domain = domainForAlarm(alarm.name);
                return domain !== null && !enabled.has(domain);
            })
            .map((alarm) => browser.alarms.clear(alarm.name)),
    );
}

// ============================================================
// Message Handler
// ============================================================

browser.runtime.onMessage.addListener(
    (rawMessage: unknown, _sender: browser.runtime.MessageSender): Promise<unknown> | undefined => {
        const message = rawMessage as Message;

        // Wrap each handler in error handling to prevent unhandled rejections
        // from propagating to the sender as opaque errors.
        function safeHandler(handler: () => Promise<unknown>): Promise<unknown> {
            return handler().catch((err) => {
                console.error(`[TimeWarden] Message handler error (${message.type}):`, err);
                return { error: 'Internal error', type: message.type };
            });
        }

        switch (message.type) {
            case 'GET_SETTINGS':
                return safeHandler(() => getGlobalSettings());

            case 'GET_DOMAIN_CONFIGS':
                return safeHandler(() => getDomainConfigs());

            case 'SAVE_GLOBAL_SETTINGS':
                return safeHandler(async () => {
                    await saveGlobalSettings(message.settings);
                    // Notification rules changed — rebuild threshold alarms for
                    // domains that are already being tracked.
                    await rescheduleTrackedDomainAlarms();
                    // Reset times may have changed — reschedule resets and refresh cache
                    await refreshTrackedDomains();
                    await scheduleAllResets();
                    scheduleReevaluation();
                    return { success: true };
                });

            case 'SAVE_DOMAIN_CONFIG':
                return safeHandler(async () => {
                    await saveDomainConfig(message.config);
                    // Notification rules may have changed for tracked domains —
                    // rebuild their alarms from current usage before the
                    // tracking map is cleared by the tab re-scan below.
                    await rescheduleTrackedDomainAlarms();
                    // Domain config changed — refresh cache, scan existing tabs, and reschedule
                    await refreshTrackedDomains();
                    // Re-scan open tabs so that existing tabs matching the new/updated domain
                    // are registered in activeTracking (without this, a tab already open to
                    // the domain would not be tracked until the user navigates away and back)
                    await recoverTabState();
                    await scheduleNextReset(message.config.domain);
                    // Blocked hours may have changed — rebuild the boundary alarm
                    // (this also clears it when the site is disabled or has none).
                    await rescheduleScheduleAlarm(message.config.domain);
                    scheduleReevaluation();
                    return { success: true };
                });

            case 'REMOVE_DOMAIN':
                return safeHandler(async () => {
                    await removeDomainConfig(message.domain);
                    // A removed rule must also leave its group, or it would keep
                    // counting toward a budget nobody can spend.
                    await removeDomainFromGroups(message.domain);
                    // Domain removed — refresh cache, re-scan tabs, clear its alarms
                    await refreshTrackedDomains();
                    await recoverTabState();
                    await browser.alarms.clear(`${ALARM_PREFIX.RESET}${message.domain}`);
                    await rescheduleScheduleAlarm(message.domain);
                    scheduleReevaluation();
                    return { success: true };
                });

            case 'SAVE_GROUP':
                return safeHandler(async () => {
                    const [domains, groups] = await Promise.all([getDomainConfigs(), getGroups()]);
                    const result = validateGroup(message.group, {
                        knownRules: new Set(domains.map((domain) => domain.domain)),
                        otherGroups: groups.filter((group) => group.id !== message.group.id),
                        isNew: !groups.some((group) => group.id === message.group.id),
                    });
                    if (!result.ok) {
                        return { error: result.error, type: 'SAVE_GROUP' };
                    }

                    await saveGroup(result.group);
                    // Group membership changes which budgets apply to tracked
                    // rules, so refresh caches, rebuild every tracked alarm,
                    // block any tab that is already over budget, and reevaluate.
                    await refreshTrackedDomains();
                    await rescheduleTrackedDomainAlarms();
                    await enforceExistingBlocks();
                    scheduleReevaluation();
                    return { success: true };
                });

            case 'REMOVE_GROUP':
                return safeHandler(async () => {
                    await removeGroup(message.id);
                    await refreshTrackedDomains();
                    await rescheduleTrackedDomainAlarms();
                    scheduleReevaluation();
                    return { success: true };
                });

            case 'GET_STATUS':
                return safeHandler(() => getStatusForDomain(message.domain));

            case 'GET_ALL_STATUS':
                return safeHandler(() => getAllDomainStatus());

            case 'TOGGLE_PAUSE':
                return safeHandler(async () => {
                    // Restored pause state must exist before toggling, or a
                    // paused domain could get a second pause record.
                    await initialize();
                    // Serialized so two quick toggles cannot both start a pause.
                    return runSerialized(() => togglePauseImpl(message.domain));
                });

            case 'GET_DASHBOARD_DATA':
                return safeHandler(async () => {
                    const storage = await loadStorage();

                    // Augment today's usage data with live elapsed from active tracking
                    // sessions. Without this, timeSpentSeconds only reflects completed
                    // sessions and the dashboard would show stale remaining time.
                    const now = Date.now();
                    for (const [domain, tracking] of activeTracking) {
                        if (!tracking.startedAt) continue;
                        const liveElapsed = (now - tracking.startedAt) / 1000;
                        if (liveElapsed <= 0) continue;

                        // Find the domain's config to determine the period date
                        const config = storage.domains.find((d) => d.domain === domain);
                        if (!config) continue;
                        const date = getCurrentPeriodDate(config, storage.settings.resetTime);

                        // Find the matching daily/domain usage entry and add live elapsed
                        const daily = storage.usage.find((u) => u.date === date);
                        const domainUsage = daily?.domains.find((d) => d.domain === domain);
                        if (domainUsage) {
                            domainUsage.timeSpentSeconds += liveElapsed;
                        }
                    }

                    return {
                        usage: storage.usage,
                        domains: storage.domains,
                        settings: storage.settings,
                        groups: storage.groups,
                    };
                });

            case 'GET_BLOCKED_STATUS':
                return safeHandler(() => getBlockedStatusForDomain(message.domain));

            case 'EXPORT_DATA':
                return safeHandler(async () => {
                    const storage = await loadStorage();
                    return buildBackup(storage, browser.runtime.getManifest().version);
                });

            case 'IMPORT_DATA':
                return safeHandler(async () => {
                    await initialize();

                    // Re-parse and re-validate: never trust the UI's copy.
                    const parsed = parseBackup(message.backupJson);
                    if (!parsed.ok) {
                        return { error: parsed.error, type: 'IMPORT_DATA' };
                    }

                    return runSerialized(() =>
                        applyImportedBackup(parsed.backup, message.includeUsage),
                    );
                });

            case 'START_FOCUS':
                return safeHandler(async () => {
                    // Restored state must exist before extending; the focus
                    // manager clamps the requested duration itself.
                    await initialize();
                    const focus = await runSerialized(() => startFocus(message.minutes));
                    const response: FocusStateResponse = {
                        active: true,
                        endsAt: new Date(focus.endsAt).toISOString(),
                    };
                    return response;
                });

            case 'END_FOCUS':
                return safeHandler(async () => {
                    await initialize();
                    await runSerialized(() => endFocus());
                    return { success: true };
                });

            case 'GET_FOCUS_STATE':
                return safeHandler(async () => {
                    await initialize();
                    return getFocusStateResponse();
                });

            default:
                console.warn('[TimeWarden] Unknown message type:', message);
                return undefined;
        }
    },
);

// ============================================================
// Blocked Status Query (for blocked.html)
// ============================================================

async function getBlockedStatusForDomain(domain: string): Promise<BlockedStatusResponse> {
    const config = await getDomainConfig(domain);
    if (!config) {
        return {
            domain,
            timeSpentSeconds: 0,
            limitSeconds: 0,
            visitCount: 0,
            sessionCount: 0,
            longestSessionSeconds: 0,
            resetTime: '00:00',
            blockedAt: null,
            blockReason: null,
            blockedUntil: null,
            groupName: null,
        };
    }

    const settings = await getGlobalSettings();
    const now = new Date();
    const date = getCurrentPeriodDate(config, settings.resetTime, now);
    const [usage, groups, state] = await Promise.all([
        getDomainUsage(domain, date),
        getGroups(),
        getRuleBlockState(domain, now),
    ]);
    const groupName = groups.find((group) => group.members.includes(domain))?.name ?? null;

    const blockReason: BlockReason | null = state?.reason ?? null;
    const blockedUntil: string | null = state?.until ?? null;

    if (!usage) {
        return {
            domain,
            timeSpentSeconds: 0,
            limitSeconds: config.dailyLimitSeconds,
            visitCount: 0,
            sessionCount: 0,
            longestSessionSeconds: 0,
            resetTime: settings.resetTime,
            blockedAt: null,
            blockReason,
            blockedUntil,
            groupName,
        };
    }

    // Compute longest session
    let longestSessionSeconds = 0;
    for (const session of usage.sessions) {
        if (session.durationSeconds > longestSessionSeconds) {
            longestSessionSeconds = session.durationSeconds;
        }
    }

    return {
        domain,
        timeSpentSeconds: usage.timeSpentSeconds,
        limitSeconds: usage.limitSeconds,
        visitCount: usage.visitCount,
        sessionCount: usage.sessions.length,
        longestSessionSeconds: Math.floor(longestSessionSeconds),
        resetTime: usage.resetTime,
        blockedAt: usage.blockedAt,
        blockReason,
        blockedUntil,
        groupName,
    };
}

// ============================================================
// Alarm Dispatcher
// ============================================================

browser.alarms.onAlarm.addListener(async (alarm) => {
    // Wait for the (memoized) initialization so restored pause/grace state is
    // in place before an alarm handler inspects or mutates it. Without this,
    // a pause-end alarm firing during startup could double-charge the pause.
    await initialize();

    const { name } = alarm;

    if (name === BADGE_REFRESH_ALARM) {
        // Flush active tracking data to storage so timeSpentSeconds stays current,
        // then update the badge text
        flushActiveTracking()
            .then(() => updateBadge())
            .catch((err) => console.error('[TimeWarden] Badge/flush alarm error:', err));
    } else if (name.startsWith(ALARM_PREFIX.RESET)) {
        const domain = name.slice(ALARM_PREFIX.RESET.length);
        runSerialized(() => handleResetAlarm(domain, () => scheduleReevaluation()))
            // Blocked-hours alarms are independent of the reset, but a period
            // change is a safe point to re-align them.
            .then(() => rescheduleScheduleAlarm(domain))
            .catch((err) => console.error('[TimeWarden] Reset alarm error:', err));
    } else if (isScheduleAlarm(name)) {
        runSerialized(() => handleScheduleAlarm(name)).catch((err) =>
            console.error('[TimeWarden] Schedule alarm error:', err),
        );
    } else if (isPauseEndAlarm(name)) {
        runSerialized(() => handlePauseEndAlarm(name)).catch((err) =>
            console.error('[TimeWarden] Pause end alarm error:', err),
        );
    } else if (isGraceEndAlarm(name)) {
        runSerialized(() => handleGraceEndAlarm(name)).catch((err) =>
            console.error('[TimeWarden] Grace end alarm error:', err),
        );
    } else if (isFocusEndAlarm(name)) {
        runSerialized(() => endFocus()).catch((err) =>
            console.error('[TimeWarden] Focus end alarm error:', err),
        );
    } else if (name.startsWith(ALARM_PREFIX.NOTIFY_RULE)) {
        handleNotificationAlarm(name).catch((err) =>
            console.error('[TimeWarden] Notification alarm error:', err),
        );
    } else if (name.startsWith(ALARM_PREFIX.LIMIT_REACHED)) {
        // handleLimitAlarm enqueues into the serialized queue (errors caught internally)
        handleLimitAlarm(name);
    } else {
        console.warn('[TimeWarden] Unknown alarm:', name);
    }
});

// ============================================================
// Lifecycle Events
// ============================================================

browser.runtime.onInstalled.addListener(async () => {
    console.log('[TimeWarden] Extension installed/updated');
    await initialize();
});

browser.runtime.onStartup.addListener(async () => {
    console.log('[TimeWarden] Browser started');
    await initialize();
});

/**
 * Safety net: persist all tracking data when the service worker
 * is about to be suspended (Chrome MV3) or event page unloaded (Firefox).
 */
browser.runtime.onSuspend.addListener(() => {
    console.log('[TimeWarden] Service worker suspending — persisting tracking data');
    persistAllTracking().catch((err) =>
        console.error('[TimeWarden] Persist on suspend error:', err),
    );
});

// Initialize immediately (in case the service worker was restarted
// without triggering onInstalled or onStartup)
initialize();

/**
 * Timer Engine — the core time tracking state machine.
 *
 * Responsibilities:
 * - `reevaluateAllDomains()` — central state machine called on every relevant event
 * - `shouldTrackDomain()` — determines if a domain should be actively tracked
 * - Start/stop timestamp-based tracking with session recording
 * - Alarm scheduling for notification thresholds and limit enforcement
 * - Real-time status computation for message handlers
 * - Visit count management
 * - Persistence on tracking stop + onSuspend safety net
 *
 * Reads shared state from tab-tracker.ts. Does NOT register any event listeners
 * directly — index.ts wires the callbacks.
 */

import { notifyRuleAlarmName, parseNotifyRuleAlarmName } from '$lib/alarm-names';
import { type BudgetResult, buildPeriodDatesByRule, computeBudget } from '$lib/budget';
import { ALARM_PREFIX, ALARM_RULE_SEPARATOR } from '$lib/constants';
import { focusBadgeText, isFocusActive } from '$lib/focus';
import { canStartPause } from '$lib/pause';
import { isInBlockWindow } from '$lib/schedule';
import type {
    BlockReason,
    DomainConfig,
    DomainUsage,
    NotificationRule,
    PauseToggleResponse,
    PersistedPauseState,
    StatusResponse,
    StorageSchema,
} from '$lib/types';
import {
    formatBadgeText,
    getCurrentPeriodDate,
    getDayOfWeekForDate,
    getEffectiveLimit,
} from '$lib/utils';
import {
    consumeImmediateGroupBlock,
    getGraceRemainingSeconds,
    getRuleBlockState,
    isBudgetBlockReason,
    isDomainInGracePeriod,
    redirectExhaustedGroupMembers,
    startGracePeriod,
} from './block-manager';
import { getActiveFocus } from './focus-state';
import { notifyCustomRule } from './notification-manager';
import { chargeablePauseSeconds, resolveRestoredPause } from './runtime-state';
import {
    getDomainConfig,
    getDomainConfigs,
    getDomainUsage,
    getGlobalSettings,
    getGroups,
    getOrCreateDomainUsage,
    getRuntimeState,
    loadStorage,
    setPersistedPauseState,
    updateDomainUsage,
} from './storage-manager';
import {
    activeTabId,
    activeTracking,
    cleanupStaleEntries,
    focusedWindowId,
    getInFlightSecondsByRule,
    isSystemIdle,
    tabDomainMap,
} from './tab-tracker';

// ============================================================
// Pause State (mirrored to storage.local `runtimeState.pauses`)
// ============================================================

/** Alarm prefix for pause-end alarms */
const PAUSE_ALARM_PREFIX = 'pause-end-';

/**
 * Maps domain -> pause state. Only present while actively paused.
 *
 * This is a cache of the persisted `runtimeState.pauses` entry: Firefox may
 * unload the event page mid-pause, so `restorePauseState()` rebuilds it on
 * startup. Both copies are written/cleared together.
 */
const pausedDomains = new Map<string, PersistedPauseState>();

// ============================================================
// Serialized Reevaluation Queue
// ============================================================

/**
 * The single serialized queue for tracking-state transitions.
 *
 * Rule: anything that starts, stops, flushes, pauses or resumes tracking —
 * reevaluation, visits, the limit/reset/schedule/pause-end/grace-end alarm
 * handlers, pause toggles and backup import — runs inside this queue, one
 * operation at a time. Tab events only update the tab tracker's maps
 * synchronously and then schedule a reevaluation.
 *
 * Code already running inside the queue must call the plain functions
 * (`stopTracking`, `flushActiveTrackingImpl`, ...) and must never await
 * `runSerialized` or `flushActiveTracking`: that
 * would wait on itself and deadlock.
 */
let reevaluateQueue: Promise<void> = Promise.resolve();

/**
 * Schedule a reevaluation. Calls are serialized — each completes
 * before the next begins.
 */
export function scheduleReevaluation(): void {
    reevaluateQueue = reevaluateQueue
        .then(() => reevaluateAllDomainsImpl())
        .catch((err) => {
            console.error('[TimeWarden] Reevaluation error:', err);
        });
}

/**
 * Enqueue an arbitrary async operation into the serialized queue.
 * This prevents storage read-modify-write races between operations
 * like handleVisit and startTracking that modify the same usage entries.
 */
function enqueue(fn: () => Promise<void>): void {
    reevaluateQueue = reevaluateQueue.then(fn).catch((err) => {
        console.error('[TimeWarden] Enqueued operation error:', err);
    });
}

/**
 * Run an operation inside the serialized queue and resolve with its result
 * (or reject with its error). Only call from OUTSIDE the queue.
 */
export function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        enqueue(async () => {
            try {
                resolve(await fn());
            } catch (err) {
                reject(err);
            }
        });
    });
}

// ============================================================
// Central State Machine
// ============================================================

/**
 * The central state machine. Called on every relevant event to determine
 * which domains should start/stop tracking.
 *
 * For each domain in the activeTracking map:
 * - If should track and NOT currently tracking → START
 * - If should NOT track and currently tracking → STOP
 * - If should track but reason changed → update reason
 */
async function reevaluateAllDomainsImpl(): Promise<void> {
    for (const [domain, tracking] of activeTracking) {
        const shouldTrack = await shouldTrackDomain(domain);

        if (shouldTrack && !tracking.startedAt) {
            // START tracking
            await startTracking(domain, shouldTrack);
        } else if (!shouldTrack && tracking.startedAt) {
            // STOP tracking
            await stopTracking(domain);
        } else if (shouldTrack && tracking.startedAt && shouldTrack !== tracking.reason) {
            // Reason changed (e.g. focused → audible or vice versa). Continue tracking.
            tracking.reason = shouldTrack;
        }
    }

    // Clean up entries with no tabs and no active tracking
    cleanupStaleEntries();

    // Update toolbar badge after reevaluation
    updateBadge().catch((err) => {
        console.error('[TimeWarden] Badge update error:', err);
    });
}

/**
 * Determine if a domain should currently be tracked.
 * Pure in-memory check — no storage reads.
 *
 * @returns The tracking reason, or false if tracking should not be active
 */
async function shouldTrackDomain(domain: string): Promise<'focused' | 'audible' | false> {
    if (isSystemIdle) return false;

    // Paused domains should not be tracked
    if (pausedDomains.has(domain)) return false;

    // Focus mode blocks every site and must not drain any of their limits.
    const focus = getActiveFocus();
    if (isFocusActive(focus, Date.now())) return false;

    const tracking = activeTracking.get(domain);
    if (!tracking || tracking.tabs.size === 0) return false;

    // Blocked hours never count toward the daily limit.
    const config = await getDomainConfig(domain);
    if (!config?.enabled) return false;
    if (isInBlockWindow(config.blockSchedules ?? [], new Date()).active) return false;

    // Check: is the active tab in the focused window one of this domain's tabs?
    if (focusedWindowId !== browser.windows.WINDOW_ID_NONE) {
        if (tracking.tabs.has(activeTabId)) {
            return 'focused';
        }
    }

    // Check: is any tab of this domain producing audio?
    for (const [, tabState] of tracking.tabs) {
        if (tabState.audible) return 'audible';
    }

    return false;
}

// ============================================================
// Tracking Start / Stop
// ============================================================

/** Everything the budget needs for one rule, read from one storage snapshot. */
interface RuleBudgetContext {
    storage: StorageSchema;
    config: DomainConfig;
    date: string;
    usage: DomainUsage | null;
    budget: BudgetResult;
}

/**
 * Read storage once and compute the rule's effective budget, including the
 * in-flight time of every actively tracked group member.
 *
 * Read-only; safe inside the serialized queue.
 */
async function buildRuleBudgetContext(
    domain: string,
    now: Date = new Date(),
): Promise<RuleBudgetContext | null> {
    const storage = await loadStorage();
    const config = storage.domains.find((candidate) => candidate.domain === domain);
    if (!config) return null;

    const date = getCurrentPeriodDate(config, storage.settings.resetTime, now);
    const usage =
        storage.usage
            .find((day) => day.date === date)
            ?.domains.find((entry) => entry.domain === domain) ?? null;

    const budget = computeBudget({
        rule: config,
        ruleUsage: usage,
        usage: storage.usage,
        groups: storage.groups,
        periodDatesByRule: buildPeriodDatesByRule(storage.domains, storage.settings.resetTime, now),
        weekStartDay: storage.settings.weekStartDay,
        inFlightByRule: getInFlightSecondsByRule(now.getTime()),
    });

    return { storage, config, date, usage, budget };
}

/**
 * Run the limit-reached flow: stop any tracking and start the grace period
 * (which eventually blocks). Shared by the limit alarm and by the
 * start/stop checks so a reached limit can never be skipped.
 *
 * Also spills a now-exhausted group budget over onto the other members, which
 * are blocked immediately with no grace of their own.
 *
 * Guards against double-starting grace, so it is safe to call repeatedly.
 */
async function enforceLimitReached(domain: string): Promise<void> {
    const tracking = activeTracking.get(domain);
    if (tracking?.startedAt) {
        await stopTracking(domain);
    }
    if (!isDomainInGracePeriod(domain)) {
        await startGracePeriod(domain);
    }
    await redirectExhaustedGroupMembers(domain);
}

/**
 * Start tracking a domain: set timestamp, record session, schedule alarms.
 */
async function startTracking(domain: string, reason: 'focused' | 'audible'): Promise<void> {
    const tracking = activeTracking.get(domain);
    if (!tracking) return;

    // Get config — if domain was disabled or removed, bail
    const config = await getDomainConfig(domain);
    if (!config?.enabled) return;

    // Never track inside blocked hours, even if a reevaluation raced the
    // schedule alarm.
    if (isInBlockWindow(config.blockSchedules ?? [], new Date()).active) return;

    const settings = await getGlobalSettings();
    const { usage } = await getOrCreateDomainUsage(config, settings);

    // Never start a rule that is blocked for any reason — and never start a
    // new grace period for it here.
    if (await getRuleBlockState(domain)) return;

    // If already in a grace period, don't start tracking
    if (isDomainInGracePeriod(domain)) return;

    // Usage can already be at/over an effective budget when tracking restarts
    // — e.g. tracking stopped in the window between reaching the limit and the
    // alarm firing, or the alarm was lost across an event-page restart, or a
    // group/weekly budget was exhausted elsewhere. Enforce it instead of
    // starting a new (untracked) session.
    const context = await buildRuleBudgetContext(domain);
    if (context && context.budget.remainingSeconds <= 0) {
        await enforceLimitReached(domain);
        return;
    }

    // Set tracking state
    tracking.startedAt = Date.now();
    tracking.reason = reason;

    // Record session start
    const date = getCurrentPeriodDate(config, settings.resetTime);
    await updateDomainUsage(domain, date, (u) => {
        u.sessions.push({
            startTime: new Date().toISOString(),
            endTime: null,
            durationSeconds: 0,
        });
        return u;
    });

    // Schedule threshold alarms. The limit alarm uses the effective remaining
    // time; notification-rule thresholds stay based on the rule's own daily
    // limit.
    await scheduleTrackingAlarms(
        domain,
        usage.timeSpentSeconds,
        usage.limitSeconds,
        usage.notifications,
        context?.budget.remainingSeconds ?? usage.limitSeconds - usage.timeSpentSeconds,
    );

    // Other members share the group budget, so their alarms must include this
    // member's in-flight time now.
    await rescheduleGroupPeerAlarms(domain);

    console.log(`[TimeWarden] Started tracking ${domain} (${reason})`);
}

/**
 * Stop tracking a domain: compute elapsed, accumulate time, end session, persist.
 */
export async function stopTracking(domain: string): Promise<void> {
    const tracking = activeTracking.get(domain);
    if (!tracking?.startedAt) return;

    const elapsed = (Date.now() - tracking.startedAt) / 1000;

    // Clear tracking state immediately (before async work)
    tracking.startedAt = null;
    tracking.reason = null;

    // Get config to determine period date
    const config = await getDomainConfig(domain);
    if (!config) return;

    const settings = await getGlobalSettings();
    const date = getCurrentPeriodDate(config, settings.resetTime);

    // Accumulate time and end session in storage
    await updateDomainUsage(domain, date, (u) => {
        u.timeSpentSeconds += elapsed;

        // End the last open session
        // Use += because flushActiveTrackingImpl may have already accumulated
        // partial duration into durationSeconds since the session started
        const lastSession = u.sessions[u.sessions.length - 1];
        if (lastSession && lastSession.endTime === null) {
            lastSession.endTime = new Date().toISOString();
            lastSession.durationSeconds += elapsed;
        }

        return u;
    });

    // Clear threshold alarms
    await clearTrackingAlarms(domain);

    // The effective budget may have been crossed during this session without
    // the limit alarm firing (e.g. it was cleared by this stop, or the weekly
    // or group budget was the one that ran out). Never lose the block.
    const context = await buildRuleBudgetContext(domain);
    const immediateGroupBlock = consumeImmediateGroupBlock(domain);
    if (context && context.budget.remainingSeconds <= 0) {
        if (!immediateGroupBlock && !context.usage?.blocked && !isDomainInGracePeriod(domain)) {
            await startGracePeriod(domain);
        }
        await redirectExhaustedGroupMembers(domain);
    }

    // This member's in-flight time just became persisted; the group's other
    // tracked members share the same budget, so rebuild their alarms.
    await rescheduleGroupPeerAlarms(domain);

    console.log(`[TimeWarden] Stopped tracking ${domain} (+${elapsed.toFixed(1)}s)`);
}

// ============================================================
// Visit Count
// ============================================================

/**
 * Schedule a visit count increment for a domain.
 * Enqueued into the serialized reevaluation queue to prevent
 * storage read-modify-write races with startTracking (which also
 * modifies the same DomainUsage entry via getOrCreateDomainUsage).
 *
 * Called by tab-tracker when a new navigation to a tracked domain is detected.
 */
export function handleVisit(domain: string): void {
    enqueue(() => handleVisitImpl(domain));
}

/**
 * Actual visit count increment logic.
 * Must run inside the serialized queue.
 */
async function handleVisitImpl(domain: string): Promise<void> {
    const config = await getDomainConfig(domain);
    if (!config?.enabled) return;

    const settings = await getGlobalSettings();
    // getOrCreateDomainUsage ensures the usage entry exists
    const { date } = await getOrCreateDomainUsage(config, settings);

    await updateDomainUsage(domain, date, (u) => {
        u.visitCount++;
        return u;
    });
}

// ============================================================
// Alarm Scheduling
// ============================================================

/**
 * Get the effective notification rules for a domain.
 * Returns domain-specific rules if configured, otherwise global defaults.
 */
async function getEffectiveNotificationRules(domain: string): Promise<NotificationRule[]> {
    const config = await getDomainConfig(domain);
    const settings = await getGlobalSettings();

    if (config && !config.useGlobalNotifications && config.notificationRules) {
        return config.notificationRules;
    }
    return settings.notificationRules;
}

/**
 * Schedule alarms for notification rules and limit enforcement.
 * Called when tracking starts for a domain.
 *
 * Notification-rule thresholds are always derived from the rule's own daily
 * limit snapshot. The limit-reached alarm, however, fires at the *effective*
 * remaining time (the tightest of the daily, weekly and group budgets), so it
 * agrees with the status and the block state.
 */
async function scheduleTrackingAlarms(
    domain: string,
    currentTimeSpent: number,
    limitSeconds: number,
    firedNotifications: Record<string, boolean>,
    effectiveRemainingSeconds: number,
): Promise<void> {
    const now = Date.now();
    const rules = await getEffectiveNotificationRules(domain);

    for (const rule of rules) {
        if (!rule.enabled) continue;
        if (firedNotifications[rule.id]) continue; // Already fired this period

        let thresholdSeconds: number;
        if (rule.type === 'percentage' && rule.percentageUsed != null) {
            thresholdSeconds = (rule.percentageUsed / 100) * limitSeconds;
        } else if (rule.type === 'time' && rule.timeRemainingSeconds != null) {
            thresholdSeconds = limitSeconds - rule.timeRemainingSeconds;
        } else {
            continue; // Invalid rule
        }

        if (currentTimeSpent < thresholdSeconds) {
            const delaySeconds = thresholdSeconds - currentTimeSpent;
            browser.alarms.create(notifyRuleAlarmName(rule.id, domain), {
                when: now + delaySeconds * 1000,
            });
        }
    }

    // Limit alarm at the effective remaining time (daily, weekly or group).
    const delaySeconds = Math.max(0, effectiveRemainingSeconds);
    browser.alarms.create(`${ALARM_PREFIX.LIMIT_REACHED}${domain}`, {
        when: now + delaySeconds * 1000,
    });
}

/**
 * Clear all notification rule alarms and the limit-reached alarm for a domain.
 * Called when tracking stops.
 */
async function clearTrackingAlarms(domain: string): Promise<void> {
    const allAlarms = await browser.alarms.getAll();
    const domainSuffix = `${ALARM_RULE_SEPARATOR}${domain}`;

    const toClear = allAlarms
        .filter(
            (a) =>
                (a.name.startsWith(ALARM_PREFIX.NOTIFY_RULE) && a.name.endsWith(domainSuffix)) ||
                a.name === `${ALARM_PREFIX.LIMIT_REACHED}${domain}`,
        )
        .map((a) => browser.alarms.clear(a.name));

    await Promise.all(toClear);
}

/**
 * Clear and rebuild the threshold alarms of a domain that is currently being
 * tracked, using its current usage (stored time + in-flight elapsed time).
 *
 * Called when notification rules change so already-tracked domains pick up
 * the new thresholds immediately. The limit comes from the period snapshot.
 */
export async function rescheduleTrackingAlarms(domain: string): Promise<void> {
    const tracking = activeTracking.get(domain);
    if (!tracking || tracking.startedAt == null) return;

    const config = await getDomainConfig(domain);
    if (!config?.enabled) {
        // Domain was disabled/removed while tracked — drop its stale alarms.
        await clearTrackingAlarms(domain);
        return;
    }

    const settings = await getGlobalSettings();
    const date = getCurrentPeriodDate(config, settings.resetTime);
    const usage = await getDomainUsage(domain, date);
    if (!usage) return;

    // In-flight time since the last flush/start has not been persisted yet,
    // but the alarms are scheduled against real elapsed usage.
    const elapsed = Math.max(0, (Date.now() - tracking.startedAt) / 1000);

    // The effective limit includes this rule's own weekly/group budget and the
    // in-flight time of every other tracked member of its group.
    const context = await buildRuleBudgetContext(domain);

    await clearTrackingAlarms(domain);
    await scheduleTrackingAlarms(
        domain,
        usage.timeSpentSeconds + elapsed,
        usage.limitSeconds,
        usage.notifications,
        context?.budget.remainingSeconds ?? usage.limitSeconds - usage.timeSpentSeconds - elapsed,
    );
}

/**
 * Rebuild the alarms of the other tracked members of a rule's group.
 *
 * Several members can be tracked at once (for example one focused and one
 * audible); the group budget counts their combined in-flight time, so every
 * start or stop must refresh the peers' alarms. A reset is one more such
 * point: the reset domain's fresh period grows the shared budget back, so a
 * still-tracked peer's limit alarm is stale.
 *
 * Plain function: its callers already run inside the serialized queue.
 */
export async function rescheduleGroupPeerAlarms(domain: string): Promise<void> {
    const groups = await getGroups();
    const group = groups.find(
        (candidate) => candidate.enabled && candidate.members.includes(domain),
    );
    if (!group) return;

    for (const member of group.members) {
        if (member === domain) continue;
        const tracking = activeTracking.get(member);
        if (tracking?.startedAt == null) continue;
        await rescheduleTrackingAlarms(member);
    }
}

// ============================================================
// Alarm Handlers (dispatched from index.ts)
// ============================================================

/**
 * Handle a notification rule alarm.
 * Dispatches browser notification and marks it as fired in storage.
 */
export async function handleNotificationAlarm(alarmName: string): Promise<void> {
    const parsed = parseNotifyRuleAlarmName(alarmName);
    if (!parsed) return;

    const { ruleId, domain } = parsed;

    const config = await getDomainConfig(domain);
    if (!config) return;

    const settings = await getGlobalSettings();
    const date = getCurrentPeriodDate(config, settings.resetTime);

    // Mark notification as fired to prevent duplicates
    await updateDomainUsage(domain, date, (u) => {
        u.notifications[ruleId] = true;
        return u;
    });

    // Get the rule for custom title/message
    const rules =
        config.useGlobalNotifications === false && config.notificationRules
            ? config.notificationRules
            : settings.notificationRules;
    const rule = rules.find((r) => r.id === ruleId);

    await notifyCustomRule(domain, rule);
    console.log(`[TimeWarden] Notification alarm: rule ${ruleId} for ${domain}`);
}

/**
 * Seconds above which a fired limit alarm counts as stale.
 * The alarm is armed at exactly zero remaining, so anything clearly above the
 * boundary means the budget grew back after the alarm was scheduled.
 */
const LIMIT_ALARM_STALE_SECONDS = 1;

/**
 * Whether a fired limit alarm should still enforce the block.
 *
 * A budget can grow back between scheduling the alarm and it firing — a group
 * peer's period can roll over at its own reset, or a limit can be raised — so
 * the alarm must re-check the effective remaining time before enforcing.
 */
export function shouldEnforceLimitAlarm(remainingSeconds: number): boolean {
    return remainingSeconds <= LIMIT_ALARM_STALE_SECONDS;
}

/**
 * Handle a limit-reached alarm.
 * Enqueued into the serialized reevaluation queue to prevent storage
 * races with flushActiveTracking and other queued operations.
 */
export function handleLimitAlarm(alarmName: string): void {
    enqueue(() => handleLimitAlarmImpl(alarmName));
}

/**
 * Actual limit-reached handler.
 * Stops tracking and triggers the grace period → blocking flow.
 * Must run inside the serialized queue.
 */
async function handleLimitAlarmImpl(alarmName: string): Promise<void> {
    const domain = alarmName.slice(ALARM_PREFIX.LIMIT_REACHED.length);

    console.log(`[TimeWarden] Limit reached for ${domain}`);

    // Recompute the effective remaining time exactly like startTracking does,
    // including the in-flight time of every tracked group member, before
    // enforcing. The alarm may be stale: a peer's period can roll over at its
    // reset, or a limit can be raised, and either grows the budget back.
    const context = await buildRuleBudgetContext(domain);
    if (!context) return;

    if (!context.config.enabled) {
        // Disabled or removed while a stale alarm was pending — drop its alarms.
        await clearTrackingAlarms(domain);
        return;
    }

    if (!shouldEnforceLimitAlarm(context.budget.remainingSeconds)) {
        // The budget grew back — re-arm against it instead of blocking.
        await rescheduleTrackingAlarms(domain);
        return;
    }

    // Stop tracking — accumulate remaining time — then start the grace period
    // (which eventually blocks).
    await enforceLimitReached(domain);
}

// ============================================================
// Status Computation
// ============================================================

/**
 * Compute real-time status for a single domain.
 * Includes live elapsed time from any active tracking session.
 */
export async function getStatusForDomain(domain: string): Promise<StatusResponse> {
    const storage = await loadStorage();
    const config = storage.domains.find((candidate) => candidate.domain === domain);
    if (!config) {
        return defaultStatusResponse(domain);
    }

    const settings = storage.settings;
    const now = new Date();
    const date = getCurrentPeriodDate(config, settings.resetTime, now);
    const usage =
        storage.usage
            .find((day) => day.date === date)
            ?.domains.find((entry) => entry.domain === domain) ?? null;

    const tracking = activeTracking.get(domain);
    const isTracking = tracking?.startedAt != null;

    // Base time from storage
    let timeSpentSeconds = usage?.timeSpentSeconds ?? 0;

    // Add live elapsed time if currently tracking
    if (isTracking && tracking?.startedAt) {
        timeSpentSeconds += (Date.now() - tracking.startedAt) / 1000;
    }

    const limitSeconds =
        usage?.limitSeconds ?? getEffectiveLimit(config, getDayOfWeekForDate(date));
    const timeRemainingSeconds = Math.max(0, limitSeconds - timeSpentSeconds);

    const budget = computeBudget({
        rule: config,
        ruleUsage: usage,
        usage: storage.usage,
        groups: storage.groups,
        periodDatesByRule: buildPeriodDatesByRule(storage.domains, settings.resetTime, now),
        weekStartDay: settings.weekStartDay,
        inFlightByRule: getInFlightSecondsByRule(now.getTime()),
    });

    // Resolve why the site is blocked right now. Priority is
    // limit > weekly > group > schedule > focus so the blocked page keeps its
    // strongest view when several apply. A rule's own grace shields only its
    // own limit/weekly/group reason, so a shielded rule is re-resolved without
    // the budget reasons: a scheduled or focus block still applies.
    const state = await getRuleBlockState(domain, now);
    const shielded =
        state !== null && isBudgetBlockReason(state.reason) && isDomainInGracePeriod(domain);
    const effectiveState = shielded
        ? await getRuleBlockState(domain, now, { skipBudgetReasons: true })
        : state;
    const isBlocked = effectiveState !== null;
    const blockReason: BlockReason | null = isBlocked ? effectiveState.reason : null;
    const blockedUntil: string | null = isBlocked ? effectiveState.until : null;

    // Compute pause state
    const pauseInfo = getPauseState(
        domain,
        usage?.pausedSeconds ?? 0,
        config.pauseAllowanceSeconds,
    );

    return {
        domain,
        timeSpentSeconds: Math.floor(timeSpentSeconds),
        timeRemainingSeconds: Math.floor(timeRemainingSeconds),
        effectiveRemainingSeconds: Math.floor(Math.max(0, budget.remainingSeconds)),
        bindingBudget: budget.binding,
        effectiveLimitSeconds: budget.limitSeconds,
        weeklyRemainingSeconds:
            budget.weeklyRemainingSeconds === null
                ? null
                : Math.floor(Math.max(0, budget.weeklyRemainingSeconds)),
        groupRemainingSeconds:
            budget.groupRemainingSeconds === null
                ? null
                : Math.floor(Math.max(0, budget.groupRemainingSeconds)),
        groupName: budget.group?.name ?? null,
        limitSeconds,
        visitCount: usage?.visitCount ?? 0,
        sessionCount: usage?.sessions.length ?? 0,
        isPaused: pauseInfo.isPaused,
        pauseRemainingSeconds: pauseInfo.pauseRemainingSeconds,
        isBlocked,
        blockReason,
        blockedUntil,
        isTracking,
        trackingReason: tracking?.reason ?? null,
        isInGracePeriod: isDomainInGracePeriod(domain),
        graceRemainingSeconds: getGraceRemainingSeconds(domain),
        pauseDelaySeconds: config.pauseDelaySeconds,
        pausesUsed: usage?.pauseCount ?? 0,
        maxPauses: config.maxPausesPerPeriod,
    };
}

/**
 * Compute real-time status for all tracked domains.
 */
export async function getAllDomainStatus(): Promise<StatusResponse[]> {
    const configs = await getDomainConfigs();
    const results: StatusResponse[] = [];

    for (const config of configs) {
        if (!config.enabled) continue;
        results.push(await getStatusForDomain(config.domain));
    }

    return results;
}

/**
 * Default status for an unknown/unconfigured domain.
 */
function defaultStatusResponse(domain: string): StatusResponse {
    return {
        domain,
        timeSpentSeconds: 0,
        timeRemainingSeconds: 0,
        effectiveRemainingSeconds: 0,
        bindingBudget: 'daily',
        effectiveLimitSeconds: 0,
        weeklyRemainingSeconds: null,
        groupRemainingSeconds: null,
        groupName: null,
        limitSeconds: 0,
        visitCount: 0,
        sessionCount: 0,
        isPaused: false,
        pauseRemainingSeconds: 0,
        isBlocked: false,
        blockReason: null,
        blockedUntil: null,
        isTracking: false,
        trackingReason: null,
        isInGracePeriod: false,
        graceRemainingSeconds: 0,
        pauseDelaySeconds: 0,
        pausesUsed: 0,
        maxPauses: 0,
    };
}

// ============================================================
// Persistence Safety Net
// ============================================================

/**
 * Persist all currently tracking domains to storage.
 * Called on runtime.onSuspend as a safety net in case the service worker
 * is terminated without a proper stop event.
 *
 * For each domain with active tracking, computes elapsed time and writes it
 * to storage. Does NOT modify the in-memory tracking state (the worker is
 * about to die anyway).
 */
export async function persistAllTracking(): Promise<void> {
    const now = Date.now();

    for (const [domain, tracking] of activeTracking) {
        if (!tracking.startedAt) continue;

        const elapsed = (now - tracking.startedAt) / 1000;
        if (elapsed <= 0) continue;

        const config = await getDomainConfig(domain);
        if (!config) continue;

        const settings = await getGlobalSettings();
        const date = getCurrentPeriodDate(config, settings.resetTime);

        await updateDomainUsage(domain, date, (u) => {
            u.timeSpentSeconds += elapsed;

            // End last open session
            // Use += because flushActiveTrackingImpl may have already accumulated
            // partial duration into durationSeconds since the session started
            const lastSession = u.sessions[u.sessions.length - 1];
            if (lastSession && lastSession.endTime === null) {
                lastSession.endTime = new Date(now).toISOString();
                lastSession.durationSeconds += elapsed;
            }

            return u;
        });

        console.log(`[TimeWarden] Persisted ${domain} on suspend (+${elapsed.toFixed(1)}s)`);
    }
}

/**
 * Epoch ms of the last completed flush of active tracking data.
 * The badge-refresh alarm calls flushActiveTracking every 30 seconds
 * (`periodInMinutes: 0.5`), so at most ~30s of tracked time can be lost if
 * the event page is killed before `runtime.onSuspend` runs.
 */
let lastFlushAt = 0;

/** Timestamp (ms) of the last completed flush — for diagnostics. */
export function getLastFlushAt(): number {
    return lastFlushAt;
}

/**
 * Schedule a flush of active tracking data into the serialized queue.
 *
 * Must be serialized because flushActiveTrackingImpl modifies tracking.startedAt
 * — running it concurrently with startTracking/stopTracking would cause races.
 *
 * Returns a Promise that settles when the flush completes (so the caller
 * can chain updateBadge after). Only call from OUTSIDE the queue; code
 * inside the queue calls `flushActiveTrackingImpl` directly.
 */
export function flushActiveTracking(): Promise<void> {
    return runSerialized(flushActiveTrackingImpl);
}

/**
 * Flush active tracking data to storage AND reset startedAt timestamps.
 *
 * Unlike persistAllTracking (which doesn't modify in-memory state),
 * this function resets each tracking.startedAt to Date.now() after
 * persisting. This prevents double-counting and ensures that
 * storage.timeSpentSeconds stays in sync with actual elapsed time.
 *
 * Must run inside the serialized queue to avoid races with start/stop.
 */
export async function flushActiveTrackingImpl(): Promise<void> {
    const now = Date.now();

    for (const [domain, tracking] of activeTracking) {
        if (!tracking.startedAt) continue;

        const elapsed = (now - tracking.startedAt) / 1000;
        if (elapsed <= 0) continue;

        const config = await getDomainConfig(domain);
        if (!config) continue;

        const settings = await getGlobalSettings();
        const date = getCurrentPeriodDate(config, settings.resetTime);

        await updateDomainUsage(domain, date, (u) => {
            u.timeSpentSeconds += elapsed;

            // Update the last open session's duration (it's still active)
            const lastSession = u.sessions[u.sessions.length - 1];
            if (lastSession && lastSession.endTime === null) {
                lastSession.durationSeconds += elapsed;
            }

            return u;
        });

        // Reset startedAt so the next flush/stop doesn't double-count
        tracking.startedAt = now;
    }

    lastFlushAt = now;
}

/**
 * Stop every active tracking session without touching storage.
 *
 * Must run inside the serialized queue, after `flushActiveTrackingImpl` so
 * the elapsed time is already persisted. Used before replacing storage
 * wholesale on import: no tracking write may land after the new data is
 * written.
 */
export async function stopAllTracking(): Promise<void> {
    for (const [domain, tracking] of activeTracking) {
        if (!tracking.startedAt) continue;
        tracking.startedAt = null;
        tracking.reason = null;
        await clearTrackingAlarms(domain);
    }
}

// ============================================================
// Pause Functionality
// ============================================================

/**
 * Toggle pause for a domain.
 * Returns { success, isPaused, pauseRemainingSeconds }.
 *
 * When pausing:
 * - Stops tracking (accumulates elapsed time to storage)
 * - Records pause start time
 * - Schedules pause-end alarm for when allowance runs out
 *
 * When resuming:
 * - Records paused seconds to storage
 * - Clears pause-end alarm
 * - Triggers reevaluation to restart tracking if applicable
 */
export async function togglePause(domain: string): Promise<PauseToggleResponse> {
    const config = await getDomainConfig(domain);
    if (!config?.enabled) {
        return {
            success: false,
            isPaused: false,
            pauseRemainingSeconds: 0,
            reason: 'disabled',
        };
    }

    const settings = await getGlobalSettings();
    const date = getCurrentPeriodDate(config, settings.resetTime);
    const usage = await getDomainUsage(domain, date);

    const pausedSecondsUsed = usage?.pausedSeconds ?? 0;
    const allowanceSeconds = config.pauseAllowanceSeconds;
    const remainingAllowance = Math.max(0, allowanceSeconds - pausedSecondsUsed);

    // Can't pause a blocked domain
    if (usage?.blocked) {
        return {
            success: false,
            isPaused: false,
            pauseRemainingSeconds: Math.floor(remainingAllowance),
            reason: 'blocked',
        };
    }

    const pauseState = pausedDomains.get(domain);

    if (pauseState) {
        // Currently paused → RESUME
        const pauseElapsed = chargeablePauseSeconds(pauseState, Date.now());

        // Record paused time against the period the pause belongs to
        await updateDomainUsage(domain, pauseState.periodDate, (u) => {
            u.pausedSeconds += pauseElapsed;
            return u;
        });

        // Clear pause state, its alarm, and its persisted copy
        pausedDomains.delete(domain);
        await browser.alarms.clear(`${PAUSE_ALARM_PREFIX}${domain}`);
        await setPersistedPauseState(domain, null);

        // Trigger reevaluation to potentially restart tracking
        scheduleReevaluation();

        const remaining = Math.max(0, allowanceSeconds - pausedSecondsUsed - pauseElapsed);
        console.log(
            `[TimeWarden] Resumed ${domain} (paused ${pauseElapsed.toFixed(1)}s, ${remaining.toFixed(0)}s allowance left)`,
        );

        return {
            success: true,
            isPaused: false,
            pauseRemainingSeconds: Math.floor(remaining),
        };
    }

    // Not paused → PAUSE
    const pauseCount = usage?.pauseCount ?? 0;
    if (!canStartPause(pauseCount, config.maxPausesPerPeriod)) {
        return {
            success: false,
            isPaused: false,
            pauseRemainingSeconds: Math.floor(remainingAllowance),
            reason: 'cap-reached',
        };
    }

    if (remainingAllowance <= 0) {
        // No pause allowance left
        return {
            success: false,
            isPaused: false,
            pauseRemainingSeconds: 0,
            reason: 'no-allowance',
        };
    }

    // Stop tracking first (accumulates elapsed to storage)
    const tracking = activeTracking.get(domain);
    if (tracking?.startedAt) {
        await stopTracking(domain);
        // Stopping may have hit the limit and started grace — pausing then
        // would be meaningless, and the domain is about to be blocked.
        if (isDomainInGracePeriod(domain)) {
            return {
                success: false,
                isPaused: false,
                pauseRemainingSeconds: 0,
                reason: 'grace-period',
            };
        }
    }

    // First pause of a period may need the usage entry to exist so the
    // pause can be counted against it.
    if (!usage) {
        await getOrCreateDomainUsage(config, settings);
    }

    // Record pause state (in memory and in storage.local so it survives
    // an event-page unload)
    const newPauseState: PersistedPauseState = {
        pausedAt: Date.now(),
        previousPausedSeconds: pausedSecondsUsed,
        allowanceSeconds,
        periodDate: date,
    };
    pausedDomains.set(domain, newPauseState);
    await setPersistedPauseState(domain, newPauseState);

    // Count the pause start in the same storage update that starts the pause.
    await updateDomainUsage(domain, date, (u) => {
        u.pauseCount += 1;
        return u;
    });

    // Schedule alarm for when allowance runs out
    browser.alarms.create(`${PAUSE_ALARM_PREFIX}${domain}`, {
        when: newPauseState.pausedAt + remainingAllowance * 1000,
    });

    console.log(
        `[TimeWarden] Paused ${domain} (${remainingAllowance.toFixed(0)}s allowance remaining)`,
    );

    return {
        success: true,
        isPaused: true,
        pauseRemainingSeconds: Math.floor(remainingAllowance),
    };
}

/**
 * Restore pauses from storage.local after an event-page restart.
 *
 * Must run before re-evaluating domains so a still-active pause keeps the
 * domain paused, and an expired allowance still gets charged.
 */
export async function restorePauseState(nowMs: number = Date.now()): Promise<void> {
    const runtime = await getRuntimeState();
    const pauses = runtime.pauses ?? {};

    for (const [domain, pauseState] of Object.entries(pauses)) {
        const resolution = resolveRestoredPause(pauseState, nowMs);

        if (resolution.action === 'end') {
            if (resolution.chargeSeconds > 0) {
                await updateDomainUsage(domain, pauseState.periodDate, (u) => {
                    u.pausedSeconds += resolution.chargeSeconds;
                    return u;
                });
            }
            pausedDomains.delete(domain);
            await setPersistedPauseState(domain, null);
            console.log(
                `[TimeWarden] Restored expired pause for ${domain} (+${resolution.chargeSeconds.toFixed(0)}s charged)`,
            );
            continue;
        }

        pausedDomains.set(domain, pauseState);

        // Recreate the pause-end alarm if it was lost with the page.
        const alarmName = `${PAUSE_ALARM_PREFIX}${domain}`;
        const existing = await browser.alarms.get(alarmName);
        if (!existing || existing.scheduledTime !== resolution.alarmAt) {
            browser.alarms.create(alarmName, { when: resolution.alarmAt });
        }

        console.log(`[TimeWarden] Restored active pause for ${domain}`);
    }
}

/**
 * Handle a pause-end alarm — pause allowance exhausted.
 * Resume tracking automatically.
 *
 * Falls back to the persisted pause state when the in-memory map is empty
 * (e.g. the alarm fired before/without a restore).
 */
export async function handlePauseEndAlarm(alarmName: string): Promise<void> {
    const domain = alarmName.slice(PAUSE_ALARM_PREFIX.length);

    let pauseState = pausedDomains.get(domain);
    if (!pauseState) {
        const runtime = await getRuntimeState();
        pauseState = runtime.pauses?.[domain];
    }
    if (!pauseState) return;

    // Charge at most the remaining allowance — an alarm may fire late.
    const pausedSeconds = chargeablePauseSeconds(pauseState, Date.now());

    if (pausedSeconds > 0) {
        await updateDomainUsage(domain, pauseState.periodDate, (u) => {
            u.pausedSeconds += pausedSeconds;
            return u;
        });
    }

    // Clear pause state, alarm, and persisted copy
    pausedDomains.delete(domain);
    await browser.alarms.clear(`${PAUSE_ALARM_PREFIX}${domain}`);
    await setPersistedPauseState(domain, null);

    // Trigger reevaluation to restart tracking
    scheduleReevaluation();

    console.log(`[TimeWarden] Pause allowance exhausted for ${domain}`);
}

/**
 * Clear every pause: in-memory entries and all pending pause-end alarms.
 * The persisted `runtimeState.pauses` copy is cleared separately by the
 * caller together with the grace state (one storage write).
 */
export async function clearAllPauses(): Promise<void> {
    pausedDomains.clear();

    const alarms = await browser.alarms.getAll();
    await Promise.all(
        alarms
            .filter((alarm) => alarm.name.startsWith(PAUSE_ALARM_PREFIX))
            .map((alarm) => browser.alarms.clear(alarm.name)),
    );
}

/**
 * Check if an alarm name is a pause-end alarm.
 */
export function isPauseEndAlarm(alarmName: string): boolean {
    return alarmName.startsWith(PAUSE_ALARM_PREFIX);
}

/**
 * Get pause state for a domain.
 * Returns isPaused and remaining pause allowance seconds.
 */
export function getPauseState(
    domain: string,
    pausedSecondsFromStorage: number,
    allowanceSeconds: number,
): {
    isPaused: boolean;
    pauseRemainingSeconds: number;
} {
    const pauseState = pausedDomains.get(domain);

    if (pauseState) {
        // Currently paused — compute live remaining
        const pauseElapsed = (Date.now() - pauseState.pausedAt) / 1000;
        const totalUsed = pauseState.previousPausedSeconds + pauseElapsed;
        const remaining = Math.max(0, pauseState.allowanceSeconds - totalUsed);
        return { isPaused: true, pauseRemainingSeconds: Math.floor(remaining) };
    }

    // Not paused — return remaining allowance
    const remaining = Math.max(0, allowanceSeconds - pausedSecondsFromStorage);
    return { isPaused: false, pauseRemainingSeconds: Math.floor(remaining) };
}

// ============================================================
// Toolbar Badge
// ============================================================

/** Purple badge background while focus mode is active. */
const FOCUS_BADGE_COLOR = '#7c3aed';

/**
 * Handle for the rapid badge refresh timer.
 * Active when the badge shows a live countdown (pause or grace period).
 * Uses setTimeout (1s interval) since service worker is guaranteed alive
 * during these runtime-only states.
 */
let badgeRefreshTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Schedule a rapid (1-second) badge refresh.
 * Called when the badge is showing a live countdown (pause or grace).
 */
function scheduleRapidBadgeRefresh(): void {
    badgeRefreshTimer = setTimeout(() => {
        badgeRefreshTimer = null;
        updateBadge().catch((err) => {
            console.error('[TimeWarden] Rapid badge refresh error:', err);
        });
    }, 1000);
}

/**
 * Update the toolbar badge to show time remaining for the current active domain.
 * Shows remaining time for the focused tracked domain, or clears badge if none.
 *
 * While focus mode is active the badge shows the focus countdown instead of
 * any per-site value, since focus blocks every tracked site at once.
 *
 * When the badge shows a countdown (paused or grace period), schedules a
 * rapid 1-second refresh timer so the countdown updates smoothly.
 */
export async function updateBadge(): Promise<void> {
    // Clear any existing rapid refresh timer — we'll re-schedule if needed
    if (badgeRefreshTimer !== null) {
        clearTimeout(badgeRefreshTimer);
        badgeRefreshTimer = null;
    }

    // Focus mode is global, so it overrides the per-site badge. The 30-second
    // badge-refresh alarm keeps the minute countdown current.
    const focusText = focusBadgeText(getActiveFocus(), Date.now());
    if (focusText) {
        await browser.action.setBadgeText({ text: focusText });
        await browser.action.setBadgeBackgroundColor({ color: FOCUS_BADGE_COLOR }); // purple
        return;
    }

    // Find the domain of the currently active tab
    const currentDomain = tabDomainMap.get(activeTabId);

    if (!currentDomain) {
        // Active tab is not a tracked domain — clear badge
        await browser.action.setBadgeText({ text: '' });
        return;
    }

    // Get status for this domain
    const status = await getStatusForDomain(currentDomain);

    if (status.isBlocked) {
        await browser.action.setBadgeText({ text: '!' });
        await browser.action.setBadgeBackgroundColor({ color: '#EF4444' }); // red
        return;
    }

    // Grace period takes priority over paused (grace = urgent)
    if (status.isInGracePeriod) {
        const graceText =
            status.graceRemainingSeconds > 0 ? String(status.graceRemainingSeconds) : '0';
        await browser.action.setBadgeText({ text: graceText });
        await browser.action.setBadgeBackgroundColor({ color: '#EF4444' }); // red
        scheduleRapidBadgeRefresh();
        return;
    }

    if (status.isPaused) {
        const pauseText = formatBadgeText(status.pauseRemainingSeconds, false);
        await browser.action.setBadgeText({ text: pauseText });
        await browser.action.setBadgeBackgroundColor({ color: '#F59E0B' }); // amber
        scheduleRapidBadgeRefresh();
        return;
    }

    const badgeText = formatBadgeText(status.timeRemainingSeconds, false);
    const remainingPercent =
        status.limitSeconds > 0 ? (status.timeRemainingSeconds / status.limitSeconds) * 100 : 100;

    let color: string;
    if (remainingPercent > 25) {
        color = '#22C55E'; // green
    } else if (remainingPercent > 10) {
        color = '#F59E0B'; // yellow
    } else {
        color = '#EF4444'; // red
    }

    await browser.action.setBadgeText({ text: badgeText });
    await browser.action.setBadgeBackgroundColor({ color });
}

/**
 * Block Manager — grace period orchestration, tab redirection, and navigation interception.
 *
 * Responsibilities:
 * - Start grace period: notify the user via browser notification, schedule block alarm
 * - End grace period: redirect all domain tabs to blocked.html, mark domain as blocked
 * - Intercept new navigations to blocked domains via tabs.onUpdated
 * - Enforce existing blocks on startup (redirect open tabs of blocked domains)
 * - Provide runtime grace state queries
 *
 * Key design:
 * - `activeGrace` is mirrored to storage.local `runtimeState.grace` together
 *   with the period date it belongs to, so an event-page restart during grace
 *   restores the remaining time instead of silently dropping the pending
 *   block. `restoreGraceState()` applies it on startup: an already-expired
 *   grace blocks the period it was started in, never a period that began
 *   after a reset.
 * - Blocking is persisted via `DomainUsage.blocked` in storage (survives restarts).
 */

import {
    type BudgetResult,
    buildPeriodDatesByRule,
    computeBudget,
    getNextWeekStartReset,
} from '$lib/budget';
import { findBlockingRule, matchingRules } from '$lib/domain-matcher';
import { findEnabledGroupForRule } from '$lib/groups';
import { isInBlockWindow } from '$lib/schedule';
import type {
    BlockReason,
    DomainConfig,
    DomainUsage,
    GlobalSettings,
    PersistedGraceState,
    SiteGroup,
    StorageSchema,
} from '$lib/types';
import { getCurrentPeriodDate, getNextResetDate } from '$lib/utils';
import { getActiveFocus } from './focus-state';
import { notifyGracePeriodStarting } from './notification-manager';
import { normalizePersistedGrace, shouldRedirectForGrace } from './runtime-state';
import {
    getDomainConfig,
    getDomainConfigs,
    getGlobalSettings,
    getRuntimeState,
    loadStorage,
    setPersistedGraceEnd,
    updateDomainUsage,
} from './storage-manager';
import {
    activeTracking,
    getCachedTrackedDomains,
    getInFlightSecondsByRule,
    tabDomainMap,
} from './tab-tracker';

// ============================================================
// Runtime Grace Period State (mirrored to storage.local)
// ============================================================

/**
 * Maps domain -> active grace period (end timestamp + the period date it was
 * started in). Mirrored to `runtimeState.grace` so it survives an event-page
 * restart; the period date ensures a grace that spans a reset cannot block the
 * new period.
 */
const activeGrace = new Map<string, PersistedGraceState>();

/**
 * Domains that were just blocked by another member's exhausted group budget.
 * They must be blocked immediately, with no grace of their own, when their
 * tracking stops as a consequence of the redirect.
 */
const immediateGroupBlocks = new Set<string>();

/** Whether a group spillover already blocked this rule (consumes the marker). */
export function consumeImmediateGroupBlock(rule: string): boolean {
    return immediateGroupBlocks.delete(rule);
}

/** Grace period alarm prefix */
const GRACE_ALARM_PREFIX = 'grace-end-';

// ============================================================
// Blocked Page URL
// ============================================================

/**
 * Build the blocked-page URL for a rule.
 *
 * `fromUrl` is the tab's original http(s) URL, returned to the user as a
 * "continue" link after a scheduled block ends. Anything else (extension
 * pages, about:, malformed values) is dropped so the page never links
 * somewhere unexpected.
 */
export function getBlockedPageUrl(rule: string, fromUrl?: string): string {
    let url = browser.runtime.getURL(`blocked.html?domain=${encodeURIComponent(rule)}`);

    if (fromUrl && (fromUrl.startsWith('http://') || fromUrl.startsWith('https://'))) {
        url += `&from=${encodeURIComponent(fromUrl)}`;
    }

    return url;
}

// ============================================================
// Rule Block State
// ============================================================

/** Why a single site rule is blocked, and when that block is expected to end. */
export interface RuleBlockState {
    reason: BlockReason;
    /** ISO 8601 end timestamp (next reset for a limit, window end for a schedule) */
    until: string | null;
}

/** Which parts of a rule's block state to evaluate. */
export interface RuleBlockStateOptions {
    /**
     * Skip the budget reasons (`limit`, `weekly`, `group`) and evaluate only
     * the blocked hours and the focus session.
     *
     * Grace periods shield exactly the budget reasons, so a caller that
     * shields a rule re-resolves with this option: grace must never hide a
     * scheduled or focus block.
     */
    skipBudgetReasons?: boolean;
}

/** Whether a block reason comes from a budget (daily, weekly or shared group). */
export function isBudgetBlockReason(reason: BlockReason): boolean {
    return reason === 'limit' || reason === 'weekly' || reason === 'group';
}

/** A rule's config, current usage entry and effective budget from one snapshot. */
interface RuleBudgetSnapshot {
    config: DomainConfig;
    date: string;
    usage: DomainUsage | null;
    budget: BudgetResult;
}

/**
 * Compute a rule's effective budget from a storage snapshot, including the
 * in-flight time of every actively tracked group member.
 */
function computeBudgetForRule(
    storage: StorageSchema,
    config: DomainConfig,
    now: Date,
): RuleBudgetSnapshot {
    const settings = storage.settings;
    const date = getCurrentPeriodDate(config, settings.resetTime, now);
    const usage =
        storage.usage
            .find((day) => day.date === date)
            ?.domains.find((domain) => domain.domain === config.domain) ?? null;

    const budget = computeBudget({
        rule: config,
        ruleUsage: usage,
        usage: storage.usage,
        groups: storage.groups,
        periodDatesByRule: buildPeriodDatesByRule(storage.domains, settings.resetTime, now),
        weekStartDay: settings.weekStartDay,
        inFlightByRule: getInFlightSecondsByRule(now.getTime()),
    });

    return { config, date, usage, budget };
}

/**
 * Whether a shared group budget (daily or weekly) is exhausted right now.
 *
 * The group totals are the same for every member, so one member's budget
 * result is enough. Both limits are checked with the stored usage plus the
 * in-flight time of every tracked member.
 */
function isGroupBudgetExhausted(budget: BudgetResult): boolean {
    return (
        (budget.groupRemainingSeconds !== null && budget.groupRemainingSeconds <= 0) ||
        (budget.groupWeeklyRemainingSeconds !== null && budget.groupWeeklyRemainingSeconds <= 0)
    );
}

/**
 * Resolve whether a single rule is blocked right now.
 *
 * Combines the daily limit block (`usage.blocked`), the weekly and shared
 * group budgets, the rule's blocked hours and the global focus session.
 * Priority is `limit` > `weekly` > `group` > `schedule` > `focus`, matching the
 * blocked page's view when several apply. Returns null when the rule is
 * missing, disabled, or not blocked. Grace periods are handled by the caller:
 * grace shields the rule's own `limit`, `weekly` and `group` reasons only,
 * never a scheduled or focus block and never another group member.
 *
 * `skipBudgetReasons` drops the first three reasons, which is how a shielded
 * rule is re-resolved to find a schedule or focus block behind its grace.
 */
export async function getRuleBlockState(
    rule: string,
    now: Date = new Date(),
    options: RuleBlockStateOptions = {},
): Promise<RuleBlockState | null> {
    const storage = await loadStorage();
    const config = storage.domains.find((domain) => domain.domain === rule);
    if (!config?.enabled) return null;

    const settings = storage.settings;
    const { usage, budget } = computeBudgetForRule(storage, config, now);

    if (!options.skipBudgetReasons) {
        const group = budget.group;
        const weeklyExhausted =
            (config.weeklyLimitSeconds != null &&
                budget.weeklyRemainingSeconds != null &&
                budget.weeklyRemainingSeconds <= 0) ||
            (group != null &&
                group.weeklyLimitSeconds != null &&
                budget.groupWeeklyRemainingSeconds != null &&
                budget.groupWeeklyRemainingSeconds <= 0);

        const weeklyState: RuleBlockState | null = weeklyExhausted
            ? {
                  reason: 'weekly',
                  until:
                      getNextWeekStartReset(
                          config,
                          settings.resetTime,
                          settings.weekStartDay,
                          now,
                      )?.toISOString() ?? null,
              }
            : null;

        const groupState: RuleBlockState | null =
            group != null &&
            group.dailyLimitSeconds != null &&
            budget.groupRemainingSeconds != null &&
            budget.groupRemainingSeconds <= 0
                ? {
                      reason: 'group',
                      until: getEarliestGroupReset(group, storage.domains, settings, now),
                  }
                : null;

        if (usage?.blocked) {
            // The stored flag records that a budget ran out for this rule during
            // this period (any budget: blockDomain runs after the grace period
            // for all of them). Report the budget that actually ran out — the
            // rule's own daily limit first, then weekly, then group — so the
            // blocked page and popup name the right cause. If none is exhausted
            // any more (e.g. a group limit was raised afterwards), the block
            // still holds for the rest of the period as a limit block.
            const limitState: RuleBlockState = {
                reason: 'limit',
                until: getNextResetDate(config, settings.resetTime, now)?.toISOString() ?? null,
            };
            if (usage.timeSpentSeconds >= usage.limitSeconds) return limitState;
            return weeklyState ?? groupState ?? limitState;
        }

        if (weeklyState) return weeklyState;
        if (groupState) return groupState;
    }

    const window = isInBlockWindow(config.blockSchedules ?? [], now);
    if (window.active) {
        return { reason: 'schedule', until: window.endsAt.toISOString() };
    }

    // Focus mode blocks every enabled rule, so it is the last reason checked.
    const focus = getActiveFocus();
    if (focus && now.getTime() < focus.endsAt) {
        return { reason: 'focus', until: new Date(focus.endsAt).toISOString() };
    }

    return null;
}

/** Earliest next daily reset among an enabled group's members. */
function getEarliestGroupReset(
    group: SiteGroup,
    domains: readonly DomainConfig[],
    settings: GlobalSettings,
    now: Date,
): string | null {
    let earliest: Date | null = null;

    for (const member of group.members) {
        const config = domains.find((domain) => domain.domain === member);
        if (!config?.enabled) continue;
        const next = getNextResetDate(config, settings.resetTime, now);
        if (next && (earliest === null || next.getTime() < earliest.getTime())) {
            earliest = next;
        }
    }

    return earliest?.toISOString() ?? null;
}

/**
 * Resolve a rule's block state past its own grace period.
 *
 * Grace shields the rule's own daily, weekly and group budgets. Instead of
 * treating a shielded rule as unblocked, re-resolve it without the budget
 * reasons so a scheduled or focus block behind the grace still applies.
 */
async function getBlockStatePastGrace(
    rule: string,
    state: RuleBlockState | null,
    now: Date,
): Promise<RuleBlockState | null> {
    if (state === null || !isBudgetBlockReason(state.reason) || !isDomainInGracePeriod(rule)) {
        return state;
    }
    return getRuleBlockState(rule, now, { skipBudgetReasons: true });
}

/**
 * Redirect open tabs of every other enabled member of the rule's enabled group
 * once the group's shared daily or weekly budget runs out.
 *
 * Called after a limit flow or a block so an exhausted shared budget spills
 * over onto the rest of the group immediately. A rule that only used up its
 * own daily or weekly limit leaves its peers alone — nothing is shared there.
 * Members in their own grace period keep it for their own budgets; only a
 * schedule or focus block still applies to them. A member blocked by the
 * shared budget is marked so its tracking stop does not start a fresh grace.
 * Must run inside the serialized tracking queue (its callers do).
 */
export async function redirectExhaustedGroupMembers(
    rule: string,
    now: Date = new Date(),
): Promise<void> {
    const storage = await loadStorage();
    const group = findEnabledGroupForRule(storage.groups, rule);
    if (!group) return;

    const source = storage.domains.find((domain) => domain.domain === rule);
    if (!source) return;

    // Only a *shared* budget running out spills over. A rule that reached its
    // own daily or weekly limit also has an exhausted effective budget, but
    // that leaves the rest of the group untouched.
    if (!isGroupBudgetExhausted(computeBudgetForRule(storage, source, now).budget)) return;

    for (const member of group.members) {
        if (member === rule) continue;

        const config = storage.domains.find((domain) => domain.domain === member);
        if (!config?.enabled) continue;

        // Every enabled member is blocked by the exhausted shared budget. Grace
        // shields the member's own budgets only, so a member in grace is
        // re-resolved without them: a schedule or focus block still applies.
        const state = await getBlockStatePastGrace(
            member,
            await getRuleBlockState(member, now),
            now,
        );
        if (!state) continue;

        // Only a member blocked by the shared budget skips its own grace. One
        // whose own daily or weekly budget is the tighter one is blocked for
        // its own reason and keeps its grace flow.
        const memberBudget = computeBudgetForRule(storage, config, now).budget;
        const blockedBySharedBudget =
            memberBudget.binding === 'group' || memberBudget.binding === 'groupWeekly';

        // A currently tracked peer must not get a fresh grace when its own
        // tracking stops because of this redirect.
        if (blockedBySharedBudget && activeTracking.get(member)?.startedAt != null) {
            immediateGroupBlocks.add(member);
        }

        await redirectDomainTabs(member);
        console.log(`[TimeWarden] Group "${group.name}" blocks ${member} (${state.reason})`);
    }
}

// ============================================================
// Grace Period
// ============================================================

/**
 * Start the grace period for a domain.
 * 1. Stop tracking (caller should have already done this or will via reevaluation)
 * 2. Inject countdown overlay into all tabs of this domain
 * 3. Schedule grace-end alarm
 * 4. Send notification
 */
export async function startGracePeriod(domain: string): Promise<void> {
    // Already counting down — never double-start (also prevents loops when the
    // limit-reached flow is re-entered).
    if (isDomainInGracePeriod(domain)) return;

    const settings = await getGlobalSettings();
    const gracePeriodSeconds = settings.gracePeriodSeconds;

    // If grace period is 0, block immediately
    if (gracePeriodSeconds <= 0) {
        await blockDomain(domain);
        return;
    }

    const config = await getDomainConfig(domain);
    if (!config) return;

    // Record grace end time and the period it belongs to (memory + storage.local)
    const grace: PersistedGraceState = {
        endsAt: Date.now() + gracePeriodSeconds * 1000,
        periodDate: getCurrentPeriodDate(config, settings.resetTime),
    };
    activeGrace.set(domain, grace);
    await setPersistedGraceEnd(domain, grace);

    // Schedule alarm for when grace period ends
    browser.alarms.create(`${GRACE_ALARM_PREFIX}${domain}`, {
        when: grace.endsAt,
    });

    // Notify user
    await notifyGracePeriodStarting(domain, gracePeriodSeconds);

    console.log(
        `[TimeWarden] Grace period started for ${domain} (${gracePeriodSeconds}s, period ${grace.periodDate})`,
    );
}

/**
 * Restore grace periods from storage.local after an event-page restart.
 *
 * Must run before tab recovery/reevaluation:
 * - expired grace blocks immediately — but only the period it was started in;
 *   a grace that expired after a reset must not block the fresh period;
 * - otherwise the remaining grace is restored and its alarm re-created.
 */
export async function restoreGraceState(nowMs: number = Date.now()): Promise<void> {
    const runtime = await getRuntimeState();
    const persisted = normalizePersistedGrace(runtime.grace);

    // Drop entries we could not restore (legacy bare timestamps, corrupt
    // values) so they do not linger in storage across restarts.
    for (const domain of Object.keys(runtime.grace ?? {})) {
        if (!persisted.has(domain)) {
            await setPersistedGraceEnd(domain, null);
        }
    }

    for (const [domain, grace] of persisted) {
        if (nowMs >= grace.endsAt) {
            console.log(`[TimeWarden] Restored expired grace for ${domain} — blocking now`);
            await blockDomain(domain, grace.periodDate);
            continue;
        }

        activeGrace.set(domain, grace);

        const alarmName = `${GRACE_ALARM_PREFIX}${domain}`;
        const existing = await browser.alarms.get(alarmName);
        if (!existing || existing.scheduledTime !== grace.endsAt) {
            browser.alarms.create(alarmName, { when: grace.endsAt });
        }

        console.log(
            `[TimeWarden] Restored grace period for ${domain} (period ${grace.periodDate})`,
        );
    }
}

/**
 * Handle grace period end alarm.
 * Block the period the grace was started in — which is the current period
 * unless a reset happened in between.
 */
export async function handleGraceEndAlarm(alarmName: string): Promise<void> {
    const domain = alarmName.slice(GRACE_ALARM_PREFIX.length);
    const grace = activeGrace.get(domain);
    activeGrace.delete(domain);
    await setPersistedGraceEnd(domain, null);
    await blockDomain(domain, grace?.periodDate);
}

/**
 * Cancel an active grace period for a domain: drop the in-memory entry, its
 * alarm, and its persisted copy. Called when the domain's period resets, so a
 * stale grace cannot block the new period.
 */
export async function cancelGracePeriod(domain: string): Promise<void> {
    const hadGrace = activeGrace.delete(domain);
    await browser.alarms.clear(`${GRACE_ALARM_PREFIX}${domain}`);
    await setPersistedGraceEnd(domain, null);
    if (hadGrace) {
        console.log(`[TimeWarden] Cancelled grace period for ${domain}`);
    }
}

/**
 * Clear every grace period: in-memory entries and all pending grace-end
 * alarms. The persisted `runtimeState.grace` copy is cleared separately by
 * the caller together with the pause state (one storage write).
 */
export async function clearAllGracePeriods(): Promise<void> {
    activeGrace.clear();

    const alarms = await browser.alarms.getAll();
    await Promise.all(
        alarms
            .filter((alarm) => alarm.name.startsWith(GRACE_ALARM_PREFIX))
            .map((alarm) => browser.alarms.clear(alarm.name)),
    );
}

/**
 * Get the period date of a domain's active grace period, if any.
 */
export function getGracePeriodDate(domain: string): string | undefined {
    return activeGrace.get(domain)?.periodDate;
}

/**
 * Check if an alarm name is a grace-end alarm.
 */
export function isGraceEndAlarm(alarmName: string): boolean {
    return alarmName.startsWith(GRACE_ALARM_PREFIX);
}

// ============================================================
// Blocking
// ============================================================

/**
 * Block a domain: mark as blocked in storage, redirect all tabs.
 *
 * `periodDate` attributes the block to the period the grace was started in.
 * If that period has already reset, only the old period is marked blocked (for
 * stats accuracy) — the current period is left alone and no tab is redirected.
 * Without `periodDate`, the domain's current period is blocked as before.
 */
export async function blockDomain(domain: string, periodDate?: string): Promise<void> {
    // Clear grace state first so a removed/disabled domain cannot leave a
    // stale persisted grace entry behind.
    activeGrace.delete(domain);
    await setPersistedGraceEnd(domain, null);

    // Mark as blocked in storage
    const config = await getDomainConfig(domain);
    if (!config) return;

    const settings = await getGlobalSettings();
    const currentPeriodDate = getCurrentPeriodDate(config, settings.resetTime);
    const redirect = periodDate == null || shouldRedirectForGrace(periodDate, currentPeriodDate);
    const targetDate = redirect ? currentPeriodDate : periodDate;

    await updateDomainUsage(domain, targetDate, (u) => {
        u.blocked = true;
        u.blockedAt = new Date().toISOString();
        return u;
    });

    if (!redirect) {
        console.log(
            `[TimeWarden] Grace for ${domain} ended after its period (${periodDate}) — marked that period only`,
        );
        return;
    }

    // Redirect all open tabs of this domain to the blocked page
    await redirectDomainTabs(domain);

    // A rule hitting its own limit can exhaust a shared group budget; block
    // the other members that now qualify.
    await redirectExhaustedGroupMembers(domain);

    console.log(`[TimeWarden] Blocked ${domain}`);
}

/**
 * Redirect every open tab whose URL matches a newly blocked rule to the
 * blocked page for that rule.
 *
 * Matching by URL (not just by the tab -> rule map) is required because a tab
 * on a more specific rule (e.g. `youtube.com/shorts`) is still blocked when a
 * broader rule (`youtube.com`) becomes blocked.
 */
export async function redirectDomainTabs(rule: string): Promise<void> {
    const tabIds = new Set<number>();
    const tabUrls = new Map<number, string>();

    // Tabs matching the rule by URL, including tabs tracked under a more
    // specific rule.
    const seenTabs = new Set<number>();
    const allTabs = await browser.tabs.query({});
    for (const tab of allTabs) {
        if (tab.id == null || !tab.url) continue;
        seenTabs.add(tab.id);
        if (matchingRules(tab.url, [rule]).length > 0) {
            tabIds.add(tab.id);
            tabUrls.set(tab.id, tab.url);
        }
    }

    // Fall back to the in-memory maps for tabs the query did not return.
    const tracking = activeTracking.get(rule);
    if (tracking) {
        for (const [tabId] of tracking.tabs) {
            if (!seenTabs.has(tabId)) tabIds.add(tabId);
        }
    }
    for (const [tabId, tabRule] of tabDomainMap) {
        if (tabRule === rule && !seenTabs.has(tabId)) {
            tabIds.add(tabId);
        }
    }

    // Redirect each tab, keeping the original URL for a continue link when the
    // tab was found by URL (tabs only known from the in-memory maps have none).
    for (const tabId of tabIds) {
        try {
            await browser.tabs.update(tabId, { url: getBlockedPageUrl(rule, tabUrls.get(tabId)) });
        } catch (err) {
            console.warn(`[TimeWarden] Failed to redirect tab ${tabId}:`, err);
        }
    }
}

// ============================================================
// Navigation Interception
// ============================================================

/**
 * Check if a tab navigation should be intercepted (domain is blocked).
 * Called from the tabs.onUpdated handler in index.ts.
 *
 * Returns the blocked page URL if the navigation should be blocked, null otherwise.
 */
export async function checkNavigationBlock(_tabId: number, url: string): Promise<string | null> {
    // Don't intercept blocked page itself or extension pages
    if (
        url.startsWith(browser.runtime.getURL('')) ||
        url.startsWith('about:') ||
        url.startsWith('moz-extension:') ||
        url.startsWith('chrome-extension:')
    ) {
        return null;
    }

    const trackedDomains = getCachedTrackedDomains();
    const matches = matchingRules(url, trackedDomains);
    if (matches.length === 0) return null;

    const now = new Date();

    // Resolve each matching rule's blocked state. A rule in its own grace
    // period is shielded for its own budgets, but it does not shield the URL
    // from another matching rule that is blocked — and grace never hides a
    // scheduled or focus block, so a shielded rule is re-resolved without its
    // budget reasons instead of being treated as unblocked.
    const blockedByRule = new Map<string, boolean>();
    for (const rule of matches) {
        const state = await getBlockStatePastGrace(rule, await getRuleBlockState(rule, now), now);
        blockedByRule.set(rule, state !== null);
    }

    const blockingRule = findBlockingRule(url, matches, (rule) => blockedByRule.get(rule) === true);
    return blockingRule ? getBlockedPageUrl(blockingRule, url) : null;
}

/**
 * Navigation interception listener for tabs.onUpdated.
 * Redirects to blocked page if the domain is blocked.
 */
export function handleNavigationCheck(
    _tabId: number,
    changeInfo: Record<string, unknown>,
    _tab: browser.tabs.Tab,
): void {
    if (typeof changeInfo.url !== 'string') return;

    // Fire-and-forget async check
    checkNavigationBlock(_tabId, changeInfo.url)
        .then((blockedUrl) => {
            if (blockedUrl) {
                browser.tabs.update(_tabId, { url: blockedUrl }).catch((err) => {
                    console.warn(`[TimeWarden] Failed to redirect blocked navigation:`, err);
                });
            }
        })
        .catch((err) => {
            console.error('[TimeWarden] Navigation block check error:', err);
        });
}

// ============================================================
// Startup Enforcement
// ============================================================

/**
 * Enforce existing blocks on startup.
 * Check all open tabs against blocked domains and redirect any matches.
 * `getRuleBlockState` covers all three reasons, so an active focus session
 * redirects every enabled site here as well.
 */
export async function enforceExistingBlocks(): Promise<void> {
    // Collect every rule that is blocked right now — daily limit, blocked
    // hours or focus mode — and redirect its tabs.
    const configs = await getDomainConfigs();
    const now = new Date();
    const blockedRules: string[] = [];

    for (const config of configs) {
        if (!config.enabled) continue;
        const state = await getBlockStatePastGrace(
            config.domain,
            await getRuleBlockState(config.domain, now),
            now,
        );
        if (state) blockedRules.push(config.domain);
    }

    if (blockedRules.length === 0) return;

    const allTabs = await browser.tabs.query({});

    for (const tab of allTabs) {
        if (!tab.id || !tab.url) continue;

        // Skip extension pages
        if (
            tab.url.startsWith(browser.runtime.getURL('')) ||
            tab.url.startsWith('about:') ||
            tab.url.startsWith('moz-extension:') ||
            tab.url.startsWith('chrome-extension:')
        ) {
            continue;
        }

        // Any matching blocked rule blocks the URL; use the most specific one
        // as the blocked page's rule.
        const blockingRule = findBlockingRule(tab.url, blockedRules, () => true);
        if (blockingRule) {
            const blockedUrl = getBlockedPageUrl(blockingRule, tab.url);
            try {
                await browser.tabs.update(tab.id, { url: blockedUrl });
                console.log(`[TimeWarden] Redirected tab ${tab.id} (${blockingRule}) on startup`);
            } catch (err) {
                console.warn(`[TimeWarden] Failed to redirect tab ${tab.id} on startup:`, err);
            }
        }
    }
}

// ============================================================
// Grace Period Queries
// ============================================================

/**
 * Check if a domain is currently in its grace period.
 */
export function isDomainInGracePeriod(domain: string): boolean {
    const grace = activeGrace.get(domain);
    if (!grace) return false;
    if (Date.now() >= grace.endsAt) {
        // Grace expired but alarm hasn't fired yet — clean up
        activeGrace.delete(domain);
        return false;
    }
    return true;
}

/**
 * Get remaining grace period seconds for a domain (0 if not in grace).
 */
export function getGraceRemainingSeconds(domain: string): number {
    const grace = activeGrace.get(domain);
    if (!grace) return 0;
    const remaining = (grace.endsAt - Date.now()) / 1000;
    return Math.max(0, Math.floor(remaining));
}

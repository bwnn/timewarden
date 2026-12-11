/**
 * The engine: one in-memory view of config + runtime + today's day and the
 * finished history, and one serialized command queue over it.
 *
 * Every browser event, alarm and message becomes a command. Commands run one
 * at a time (the queue is a promise chain), never await the queue themselves,
 * and finish with `reconcile()`: roll the day over, start/stop tracking, start
 * grace, apply blocks, send notifications, end an exemption, persist what
 * changed, update the badge and arm a single `tick` alarm for the next moment
 * anything could change without an event.
 *
 * The background is the only writer of `runtime`, `today` and `history`.
 * Persisting only changed keys keeps the 30 s flush cheap and avoids storage
 * storms from the one-second badge refreshes.
 */

import { parseBackup } from '../core/backup';
import { DEFAULT_CONFIG, MAX_HISTORY_DAYS } from '../core/defaults';
import { type Evaluation, evaluate, isUrlBlocked } from '../core/evaluate';
import { extendFocus, extendFocusBy, FOCUS_EXTEND_MINUTES } from '../core/focus';
import {
    type Command,
    type CommandResponse,
    type CommandResult,
    parseCommand,
} from '../core/messages';
import type { BlockReason, Config, OpenSession, Rule, Runtime, TrackReason } from '../core/model';
import { dueNotifications, graceMessage } from '../core/notify';
import { addDays, dayFor, dayStartMs, nextResetMs } from '../core/periods';
import { matchingRules, rulesForUrl } from '../core/rules';
import { closeOpen } from '../core/sessions';
import { emptyDay, loadConfig, loadRuntime, saveConfig, saveRuntime } from '../core/storage';
import { validateConfig } from '../core/validate';
import { type BadgeState, badgeFor } from './badge';
import { DayStore } from './days';
import { createEffects, type SideEffects } from './effects';
import { TabTracker } from './tracker';
import { isHttpUrl, withoutFragment } from './url';

const TICK_ALARM = 'tick';
const FLUSH_ALARM = 'flush';
const FLUSH_PERIOD_MINUTES = 0.5;
const IDLE_DETECTION_SECONDS = 60;

/** A reconcile may need another pass after an exemption ends or a block lands. */
const MAX_RECONCILE_PASSES = 3;

interface EngineDeps {
    /** Clock, injectable for tests. */
    now?: () => number;
    /** Browser side effects, injectable for tests. */
    effects?: SideEffects;
}

interface DesiredTracking {
    rule: Rule;
    site: string;
    reason: TrackReason;
}

/**
 * `storage.session` key marking that this browser session already ran the
 * engine. `storage.session` is cleared when the browser exits, so a missing
 * marker means persisted sessions predate a browser restart.
 */
const SESSION_MARKER_KEY = 'engineSession';

/**
 * Longest gap credited to a session that survived an event-page unload. The
 * 30 s flush alarm wakes the page well within this; a longer gap means the
 * machine slept, and that time was not spent on the site.
 */
const MAX_RESUME_GAP_MS = 5 * 60_000;

function isBudgetBlock(reason: BlockReason | undefined): boolean {
    return reason === 'limit' || reason === 'weekly';
}

function notificationId(ruleId: string, keys: readonly string[]): string {
    return `tw:${ruleId}:${keys.join('+')}`;
}

export class Engine {
    private readonly now: () => number;
    private readonly effects: SideEffects;
    private readonly tracker = new TabTracker();
    private readonly store: DayStore;

    private config: Config;
    private runtime: Runtime;
    private today = '';
    private runtimeDirty = false;

    /**
     * Rule ids blocked by their budget (limit or weekly) as of the last
     * reconcile; counts each budget block start once. Schedule and focus
     * blocks are not counted: they say nothing about usage, and recording
     * them would create day entries that snapshot limits early.
     */
    private blockedRules = new Set<string>();
    private tickAt: number | null = null;
    private lastBadge: BadgeState | null = null;
    private badgeTimer: ReturnType<typeof setTimeout> | null = null;

    private initPromise: Promise<void> | null = null;
    private queue: Promise<void> = Promise.resolve();

    constructor(deps: EngineDeps = {}) {
        this.now = deps.now ?? Date.now;
        this.effects = deps.effects ?? createEffects();
        this.config = structuredClone(DEFAULT_CONFIG);
        this.runtime = { open: [], exemption: null, grace: [], focus: null };
        this.store = new DayStore((ruleId) => this.ruleById(ruleId));
    }

    // ---------------------------------------------------------------------
    // Entry points — every browser event forwards to one of these.
    // ---------------------------------------------------------------------

    /** Memoized startup: load state, recover tabs, reconcile once. */
    init(): Promise<void> {
        if (!this.initPromise) {
            this.initPromise = this.load().catch((error) => {
                this.initPromise = null;
                throw error;
            });
        }
        return this.initPromise;
    }

    startup(): Promise<void> {
        return this.enqueue(async () => {
            await this.init();
            await this.reconcile(this.now());
        });
    }

    tabActivated(info: { tabId: number; windowId: number }): Promise<void> {
        return this.enqueue(async () => {
            await this.init();
            if (!this.tracker.tab(info.tabId)) {
                const tab = await browser.tabs.get(info.tabId).catch(() => null);
                if (tab) this.tracker.setTab(info.tabId, tab);
            }
            this.tracker.activate(info.tabId, info.windowId);
            await this.reconcile(this.now());
        });
    }

    tabUpdated(
        tabId: number,
        changeInfo: Record<string, unknown>,
        tab?: browser.tabs.Tab,
    ): Promise<void> {
        return this.enqueue(async () => {
            await this.init();
            const before = this.tracker.urlOf(tabId) ?? '';
            this.tracker.update(tabId, changeInfo, tab);
            const now = this.now();
            const after = this.tracker.urlOf(tabId) ?? '';

            if (typeof changeInfo.url === 'string' && after && after !== before) {
                await this.rolloverIfNeeded(now);
                this.countVisits(before, after);
                await this.redirectIfBlocked(tabId, now);
            }

            await this.reconcile(now);
        });
    }

    tabRemoved(tabId: number): Promise<void> {
        return this.enqueue(async () => {
            await this.init();
            this.tracker.remove(tabId);
            await this.reconcile(this.now());
        });
    }

    windowFocused(windowId: number): Promise<void> {
        return this.enqueue(async () => {
            await this.init();
            this.tracker.focusWindow(windowId);
            await this.reconcile(this.now());
        });
    }

    idleChanged(state: browser.idle.IdleState): Promise<void> {
        return this.enqueue(async () => {
            await this.init();
            this.tracker.setIdle(state !== 'active');
            await this.reconcile(this.now());
        });
    }

    alarm(name: string): Promise<void> {
        return this.enqueue(async () => {
            await this.init();
            const now = this.now();
            // A fired tick alarm is gone. It can fire a few ms early, so the
            // next change may be the same instant; forget it to re-arm.
            if (name === TICK_ALARM) this.tickAt = null;
            if (name === FLUSH_ALARM) {
                await this.rolloverIfNeeded(now);
                this.flushAll(now);
            }
            await this.reconcile(now);
        });
    }

    configChanged(raw: unknown): Promise<void> {
        return this.enqueue(async () => {
            await this.init();
            const result = validateConfig(raw);
            if (!result.ok) {
                const first = result.errors[0];
                console.warn(
                    '[TimeWarden] Ignoring invalid config',
                    first ? `${first.path}: ${first.message}` : result.errors,
                );
                return;
            }

            this.config = result.value;
            const now = this.now();
            await this.rolloverIfNeeded(now);
            await this.reconcile(now);
        });
    }

    notificationClicked(): Promise<void> {
        return this.enqueue(() => this.effects.openDashboard());
    }

    message(raw: unknown): Promise<CommandResponse> {
        const command = parseCommand(raw);
        if (!command) return Promise.resolve({ ok: false, error: 'Unknown command' });
        return this.enqueue(async () => {
            await this.init();
            return this.runCommand(command);
        });
    }

    /** Force a full reconcile (tests, and a cheap wake-up for any event). */
    reconcileNow(): Promise<void> {
        return this.enqueue(async () => {
            await this.init();
            await this.reconcile(this.now());
        });
    }

    /** Flush in-flight time and persist (tests; the `flush` alarm does this). */
    flushNow(): Promise<void> {
        return this.alarm(FLUSH_ALARM);
    }

    /** Drop the badge refresh timer so tests can end cleanly. */
    dispose(): void {
        if (this.badgeTimer !== null) clearTimeout(this.badgeTimer);
        this.badgeTimer = null;
    }

    /**
     * Serialize a command behind every earlier one. The chain itself never
     * rejects, so one failed command cannot wedge the queue; callers still get
     * the real rejection through the returned promise.
     */
    private enqueue<T>(task: () => Promise<T>): Promise<T> {
        const run = this.queue.then(task);
        this.queue = run.then(
            () => undefined,
            () => undefined,
        );
        return run;
    }

    // ---------------------------------------------------------------------
    // Loading
    // ---------------------------------------------------------------------

    private async load(): Promise<void> {
        this.config = await loadConfig();
        this.runtime = await loadRuntime();
        const now = this.now();
        // Anchor to the stored day; when the reset passed while the page was
        // unloaded, the first reconcile rolls over from it.
        this.today = await this.store.load(dayFor(now, this.config.settings.resetTime));
        await this.dropStaleSessions(now);

        const idle = await browser.idle
            .queryState(IDLE_DETECTION_SECONDS)
            .catch(() => 'active' as const);
        this.tracker.setIdle(idle !== 'active');
        await this.tracker.recover();

        // Seed the blocked set so a block that outlived the last page is not
        // counted as a new block start.
        this.blockedRules = this.blockedRuleIds(now);
        this.effects.schedulePeriodicAlarm(FLUSH_ALARM, FLUSH_PERIOD_MINUTES);
        // The tick alarm belongs to this page's evaluation; reconcile re-arms it.
        await this.effects.clearAlarm(TICK_ALARM);
        this.tickAt = null;
        await this.reconcile(now);
    }

    /**
     * Persisted sessions resume after an event-page unload, but must not
     * credit time from before a browser restart or across a machine sleep.
     * Such sessions end at their last flush; nothing past it is counted.
     */
    private async dropStaleSessions(now: number): Promise<void> {
        const marker = await browser.storage.session
            .get(SESSION_MARKER_KEY)
            .catch((): Record<string, unknown> => ({}));
        const sameBrowserSession = SESSION_MARKER_KEY in marker;
        if (!sameBrowserSession) {
            await browser.storage.session.set({ [SESSION_MARKER_KEY]: true }).catch(() => {});
        }

        const kept: OpenSession[] = [];
        for (const open of this.runtime.open) {
            if (sameBrowserSession && now - open.lastSeen <= MAX_RESUME_GAP_MS) {
                kept.push(open);
                continue;
            }
            const closed = closeOpen(open, open.lastSeen);
            if (closed) this.store.record(closed, this.config.settings.resetTime);
            this.runtimeDirty = true;
        }
        this.runtime.open = kept;

        const exemption = this.runtime.exemption;
        if (!exemption) return;
        if (!sameBrowserSession) {
            // Tab ids do not survive a browser restart.
            this.runtime.exemption = null;
            this.runtimeDirty = true;
        } else if (
            exemption.countingSince !== null &&
            now - exemption.countingSince > MAX_RESUME_GAP_MS
        ) {
            exemption.countingSince = null;
            this.runtimeDirty = true;
        }
    }

    // ---------------------------------------------------------------------
    // Reconcile
    // ---------------------------------------------------------------------

    private async reconcile(now: number): Promise<void> {
        await this.rolloverIfNeeded(now);
        this.clearExpiredFocus(now);

        // Grace is decided from the sessions that existed before this pass, so
        // the stop that starts the grace is not mistaken for a new session.
        this.startGracePeriods(now);

        for (let pass = 0; pass < MAX_RECONCILE_PASSES; pass += 1) {
            const trackingChanged = this.applyTracking(this.evaluate(now), now);
            const blocksChanged = await this.applyBlocks(now);
            this.applyNotifications(this.evaluate(now));
            const exemptionChanged = this.applyExemption(now);
            if (!trackingChanged && !blocksChanged && !exemptionChanged) break;
        }

        await this.persist();
        const ev = this.evaluate(now);
        await this.updateBadge(ev, now);
        await this.scheduleTick(ev);
    }

    private evaluate(now: number): Evaluation {
        return evaluate({
            config: this.config,
            days: this.store.days(),
            runtime: this.runtime,
            now,
        });
    }

    private blockedRuleIds(now: number): Set<string> {
        const ev = this.evaluate(now);
        const ids = new Set<string>();
        for (const status of Object.values(ev.rules)) {
            if (isBudgetBlock(status.block?.reason)) ids.add(status.ruleId);
        }
        return ids;
    }

    private clearExpiredFocus(now: number): void {
        const focus = this.runtime.focus;
        if (focus && focus.endsAt <= now) {
            this.runtime.focus = null;
            this.runtimeDirty = true;
        }
    }

    /**
     * Start grace for rules whose budget ran out while they were tracked.
     * Grace shields only the budget reasons and starts at most once per rule
     * per day; with `graceSeconds === 0` the block applies immediately. The
     * entry stays until rollover, so grace cannot start twice in one day.
     */
    private startGracePeriods(now: number): void {
        const graceSeconds = this.config.settings.graceSeconds;
        if (graceSeconds <= 0) return;

        const ev = this.evaluate(now);
        const ruleIds = new Set(this.runtime.open.map((open) => open.ruleId));
        for (const ruleId of ruleIds) {
            const status = ev.rules[ruleId];
            const reason = status?.block?.reason;
            if (reason !== 'limit' && reason !== 'weekly') continue;
            if (this.runtime.grace.some((entry) => entry.ruleId === ruleId)) continue;

            this.runtime.grace.push({
                ruleId,
                endsAt: Math.min(
                    now + graceSeconds * 1_000,
                    nextResetMs(now, this.config.settings.resetTime),
                ),
            });
            this.runtimeDirty = true;

            if (!this.config.settings.notifications.enabled) continue;
            const rule = this.ruleById(ruleId);
            if (!rule) continue;
            const text = graceMessage(rule, graceSeconds);
            void this.effects.notify(`tw:grace:${ruleId}`, text.title, text.message);
        }
    }

    /** Step 2–3: derive the desired sessions from tabs and apply the delta. */
    private applyTracking(ev: Evaluation, now: number): boolean {
        const desired = this.desiredTracking(ev, now);
        const next: OpenSession[] = [];
        let changed = false;

        for (const open of this.runtime.open) {
            const want = desired.get(open.ruleId);
            if (!want) {
                this.closeSession(open, now);
                changed = true;
                continue;
            }
            if (open.site !== want.site) {
                // Close the stretch at the switch and start the new one at the
                // same instant, so the two form one run.
                this.closeSession(open, now);
                next.push(this.openSession(want, now));
                changed = true;
                continue;
            }
            if (open.reason !== want.reason) {
                open.reason = want.reason;
                changed = true;
            }
            next.push(open);
        }

        for (const [ruleId, want] of desired) {
            if (next.some((open) => open.ruleId === ruleId)) continue;
            next.push(this.openSession(want, now));
            changed = true;
        }

        if (changed) {
            this.runtime.open = next;
            this.runtimeDirty = true;
        }
        return changed;
    }

    private desiredTracking(ev: Evaluation, now: number): Map<string, DesiredTracking> {
        const desired = new Map<string, DesiredTracking>();
        const exemption = this.runtime.exemption;
        const activeExemptionTab = exemption && exemption.startsAt <= now ? exemption.tabId : null;

        for (const tab of this.tracker.countingTabs()) {
            if (
                tab.tabId === activeExemptionTab &&
                exemption &&
                withoutFragment(tab.url) === exemption.url
            ) {
                continue;
            }

            for (const { rule, pattern } of rulesForUrl(tab.url, this.config.rules)) {
                const status = ev.rules[rule.id];
                if (!status || status.block || status.grace) continue;

                const existing = desired.get(rule.id);
                if (existing) {
                    // Focused wins over audible for the session's reason and site.
                    if (existing.reason === 'audible' && tab.reason === 'focused') {
                        existing.reason = 'focused';
                        existing.site = pattern;
                    }
                    continue;
                }
                desired.set(rule.id, { rule, site: pattern, reason: tab.reason });
            }
        }

        return desired;
    }

    private openSession(want: DesiredTracking, now: number): OpenSession {
        // Make sure today's RuleDay exists so the limits are snapshotted.
        this.store.ruleDay(this.today, want.rule);
        return {
            ruleId: want.rule.id,
            site: want.site,
            reason: want.reason,
            start: now,
            lastSeen: now,
        };
    }

    private closeSession(open: OpenSession, at: number): void {
        const closed = closeOpen(open, at);
        if (closed) this.store.record(closed, this.config.settings.resetTime);
    }

    private flushAll(now: number): void {
        for (const open of this.runtime.open) {
            open.lastSeen = now;
        }
        this.runtimeDirty = true;
        // Keep the exemption allowance current for the UI and for a restart;
        // the tab keeps charging from the new anchor.
        this.flushExemption(now, true);
    }

    /** Step 4 (blocks): count new block starts and redirect blocked tabs. */
    private async applyBlocks(now: number): Promise<boolean> {
        const ev = this.evaluate(now);
        const blockedNow = new Set<string>();
        let changed = false;

        for (const status of Object.values(ev.rules)) {
            if (!isBudgetBlock(status.block?.reason)) continue;
            blockedNow.add(status.ruleId);
            if (this.blockedRules.has(status.ruleId)) continue;

            const rule = this.ruleById(status.ruleId);
            if (!rule) continue;
            this.store.ruleDay(this.today, rule).blocks += 1;
            changed = true;
        }

        this.blockedRules = blockedNow;
        await this.redirectBlockedTabs(ev);
        return changed;
    }

    private async redirectBlockedTabs(ev: Evaluation): Promise<void> {
        for (const { tabId, tab } of this.tracker.entries()) {
            if (!isHttpUrl(tab.url)) continue;
            const blocked = isUrlBlocked(tab.url, this.config, ev);
            if (!blocked) continue;

            const target = await this.effects.redirectToBlocked(tabId, blocked.rule.id, tab.url);
            if (target) this.tracker.setTab(tabId, { ...tab, url: target });
        }
    }

    private applyNotifications(ev: Evaluation): void {
        for (const due of dueNotifications(this.config, this.store.days(), ev)) {
            void this.effects.notify(notificationId(due.ruleId, due.keys), due.title, due.message);

            const rule = this.ruleById(due.ruleId);
            if (!rule) continue;
            const ruleDay = this.store.ruleDay(this.today, rule);
            for (const key of due.keys) {
                if (!ruleDay.notified.includes(key)) ruleDay.notified.push(key);
            }
        }
    }

    /**
     * Step 4 (exemption): charge exempt time to the allowance while the tab
     * counts, and end the exemption when it no longer applies.
     */
    private applyExemption(now: number): boolean {
        const exemption = this.runtime.exemption;
        if (!exemption) return false;

        const tab = this.tracker.tab(exemption.tabId);
        let end = !tab;
        if (tab && withoutFragment(tab.url) !== exemption.url) end = true;

        if (!end) {
            const ev = this.evaluate(now);
            for (const { rule } of rulesForUrl(exemption.url, this.config.rules)) {
                const status = ev.rules[rule.id];
                if (status?.block || status?.grace) {
                    end = true;
                    break;
                }
            }
        }

        let changed = false;
        if (!end && exemption.startsAt <= now) {
            const counting = this.tracker
                .countingTabs()
                .some((candidate) => candidate.tabId === exemption.tabId);

            if (counting && exemption.countingSince === null) {
                exemption.countingSince = now;
                this.runtimeDirty = true;
                changed = true;
            } else if (!counting && exemption.countingSince !== null) {
                this.flushExemption(now);
                changed = true;
            }

            if (this.evaluate(now).exemptLeftSeconds <= 0) end = true;
        }

        if (end) {
            this.flushExemption(now);
            this.runtime.exemption = null;
            this.runtimeDirty = true;
            changed = true;
        }
        return changed;
    }

    private flushExemption(now: number, keepCounting = false): void {
        const exemption = this.runtime.exemption;
        if (!exemption || exemption.countingSince === null) return;
        const day = this.store.todayDay();
        const seconds = Math.max(0, (now - exemption.countingSince) / 1_000);
        // Never record more than the allowance: the excess belongs to a block,
        // not to exhausted exemption time.
        const remaining = Math.max(
            0,
            this.config.settings.exemption.allowanceSeconds - day.exemptSeconds,
        );
        day.exemptSeconds += Math.min(seconds, remaining);
        this.store.mark(this.today);
        exemption.countingSince = keepCounting ? now : null;
        this.runtimeDirty = true;
    }

    // ---------------------------------------------------------------------
    // Day rollover
    // ---------------------------------------------------------------------

    private async rolloverIfNeeded(now: number): Promise<void> {
        const next = dayFor(now, this.config.settings.resetTime);
        if (next === this.today) return;

        const oldDayEnd = dayStartMs(addDays(this.today, 1), this.config.settings.resetTime);
        const cut = Math.min(now, oldDayEnd);
        const previous = this.runtime.open;

        for (const open of previous) this.closeSession(open, cut);
        this.flushExemption(cut);
        this.runtime.exemption = null;
        this.runtime.grace = [];
        this.runtime.open = [];
        this.runtimeDirty = true;

        this.today = next;
        this.store.rollover(next);

        // Reopen every session that was live at the boundary, starting exactly
        // at it, and snapshot the new day's limits. The reconcile that follows
        // closes the ones the tabs no longer want at `now`, so the time between
        // the reset and this event still counts.
        const reopened: OpenSession[] = [];
        for (const open of previous) {
            reopened.push({
                ruleId: open.ruleId,
                site: open.site,
                reason: open.reason,
                start: cut,
                lastSeen: cut,
            });
            const rule = this.ruleById(open.ruleId);
            if (rule) this.store.ruleDay(next, rule);
        }
        this.runtime.open = reopened;
        this.blockedRules = new Set();

        await this.store.persist();
    }

    // ---------------------------------------------------------------------
    // Persistence
    // ---------------------------------------------------------------------

    private async persist(): Promise<void> {
        if (this.runtimeDirty) {
            await saveRuntime(this.runtime);
            this.runtimeDirty = false;
        }
        await this.store.persist();
    }

    private ruleById(ruleId: string): Rule | undefined {
        return this.config.rules.find((rule) => rule.id === ruleId);
    }

    // ---------------------------------------------------------------------
    // Navigation
    // ---------------------------------------------------------------------

    /** A visit is a move into a rule the tab was not in before. */
    private countVisits(beforeUrl: string, afterUrl: string): void {
        const before = new Set(matchingRules(beforeUrl, this.config.rules).map((rule) => rule.id));
        for (const rule of matchingRules(afterUrl, this.config.rules)) {
            if (before.has(rule.id)) continue;
            this.store.ruleDay(this.today, rule).visits += 1;
        }
    }

    private async redirectIfBlocked(tabId: number, now: number): Promise<void> {
        const url = this.tracker.urlOf(tabId);
        if (!url || !isHttpUrl(url)) return;

        // In-memory evaluation only: a navigation must not wait on storage.
        const blocked = isUrlBlocked(url, this.config, this.evaluate(now));
        if (!blocked) return;

        const target = await this.effects.redirectToBlocked(tabId, blocked.rule.id, url);
        if (!target) return;
        const tab = this.tracker.tab(tabId);
        if (tab) this.tracker.setTab(tabId, { ...tab, url: target });
    }

    // ---------------------------------------------------------------------
    // Badge and alarms
    // ---------------------------------------------------------------------

    private async updateBadge(ev: Evaluation, now: number): Promise<void> {
        const badge = badgeFor({
            config: this.config,
            runtime: this.runtime,
            tracker: this.tracker,
            evaluation: ev,
            now,
        });
        if (badge.text !== this.lastBadge?.text || badge.color !== this.lastBadge?.color) {
            this.lastBadge = badge;
            await this.effects.setBadge(badge.text, badge.color);
        }
        this.scheduleBadgeRefresh(badge.countdown);
    }

    /**
     * A visible seconds countdown (grace, exemption, under a minute left)
     * needs a refresh between reconciles; nothing else does.
     */
    private scheduleBadgeRefresh(countdown: boolean): void {
        if (this.badgeTimer !== null) clearTimeout(this.badgeTimer);
        this.badgeTimer = null;
        if (!countdown) return;

        this.badgeTimer = setTimeout(() => {
            this.badgeTimer = null;
            this.enqueue(async () => {
                await this.init();
                await this.reconcile(this.now());
            }).catch((error) => console.error('[TimeWarden] Badge refresh failed', error));
        }, 1_000);
    }

    private async scheduleTick(ev: Evaluation): Promise<void> {
        const next = ev.nextChangeAt;
        if (next === null) {
            if (this.tickAt === null) return;
            this.tickAt = null;
            await this.effects.clearAlarm(TICK_ALARM);
            return;
        }
        if (next === this.tickAt) return;
        this.tickAt = next;
        this.effects.scheduleAlarm(TICK_ALARM, next);
    }

    // ---------------------------------------------------------------------
    // Commands
    // ---------------------------------------------------------------------

    private async runCommand(command: Command): Promise<CommandResponse> {
        const now = this.now();
        switch (command.type) {
            case 'exempt.start':
                return this.startExemption(command.tabId, now);
            case 'exempt.end':
                await this.endExemption(now);
                return { ok: true };
            case 'focus.start':
                this.runtime.focus = extendFocus(this.runtime.focus, command.minutes, now);
                this.runtimeDirty = true;
                await this.reconcile(now);
                return { ok: true };
            case 'focus.extend':
                this.runtime.focus = extendFocusBy(this.runtime.focus, FOCUS_EXTEND_MINUTES, now);
                this.runtimeDirty = true;
                await this.reconcile(now);
                return { ok: true };
            case 'focus.end':
                this.runtime.focus = null;
                this.runtimeDirty = true;
                await this.reconcile(now);
                return { ok: true };
            case 'backup.import':
                return this.importBackup(command.json, command.includeDays, now);
        }
    }

    private async startExemption(
        tabId: number,
        now: number,
    ): Promise<CommandResult<'exempt.start'>> {
        if (this.runtime.exemption) return { ok: false, reason: 'already-exempt' };

        const tab = this.tracker.tab(tabId);
        if (!tab) return { ok: false, reason: 'not-tracked-site' };
        const url = withoutFragment(tab.url);
        const matches = rulesForUrl(url, this.config.rules);
        if (matches.length === 0) return { ok: false, reason: 'not-tracked-site' };

        const ev = this.evaluate(now);
        for (const { rule } of matches) {
            const status = ev.rules[rule.id];
            if (status?.block) return { ok: false, reason: 'blocked' };
            if (status?.grace) return { ok: false, reason: 'in-grace' };
        }
        if (ev.exemptLeftSeconds <= 0) return { ok: false, reason: 'no-allowance' };

        this.runtime.exemption = {
            tabId,
            url,
            startsAt: now + this.config.settings.exemption.delaySeconds * 1_000,
            countingSince: null,
        };
        this.runtimeDirty = true;
        await this.reconcile(now);
        return { ok: true };
    }

    private async endExemption(now: number): Promise<void> {
        if (!this.runtime.exemption) return;
        this.flushExemption(now);
        this.runtime.exemption = null;
        this.runtimeDirty = true;
        await this.reconcile(now);
    }

    private async importBackup(
        json: string,
        includeDays: boolean,
        now: number,
    ): Promise<{ ok: true; rules: number; days: number } | { ok: false; error: string }> {
        const parsed = parseBackup(json);
        if (!parsed.ok) return { ok: false, error: parsed.error };
        const backup = parsed.backup;

        // Close every session before replacing state, so nothing can write
        // into the old days after the import.
        for (const open of this.runtime.open) this.closeSession(open, now);
        // Exempt time counted since the last flush is charged too, or the
        // import would hand that allowance back.
        this.flushExemption(now);
        await this.persist();

        // A focus session survives an import: a backup must not be a way out.
        this.runtime = { open: [], exemption: null, grace: [], focus: this.runtime.focus };
        this.runtimeDirty = true;

        this.config = { rules: backup.rules, settings: backup.settings };
        await saveConfig(this.config);
        this.today = dayFor(now, this.config.settings.resetTime);

        if (includeDays) {
            const dayHistory = backup.history ?? [];
            const todayDay =
                dayHistory.find((day) => day.date === this.today) ?? emptyDay(this.today);
            const earlier = dayHistory
                .filter((day) => day.date < this.today)
                .sort((a, b) => a.date.localeCompare(b.date))
                .slice(-MAX_HISTORY_DAYS);
            this.store.replace(todayDay, earlier);
            await this.store.persist();
        } else {
            this.today = await this.store.load(this.today);
        }

        this.blockedRules = this.blockedRuleIds(now);
        await this.reconcile(now);

        const days = includeDays ? (backup.history?.length ?? 0) : this.store.days().length;
        return { ok: true, rules: this.config.rules.length, days };
    }
}

export function createEngine(deps: EngineDeps = {}): Engine {
    return new Engine(deps);
}

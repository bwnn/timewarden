/**
 * In-memory `today` + finished `history` with dirty tracking.
 *
 * `DayStore` owns the current day and the history array, creates `RuleDay`
 * entries with their limit snapshots, and writes back only the keys that
 * actually changed. The background is the only writer of both keys, so nothing
 * here has to merge.
 */

import { MAX_HISTORY_DAYS } from '../core/defaults';
import type { Day, Rule, RuleDay, Session, Visit } from '../core/model';
import { addDays, dayFor, dayStartMs } from '../core/periods';
import {
    emptyDay,
    emptyRuleDay,
    loadHistory,
    loadToday,
    saveHistory,
    saveToday,
} from '../core/storage';

export class DayStore {
    private today: Day = emptyDay('');
    private history: Day[] = [];
    private dirtyToday = false;
    private dirtyHistory = false;

    /** `resolveRule` supplies the snapshot when a day entry is first created. */
    constructor(private readonly resolveRule: (ruleId: string) => Rule | undefined) {}

    /**
     * Load `today` and `history` and return the stored today's date (or
     * `fallbackDate` when nothing is stored). A stored today from an earlier
     * date is kept as today: the engine anchors to it so its first reconcile
     * runs a full rollover (sessions split at the reset, grace and exemption
     * cleared). A stored today from a later date (clock moved back) is rolled
     * straight to `fallbackDate`.
     */
    async load(fallbackDate: string): Promise<string> {
        const [storedToday, storedHistory] = await Promise.all([loadToday(), loadHistory()]);
        this.history = storedHistory;
        this.today = storedToday ?? emptyDay(fallbackDate);
        this.dirtyToday = false;
        this.dirtyHistory = false;
        if (this.today.date > fallbackDate) this.rollover(fallbackDate);
        return this.today.date;
    }

    /** History + today, for evaluate and notify. */
    days(): Day[] {
        return [...this.history, this.today];
    }

    todayDay(): Day {
        return this.today;
    }

    get(date: string): Day | undefined {
        if (date === this.today.date) return this.today;
        return this.history.find((day) => day.date === date);
    }

    /**
     * A rule's entry for a day. The first call on a day snapshots the limits
     * from the rule; later config edits do not change that snapshot.
     */
    ruleDay(date: string, rule: Rule): RuleDay {
        const day = this.dayForDate(date);
        const existing = day.rules.find((candidate) => candidate.ruleId === rule.id);
        if (existing) {
            this.mark(day.date);
            return existing;
        }
        const created = emptyRuleDay(rule);
        day.rules.push(created);
        this.mark(day.date);
        return created;
    }

    existingRuleDay(date: string, ruleId: string): RuleDay | null {
        return this.get(date)?.rules.find((candidate) => candidate.ruleId === ruleId) ?? null;
    }

    /**
     * Append a navigation to today, snapshotting a RuleDay for every entered
     * rule. Visits only ever go to today: a navigation cannot predate a reset.
     */
    addVisit(visit: Visit, entered: readonly Rule[]): void {
        this.today.visits.push(visit);
        for (const rule of entered) this.ruleDay(this.today.date, rule);
        this.mark(this.today.date);
    }

    /**
     * Append a closed stretch, splitting it at reset boundaries so each piece
     * goes to the day of its own date. Pieces older than the kept range are
     * dropped. The rule's `RuleDay` is created for each day touched; a rule
     * that no longer exists still records its session.
     */
    record(session: Session, resetTime: string): void {
        if (session.end <= session.start) return;

        const oldestKept = addDays(this.today.date, -MAX_HISTORY_DAYS);
        let cursor = session.start;
        while (cursor < session.end) {
            const date = dayFor(cursor, resetTime);
            const nextReset = dayStartMs(addDays(date, 1), resetTime);
            const end = Math.min(session.end, nextReset);
            if (end <= cursor) break;

            if (date >= oldestKept && date <= this.today.date) {
                const day = this.dayForDate(date);
                day.sessions.push({
                    ruleId: session.ruleId,
                    site: session.site,
                    start: cursor,
                    end,
                });
                this.mark(day.date);
                const rule = this.resolveRule(session.ruleId);
                if (rule) this.ruleDay(date, rule);
            }

            cursor = end;
        }
    }

    /** Finish today, keep the newest 34 finished days, start a fresh today. */
    rollover(nextDate: string): void {
        this.history.push(this.today);
        this.today = emptyDay(nextDate);
        this.sortHistory();
        this.trimHistory();
        this.dirtyToday = true;
        this.dirtyHistory = true;
    }

    /** Replace both keys, for a backup import. */
    replace(today: Day, history: readonly Day[]): void {
        this.today = structuredClone(today);
        this.history = structuredClone([...history]);
        this.sortHistory();
        this.trimHistory();
        this.dirtyToday = true;
        this.dirtyHistory = true;
    }

    async persist(): Promise<void> {
        if (this.dirtyHistory) {
            await saveHistory(this.history);
            this.dirtyHistory = false;
        }
        if (this.dirtyToday) {
            await saveToday(this.today);
            this.dirtyToday = false;
        }
    }

    private dayForDate(date: string): Day {
        if (date === this.today.date) return this.today;
        const existing = this.history.find((day) => day.date === date);
        if (existing) return existing;

        const day = emptyDay(date);
        this.history.push(day);
        this.sortHistory();
        this.dirtyHistory = true;
        return day;
    }

    /** Mark the key holding a date dirty. */
    mark(date: string): void {
        if (date === this.today.date) this.dirtyToday = true;
        else this.dirtyHistory = true;
    }

    private sortHistory(): void {
        this.history.sort((a, b) => a.date.localeCompare(b.date));
    }

    private trimHistory(): void {
        if (this.history.length > MAX_HISTORY_DAYS) {
            this.history = this.history.slice(this.history.length - MAX_HISTORY_DAYS);
        }
    }
}

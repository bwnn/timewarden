/**
 * In-memory day entries with dirty tracking.
 *
 * The engine keeps only this week's days (plus today) in memory; `DayStore`
 * owns that map, creates `RuleDay` entries with their limit snapshots, and
 * writes back only the days that actually changed. `runtime` and `day:*` have
 * exactly one writer (the background), so nothing here has to merge.
 */

import { MAX_DAY_KEYS } from '../core/defaults';
import type { Day, Rule, RuleDay, Weekday } from '../core/model';
import { weekDates } from '../core/periods';
import { emptyDay, emptyRuleDay, loadDays, removeDays, saveDays } from '../core/storage';

/**
 * Seconds of the interval [startMs, endMs) per local hour of day. A flush can
 * span an hour boundary, and the whole interval must not land in the hour the
 * flush happened in.
 */
export function splitByHour(startMs: number, endMs: number): Array<[number, number]> {
    const parts: Array<[number, number]> = [];
    let cursor = startMs;
    while (cursor < endMs) {
        const date = new Date(cursor);
        const nextHour = new Date(
            date.getFullYear(),
            date.getMonth(),
            date.getDate(),
            date.getHours() + 1,
        ).getTime();
        const end = Math.min(endMs, nextHour);
        parts.push([date.getHours(), (end - cursor) / 1_000]);
        cursor = end;
    }
    return parts;
}

export class DayStore {
    private byDate = new Map<string, Day>();
    /** Dates already read from storage (present or known absent). */
    private loaded = new Set<string>();
    private dirty = new Set<string>();

    /** `resolveRule` supplies the snapshot when a day entry is first created. */
    constructor(private readonly resolveRule: (ruleId: string) => Rule | undefined) {}

    /** Load the week containing `today`, replacing what is in memory. */
    async loadWeek(today: string, weekStartDay: Weekday): Promise<void> {
        const dates = weekDates(today, weekStartDay);
        this.loaded = new Set(dates);
        const days = await loadDays(dates);
        this.byDate = new Map(days.map((day) => [day.date, day]));
        this.dirty.clear();
    }

    /** Load week days a settings change (e.g. another week start) added. */
    async ensureWeek(today: string, weekStartDay: Weekday): Promise<void> {
        const missing = weekDates(today, weekStartDay).filter((date) => !this.loaded.has(date));
        if (missing.length === 0) return;
        for (const date of missing) this.loaded.add(date);
        for (const day of await loadDays(missing)) this.byDate.set(day.date, day);
    }

    values(): Day[] {
        return [...this.byDate.values()];
    }

    get(date: string): Day | undefined {
        return this.byDate.get(date);
    }

    day(date: string): Day {
        let day = this.byDate.get(date);
        if (!day) {
            day = emptyDay(date);
            this.byDate.set(date, day);
        }
        return day;
    }

    existingRuleDay(date: string, ruleId: string): RuleDay | null {
        return this.byDate.get(date)?.rules[ruleId] ?? null;
    }

    /**
     * A rule's entry for a day. The first call on a day snapshots the limits
     * from the rule; later config edits do not change that snapshot.
     */
    ruleDay(date: string, rule: Rule): RuleDay {
        const day = this.day(date);
        const existing = day.rules[rule.id];
        if (existing) return existing;
        const created = emptyRuleDay(rule);
        day.rules[rule.id] = created;
        this.mark(date);
        return created;
    }

    addSeconds(date: string, ruleId: string, site: string, seconds: number, at: number): void {
        if (seconds <= 0) return;
        const ruleDay = this.existingRuleDay(date, ruleId) ?? this.createRuleDay(date, ruleId);
        if (!ruleDay) return;
        ruleDay.seconds += seconds;
        ruleDay.bySite[site] = (ruleDay.bySite[site] ?? 0) + seconds;
        for (const [hour, part] of splitByHour(at - seconds * 1_000, at)) {
            ruleDay.secondsByHour[hour] += part;
        }
        this.mark(date);
    }

    /** Create an entry from the current rule; null when the rule is gone. */
    private createRuleDay(date: string, ruleId: string): RuleDay | null {
        const rule = this.resolveRule(ruleId);
        return rule ? this.ruleDay(date, rule) : null;
    }

    mark(date: string): void {
        this.dirty.add(date);
    }

    async persist(): Promise<void> {
        if (this.dirty.size === 0) return;
        const days: Day[] = [];
        for (const date of this.dirty) {
            const day = this.byDate.get(date);
            if (day) days.push(day);
        }
        this.dirty.clear();
        await saveDays(days);
    }

    /** Keep at most 35 day keys, dropping the oldest. */
    async prune(): Promise<void> {
        const all = await loadDays();
        const excess = all.slice(0, Math.max(0, all.length - MAX_DAY_KEYS));
        if (excess.length === 0) return;
        await removeDays(excess.map((day) => day.date));
        for (const day of excess) {
            this.byDate.delete(day.date);
            this.loaded.delete(day.date);
        }
    }
}

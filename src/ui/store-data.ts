/**
 * Plain data helpers behind the UI store.
 *
 * They are separate from `store.svelte.ts` so the day merge and the
 * evaluation wiring can be unit-tested with the fake browser under Node,
 * where Svelte runes are not available.
 */

import { DEFAULT_CONFIG } from '$core/defaults';
import type { Evaluation } from '$core/evaluate';
import { evaluate } from '$core/evaluate';
import type { Config, Day, Runtime } from '$core/model';
import type { StorageChangeSet } from '$core/storage';

export interface StoreData {
    config: Config;
    runtime: Runtime;
    /** The day in progress, or null before the background has written one. */
    today: Day | null;
    /** Finished days, oldest first. */
    history: Day[];
}

export function emptyRuntime(): Runtime {
    return { open: [], exemption: null, grace: [], focus: null };
}

export function initialData(): StoreData {
    return {
        config: structuredClone(DEFAULT_CONFIG),
        runtime: emptyRuntime(),
        today: null,
        history: [],
    };
}

/** History plus today, merged by date and ordered oldest first. */
export function dayList(today: Day | null, history: readonly Day[]): Day[] {
    const byDate = new Map(history.map((day) => [day.date, day]));
    if (today) byDate.set(today.date, today);
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Apply one storage change set to the current data. */
export function applyChanges(data: StoreData, change: StorageChangeSet): StoreData {
    return {
        config: change.config ?? data.config,
        runtime: change.runtime ?? data.runtime,
        today: change.today ?? data.today,
        history: change.history ?? data.history,
    };
}

/** The single evaluation pass every page renders. */
export function evaluateData(data: StoreData, now: number): Evaluation {
    return evaluate({
        config: data.config,
        days: dayList(data.today, data.history),
        runtime: data.runtime,
        now,
    });
}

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
    days: Day[];
}

export function emptyRuntime(): Runtime {
    return { tracking: {}, exemption: null, grace: {}, focus: null };
}

export function initialData(): StoreData {
    return {
        config: structuredClone(DEFAULT_CONFIG),
        runtime: emptyRuntime(),
        days: [],
    };
}

/** Merge changed day entries by date, keeping the list ordered oldest first. */
export function mergeDays(current: readonly Day[], changed: readonly Day[]): Day[] {
    const byDate = new Map(current.map((day) => [day.date, day]));
    for (const day of changed) byDate.set(day.date, day);
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Apply one storage change set to the current data. */
export function applyChanges(data: StoreData, change: StorageChangeSet): StoreData {
    return {
        config: change.config ?? data.config,
        runtime: change.runtime ?? data.runtime,
        days: removeDays(
            change.days ? mergeDays(data.days, change.days) : data.days,
            change.removedDays,
        ),
    };
}

function removeDays(days: Day[], removed: readonly string[] | undefined): Day[] {
    if (!removed || removed.length === 0) return days;
    const gone = new Set(removed);
    return days.filter((day) => !gone.has(day.date));
}

/** The single evaluation pass every page renders. */
export function evaluateData(data: StoreData, now: number): Evaluation {
    return evaluate({
        config: data.config,
        days: data.days,
        runtime: data.runtime,
        now,
    });
}

/**
 * The shared read-only UI store.
 *
 * Pages never ask the background for data: they read `config`, `runtime` and
 * `day:*` straight from `browser.storage.local` through `$core/storage` and
 * run `evaluate()` themselves. The background only receives commands.
 *
 * Construct one instance per page, `await load()` on mount, call `destroy()`
 * on teardown. `{ tick: true }` refreshes `now` once a second while the page
 * is visible so countdowns advance without polling the background.
 */

import type { Evaluation } from '$core/evaluate';
import type { Config, Day, Runtime } from '$core/model';
import {
    loadConfig,
    loadDays,
    loadRuntime,
    onStorageChange,
    type StorageChangeSet,
} from '$core/storage';
import {
    applyChanges,
    emptyRuntime,
    evaluateData,
    initialData,
    type StoreData,
} from './store-data';

export interface StoreOptions {
    /** Update `now` every second while the page is visible. */
    tick?: boolean;
}

export class AppStore {
    config = $state<Config>(initialData().config);
    runtime = $state<Runtime>(emptyRuntime());
    days = $state<Day[]>([]);
    now = $state(Date.now());
    loading = $state(true);
    error = $state<string | null>(null);

    /** Recomputed on every config/runtime/days/now change. */
    evaluation: Evaluation = $derived(evaluateData(this.data, this.now));

    /** Bumped per storage event, so a load can tell it raced a newer write. */
    private changeCount = 0;
    private readonly unsubscribe: () => void;
    private tickTimer: ReturnType<typeof setInterval> | null = null;
    private visibilityListener: (() => void) | null = null;

    constructor(options: StoreOptions = {}) {
        this.unsubscribe = onStorageChange((change) => this.apply(change));
        if (options.tick === true) this.startTick();
    }

    private get data(): StoreData {
        return { config: this.config, runtime: this.runtime, days: this.days };
    }

    /** Load every day key: pages need up to 30 days and the store is shared. */
    async load(): Promise<void> {
        // `loading` starts true for the first load. A later refresh keeps the
        // page mounted, so its local state (a "restored" message) survives;
        // only a retry after an error shows the spinner again.
        if (this.error !== null) this.loading = true;
        try {
            const seen = this.changeCount;
            const [config, runtime, days] = await Promise.all([
                loadConfig(),
                loadRuntime(),
                loadDays(),
            ]);
            // A write landed while reading: the snapshot may predate it, and
            // the event was applied to state this assignment would overwrite.
            if (this.changeCount !== seen) return this.load();
            this.config = config;
            this.runtime = runtime;
            this.days = days;
            this.now = Date.now();
            this.error = null;
        } catch (error) {
            this.error = error instanceof Error ? error.message : 'Could not load TimeWarden data.';
        } finally {
            this.loading = false;
        }
    }

    private apply(change: StorageChangeSet): void {
        this.changeCount += 1;
        const next = applyChanges(this.data, change);
        this.config = next.config;
        this.runtime = next.runtime;
        this.days = next.days;
    }

    private startTick(): void {
        if (typeof document === 'undefined') return;
        this.visibilityListener = () => this.syncTick();
        document.addEventListener('visibilitychange', this.visibilityListener);
        this.syncTick();
    }

    private syncTick(): void {
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
            this.stopTimer();
            return;
        }

        this.now = Date.now();
        if (this.tickTimer !== null) return;
        this.tickTimer = setInterval(() => {
            this.now = Date.now();
        }, 1_000);
    }

    private stopTimer(): void {
        if (this.tickTimer === null) return;
        clearInterval(this.tickTimer);
        this.tickTimer = null;
    }

    destroy(): void {
        this.unsubscribe();
        this.stopTimer();
        if (this.visibilityListener !== null) {
            document.removeEventListener('visibilitychange', this.visibilityListener);
            this.visibilityListener = null;
        }
    }
}

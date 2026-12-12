/**
 * In-memory model of the browser's tabs and windows.
 *
 * The tracker answers one question for the engine: which tabs count right now,
 * and in what role. It never touches storage; it is rebuilt from
 * `tabs.query`/`windows.getLastFocused` whenever the background starts.
 *
 * A tab counts when it is the active tab of the focused window and the system
 * is not idle, or when it is audible (audible tabs count even while idle).
 * "Focused" wins when both apply, so a focused tab is never reported twice.
 */

import type { TrackReason } from '../core/model';

export interface TrackedTab {
    url: string;
    windowId: number;
    audible: boolean;
}

export interface CountingTab {
    tabId: number;
    url: string;
    reason: TrackReason;
}

/** Tab shape accepted from browser events; only these fields matter. */
export interface TabSnapshot {
    id?: number;
    url?: string;
    windowId: number;
    audible?: boolean;
}

export interface TabUpdate {
    url?: unknown;
    audible?: unknown;
    windowId?: unknown;
}

export class TabTracker {
    private readonly tabs = new Map<number, TrackedTab>();
    private readonly activeByWindow = new Map<number, number>();
    private focusedWindowId = -1;
    private idle = false;
    private openPopups = 0;

    /** Rebuild from the browser after a background (re)start. */
    async recover(): Promise<void> {
        const tabs = await browser.tabs.query({});
        for (const tab of tabs) {
            if (tab.id === undefined) continue;
            this.store(tab.id, tab);
            if (tab.active) this.activeByWindow.set(tab.windowId, tab.id);
        }

        await this.refreshFocus();
    }

    setIdle(idle: boolean): void {
        this.idle = idle;
    }

    isIdle(): boolean {
        return this.idle;
    }

    async focusWindow(windowId: number): Promise<void> {
        // Chrome can report WINDOW_ID_NONE after the new window's id while that
        // window still has focus, so check with the browser instead of trusting it.
        if (windowId === browser.windows.WINDOW_ID_NONE) {
            await this.refreshFocus();
            return;
        }
        this.focusedWindowId = windowId;
    }

    /** The popup takes focus from its window in Chrome, but must not pause the count. */
    async popupToggled(open: boolean): Promise<void> {
        this.openPopups += open ? 1 : -1;
        await this.refreshFocus();
    }

    /** Ask the browser which window really has focus; an open popup counts as its window. */
    async refreshFocus(): Promise<void> {
        // Rejects when no window is open, as on macOS after closing the last one.
        const last = await browser.windows.getLastFocused().catch(() => null);
        const focused = last?.focused || this.openPopups > 0;
        this.focusedWindowId = (focused && last?.id) || browser.windows.WINDOW_ID_NONE;
    }

    /** Store a full tab snapshot (recovery, or a tab we had not seen yet). */
    setTab(tabId: number, tab: TabSnapshot): void {
        if (tab.url !== undefined) this.store(tabId, tab);
    }

    update(tabId: number, changeInfo: TabUpdate, tab?: TabSnapshot): void {
        const existing = this.tabs.get(tabId);
        if (!existing) {
            if (tab) this.store(tabId, tab);
            return;
        }

        if (typeof changeInfo.url === 'string') existing.url = changeInfo.url;
        if (typeof changeInfo.audible === 'boolean') existing.audible = changeInfo.audible;
        if (typeof changeInfo.windowId === 'number') existing.windowId = changeInfo.windowId;
    }

    activate(tabId: number, windowId: number): void {
        this.activeByWindow.set(windowId, tabId);
    }

    remove(tabId: number): void {
        this.tabs.delete(tabId);
        for (const [windowId, activeId] of this.activeByWindow) {
            if (activeId === tabId) this.activeByWindow.delete(windowId);
        }
    }

    tab(tabId: number): TrackedTab | undefined {
        return this.tabs.get(tabId);
    }

    urlOf(tabId: number): string | undefined {
        return this.tabs.get(tabId)?.url;
    }

    /** The active tab of the focused window, if there is one. */
    activeTab(): { tabId: number; tab: TrackedTab } | null {
        const tabId = this.activeByWindow.get(this.focusedWindowId);
        if (tabId === undefined) return null;
        const tab = this.tabs.get(tabId);
        return tab ? { tabId, tab } : null;
    }

    /** Every known tab, for redirect sweeps. */
    entries(): Array<{ tabId: number; tab: TrackedTab }> {
        return [...this.tabs].map(([tabId, tab]) => ({ tabId, tab }));
    }

    countingTabs(): CountingTab[] {
        const counting: CountingTab[] = [];
        const activeId = this.idle ? undefined : this.activeByWindow.get(this.focusedWindowId);

        if (activeId !== undefined) {
            const tab = this.tabs.get(activeId);
            if (tab?.url) counting.push({ tabId: activeId, url: tab.url, reason: 'focused' });
        }

        for (const [tabId, tab] of this.tabs) {
            if (!tab.audible || !tab.url) continue;
            if (tabId === activeId) continue;
            counting.push({ tabId, url: tab.url, reason: 'audible' });
        }

        return counting;
    }

    private store(tabId: number, tab: TabSnapshot): void {
        this.tabs.set(tabId, {
            url: tab.url ?? '',
            windowId: tab.windowId,
            audible: tab.audible === true,
        });
    }
}

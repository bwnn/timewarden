import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeBrowser, installFakeBrowser } from '../test/fake-browser';
import { TabTracker } from './tracker';

let browser: FakeBrowser;
let tracker: TabTracker;

beforeEach(() => {
    vi.useFakeTimers();
    browser = installFakeBrowser();
    tracker = new TabTracker();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('TabTracker', () => {
    it('recovers the focused window and its active tab', async () => {
        await browser.tabs.create({ url: 'https://first.test/', active: false, windowId: 1 });
        await browser.tabs.create({ url: 'https://active.test/', active: true, windowId: 1 });
        await browser.tabs.create({ url: 'https://other.test/', active: true, windowId: 2 });

        await tracker.recover();

        expect(tracker.countingTabs()).toEqual([
            { tabId: 2, url: 'https://active.test/', reason: 'focused' },
        ]);
        expect(tracker.activeTab()?.tab.url).toBe('https://active.test/');
    });

    it('counts audible tabs in the background, and while idle', async () => {
        await browser.tabs.create({ url: 'https://active.test/', active: true, windowId: 1 });
        await browser.tabs.create({ url: 'https://music.test/', active: false, windowId: 1 });
        await tracker.recover();
        tracker.update(2, { audible: true });

        expect(tracker.countingTabs().map((tab) => [tab.tabId, tab.reason])).toEqual([
            [1, 'focused'],
            [2, 'audible'],
        ]);

        tracker.setIdle(true);
        expect(tracker.countingTabs()).toEqual([
            { tabId: 2, url: 'https://music.test/', reason: 'audible' },
        ]);
    });

    it('does not report a focused tab twice when it is also audible', async () => {
        await browser.tabs.create({ url: 'https://active.test/', active: true, windowId: 1 });
        await tracker.recover();
        tracker.update(1, { audible: true });

        expect(tracker.countingTabs()).toHaveLength(1);
        expect(tracker.countingTabs()[0]?.reason).toBe('focused');
    });

    it('counts only audible tabs when no window is focused', async () => {
        await browser.tabs.create({ url: 'https://active.test/', active: true, windowId: 1 });
        await browser.tabs.create({ url: 'https://music.test/', active: false, windowId: 1 });
        await tracker.recover();
        tracker.update(2, { audible: true });

        browser.windowFocused = false;
        await tracker.focusWindow(browser.windows.WINDOW_ID_NONE);
        expect(tracker.countingTabs().map((tab) => tab.tabId)).toEqual([2]);
        expect(tracker.activeTab()).toBeNull();
    });

    it('keeps the focused window when a stale WINDOW_ID_NONE arrives', async () => {
        await browser.tabs.create({ url: 'https://active.test/', active: true, windowId: 1 });
        await browser.tabs.create({ url: 'https://music.test/', active: false, windowId: 1 });
        await tracker.recover();
        tracker.update(2, { audible: true });

        await tracker.focusWindow(browser.windows.WINDOW_ID_NONE);

        expect(tracker.countingTabs().map((tab) => [tab.tabId, tab.reason])).toEqual([
            [1, 'focused'],
            [2, 'audible'],
        ]);
        expect(tracker.activeTab()?.tab.url).toBe('https://active.test/');
    });

    it('recovers no focused tab when the browser is unfocused', async () => {
        await browser.tabs.create({ url: 'https://active.test/', active: true, windowId: 1 });
        browser.windowFocused = false;

        await tracker.recover();

        expect(tracker.countingTabs()).toEqual([]);
        expect(tracker.activeTab()).toBeNull();
    });

    it('keeps counting while the popup is open, and stops if focus left with it', async () => {
        await browser.tabs.create({ url: 'https://active.test/', active: true, windowId: 1 });
        await tracker.recover();

        browser.windowFocused = false;
        await tracker.popupToggled(true);
        await tracker.focusWindow(browser.windows.WINDOW_ID_NONE);
        expect(tracker.countingTabs().map((tab) => tab.reason)).toEqual(['focused']);

        await tracker.popupToggled(false);
        expect(tracker.countingTabs()).toEqual([]);
    });

    it('has no focused tab when the browser has no windows', async () => {
        vi.spyOn(browser.windows, 'getLastFocused').mockRejectedValue(
            new Error('No last-focused window'),
        );

        await tracker.recover();

        expect(tracker.activeTab()).toBeNull();
        vi.restoreAllMocks();
    });

    it('follows tab activation, navigation and removal', async () => {
        await browser.tabs.create({ url: 'https://first.test/', active: true, windowId: 1 });
        await browser.tabs.create({ url: 'https://second.test/', active: false, windowId: 1 });
        await tracker.recover();

        tracker.activate(2, 1);
        expect(tracker.countingTabs()[0]?.url).toBe('https://second.test/');

        tracker.update(2, { url: 'https://second.test/next' });
        expect(tracker.countingTabs()[0]?.url).toBe('https://second.test/next');

        tracker.remove(2);
        expect(tracker.activeTab()).toBeNull();
        expect(tracker.countingTabs()).toEqual([]);
    });
});

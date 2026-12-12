/**
 * Background entry point: register every listener synchronously, once, at
 * module top level.
 *
 * The browser unloads the background when idle, so a listener registered later
 * would miss the event that woke it. All behaviour lives in the engine; this
 * file only forwards events and logs failures so a single bad event cannot
 * leave the extension silently dead.
 */

import { createEngine } from './engine';

const engine = createEngine();

/** Run a command and keep its failure out of the event dispatcher. */
function run(task: Promise<unknown>): void {
    task.catch((error) => console.error('[TimeWarden] Background command failed', error));
}

// The idle threshold is part of the product ("system idle for 60 s stops
// focused counting"), so set it as soon as the page exists.
browser.idle.setDetectionInterval(60);

browser.tabs.onActivated.addListener((info) => {
    run(engine.tabActivated(info));
});

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    run(engine.tabUpdated(tabId, changeInfo, tab));
});

browser.tabs.onRemoved.addListener((tabId) => {
    run(engine.tabRemoved(tabId));
});

browser.windows.onFocusChanged.addListener((windowId) => {
    run(engine.windowFocused(windowId));
});

browser.idle.onStateChanged.addListener((state) => {
    run(engine.idleChanged(state));
});

browser.alarms.onAlarm.addListener((alarm) => {
    run(engine.alarm(alarm.name));
});

browser.runtime.onMessage.addListener((message) => engine.message(message));

// Only the popup connects, and its port closes with it.
browser.runtime.onConnect.addListener((port) => {
    run(engine.popupToggled(true));
    port.onDisconnect.addListener(() => run(engine.popupToggled(false)));
});

browser.storage.onChanged.addListener((changes, areaName) => {
    // Config only: the background is the sole writer of `runtime` and `day:*`,
    // so reacting to those would just echo our own writes back into the queue.
    if (areaName !== 'local') return;
    const change = changes.config;
    if (change?.newValue === undefined) return;
    run(engine.configChanged(change.newValue));
});

browser.runtime.onStartup.addListener(() => {
    run(engine.startup());
});

browser.runtime.onInstalled.addListener(() => {
    run(engine.startup());
});

browser.notifications.onClicked.addListener(() => {
    run(engine.notificationClicked());
});

// Warm up: load state, restore tracking and arm the flush alarm even if the
// event that woke the page did not change anything.
run(engine.startup());

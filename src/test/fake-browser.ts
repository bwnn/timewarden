/**
 * In-memory fake of the WebExtension APIs TimeWarden uses, for tests only.
 *
 * Install with `installFakeBrowser()`, then call `handle.reset()` in
 * `beforeEach`. `reset()` also drops listeners, so install/reset before the
 * module under test registers its listeners.
 */

export type FakeIdleState = 'active' | 'idle' | 'locked';

export interface FakeStorageChange {
    oldValue?: unknown;
    newValue?: unknown;
}

export type FakeListener<Args extends unknown[]> = (...args: Args) => void;

export interface FakeEvent<Args extends unknown[]> {
    addListener(listener: FakeListener<Args>): void;
    removeListener(listener: FakeListener<Args>): void;
    hasListener(listener: FakeListener<Args>): boolean;
    emit(...args: Args): void;
    clear(): void;
    readonly count: number;
}

function createEvent<Args extends unknown[]>(): FakeEvent<Args> {
    const listeners = new Set<FakeListener<Args>>();
    return {
        addListener(listener) {
            listeners.add(listener);
        },
        removeListener(listener) {
            listeners.delete(listener);
        },
        hasListener(listener) {
            return listeners.has(listener);
        },
        emit(...args) {
            for (const listener of [...listeners]) listener(...args);
        },
        clear() {
            listeners.clear();
        },
        get count() {
            return listeners.size;
        },
    };
}

export interface FakeTab {
    id: number;
    url?: string;
    title?: string;
    active: boolean;
    audible: boolean;
    windowId: number;
}

export interface FakeWindow {
    id: number;
    focused: boolean;
    type?: string;
}

export interface FakeAlarm {
    name: string;
    scheduledTime: number;
    periodInMinutes?: number;
}

export interface FakeNotification {
    id: string;
    title: string;
    message: string;
    type: string;
    iconUrl?: string;
}

export interface FakeBadgeColor {
    color: string | [number, number, number, number];
    tabId?: number;
}

export type StorageGetKeys = string | string[] | null | Record<string, unknown>;

export interface FakeBrowser {
    storage: {
        local: {
            get(keys?: StorageGetKeys): Promise<Record<string, unknown>>;
            set(items: Record<string, unknown>): Promise<void>;
            remove(keys: string | string[]): Promise<void>;
            clear(): Promise<void>;
        };
        /** Cleared by `restartBrowser()`, like Firefox clears it on exit. No change events. */
        session: {
            get(keys?: StorageGetKeys): Promise<Record<string, unknown>>;
            set(items: Record<string, unknown>): Promise<void>;
            remove(keys: string | string[]): Promise<void>;
            clear(): Promise<void>;
        };
        onChanged: FakeEvent<[Record<string, FakeStorageChange>, string]>;
    };
    alarms: {
        create(
            name: string,
            info: { when?: number; delayInMinutes?: number; periodInMinutes?: number },
        ): void;
        clear(name: string): Promise<boolean>;
        clearAll(): Promise<boolean>;
        get(name: string): Promise<FakeAlarm | undefined>;
        getAll(): Promise<FakeAlarm[]>;
        onAlarm: FakeEvent<[FakeAlarm]>;
    };
    tabs: {
        query(info?: Record<string, unknown>): Promise<FakeTab[]>;
        get(tabId: number): Promise<FakeTab>;
        create(properties?: Record<string, unknown>): Promise<FakeTab>;
        update(tabId: number, properties: Record<string, unknown>): Promise<FakeTab>;
        onActivated: FakeEvent<[{ tabId: number; windowId: number }]>;
        onUpdated: FakeEvent<[number, Record<string, unknown>, FakeTab]>;
        onRemoved: FakeEvent<[number, { windowId: number; isWindowClosing: boolean }]>;
    };
    windows: {
        WINDOW_ID_NONE: number;
        getLastFocused(): Promise<FakeWindow>;
        onFocusChanged: FakeEvent<[number]>;
    };
    idle: {
        setDetectionInterval(seconds: number): void;
        queryState(seconds: number): Promise<FakeIdleState>;
        onStateChanged: FakeEvent<[FakeIdleState]>;
    };
    notifications: {
        create(
            id: string,
            options: { title: string; message: string; type?: string; iconUrl?: string },
        ): Promise<string>;
        clear(id: string): Promise<boolean>;
        onClicked: FakeEvent<[string]>;
    };
    action: {
        setBadgeText(details: { text: string; tabId?: number }): Promise<void>;
        setBadgeBackgroundColor(details: FakeBadgeColor): Promise<void>;
    };
    runtime: {
        getURL(path: string): string;
        sendMessage(message: unknown): Promise<unknown>;
        onMessage: FakeEvent<[unknown, unknown]>;
        onStartup: FakeEvent<[]>;
        onInstalled: FakeEvent<[{ reason: string }]>;
    };

    // Recorded state and test helpers.
    readonly storageData: Map<string, unknown>;
    readonly sessionData: Map<string, unknown>;
    readonly alarmMap: Map<string, FakeAlarm>;
    readonly tabMap: Map<number, FakeTab>;
    readonly notificationList: FakeNotification[];
    readonly messagesSent: unknown[];
    badgeText: string;
    badgeColor: FakeBadgeColor['color'] | null;
    idleState: FakeIdleState;
    idleDetectionInterval: number;
    /** The last focused window, whether or not the browser itself has focus. */
    focusedWindowId: number;
    windowFocused: boolean;
    setMessageHandler(handler: ((message: unknown) => unknown | Promise<unknown>) | null): void;
    reset(): void;
    /** Simulate a browser exit: `storage.session` is cleared, `storage.local` kept. */
    restartBrowser(): void;
    fireAlarm(name: string): void;
    emitActivated(activeInfo: { tabId: number; windowId: number }): void;
    emitUpdated(tabId: number, changeInfo: Record<string, unknown>, tab?: FakeTab): void;
    emitRemoved(tabId: number, removeInfo: { windowId: number; isWindowClosing: boolean }): void;
    emitFocusChanged(windowId: number): void;
    emitIdleState(state: FakeIdleState): void;
    emitNotificationClicked(id: string): void;
    emitMessage(message: unknown, sender?: unknown): void;
    emitStartup(): void;
    emitInstalled(details: { reason: string }): void;
}

function cloneTab(tab: FakeTab): FakeTab {
    return { ...tab };
}

export function installFakeBrowser(): FakeBrowser {
    const storageData = new Map<string, unknown>();
    const sessionData = new Map<string, unknown>();
    const alarmMap = new Map<string, FakeAlarm>();
    const tabMap = new Map<number, FakeTab>();
    const notificationList: FakeNotification[] = [];
    const messagesSent: unknown[] = [];

    const storageChanged = createEvent<[Record<string, FakeStorageChange>, string]>();
    const alarmEvent = createEvent<[FakeAlarm]>();
    const tabActivated = createEvent<[{ tabId: number; windowId: number }]>();
    const tabUpdated = createEvent<[number, Record<string, unknown>, FakeTab]>();
    const tabRemoved = createEvent<[number, { windowId: number; isWindowClosing: boolean }]>();
    const focusChanged = createEvent<[number]>();
    const idleStateChanged = createEvent<[FakeIdleState]>();
    const notificationClicked = createEvent<[string]>();
    const messageEvent = createEvent<[unknown, unknown]>();
    const startupEvent = createEvent<[]>();
    const installedEvent = createEvent<[{ reason: string }]>();

    let nextTabId = 1;
    let messageHandler: ((message: unknown) => unknown | Promise<unknown>) | null = null;

    const handle: FakeBrowser = {
        storage: {
            local: {
                async get(keys?: StorageGetKeys) {
                    if (keys == null) {
                        const all: Record<string, unknown> = {};
                        for (const [key, value] of storageData) {
                            all[key] = structuredClone(value);
                        }
                        return all;
                    }
                    if (typeof keys === 'string') return pick([keys]);
                    if (Array.isArray(keys)) return pick(keys);

                    const result: Record<string, unknown> = {};
                    for (const [key, fallback] of Object.entries(keys)) {
                        result[key] = storageData.has(key)
                            ? structuredClone(storageData.get(key))
                            : structuredClone(fallback);
                    }
                    return result;
                },
                async set(items) {
                    const changes: Record<string, FakeStorageChange> = {};
                    for (const [key, value] of Object.entries(items)) {
                        const oldValue = storageData.get(key);
                        storageData.set(key, structuredClone(value));
                        changes[key] = { oldValue, newValue: structuredClone(value) };
                    }
                    storageChanged.emit(changes, 'local');
                },
                async remove(keys) {
                    const list = Array.isArray(keys) ? keys : [keys];
                    const changes: Record<string, FakeStorageChange> = {};
                    for (const key of list) {
                        if (!storageData.has(key)) continue;
                        const oldValue = storageData.get(key);
                        storageData.delete(key);
                        changes[key] = { oldValue, newValue: undefined };
                    }
                    if (Object.keys(changes).length > 0) storageChanged.emit(changes, 'local');
                },
                async clear() {
                    const changes: Record<string, FakeStorageChange> = {};
                    for (const [key, value] of storageData) {
                        changes[key] = { oldValue: value, newValue: undefined };
                    }
                    storageData.clear();
                    storageChanged.emit(changes, 'local');
                },
            },
            session: {
                async get(keys?: StorageGetKeys) {
                    const result: Record<string, unknown> = {};
                    const list =
                        keys == null
                            ? [...sessionData.keys()]
                            : typeof keys === 'string'
                              ? [keys]
                              : Array.isArray(keys)
                                ? keys
                                : Object.keys(keys);
                    for (const key of list) {
                        if (sessionData.has(key)) {
                            result[key] = structuredClone(sessionData.get(key));
                        } else if (
                            keys !== null &&
                            typeof keys === 'object' &&
                            !Array.isArray(keys)
                        ) {
                            result[key] = structuredClone(keys[key]);
                        }
                    }
                    return result;
                },
                async set(items) {
                    for (const [key, value] of Object.entries(items)) {
                        sessionData.set(key, structuredClone(value));
                    }
                },
                async remove(keys) {
                    for (const key of Array.isArray(keys) ? keys : [keys]) sessionData.delete(key);
                },
                async clear() {
                    sessionData.clear();
                },
            },
            onChanged: storageChanged,
        },

        alarms: {
            create(name, info) {
                const now = Date.now();
                const delayMinutes =
                    info.delayInMinutes ??
                    (info.when === undefined ? (info.periodInMinutes ?? 0) : 0);
                alarmMap.set(name, {
                    name,
                    scheduledTime: info.when ?? now + delayMinutes * 60_000,
                    ...(info.periodInMinutes === undefined
                        ? {}
                        : { periodInMinutes: info.periodInMinutes }),
                });
            },
            async clear(name) {
                return alarmMap.delete(name);
            },
            async clearAll() {
                const had = alarmMap.size > 0;
                alarmMap.clear();
                return had;
            },
            async get(name) {
                const alarm = alarmMap.get(name);
                return alarm ? { ...alarm } : undefined;
            },
            async getAll() {
                return [...alarmMap.values()].map((alarm) => ({ ...alarm }));
            },
            onAlarm: alarmEvent,
        },

        tabs: {
            async query(info = {}) {
                return [...tabMap.values()].filter((tab) => matchesTab(tab, info)).map(cloneTab);
            },
            async get(tabId) {
                const tab = tabMap.get(tabId);
                if (!tab) throw new Error(`No tab with id ${tabId}`);
                return cloneTab(tab);
            },
            async create(properties = {}) {
                const tab: FakeTab = {
                    id: nextTabId++,
                    active: false,
                    audible: false,
                    windowId: 1,
                    ...properties,
                } as FakeTab;
                tabMap.set(tab.id, tab);
                return cloneTab(tab);
            },
            async update(tabId, properties) {
                const tab = tabMap.get(tabId);
                if (!tab) throw new Error(`No tab with id ${tabId}`);
                Object.assign(tab, properties);
                const snapshot = cloneTab(tab);
                tabUpdated.emit(tabId, { ...properties }, snapshot);
                return snapshot;
            },
            onActivated: tabActivated,
            onUpdated: tabUpdated,
            onRemoved: tabRemoved,
        },

        windows: {
            WINDOW_ID_NONE: -1,
            async getLastFocused() {
                return {
                    id: handle.focusedWindowId,
                    focused:
                        handle.windowFocused &&
                        handle.focusedWindowId !== handle.windows.WINDOW_ID_NONE,
                    type: 'normal',
                };
            },
            onFocusChanged: focusChanged,
        },

        idle: {
            setDetectionInterval(seconds) {
                handle.idleDetectionInterval = seconds;
            },
            async queryState() {
                return handle.idleState;
            },
            onStateChanged: idleStateChanged,
        },

        notifications: {
            async create(id, options) {
                notificationList.push({
                    id,
                    title: options.title,
                    message: options.message,
                    type: options.type ?? 'basic',
                    iconUrl: options.iconUrl,
                });
                return id;
            },
            async clear(id) {
                const index = notificationList.findIndex((notification) => notification.id === id);
                if (index === -1) return false;
                notificationList.splice(index, 1);
                return true;
            },
            onClicked: notificationClicked,
        },

        action: {
            async setBadgeText(details) {
                handle.badgeText = details.text;
            },
            async setBadgeBackgroundColor(details) {
                handle.badgeColor = details.color;
            },
        },

        runtime: {
            getURL(path) {
                return `moz-extension://fake/${path.replace(/^\//, '')}`;
            },
            async sendMessage(message) {
                messagesSent.push(message);
                return messageHandler ? messageHandler(message) : undefined;
            },
            onMessage: messageEvent,
            onStartup: startupEvent,
            onInstalled: installedEvent,
        },

        storageData,
        sessionData,
        alarmMap,
        tabMap,
        notificationList,
        messagesSent,
        badgeText: '',
        badgeColor: null,
        idleState: 'active',
        idleDetectionInterval: 60,
        focusedWindowId: 1,
        windowFocused: true,

        setMessageHandler(handler) {
            messageHandler = handler;
        },

        restartBrowser() {
            sessionData.clear();
        },

        reset() {
            storageData.clear();
            sessionData.clear();
            alarmMap.clear();
            tabMap.clear();
            notificationList.length = 0;
            messagesSent.length = 0;
            handle.badgeText = '';
            handle.badgeColor = null;
            handle.idleState = 'active';
            handle.idleDetectionInterval = 60;
            handle.focusedWindowId = 1;
            handle.windowFocused = true;
            nextTabId = 1;
            messageHandler = null;
            storageChanged.clear();
            alarmEvent.clear();
            tabActivated.clear();
            tabUpdated.clear();
            tabRemoved.clear();
            focusChanged.clear();
            idleStateChanged.clear();
            notificationClicked.clear();
            messageEvent.clear();
            startupEvent.clear();
            installedEvent.clear();
        },

        fireAlarm(name) {
            const alarm = alarmMap.get(name);
            if (!alarm) return;
            if (alarm.periodInMinutes !== undefined) {
                alarm.scheduledTime = Date.now() + alarm.periodInMinutes * 60_000;
            }
            alarmEvent.emit({ ...alarm });
        },

        emitActivated(activeInfo) {
            tabActivated.emit(activeInfo);
        },
        emitUpdated(tabId, changeInfo, tab) {
            const current = tab ?? tabMap.get(tabId);
            if (!current) return;
            tabUpdated.emit(tabId, changeInfo, cloneTab(current));
        },
        emitRemoved(tabId, removeInfo) {
            tabMap.delete(tabId);
            tabRemoved.emit(tabId, removeInfo);
        },
        emitFocusChanged(windowId) {
            handle.focusedWindowId = windowId;
            handle.windowFocused = windowId !== handle.windows.WINDOW_ID_NONE;
            focusChanged.emit(windowId);
        },
        emitIdleState(state) {
            handle.idleState = state;
            idleStateChanged.emit(state);
        },
        emitNotificationClicked(id) {
            notificationClicked.emit(id);
        },
        emitMessage(message, sender = {}) {
            messageEvent.emit(message, sender);
        },
        emitStartup() {
            startupEvent.emit();
        },
        emitInstalled(details) {
            installedEvent.emit(details);
        },
    };

    function pick(keys: string[]): Record<string, unknown> {
        const result: Record<string, unknown> = {};
        for (const key of keys) {
            if (storageData.has(key)) result[key] = structuredClone(storageData.get(key));
        }
        return result;
    }

    (globalThis as unknown as { browser: FakeBrowser }).browser = handle;
    return handle;
}

function matchesTab(tab: FakeTab, query: Record<string, unknown>): boolean {
    for (const [key, expected] of Object.entries(query)) {
        if (expected === undefined) continue;
        if ((tab as unknown as Record<string, unknown>)[key] !== expected) return false;
    }
    return true;
}

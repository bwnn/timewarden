import { describe, expect, it } from 'vitest';

// Minimal browser stub: the timer engine and its imports only touch the
// browser API inside functions, and runSerialized never calls into it.
const noopEvent = { addListener() {} };
(globalThis as unknown as { browser: unknown }).browser = {
    storage: { local: { get: async () => ({}), set: async () => {} } },
    runtime: { getURL: (path: string) => `moz-extension://test/${path}` },
    alarms: { onAlarm: noopEvent },
    tabs: { onUpdated: noopEvent, onActivated: noopEvent, onRemoved: noopEvent },
    windows: { WINDOW_ID_NONE: -1, onFocusChanged: noopEvent },
    idle: { onStateChanged: noopEvent },
    notifications: { onClicked: noopEvent },
};

const { runSerialized } = await import('./timer-engine');

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe('runSerialized', () => {
    it('runs operations one at a time in submission order', async () => {
        const events: string[] = [];

        const op = (name: string) => async () => {
            events.push(`${name}:start`);
            await tick();
            events.push(`${name}:end`);
            return name;
        };

        const results = await Promise.all([
            runSerialized(op('a')),
            runSerialized(op('b')),
            runSerialized(op('c')),
        ]);

        expect(results).toEqual(['a', 'b', 'c']);
        expect(events).toEqual(['a:start', 'a:end', 'b:start', 'b:end', 'c:start', 'c:end']);
    });

    it('rejects the failing caller without stalling later operations', async () => {
        const failing = runSerialized(async () => {
            throw new Error('boom');
        });
        const next = runSerialized(async () => 'still runs');

        await expect(failing).rejects.toThrow('boom');
        await expect(next).resolves.toBe('still runs');
    });
});

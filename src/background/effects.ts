/**
 * Thin wrappers around the browser side effects the engine performs.
 *
 * Keeping them here means the engine can be reasoned about (and tested) in
 * terms of "redirect this tab" instead of `tabs.update` calls, and every
 * failure is logged in one place: a missing tab or a denied permission must
 * never take the command queue down with it.
 */

export const BADGE_RED = '#dc2626';
export const BADGE_PURPLE = '#7c3aed';
export const BADGE_NEUTRAL = '#475569';

/** URL of the blocked page for a rule and the page the user was on. */
export function blockedPageUrl(ruleId: string, originalUrl: string): string {
    const base = browser.runtime.getURL('blocked.html');
    return `${base}?rule=${encodeURIComponent(ruleId)}&url=${encodeURIComponent(originalUrl)}`;
}

export interface SideEffects {
    /** Send a tab to the blocked page; resolves to the URL it was sent to, or null. */
    redirectToBlocked(tabId: number, ruleId: string, originalUrl: string): Promise<string | null>;
    notify(id: string, title: string, message: string): Promise<void>;
    setBadge(text: string, color: string): Promise<void>;
    scheduleAlarm(name: string, when: number): void;
    schedulePeriodicAlarm(name: string, periodInMinutes: number): void;
    clearAlarm(name: string): Promise<void>;
    openDashboard(): Promise<void>;
}

async function attempt(what: string, run: () => Promise<unknown>): Promise<boolean> {
    try {
        await run();
        return true;
    } catch (error) {
        console.warn(`[TimeWarden] ${what} failed`, error);
        return false;
    }
}

export function createEffects(): SideEffects {
    return {
        async redirectToBlocked(tabId, ruleId, originalUrl) {
            const target = blockedPageUrl(ruleId, originalUrl);
            const ok = await attempt('redirect', () => browser.tabs.update(tabId, { url: target }));
            return ok ? target : null;
        },

        async notify(id, title, message) {
            await attempt('notification', () =>
                browser.notifications.create(id, {
                    type: 'basic',
                    // Chrome shows nothing when a notification has no icon.
                    iconUrl: browser.runtime.getURL('icons/icon-128.png'),
                    title,
                    message,
                }),
            );
        },

        async setBadge(text, color) {
            await attempt('badge', async () => {
                await browser.action.setBadgeText({ text });
                await browser.action.setBadgeBackgroundColor({ color });
            });
        },

        scheduleAlarm(name, when) {
            browser.alarms.create(name, { when });
        },

        schedulePeriodicAlarm(name, periodInMinutes) {
            browser.alarms.create(name, { periodInMinutes });
        },

        async clearAlarm(name) {
            await attempt('clear alarm', () => browser.alarms.clear(name));
        },

        async openDashboard() {
            await attempt('open dashboard', () =>
                browser.tabs.create({ url: browser.runtime.getURL('dashboard.html') }),
            );
        },
    };
}

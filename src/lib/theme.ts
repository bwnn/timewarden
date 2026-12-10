/**
 * Theme management — applies 'dark' class to <html> based on the
 * stored GlobalSettings.theme preference.
 *
 * Supports three modes:
 * - 'light': always light
 * - 'dark': always dark
 * - 'system': follows prefers-color-scheme media query
 *
 * Usage: call `initTheme()` on mount in each UI entry page.
 * Call `applyTheme(theme)` when the user changes the theme setting.
 */

import type { GlobalSettings } from './types';

/**
 * The theme currently applied to the document. The media query listener reads
 * this instead of the value captured at init time, so switching to or away
 * from 'system' later still works.
 */
let currentTheme: GlobalSettings['theme'] = 'system';

/** Apply a theme setting to the document root. */
export function applyTheme(theme: GlobalSettings['theme']): void {
    currentTheme = theme;
    const root = document.documentElement;

    if (theme === 'dark') {
        root.classList.add('dark');
    } else if (theme === 'light') {
        root.classList.remove('dark');
    } else {
        // 'system' — follow OS preference
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        root.classList.toggle('dark', prefersDark);
    }
}

/**
 * Initialize the theme system.
 * Applies the given theme (or 'system' when omitted) and listens for OS theme
 * changes, which only take effect while the current theme is 'system'.
 *
 * Returns a cleanup function to remove the media query listener.
 */
export function initTheme(settingsTheme?: GlobalSettings['theme']): () => void {
    applyTheme(settingsTheme ?? 'system');

    // Listen for OS preference changes
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    function handleChange(): void {
        if (currentTheme === 'system') {
            applyTheme('system');
        }
    }

    mediaQuery.addEventListener('change', handleChange);

    return () => {
        mediaQuery.removeEventListener('change', handleChange);
    };
}

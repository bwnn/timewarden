/**
 * Page bootstrap: CSS, mount and theme.
 *
 * Every page entry point is `mountPage(App)`. The theme follows
 * `config.settings.theme` from storage, the OS preference while the setting is
 * 'system', and later config changes written by the settings page.
 */

import '../app.css';
import { type Component, mount } from 'svelte';
import type { Config } from '$core/model';
import { loadConfig, onStorageChange } from '$core/storage';

type Theme = Config['settings']['theme'];

const SYSTEM_QUERY = '(prefers-color-scheme: dark)';

let currentTheme: Theme = 'system';
let systemQuery: MediaQueryList | null = null;

function applyTheme(theme: Theme): void {
    currentTheme = theme;
    const root = document.documentElement;

    if (theme === 'dark') {
        root.classList.add('dark');
    } else if (theme === 'light') {
        root.classList.remove('dark');
    } else {
        root.classList.toggle('dark', systemQuery?.matches ?? false);
    }
}

function onSystemChange(): void {
    if (currentTheme === 'system') applyTheme('system');
}

function watchTheme(): void {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    systemQuery = window.matchMedia(SYSTEM_QUERY);
    systemQuery.addEventListener('change', onSystemChange);

    onStorageChange((change) => {
        if (change.config) applyTheme(change.config.settings.theme);
    });

    loadConfig()
        .then((config) => applyTheme(config.settings.theme))
        .catch(() => applyTheme('system'));
}

/**
 * Mount the page component on `#app`, then wire the theme. The theme is
 * applied before the first async config read with the OS default so a dark
 * user never sees a white flash.
 */
export function mountPage(app: Component<Record<string, never>>): void {
    const target = document.getElementById('app');
    if (!target) throw new Error('Missing #app element');

    watchTheme();
    applyTheme('system');
    mount(app, { target });
}

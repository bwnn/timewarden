<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import { matchRule } from '$lib/domain-matcher';
import { getAllStatus, getFocusState, getSettings, togglePause } from '$lib/messaging';
import { initTheme } from '$lib/theme';
import type { FocusStateResponse, PauseToggleResponse, StatusResponse } from '$lib/types';
import DomainList from './components/DomainList.svelte';
import DomainStatus from './components/DomainStatus.svelte';
import FocusControl from './components/FocusControl.svelte';

let allStatuses: StatusResponse[] = $state([]);
let currentDomain: string | null = $state(null);
let currentStatus: StatusResponse | null = $state(null);
let focus = $state<FocusStateResponse>({ active: false, endsAt: null });
let loading = $state(true);
let error: string | null = $state(null);

/** Polling interval handle */
let pollInterval: ReturnType<typeof setInterval> | null = null;
/** Theme cleanup function */
let cleanupTheme: (() => void) | null = null;

/**
 * Detect the active tab's URL via browser.tabs.query.
 * The popup always opens on the currently active tab.
 */
async function detectCurrentTabUrl(): Promise<string | null> {
    try {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        const tab = tabs[0];
        if (tab?.url) {
            return tab.url;
        }
    } catch {
        // Ignore — may not have permission or tab may be special
    }
    return null;
}

/**
 * Fetch all domain statuses and the focus session, and match against the
 * current tab.
 */
async function refresh(): Promise<void> {
    try {
        const [statuses, focusState] = await Promise.all([getAllStatus(), getFocusState()]);
        allStatuses = statuses;
        focus = focusState;

        // Find status for the current domain
        if (currentDomain) {
            currentStatus = statuses.find((s) => s.domain === currentDomain) ?? null;
        } else {
            currentStatus = null;
        }

        error = null;
    } catch (err) {
        console.error('[TimeWarden Popup] Failed to fetch status:', err);
        error = 'Failed to load data';
    }
}

async function handlePause(): Promise<PauseToggleResponse | null> {
    if (!currentDomain) return null;
    try {
        const result = await togglePause(currentDomain);
        // Refresh immediately to show updated state
        await refresh();
        return result;
    } catch (err) {
        console.error('[TimeWarden Popup] Pause toggle failed:', err);
        return null;
    }
}

/** Format a block's ISO end time as a local clock time, adding the date when it is not today. */
function formatBlockedUntil(value: string | null): string | null {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (date.toDateString() === new Date().toDateString()) return time;
    return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

function openSettings(): void {
    browser.tabs.create({ url: browser.runtime.getURL('settings.html') });
    window.close();
}

function openDashboard(): void {
    browser.tabs.create({ url: browser.runtime.getURL('dashboard.html') });
    window.close();
}

onMount(async () => {
    // Initialize theme
    try {
        const settings = await getSettings();
        cleanupTheme = initTheme(settings.theme);
    } catch {
        cleanupTheme = initTheme('system');
    }

    try {
        // Detect the current tab URL
        const url = await detectCurrentTabUrl();

        // Fetch statuses to know which site rules are tracked
        const [statuses, focusState] = await Promise.all([getAllStatus(), getFocusState()]);
        allStatuses = statuses;
        focus = focusState;

        // Match the current tab against tracked site rules using the same
        // most-specific-first rules as the background tracker.
        if (url) {
            const match = matchRule(
                url,
                statuses.map((s) => s.domain),
            );
            if (match) {
                currentDomain = match;
                currentStatus = statuses.find((s) => s.domain === match) ?? null;
            }
        }

        error = null;
    } catch (err) {
        console.error('[TimeWarden Popup] Init error:', err);
        error = 'Failed to load data';
    } finally {
        loading = false;
    }

    // Start polling every second for real-time updates
    pollInterval = setInterval(() => {
        refresh();
    }, 1000);
});

onDestroy(() => {
    if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
    }
    if (cleanupTheme) {
        cleanupTheme();
    }
});
</script>

<main class="w-[350px] min-h-[200px] max-h-[500px] overflow-y-auto bg-white dark:bg-gray-900">
    <!-- Header -->
    <div
        class="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700"
    >
        <span class="text-sm font-semibold text-gray-900 dark:text-gray-100">TimeWarden</span>
        <div class="flex items-center gap-1">
            <button
                type="button"
                class="p-1.5 rounded-md text-gray-500 hover:text-gray-700 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-gray-200 dark:hover:bg-gray-800 transition-colors"
                title="Settings"
                aria-label="Open settings"
                onclick={openSettings}
            >
                <svg
                    class="w-4 h-4"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                >
                    <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 010 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 010-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28z"
                    />
                    <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                    />
                </svg>
            </button>
            <button
                type="button"
                class="p-1.5 rounded-md text-gray-500 hover:text-gray-700 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-gray-200 dark:hover:bg-gray-800 transition-colors"
                title="Dashboard"
                aria-label="Open dashboard"
                onclick={openDashboard}
            >
                <svg
                    class="w-4 h-4"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                >
                    <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z"
                    />
                </svg>
            </button>
        </div>
    </div>

    {#if loading}
        <div class="flex items-center justify-center py-12" role="status" aria-label="Loading">
            <span class="text-sm text-gray-500 dark:text-gray-400">Loading...</span>
        </div>
    {:else if error}
        <div class="flex flex-col items-center justify-center py-12 gap-2" role="alert">
            <span class="text-sm text-red-600 dark:text-red-400">{error}</span>
            <button
                type="button"
                class="text-xs text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
                onclick={() => {
                    loading = true;
                    refresh().then(() => {
                        loading = false;
                    });
                }}
            >
                Retry
            </button>
        </div>
    {:else}
        <!-- Focus mode -->
        <FocusControl {focus} onchange={refresh} />

        <!-- Current domain section -->
        {#if currentStatus}
            <div class="px-4 py-3 border-b border-gray-200 dark:border-gray-700">
                {#if currentStatus.isBlocked}
                    {#if currentStatus.blockReason === 'schedule'}
                        <div class="text-center py-2">
                            <div class="text-sm font-medium text-gray-900 dark:text-gray-100">
                                {currentStatus.domain}
                            </div>
                            <div
                                class="text-lg font-bold text-red-600 dark:text-red-400 mt-1"
                                role="alert"
                            >
                                {formatBlockedUntil(currentStatus.blockedUntil)
                                    ? `Blocked until ${formatBlockedUntil(currentStatus.blockedUntil)} (scheduled)`
                                    : 'Blocked (scheduled)'}
                            </div>
                            <div class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                Blocked hours for this site
                            </div>
                        </div>
                    {:else if currentStatus.blockReason === 'focus'}
                        <div class="text-center py-2">
                            <div class="text-sm font-medium text-gray-900 dark:text-gray-100">
                                {currentStatus.domain}
                            </div>
                            <div
                                class="text-lg font-bold text-violet-700 dark:text-violet-300 mt-1"
                                role="alert"
                            >
                                {formatBlockedUntil(currentStatus.blockedUntil)
                                    ? `Blocked until ${formatBlockedUntil(currentStatus.blockedUntil)} (focus)`
                                    : 'Blocked (focus)'}
                            </div>
                            <div class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                Focus mode is on
                            </div>
                        </div>
                    {:else if currentStatus.blockReason === 'weekly'}
                        <div class="text-center py-2">
                            <div class="text-sm font-medium text-gray-900 dark:text-gray-100">
                                {currentStatus.domain}
                            </div>
                            <div
                                class="text-lg font-bold text-red-600 dark:text-red-400 mt-1"
                                role="alert"
                            >
                                {formatBlockedUntil(currentStatus.blockedUntil)
                                    ? `Blocked until ${formatBlockedUntil(currentStatus.blockedUntil)} (weekly limit)`
                                    : 'Blocked (weekly limit)'}
                            </div>
                            <div class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                Weekly limit reached
                            </div>
                        </div>
                    {:else if currentStatus.blockReason === 'group'}
                        <div class="text-center py-2">
                            <div class="text-sm font-medium text-gray-900 dark:text-gray-100">
                                {currentStatus.domain}
                            </div>
                            <div
                                class="text-lg font-bold text-red-600 dark:text-red-400 mt-1"
                                role="alert"
                            >
                                {formatBlockedUntil(currentStatus.blockedUntil)
                                    ? `Blocked until ${formatBlockedUntil(currentStatus.blockedUntil)} (group limit)`
                                    : 'Blocked (group limit)'}
                            </div>
                            <div class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                {currentStatus.groupName
                                    ? `Group "${currentStatus.groupName}" limit reached`
                                    : 'Group limit reached'}
                            </div>
                        </div>
                    {:else}
                        <div class="text-center py-2">
                            <div class="text-sm font-medium text-gray-900 dark:text-gray-100">
                                {currentStatus.domain}
                            </div>
                            <div
                                class="text-lg font-bold text-red-600 dark:text-red-400 mt-1"
                                role="alert"
                            >
                                BLOCKED
                            </div>
                            <div class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                Time limit reached for today
                            </div>
                        </div>
                    {/if}
                {:else}
                    <DomainStatus status={currentStatus} onpause={handlePause} />
                {/if}
            </div>
        {:else}
            <div class="px-4 py-4 border-b border-gray-200 dark:border-gray-700 text-center">
                <span class="text-sm text-gray-500 dark:text-gray-400">
                    {#if currentDomain}
                        {currentDomain} is not being tracked
                    {:else}
                        No tracked domain on this tab
                    {/if}
                </span>
            </div>
        {/if}

        <!-- All tracked domains list -->
        {#if allStatuses.length > 0}
            <div class="px-3 py-2">
                <DomainList statuses={allStatuses} {currentDomain} />
            </div>
        {:else}
            <div class="px-4 py-4 text-center">
                <span class="text-xs text-gray-500">No domains configured yet.</span>
                <button
                    type="button"
                    class="block mx-auto mt-2 text-xs text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
                    onclick={openSettings}
                >
                    Open Settings
                </button>
            </div>
        {/if}
    {/if}
</main>

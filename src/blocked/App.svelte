<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import { getBlockedStatus, getSettings } from '$lib/messaging';
import { initTheme } from '$lib/theme';
import type { BlockedStatusResponse } from '$lib/types';

// ============================================================
// State
// ============================================================

let loading = $state(true);
let error = $state<string | null>(null);
let stats = $state<BlockedStatusResponse | null>(null);
let domain = $state('');
let cleanupTheme: (() => void) | null = null;
/** Validated original URL to offer after a temporary block ends. */
let continueUrl = $state<string | null>(null);
/** Whether this page showed a schedule or focus block (limit blocks get no link). */
let sawTemporaryBlock = $state(false);
let pollTimer: ReturnType<typeof setInterval> | null = null;

/** Check every 30 seconds whether the block has cleared. */
const POLL_INTERVAL_MS = 30_000;

// ============================================================
// Helpers
// ============================================================

function formatTime(totalSeconds: number): string {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);

    if (hours > 0 && minutes > 0) {
        return `${hours}h ${minutes}m`;
    }
    if (hours > 0) {
        return `${hours}h`;
    }
    if (minutes > 0) {
        return `${minutes}m`;
    }
    return `${seconds}s`;
}

function formatResetTime(resetTime: string): string {
    const [hours, minutes] = resetTime.split(':').map(Number);
    const date = new Date();
    date.setHours(hours, minutes, 0, 0);
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Format an ISO timestamp as a local clock time, adding the date when it is not today. */
function formatBlockedUntil(value: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (date.toDateString() === new Date().toDateString()) return time;
    return `${date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`;
}

/**
 * Only http(s) URLs may be offered as a continue link. Everything else
 * (extension pages, about:, malformed input) is dropped.
 */
function resolveContinueUrl(value: string | null): string | null {
    if (!value) return null;
    try {
        const url = new URL(value);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
        return url.href;
    } catch {
        return null;
    }
}

// ============================================================
// Data Loading
// ============================================================

/** Refresh the block state; the block may clear while this page is open. */
async function refreshStatus(): Promise<void> {
    if (!domain) return;

    try {
        const next = await getBlockedStatus(domain);
        stats = next;
        if (next.blockReason === 'schedule' || next.blockReason === 'focus') {
            sawTemporaryBlock = true;
        }
    } catch (err) {
        console.warn('[TimeWarden] Failed to refresh blocked status:', err);
    }
}

async function loadData(): Promise<void> {
    // Extract domain from URL query params
    const params = new URLSearchParams(window.location.search);
    const domainParam = params.get('domain');

    if (!domainParam) {
        error = 'No domain specified.';
        loading = false;
        return;
    }

    domain = domainParam;
    continueUrl = resolveContinueUrl(params.get('from'));

    try {
        stats = await getBlockedStatus(domain);
        if (stats.blockReason === 'schedule' || stats.blockReason === 'focus') {
            sawTemporaryBlock = true;
        }
        loading = false;
    } catch (err) {
        console.error('[TimeWarden] Failed to load blocked status:', err);
        error = 'Failed to load stats.';
        loading = false;
    }
}

onMount(async () => {
    // Initialize theme
    try {
        const settings = await getSettings();
        cleanupTheme = initTheme(settings.theme);
    } catch {
        cleanupTheme = initTheme('system');
    }

    await loadData();

    if (domain) {
        pollTimer = setInterval(() => {
            refreshStatus();
        }, POLL_INTERVAL_MS);
    }
});

onDestroy(() => {
    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
    if (cleanupTheme) cleanupTheme();
});

// ============================================================
// Actions
// ============================================================

async function closeTab(): Promise<void> {
    try {
        const tab = await browser.tabs.getCurrent();
        if (tab.id != null) {
            await browser.tabs.remove(tab.id);
        }
    } catch {
        // Fallback: window.close() works if the tab was opened by script
        window.close();
    }
}

function openDashboard(): void {
    window.open(browser.runtime.getURL('dashboard.html'), '_blank');
}
</script>

<main class="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center p-4">
    {#if loading}
        <div class="text-center" role="status" aria-label="Loading">
            <div class="text-gray-600 text-lg">Loading...</div>
        </div>
    {:else if error}
        <div class="text-center" role="alert">
            <h1 class="text-2xl font-bold text-gray-700 dark:text-gray-300 mb-2">
                Something went wrong
            </h1>
            <p class="text-gray-500 dark:text-gray-400">{error}</p>
        </div>
    {:else if stats}
        <div class="max-w-md w-full">
            {#if stats.blockReason === 'focus'}
                <!-- Focus mode -->
                <div class="text-center mb-8">
                    <div
                        class="inline-flex items-center justify-center w-16 h-16 bg-violet-100 dark:bg-violet-900/40 rounded-full mb-4"
                    >
                        <svg
                            class="w-8 h-8 text-violet-600 dark:text-violet-300"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                            />
                        </svg>
                    </div>
                    <h1 class="text-3xl font-bold text-gray-900 dark:text-gray-100 mb-2">
                        Focus mode
                    </h1>
                    <p class="text-gray-500 dark:text-gray-400 text-lg">
                        <span class="font-medium font-mono text-gray-700 dark:text-gray-300"
                            >{stats.domain}</span
                        >
                        {#if formatBlockedUntil(stats.blockedUntil)}
                            is blocked until {formatBlockedUntil(stats.blockedUntil)}
                        {:else}
                            is blocked while focus mode is on
                        {/if}
                    </p>
                </div>

                <div
                    class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 mb-6"
                >
                    <h2
                        class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4"
                    >
                        Focus Mode
                    </h2>

                    <dl class="space-y-4">
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Rule</dt>
                            <dd class="font-semibold font-mono text-gray-900 dark:text-gray-100">
                                {stats.domain}
                            </dd>
                        </div>

                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Blocked Until</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatBlockedUntil(stats.blockedUntil) || 'Focus ends'}
                            </dd>
                        </div>

                        <hr class="border-gray-100 dark:border-gray-700">

                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Time Used Today</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatTime(stats.timeSpentSeconds)}
                            </dd>
                        </div>
                    </dl>
                </div>

                <div class="flex gap-3">
                    <button
                        type="button"
                        onclick={closeTab}
                        class="flex-1 px-4 py-3 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg font-medium hover:bg-gray-800 dark:hover:bg-gray-200 transition-colors cursor-pointer"
                    >
                        Close Tab
                    </button>
                    <button
                        type="button"
                        onclick={openDashboard}
                        class="flex-1 px-4 py-3 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors cursor-pointer"
                    >
                        Dashboard
                    </button>
                </div>
            {:else if stats.blockReason === 'schedule'}
                <!-- Scheduled block -->
                <div class="text-center mb-8">
                    <div
                        class="inline-flex items-center justify-center w-16 h-16 bg-red-100 dark:bg-red-900/40 rounded-full mb-4"
                    >
                        <svg
                            class="w-8 h-8 text-red-500 dark:text-red-400"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                            />
                        </svg>
                    </div>
                    <h1 class="text-3xl font-bold text-gray-900 dark:text-gray-100 mb-2">
                        Scheduled block
                    </h1>
                    <p class="text-gray-500 dark:text-gray-400 text-lg">
                        <span class="font-medium font-mono text-gray-700 dark:text-gray-300"
                            >{stats.domain}</span
                        >
                        {#if formatBlockedUntil(stats.blockedUntil)}
                            is blocked until {formatBlockedUntil(stats.blockedUntil)}
                        {:else}
                            is blocked by a schedule
                        {/if}
                    </p>
                </div>

                <div
                    class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 mb-6"
                >
                    <h2
                        class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4"
                    >
                        Blocked Hours
                    </h2>

                    <dl class="space-y-4">
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Rule</dt>
                            <dd class="font-semibold font-mono text-gray-900 dark:text-gray-100">
                                {stats.domain}
                            </dd>
                        </div>

                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Blocked Until</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatBlockedUntil(stats.blockedUntil) || 'End of window'}
                            </dd>
                        </div>

                        <hr class="border-gray-100 dark:border-gray-700">

                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Time Used Today</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatTime(stats.timeSpentSeconds)}
                            </dd>
                        </div>
                    </dl>
                </div>

                <div class="flex gap-3">
                    <button
                        type="button"
                        onclick={closeTab}
                        class="flex-1 px-4 py-3 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg font-medium hover:bg-gray-800 dark:hover:bg-gray-200 transition-colors cursor-pointer"
                    >
                        Close Tab
                    </button>
                    <button
                        type="button"
                        onclick={openDashboard}
                        class="flex-1 px-4 py-3 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors cursor-pointer"
                    >
                        Dashboard
                    </button>
                </div>
            {:else if stats.blockReason === 'group'}
                <!-- Shared group limit reached -->
                <div class="text-center mb-8">
                    <div
                        class="inline-flex items-center justify-center w-16 h-16 bg-red-100 dark:bg-red-900/40 rounded-full mb-4"
                    >
                        <svg
                            class="w-8 h-8 text-red-500 dark:text-red-400"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                            />
                        </svg>
                    </div>
                    <h1 class="text-3xl font-bold text-gray-900 dark:text-gray-100 mb-2">
                        Group limit reached
                    </h1>
                    <p class="text-gray-500 dark:text-gray-400 text-lg">
                        <span class="font-medium font-mono text-gray-700 dark:text-gray-300"
                            >{stats.domain}</span
                        >
                        {#if stats.groupName}
                            is out of time for the group
                            <span class="font-medium text-gray-700 dark:text-gray-300"
                                >{stats.groupName}</span
                            >
                        {:else}
                            is out of time for its group
                        {/if}
                        {#if formatBlockedUntil(stats.blockedUntil)}
                            until {formatBlockedUntil(stats.blockedUntil)}
                        {/if}
                    </p>
                </div>

                <div
                    class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 mb-6"
                >
                    <h2
                        class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4"
                    >
                        Group Budget
                    </h2>

                    <dl class="space-y-4">
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Rule</dt>
                            <dd class="font-semibold font-mono text-gray-900 dark:text-gray-100">
                                {stats.domain}
                            </dd>
                        </div>

                        {#if stats.groupName}
                            <div class="flex items-center justify-between">
                                <dt class="text-gray-600 dark:text-gray-400">Group</dt>
                                <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                    {stats.groupName}
                                </dd>
                            </div>
                        {/if}

                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Blocked Until</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatBlockedUntil(stats.blockedUntil) || 'Next reset'}
                            </dd>
                        </div>

                        <hr class="border-gray-100 dark:border-gray-700">

                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Time Used Today</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatTime(stats.timeSpentSeconds)}
                            </dd>
                        </div>
                    </dl>
                </div>

                <div class="flex gap-3">
                    <button
                        type="button"
                        onclick={closeTab}
                        class="flex-1 px-4 py-3 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg font-medium hover:bg-gray-800 dark:hover:bg-gray-200 transition-colors cursor-pointer"
                    >
                        Close Tab
                    </button>
                    <button
                        type="button"
                        onclick={openDashboard}
                        class="flex-1 px-4 py-3 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors cursor-pointer"
                    >
                        Dashboard
                    </button>
                </div>
            {:else if stats.blockReason === 'weekly'}
                <!-- Weekly limit reached -->
                <div class="text-center mb-8">
                    <div
                        class="inline-flex items-center justify-center w-16 h-16 bg-red-100 dark:bg-red-900/40 rounded-full mb-4"
                    >
                        <svg
                            class="w-8 h-8 text-red-500 dark:text-red-400"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                            />
                        </svg>
                    </div>
                    <h1 class="text-3xl font-bold text-gray-900 dark:text-gray-100 mb-2">
                        Weekly limit reached
                    </h1>
                    <p class="text-gray-500 dark:text-gray-400 text-lg">
                        <span class="font-medium font-mono text-gray-700 dark:text-gray-300"
                            >{stats.domain}</span
                        >
                        {#if formatBlockedUntil(stats.blockedUntil)}
                            is blocked until {formatBlockedUntil(stats.blockedUntil)}
                        {:else}
                            is out of weekly time
                        {/if}
                    </p>
                </div>

                <div
                    class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 mb-6"
                >
                    <h2
                        class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4"
                    >
                        Weekly Budget
                    </h2>

                    <dl class="space-y-4">
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Rule</dt>
                            <dd class="font-semibold font-mono text-gray-900 dark:text-gray-100">
                                {stats.domain}
                            </dd>
                        </div>

                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Resets</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatBlockedUntil(stats.blockedUntil) || 'Next week'}
                            </dd>
                        </div>

                        <hr class="border-gray-100 dark:border-gray-700">

                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Time Used Today</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatTime(stats.timeSpentSeconds)}
                            </dd>
                        </div>
                    </dl>
                </div>

                <div class="flex gap-3">
                    <button
                        type="button"
                        onclick={closeTab}
                        class="flex-1 px-4 py-3 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg font-medium hover:bg-gray-800 dark:hover:bg-gray-200 transition-colors cursor-pointer"
                    >
                        Close Tab
                    </button>
                    <button
                        type="button"
                        onclick={openDashboard}
                        class="flex-1 px-4 py-3 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors cursor-pointer"
                    >
                        Dashboard
                    </button>
                </div>
            {:else if stats.blockReason === null}
                <!-- Block cleared while this page was open -->
                <div class="text-center mb-8">
                    <div
                        class="inline-flex items-center justify-center w-16 h-16 bg-green-100 dark:bg-green-900/40 rounded-full mb-4"
                    >
                        <svg
                            class="w-8 h-8 text-green-600 dark:text-green-400"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M5 13l4 4L19 7"
                            />
                        </svg>
                    </div>
                    <h1 class="text-3xl font-bold text-gray-900 dark:text-gray-100 mb-2">
                        Block lifted
                    </h1>
                    <p class="text-gray-500 dark:text-gray-400 text-lg">
                        <span class="font-medium font-mono text-gray-700 dark:text-gray-300"
                            >{stats.domain}</span
                        >
                        is available again
                    </p>
                </div>

                <div class="flex gap-3">
                    {#if continueUrl && sawTemporaryBlock}
                        <a
                            href={continueUrl}
                            rel="noopener noreferrer"
                            class="flex-1 text-center px-4 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors"
                        >
                            Continue to site
                        </a>
                    {/if}
                    <button
                        type="button"
                        onclick={closeTab}
                        class="flex-1 px-4 py-3 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg font-medium hover:bg-gray-800 dark:hover:bg-gray-200 transition-colors cursor-pointer"
                    >
                        Close Tab
                    </button>
                </div>
            {:else}
                <!-- Daily limit reached (existing view) -->
                <div class="text-center mb-8">
                    <div
                        class="inline-flex items-center justify-center w-16 h-16 bg-red-100 dark:bg-red-900/40 rounded-full mb-4"
                    >
                        <svg
                            class="w-8 h-8 text-red-500 dark:text-red-400"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                            />
                        </svg>
                    </div>
                    <h1 class="text-3xl font-bold text-gray-900 dark:text-gray-100 mb-2">
                        Time's Up
                    </h1>
                    <p class="text-gray-500 dark:text-gray-400 text-lg">
                        <span class="font-medium font-mono text-gray-700 dark:text-gray-300"
                            >{domain}</span
                        >
                        is done for today
                    </p>
                </div>

                <!-- Stats Card -->
                <div
                    class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 mb-6"
                >
                    <h2
                        class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-4"
                    >
                        Today's Stats
                    </h2>

                    <dl class="space-y-4">
                        <!-- Time Used -->
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Time Used</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatTime(stats.timeSpentSeconds)}
                            </dd>
                        </div>

                        <!-- Limit -->
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Daily Limit</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatTime(stats.limitSeconds)}
                            </dd>
                        </div>

                        <hr class="border-gray-100 dark:border-gray-700">

                        <!-- Sessions -->
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Sessions</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {stats.sessionCount}
                            </dd>
                        </div>

                        <!-- Longest Session -->
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Longest Session</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatTime(stats.longestSessionSeconds)}
                            </dd>
                        </div>

                        <!-- Times Opened -->
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Times Opened</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {stats.visitCount}
                            </dd>
                        </div>

                        <hr class="border-gray-100 dark:border-gray-700">

                        <!-- Resets At -->
                        <div class="flex items-center justify-between">
                            <dt class="text-gray-600 dark:text-gray-400">Resets At</dt>
                            <dd class="font-semibold text-gray-900 dark:text-gray-100">
                                {formatResetTime(stats.resetTime)}
                            </dd>
                        </div>
                    </dl>
                </div>

                <!-- Actions -->
                <div class="flex gap-3">
                    <button
                        type="button"
                        onclick={closeTab}
                        class="flex-1 px-4 py-3 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg font-medium hover:bg-gray-800 dark:hover:bg-gray-200 transition-colors cursor-pointer"
                    >
                        Close Tab
                    </button>
                    <button
                        type="button"
                        onclick={openDashboard}
                        class="flex-1 px-4 py-3 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 rounded-lg font-medium hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors cursor-pointer"
                    >
                        Dashboard
                    </button>
                </div>
            {/if}

            <!-- Subtle footer -->
            <p class="text-center text-xs text-gray-600 mt-6">TimeWarden</p>
        </div>
    {/if}
</main>

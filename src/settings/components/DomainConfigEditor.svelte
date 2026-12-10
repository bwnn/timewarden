<script lang="ts">
import {
    DEFAULT_DAILY_LIMIT_SECONDS,
    DEFAULT_MAX_PAUSES_PER_PERIOD,
    DEFAULT_PAUSE_ALLOWANCE_SECONDS,
    DEFAULT_PAUSE_DELAY_SECONDS,
    DEFAULT_WEEKLY_LIMIT_SECONDS,
    MAX_BLOCK_SCHEDULES,
    MAX_LIMIT_SECONDS,
    MAX_PAUSE_DELAY_SECONDS,
    MAX_PAUSES_PER_PERIOD,
    MAX_WEEKLY_LIMIT_SECONDS,
    MIN_LIMIT_SECONDS,
    MIN_PAUSE_DELAY_SECONDS,
    MIN_WEEKLY_LIMIT_SECONDS,
    PAUSE_DELAY_OPTIONS,
} from '$lib/constants';
import { isValidRulePattern, normalizeRuleInput, parseRulePattern } from '$lib/domain-matcher';
import { clampMaxPauses } from '$lib/pause';
import type {
    BlockSchedule,
    DayOfWeek,
    DayOverride,
    DomainConfig,
    NotificationRule,
} from '$lib/types';
import { formatLimitSeconds } from '$lib/utils';
import BlockScheduleEditor from './BlockScheduleEditor.svelte';
import DayOverrideGrid from './DayOverrideGrid.svelte';
import DestructiveConfirmDialog from './DestructiveConfirmDialog.svelte';
import NotificationRulesEditor from './NotificationRulesEditor.svelte';
import TimePicker from './TimePicker.svelte';

interface Props {
    mode: 'add' | 'edit';
    initialConfig?: DomainConfig;
    existingDomains?: string[];
    globalResetTime: string;
    lockedDay?: DayOfWeek | null;
    onsave: (config: DomainConfig) => Promise<void>;
    oncancel: () => void;
}

let {
    mode,
    initialConfig,
    existingDomains = [],
    globalResetTime,
    lockedDay = null,
    onsave,
    oncancel,
}: Props = $props();

// -- Internal State ------------------------------------------------

const defaultNewConfig: DomainConfig = {
    domain: '',
    dailyLimitSeconds: DEFAULT_DAILY_LIMIT_SECONDS,
    weeklyLimitSeconds: null,
    enabled: true,
    createdAt: new Date().toISOString(),
    pauseAllowanceSeconds: DEFAULT_PAUSE_ALLOWANCE_SECONDS,
    pauseDelaySeconds: DEFAULT_PAUSE_DELAY_SECONDS,
    maxPausesPerPeriod: DEFAULT_MAX_PAUSES_PER_PERIOD,
    resetTime: null,
    dayOverrides: {},
    blockSchedules: [],
    useGlobalNotifications: true,
};

function cloneConfig(c: DomainConfig): DomainConfig {
    return JSON.parse(JSON.stringify(c));
}

// Intentionally capture initial prop values only — the component owns its own state copy.
// svelte-ignore state_referenced_locally
let config = $state<DomainConfig>(
    initialConfig
        ? cloneConfig($state.snapshot(initialConfig) as DomainConfig)
        : cloneConfig(defaultNewConfig),
);

// Snapshot of the original for dirty detection / revert (edit mode only)
// svelte-ignore state_referenced_locally
let originalSnapshot: string | null = initialConfig
    ? JSON.stringify($state.snapshot(initialConfig))
    : null;
// svelte-ignore state_referenced_locally
let originalConfig: DomainConfig | null = initialConfig
    ? cloneConfig($state.snapshot(initialConfig) as DomainConfig)
    : null;

// svelte-ignore state_referenced_locally
let domainInput = $state(mode === 'add' ? '' : config.domain);
// svelte-ignore state_referenced_locally
let showAdvanced = $state(mode === 'edit');
let error = $state('');
let saveStatus = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
let saveErrorMessage = $state('');

// -- Derived -------------------------------------------------------

let limitHours = $derived(Math.floor(config.dailyLimitSeconds / 3600));
let limitMinutes = $derived(Math.floor((config.dailyLimitSeconds % 3600) / 60));
let limitSeconds = $derived(config.dailyLimitSeconds % 60);

let useWeeklyLimit = $derived(config.weeklyLimitSeconds !== null);
let weeklyTotal = $derived(config.weeklyLimitSeconds ?? DEFAULT_WEEKLY_LIMIT_SECONDS);
let weeklyLimitHours = $derived(Math.floor(weeklyTotal / 3600));
let weeklyLimitMinutes = $derived(Math.floor((weeklyTotal % 3600) / 60));
let weeklyLimitSeconds = $derived(weeklyTotal % 60);

// Raising a weekly limit weakens enforcement, so it needs typed confirmation.
let showWeeklyRaiseConfirm = $state(false);
let pendingRaiseConfig: DomainConfig | null = $state(null);

let useCustomReset = $derived(config.resetTime !== null);
let effectiveResetTime = $derived(config.resetTime ?? globalResetTime);

let isDirty = $derived(
    originalSnapshot !== null
        ? JSON.stringify($state.snapshot(config)) !== originalSnapshot
        : false,
);

// Site hint (add mode)
let domainHint = $derived.by(() => {
    if (mode !== 'add') return '';
    const trimmed = domainInput.trim();
    if (!trimmed) return '';
    const domain = normalizeRuleInput(trimmed);
    if (!isValidRulePattern(domain)) return '';
    const rule = parseRulePattern(domain);
    if (!rule) return '';

    const pathSuffix = rule.pathPrefix ? `${rule.pathPrefix} and deeper paths` : 'every path';
    if (rule.wildcard) {
        return `Will match ${pathSuffix} on ${rule.host} and every subdomain.`;
    }
    if (rule.host.startsWith('www.')) {
        return `Will match ${pathSuffix} on ${rule.host} only.`;
    }
    return `Will match ${pathSuffix} on both ${rule.host} and www.${rule.host}.`;
});

// -- Handlers: Field Changes ---------------------------------------

function handleLimitChange(newHours: number, newMins: number, newSecs: number) {
    const total = Math.max(
        MIN_LIMIT_SECONDS,
        Math.min(MAX_LIMIT_SECONDS, newHours * 3600 + newMins * 60 + newSecs),
    );
    config.dailyLimitSeconds = total;
}

function handleWeeklyToggle(enabled: boolean) {
    config.weeklyLimitSeconds = enabled
        ? (config.weeklyLimitSeconds ?? DEFAULT_WEEKLY_LIMIT_SECONDS)
        : null;
}

function handleWeeklyLimitChange(newHours: number, newMins: number, newSecs: number) {
    const total = Math.max(
        MIN_WEEKLY_LIMIT_SECONDS,
        Math.min(MAX_WEEKLY_LIMIT_SECONDS, newHours * 3600 + newMins * 60 + newSecs),
    );
    config.weeklyLimitSeconds = total;
}

/** Whether saving `next` would raise this site's weekly limit. */
function raisesWeeklyLimit(next: DomainConfig): boolean {
    if (!originalConfig || next.weeklyLimitSeconds === null) return false;
    const before = originalConfig.weeklyLimitSeconds;
    return before === null || next.weeklyLimitSeconds > before;
}

function handleResetToggle(useCustom: boolean) {
    config.resetTime = useCustom ? globalResetTime : null;
}

function handleResetChange(time: string) {
    config.resetTime = time;
}

function handlePauseChange(value: number) {
    config.pauseAllowanceSeconds = Math.max(0, Math.min(3600, value));
}

function handlePauseDelayChange(value: string) {
    const delay = Number.parseInt(value, 10);
    config.pauseDelaySeconds = Number.isFinite(delay) ? delay : DEFAULT_PAUSE_DELAY_SECONDS;
}

function handleMaxPausesChange(value: number) {
    config.maxPausesPerPeriod = clampMaxPauses(value);
}

function handleDayOverridesChange(overrides: Partial<Record<DayOfWeek, DayOverride>>) {
    config.dayOverrides = overrides;
}

function handleBlockSchedulesChange(schedules: BlockSchedule[]) {
    config.blockSchedules = schedules;
}

function handleNotificationModeChange(useGlobal: boolean) {
    config.useGlobalNotifications = useGlobal;
    if (!useGlobal && !config.notificationRules) {
        // Initialize with a copy of a sensible default
        config.notificationRules = [
            {
                id: 'default-10pct',
                enabled: true,
                type: 'percentage' as const,
                percentageUsed: 90,
            },
        ];
    }
}

function handleNotificationRulesChange(rules: NotificationRule[]) {
    config.notificationRules = rules;
}

// -- Handlers: Actions ---------------------------------------------

function handleRevert() {
    if (originalConfig) {
        config = cloneConfig(originalConfig);
    }
}

async function handleSave() {
    error = '';

    // A config restored from older data may not carry the list yet.
    config.blockSchedules ??= [];

    // Validate site pattern in add mode
    if (mode === 'add') {
        if (!domainInput.trim()) {
            error = 'Please enter a site.';
            return;
        }
        const domain = normalizeRuleInput(domainInput);
        if (!isValidRulePattern(domain)) {
            error =
                'Invalid site pattern. Enter a hostname or path pattern like "youtube.com" or "youtube.com/shorts" (no http://, ports, queries or fragments).';
            return;
        }
        if (existingDomains.includes(domain)) {
            error = `"${domain}" is already being tracked.`;
            return;
        }
        config.domain = domain;
        config.createdAt = new Date().toISOString();
    }

    // Validate limit
    if (config.dailyLimitSeconds < MIN_LIMIT_SECONDS) {
        error = 'Limit must be at least 1 second.';
        return;
    }
    if (config.dailyLimitSeconds > MAX_LIMIT_SECONDS) {
        error = 'Limit cannot exceed 24 hours.';
        return;
    }
    if (
        config.weeklyLimitSeconds !== null &&
        (config.weeklyLimitSeconds < MIN_WEEKLY_LIMIT_SECONDS ||
            config.weeklyLimitSeconds > MAX_WEEKLY_LIMIT_SECONDS)
    ) {
        error = 'Weekly limit must be between 1 minute and 7 days.';
        return;
    }

    if (
        config.pauseDelaySeconds !== 0 &&
        (config.pauseDelaySeconds < MIN_PAUSE_DELAY_SECONDS ||
            config.pauseDelaySeconds > MAX_PAUSE_DELAY_SECONDS)
    ) {
        error = 'Pause delay must be off or between 5 and 60 seconds.';
        return;
    }
    if (
        config.maxPausesPerPeriod < 0 ||
        config.maxPausesPerPeriod > MAX_PAUSES_PER_PERIOD ||
        !Number.isInteger(config.maxPausesPerPeriod)
    ) {
        error = 'Max pauses per day must be a whole number between 0 and 20.';
        return;
    }

    if (config.blockSchedules.length > MAX_BLOCK_SCHEDULES) {
        error = `At most ${MAX_BLOCK_SCHEDULES} blocked-hours windows are allowed.`;
        return;
    }
    for (const schedule of config.blockSchedules) {
        if (schedule.days.length === 0) {
            error = 'Each blocked-hours window needs at least one day.';
            return;
        }
        if (schedule.start === schedule.end) {
            error = 'A blocked-hours window cannot start and end at the same time.';
            return;
        }
    }

    // Raising a weekly limit weakens enforcement and needs typed confirmation.
    if (mode === 'edit' && raisesWeeklyLimit(config)) {
        pendingRaiseConfig = $state.snapshot(config) as DomainConfig;
        showWeeklyRaiseConfirm = true;
        return;
    }

    await performSave();
}

async function performSave() {
    saveStatus = 'saving';
    saveErrorMessage = '';
    try {
        await onsave($state.snapshot(config) as DomainConfig);
        if (mode === 'edit') {
            // Update baseline for dirty tracking after successful save
            const snapshot = $state.snapshot(config) as DomainConfig;
            originalSnapshot = JSON.stringify(snapshot);
            originalConfig = cloneConfig(snapshot);
            saveStatus = 'saved';
            setTimeout(() => {
                if (saveStatus === 'saved') saveStatus = 'idle';
            }, 2000);
        }
        // In add mode, the parent will unmount this component (showAddForm = false)
    } catch (err) {
        saveErrorMessage = err instanceof Error ? err.message : '';
        saveStatus = 'error';
    }
}

async function confirmWeeklyRaise() {
    showWeeklyRaiseConfirm = false;
    pendingRaiseConfig = null;
    await performSave();
}

function cancelWeeklyRaise() {
    showWeeklyRaiseConfirm = false;
    pendingRaiseConfig = null;
}
</script>

<div
    class={mode === 'add'
        ? 'bg-white dark:bg-gray-800 border border-blue-200 dark:border-blue-800 rounded-lg shadow-sm'
        : 'border border-t-0 border-gray-200 dark:border-gray-700 rounded-b-lg bg-white dark:bg-gray-800'}
>
    {#if mode === 'add'}
        <div class="px-6 pt-6 pb-0">
            <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100 mb-4">
                Add New Site
            </h3>
        </div>
    {/if}

    <div class="p-6 space-y-6">
        <!-- Site Input (add mode only) -->
        {#if mode === 'add'}
            <div>
                <label
                    for="domain-input"
                    class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                >
                    Site
                </label>
                <input
                    id="domain-input"
                    type="text"
                    bind:value={domainInput}
                    placeholder="youtube.com or youtube.com/shorts"
                    aria-describedby={domainHint ? 'site-help site-hint' : 'site-help'}
                    aria-invalid={error ? 'true' : undefined}
                    onkeydown={(e) => {
                        if (e.key === 'Enter') handleSave();
                    }}
                    class="block w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm font-mono placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                >
                <p id="site-help" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    Patterns: <code class="font-mono">example.com</code> (site and www),
                    <code class="font-mono">www.example.com</code> (that host only),
                    <code class="font-mono">*.example.com</code> (site and all subdomains),
                    <code class="font-mono">example.com/shorts</code> (that path and deeper).
                </p>
                {#if domainHint}
                    <p id="site-hint" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                        {domainHint}
                    </p>
                {/if}
            </div>
        {/if}

        <!-- Default Daily Limit -->
        <div>
            <span class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                >Default Daily Limit</span
            >
            <div class="flex items-center gap-2">
                <label class="sr-only" for="limit-hours">Hours</label>
                <input
                    id="limit-hours"
                    type="number"
                    value={limitHours}
                    min="0"
                    max="24"
                    onchange={(e) =>
                        handleLimitChange(
                            parseInt((e.target as HTMLInputElement).value, 10) || 0,
                            limitMinutes,
                            limitSeconds,
                        )}
                    class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                >
                <span class="text-sm text-gray-500 dark:text-gray-400">h</span>
                <label class="sr-only" for="limit-minutes">Minutes</label>
                <input
                    id="limit-minutes"
                    type="number"
                    value={limitMinutes}
                    min="0"
                    max="59"
                    onchange={(e) =>
                        handleLimitChange(
                            limitHours,
                            parseInt((e.target as HTMLInputElement).value, 10) || 0,
                            limitSeconds,
                        )}
                    class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                >
                <span class="text-sm text-gray-500 dark:text-gray-400">m</span>
                <label class="sr-only" for="limit-seconds">Seconds</label>
                <input
                    id="limit-seconds"
                    type="number"
                    value={limitSeconds}
                    min="0"
                    max="59"
                    onchange={(e) =>
                        handleLimitChange(
                            limitHours,
                            limitMinutes,
                            parseInt((e.target as HTMLInputElement).value, 10) || 0,
                        )}
                    class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                >
                <span class="text-sm text-gray-500 dark:text-gray-400">s</span>
                <span class="text-xs text-gray-500 ml-2">
                    ({formatLimitSeconds(config.dailyLimitSeconds)})
                </span>
            </div>
            {#if lockedDay !== null}
                <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    Changes to the limit and reset time apply from the next reset.
                </p>
            {/if}
        </div>

        <!-- Optional Weekly Limit -->
        <div>
            <div class="flex items-center justify-between mb-2">
                <div>
                    <span class="block text-sm font-medium text-gray-700 dark:text-gray-300"
                        >Weekly Limit</span
                    >
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                        Optional cap for this site across the week, in addition to its daily limit.
                    </p>
                </div>
                <label class="relative inline-flex items-center cursor-pointer">
                    <input
                        type="checkbox"
                        checked={useWeeklyLimit}
                        onchange={(e) => handleWeeklyToggle((e.target as HTMLInputElement).checked)}
                        class="sr-only peer"
                        aria-label="Enable a weekly limit for this site"
                    >
                    <div
                        class="w-9 h-5 bg-gray-200 dark:bg-gray-600 rounded-full peer peer-checked:bg-blue-600 after:content-[''] after:absolute after:top-0.5 after:start-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-full peer-focus:ring-2 peer-focus:ring-blue-300 dark:peer-focus:ring-blue-800"
                    ></div>
                </label>
            </div>

            {#if useWeeklyLimit}
                <div class="flex items-center gap-2">
                    <label class="sr-only" for="weekly-limit-hours">Weekly hours</label>
                    <input
                        id="weekly-limit-hours"
                        type="number"
                        value={weeklyLimitHours}
                        min="0"
                        max="168"
                        onchange={(e) =>
                            handleWeeklyLimitChange(
                                parseInt((e.target as HTMLInputElement).value, 10) || 0,
                                weeklyLimitMinutes,
                                weeklyLimitSeconds,
                            )}
                        class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    >
                    <span class="text-sm text-gray-500 dark:text-gray-400">h</span>
                    <label class="sr-only" for="weekly-limit-minutes">Weekly minutes</label>
                    <input
                        id="weekly-limit-minutes"
                        type="number"
                        value={weeklyLimitMinutes}
                        min="0"
                        max="59"
                        onchange={(e) =>
                            handleWeeklyLimitChange(
                                weeklyLimitHours,
                                parseInt((e.target as HTMLInputElement).value, 10) || 0,
                                weeklyLimitSeconds,
                            )}
                        class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    >
                    <span class="text-sm text-gray-500 dark:text-gray-400">m</span>
                    <label class="sr-only" for="weekly-limit-seconds">Weekly seconds</label>
                    <input
                        id="weekly-limit-seconds"
                        type="number"
                        value={weeklyLimitSeconds}
                        min="0"
                        max="59"
                        onchange={(e) =>
                            handleWeeklyLimitChange(
                                weeklyLimitHours,
                                weeklyLimitMinutes,
                                parseInt((e.target as HTMLInputElement).value, 10) || 0,
                            )}
                        class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    >
                    <span class="text-sm text-gray-500 dark:text-gray-400">s</span>
                    <span class="text-xs text-gray-500 ml-2">
                        ({formatLimitSeconds(weeklyTotal)})
                    </span>
                </div>
            {/if}
        </div>

        <!-- Advanced Options Toggle -->
        <div>
            <button
                type="button"
                onclick={() => (showAdvanced = !showAdvanced)}
                class="flex items-center gap-2 text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 transition-colors"
            >
                <svg
                    aria-hidden="true"
                    class="w-4 h-4 transition-transform duration-200 {showAdvanced
                        ? 'rotate-90'
                        : ''}"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    viewBox="0 0 24 24"
                >
                    <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
                </svg>
                Advanced Options
            </button>
        </div>

        <!-- Advanced Options Section -->
        {#if showAdvanced}
            <div class="space-y-6">
                <!-- Domain Reset Time -->
                <fieldset>
                    <legend class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        Reset Time
                    </legend>
                    <div class="space-y-2">
                        <label class="flex items-center gap-2 cursor-pointer">
                            <input
                                type="radio"
                                name="reset-mode-{mode}"
                                checked={!useCustomReset}
                                onchange={() => handleResetToggle(false)}
                                class="text-blue-600 focus:ring-blue-500"
                            >
                            <span class="text-sm text-gray-700 dark:text-gray-300">
                                Use global default
                                <span class="text-gray-500">({globalResetTime})</span>
                            </span>
                        </label>
                        <label class="flex items-center gap-2 cursor-pointer">
                            <input
                                type="radio"
                                name="reset-mode-{mode}"
                                checked={useCustomReset}
                                onchange={() => handleResetToggle(true)}
                                class="text-blue-600 focus:ring-blue-500"
                            >
                            <span class="text-sm text-gray-700 dark:text-gray-300"
                                >Custom reset time</span
                            >
                        </label>
                        {#if useCustomReset}
                            <div class="ml-6 w-28">
                                <TimePicker
                                    value={config.resetTime ?? globalResetTime}
                                    id="domain-reset-time-{mode}"
                                    ariaLabel="Custom reset time"
                                    onchange={handleResetChange}
                                />
                            </div>
                        {/if}
                    </div>
                </fieldset>

                <!-- Pause Allowance -->
                <div>
                    <label
                        for="pause-allowance-{mode}"
                        class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                        >Pause Allowance</label
                    >
                    <div class="flex items-center gap-2">
                        <input
                            id="pause-allowance-{mode}"
                            type="number"
                            value={Math.floor(config.pauseAllowanceSeconds / 60)}
                            min="0"
                            max="60"
                            onchange={(e) =>
                                handlePauseChange(
                                    (parseInt((e.target as HTMLInputElement).value, 10) || 0) * 60,
                                )}
                            class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                        >
                        <span class="text-sm text-gray-500 dark:text-gray-400"
                            >minutes per day</span
                        >
                    </div>
                    <p class="text-xs text-gray-500 mt-1">
                        Maximum time you can pause tracking per day
                    </p>
                </div>

                <!-- Pause Delay -->
                <div>
                    <label
                        for="pause-delay-{mode}"
                        class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                        >Pause Delay</label
                    >
                    <div class="flex items-center gap-2">
                        <select
                            id="pause-delay-{mode}"
                            value={String(config.pauseDelaySeconds)}
                            onchange={(e) =>
                                handlePauseDelayChange((e.target as HTMLSelectElement).value)}
                            class="w-28 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                        >
                            {#each PAUSE_DELAY_OPTIONS as option}
                                <option value={String(option)}>
                                    {option === 0 ? 'Off' : `${option}s`}
                                </option>
                            {/each}
                        </select>
                    </div>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                        Wait before a pause starts, so pausing takes a deliberate hold.
                    </p>
                </div>

                <!-- Max Pauses per Day -->
                <div>
                    <label
                        for="max-pauses-{mode}"
                        class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2"
                        >Max Pauses per Day</label
                    >
                    <div class="flex items-center gap-2">
                        <input
                            id="max-pauses-{mode}"
                            type="number"
                            value={config.maxPausesPerPeriod}
                            min="0"
                            max={MAX_PAUSES_PER_PERIOD}
                            step="1"
                            onchange={(e) =>
                                handleMaxPausesChange(
                                    parseInt((e.target as HTMLInputElement).value, 10) || 0,
                                )}
                            class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                        >
                        <span class="text-sm text-gray-500 dark:text-gray-400">pauses</span>
                    </div>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                        0 means unlimited. Each pause you start counts, even if you resume early.
                    </p>
                </div>

                <!-- Day Overrides -->
                <div>
                    <span class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                        >Day Overrides</span
                    >
                    <p class="text-xs text-gray-500 dark:text-gray-400 mb-3">
                        Customize limits and reset times for specific days. Click "Default" to set a
                        custom value.
                    </p>
                    <DayOverrideGrid
                        dayOverrides={config.dayOverrides}
                        defaultLimitSeconds={config.dailyLimitSeconds}
                        defaultResetTime={effectiveResetTime}
                        {lockedDay}
                        onchange={handleDayOverridesChange}
                    />
                </div>

                <!-- Blocked Hours -->
                <div>
                    <span class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                        >Blocked Hours</span
                    >
                    <BlockScheduleEditor
                        schedules={config.blockSchedules ?? []}
                        onchange={handleBlockSchedulesChange}
                    />
                </div>

                <!-- Notification Rules -->
                <fieldset>
                    <legend class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        Notification Rules
                    </legend>
                    <div class="space-y-2">
                        <label class="flex items-center gap-2 cursor-pointer">
                            <input
                                type="radio"
                                name="notification-mode-{mode}"
                                checked={config.useGlobalNotifications}
                                onchange={() => handleNotificationModeChange(true)}
                                class="text-blue-600 focus:ring-blue-500"
                            >
                            <span class="text-sm text-gray-700 dark:text-gray-300"
                                >Use global defaults</span
                            >
                        </label>
                        <label class="flex items-center gap-2 cursor-pointer">
                            <input
                                type="radio"
                                name="notification-mode-{mode}"
                                checked={!config.useGlobalNotifications}
                                onchange={() => handleNotificationModeChange(false)}
                                class="text-blue-600 focus:ring-blue-500"
                            >
                            <span class="text-sm text-gray-700 dark:text-gray-300"
                                >Custom rules for this domain</span
                            >
                        </label>
                        {#if !config.useGlobalNotifications && config.notificationRules}
                            <div class="ml-6 mt-2">
                                <NotificationRulesEditor
                                    rules={config.notificationRules}
                                    onchange={handleNotificationRulesChange}
                                />
                            </div>
                        {/if}
                    </div>
                </fieldset>
            </div>
        {/if}

        <!-- Error message -->
        {#if error}
            <p class="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>
        {/if}
    </div>

    <!-- Action Bar -->
    <div
        class="px-6 py-4 bg-gray-50 dark:bg-gray-800/50 border-t border-gray-200 dark:border-gray-700 rounded-b-lg flex items-center justify-end gap-3"
    >
        {#if saveStatus === 'saved'}
            <span class="text-sm text-green-600 dark:text-green-400" role="status">Saved!</span>
        {:else if saveStatus === 'error'}
            <span class="text-sm text-red-600 dark:text-red-400" role="alert">
                Save failed{saveErrorMessage ? `: ${saveErrorMessage}` : ''}
            </span>
        {/if}
        {#if mode === 'edit' && isDirty}
            <button
                type="button"
                onclick={handleRevert}
                class="px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-400 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors"
            >
                Revert Changes
            </button>
        {/if}
        <button
            type="button"
            onclick={oncancel}
            class="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 focus:outline-none focus:ring-2 focus:ring-gray-300 dark:focus:ring-gray-600 transition-colors"
        >
            Cancel
        </button>
        <button
            type="button"
            onclick={handleSave}
            disabled={saveStatus === 'saving'}
            class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
            {#if saveStatus === 'saving'}
                Saving...
            {:else if mode === 'add'}
                Add Site
            {:else}
                Save Changes
            {/if}
        </button>
    </div>
</div>

<DestructiveConfirmDialog
    open={showWeeklyRaiseConfirm}
    title="Raise Weekly Limit"
    message={`Raising the weekly limit for "${pendingRaiseConfig?.domain ?? config.domain}" weakens its enforcement. Type the site to confirm.`}
    confirmText={pendingRaiseConfig?.domain ?? config.domain}
    confirmLabel="Raise limit"
    onconfirm={confirmWeeklyRaise}
    oncancel={cancelWeeklyRaise}
/>

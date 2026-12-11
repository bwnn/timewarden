<script lang="ts">
import {
    DEFAULT_DAILY_LIMIT_SECONDS,
    DEFAULT_WEEKLY_LIMIT_SECONDS,
    MAX_GROUP_DAILY_LIMIT_SECONDS,
    MAX_GROUP_NAME_LENGTH,
    MAX_GROUP_WEEKLY_LIMIT_SECONDS,
    MIN_GROUP_DAILY_LIMIT_SECONDS,
    MIN_WEEKLY_LIMIT_SECONDS,
} from '$lib/constants';
import type { SiteGroup } from '$lib/types';
import { formatLimitSeconds } from '$lib/utils';
import ConfirmDialog from './ConfirmDialog.svelte';
import DestructiveConfirmDialog from './DestructiveConfirmDialog.svelte';

interface Props {
    groups: SiteGroup[];
    /** Every configured site rule pattern. */
    domains: string[];
    /** Whether a group has usage in its current period or week. */
    hasUsageForGroup: (group: SiteGroup) => boolean;
    onsave: (group: SiteGroup) => Promise<void>;
    onremove: (id: string) => Promise<void>;
}

let { groups, domains, hasUsageForGroup, onsave, onremove }: Props = $props();

const DAILY_DEFAULT = DEFAULT_DAILY_LIMIT_SECONDS;
const WEEKLY_DEFAULT = DEFAULT_WEEKLY_LIMIT_SECONDS;

let mode = $state<'create' | 'edit' | null>(null);
let draft = $state<SiteGroup>(makeEmptyGroup());
let error = $state('');
let saving = $state(false);
let savedMessage = $state('');

let deletingGroup = $state<SiteGroup | null>(null);
let showDeleteConfirm = $state(false);
let showDestructiveConfirm = $state(false);
let pendingSave = $state<SiteGroup | null>(null);
let frictionMessage = $state('');

let useDailyLimit = $derived(draft.dailyLimitSeconds !== null);
let useWeeklyLimit = $derived(draft.weeklyLimitSeconds !== null);
let dailyTotal = $derived(draft.dailyLimitSeconds ?? DAILY_DEFAULT);
let weeklyTotal = $derived(draft.weeklyLimitSeconds ?? WEEKLY_DEFAULT);

let dailyHours = $derived(Math.floor(dailyTotal / 3600));
let dailyMinutes = $derived(Math.floor((dailyTotal % 3600) / 60));
let dailySeconds = $derived(dailyTotal % 60);
let weeklyHours = $derived(Math.floor(weeklyTotal / 3600));
let weeklyMinutes = $derived(Math.floor((weeklyTotal % 3600) / 60));
let weeklySeconds = $derived(weeklyTotal % 60);

function makeEmptyGroup(): SiteGroup {
    return {
        id: crypto.randomUUID(),
        name: '',
        members: [],
        dailyLimitSeconds: DEFAULT_DAILY_LIMIT_SECONDS,
        weeklyLimitSeconds: null,
        enabled: true,
    };
}

function startCreate() {
    draft = makeEmptyGroup();
    mode = 'create';
    error = '';
    savedMessage = '';
}

function startEdit(group: SiteGroup) {
    draft = {
        ...group,
        members: [...group.members],
    };
    mode = 'edit';
    error = '';
    savedMessage = '';
}

function cancelEdit() {
    mode = null;
    error = '';
}

function toggleDaily(enabled: boolean) {
    draft.dailyLimitSeconds = enabled ? (draft.dailyLimitSeconds ?? DAILY_DEFAULT) : null;
}

function toggleWeekly(enabled: boolean) {
    draft.weeklyLimitSeconds = enabled ? (draft.weeklyLimitSeconds ?? WEEKLY_DEFAULT) : null;
}

function setDaily(hours: number, minutes: number, seconds: number) {
    draft.dailyLimitSeconds = clamp(
        hours * 3600 + minutes * 60 + seconds,
        MIN_GROUP_DAILY_LIMIT_SECONDS,
        MAX_GROUP_DAILY_LIMIT_SECONDS,
    );
}

function setWeekly(hours: number, minutes: number, seconds: number) {
    draft.weeklyLimitSeconds = clamp(
        hours * 3600 + minutes * 60 + seconds,
        MIN_WEEKLY_LIMIT_SECONDS,
        MAX_GROUP_WEEKLY_LIMIT_SECONDS,
    );
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

/** The group that owns a rule, ignoring the group currently being edited. */
function ownerGroup(rule: string): SiteGroup | undefined {
    return groups.find((group) => group.id !== draft.id && group.members.includes(rule));
}

function toggleMember(rule: string, checked: boolean) {
    if (checked) {
        if (!draft.members.includes(rule)) draft.members = [...draft.members, rule];
    } else {
        draft.members = draft.members.filter((member) => member !== rule);
    }
}

/** Does saving `next` raise a limit compared to `original`? */
function raisesLimit(original: SiteGroup, next: SiteGroup): boolean {
    const dailyRaised =
        next.dailyLimitSeconds !== null &&
        (original.dailyLimitSeconds === null ||
            next.dailyLimitSeconds > original.dailyLimitSeconds);
    const weeklyRaised =
        next.weeklyLimitSeconds !== null &&
        (original.weeklyLimitSeconds === null ||
            next.weeklyLimitSeconds > original.weeklyLimitSeconds);
    return dailyRaised || weeklyRaised;
}

async function save() {
    error = '';
    savedMessage = '';

    const name = draft.name.trim();
    if (name.length === 0) {
        error = 'Please enter a group name.';
        return;
    }
    if (name.length > MAX_GROUP_NAME_LENGTH) {
        error = `Group names are at most ${MAX_GROUP_NAME_LENGTH} characters.`;
        return;
    }
    if (draft.dailyLimitSeconds === null && draft.weeklyLimitSeconds === null) {
        error = 'Set a daily or a weekly limit.';
        return;
    }

    const next: SiteGroup = { ...draft, name, members: [...draft.members] };
    const original = mode === 'edit' ? groups.find((group) => group.id === draft.id) : null;

    if (original) {
        const raising = raisesLimit(original, next);
        const disabling = original.enabled && !next.enabled && hasUsageForGroup(original);
        if (raising || disabling) {
            pendingSave = next;
            frictionMessage = raising
                ? `Raising a limit for "${name}" weakens its enforcement. Type the group name to confirm.`
                : `Disabling "${name}" stops a budget that has already been used this period. Type the group name to confirm.`;
            showDestructiveConfirm = true;
            return;
        }
    }

    await persist(next);
}

async function persist(group: SiteGroup) {
    saving = true;
    try {
        await onsave(group);
        mode = null;
        savedMessage = 'Group saved';
        setTimeout(() => {
            savedMessage = '';
        }, 2000);
    } catch (err) {
        error = err instanceof Error ? err.message : 'Failed to save the group';
    } finally {
        saving = false;
    }
}

async function confirmDestructiveSave() {
    showDestructiveConfirm = false;
    const next = pendingSave;
    pendingSave = null;
    if (next) await persist(next);
}

function cancelDestructiveSave() {
    showDestructiveConfirm = false;
    pendingSave = null;
}

function askDelete(group: SiteGroup) {
    deletingGroup = group;
    showDeleteConfirm = true;
}

async function confirmDelete() {
    const group = deletingGroup;
    showDeleteConfirm = false;
    deletingGroup = null;
    if (!group) return;
    try {
        await onremove(group.id);
        if (draft.id === group.id) mode = null;
    } catch (err) {
        error = err instanceof Error ? err.message : 'Failed to delete the group';
    }
}
</script>

<section
    class="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-sm"
    aria-label="Site groups"
>
    <div
        class="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between"
    >
        <div>
            <h2 class="text-lg font-semibold text-gray-900 dark:text-gray-100">Site Groups</h2>
            <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Share a daily and/or weekly budget across several sites. A site belongs to at most
                one group.
            </p>
        </div>
        {#if mode === null}
            <button
                type="button"
                onclick={startCreate}
                class="inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
            >
                <span class="text-lg leading-none">+</span> Add Group
            </button>
        {/if}
    </div>

    <div class="p-6 space-y-4">
        {#if savedMessage}
            <p class="text-sm text-green-600 dark:text-green-400" role="status">{savedMessage}</p>
        {/if}

        {#if groups.length === 0 && mode === null}
            <p class="text-sm text-gray-500 dark:text-gray-400">No site groups yet.</p>
        {:else}
            <div class="space-y-2" role="list" aria-label="Configured site groups">
                {#each groups as group (group.id)}
                    <div
                        class="flex items-start justify-between gap-3 border border-gray-200 dark:border-gray-700 rounded-lg px-4 py-3"
                        role="listitem"
                    >
                        <div class="min-w-0">
                            <div class="flex items-center gap-2">
                                <span
                                    class="text-sm font-medium text-gray-900 dark:text-gray-100 truncate"
                                    >{group.name}</span
                                >
                                {#if !group.enabled}
                                    <span
                                        class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300"
                                    >
                                        DISABLED
                                    </span>
                                {/if}
                            </div>
                            <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                {group.dailyLimitSeconds !== null
                                    ? `${formatLimitSeconds(group.dailyLimitSeconds)}/day`
                                    : 'No daily limit'}
                                &middot;
                                {group.weeklyLimitSeconds !== null
                                    ? `${formatLimitSeconds(group.weeklyLimitSeconds)}/week`
                                    : 'No weekly limit'}
                            </p>
                            <p
                                class="text-xs font-mono text-gray-500 dark:text-gray-400 mt-0.5 truncate"
                            >
                                {group.members.length > 0 ? group.members.join(', ') : 'No members'}
                            </p>
                        </div>
                        <div class="flex items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onclick={() => startEdit(group)}
                                class="px-2.5 py-1 text-xs font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors"
                                aria-label="Edit group {group.name}"
                            >
                                Edit
                            </button>
                            <button
                                type="button"
                                onclick={() => askDelete(group)}
                                class="px-2.5 py-1 text-xs font-medium text-red-600 dark:text-red-400 bg-white dark:bg-gray-700 border border-red-200 dark:border-red-800 rounded-md hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
                                aria-label="Delete group {group.name}"
                            >
                                Delete
                            </button>
                        </div>
                    </div>
                {/each}
            </div>
        {/if}

        {#if mode !== null}
            <div
                class="border border-gray-200 dark:border-gray-700 rounded-lg p-4 space-y-4 bg-gray-50 dark:bg-gray-800/50"
            >
                <div class="flex items-center justify-between">
                    <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">
                        {mode === 'create' ? 'New group' : 'Edit group'}
                    </h3>
                    <label class="relative inline-flex items-center cursor-pointer">
                        <input
                            type="checkbox"
                            bind:checked={draft.enabled}
                            class="sr-only peer"
                            aria-label="Enable this group"
                        >
                        <div
                            class="w-9 h-5 bg-gray-200 dark:bg-gray-600 rounded-full peer peer-checked:bg-blue-600 after:content-[''] after:absolute after:top-0.5 after:start-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-full peer-focus:ring-2 peer-focus:ring-blue-300 dark:peer-focus:ring-blue-800"
                        ></div>
                    </label>
                </div>

                <div>
                    <label
                        for="group-name"
                        class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                        Name
                    </label>
                    <input
                        id="group-name"
                        type="text"
                        bind:value={draft.name}
                        maxlength={MAX_GROUP_NAME_LENGTH}
                        placeholder="Social"
                        class="block w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    >
                </div>

                <!-- Daily limit -->
                <div>
                    <div class="flex items-center justify-between mb-2">
                        <label
                            class="text-sm font-medium text-gray-700 dark:text-gray-300"
                            for="group-daily-toggle"
                        >
                            Daily limit
                        </label>
                        <input
                            id="group-daily-toggle"
                            type="checkbox"
                            checked={useDailyLimit}
                            onchange={(e) => toggleDaily((e.target as HTMLInputElement).checked)}
                            class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                        >
                    </div>
                    {#if useDailyLimit}
                        <div class="flex items-center gap-2">
                            <label class="sr-only" for="group-daily-hours">Daily hours</label>
                            <input
                                id="group-daily-hours"
                                type="number"
                                value={dailyHours}
                                min="0"
                                max="24"
                                onchange={(e) =>
                                    setDaily(
                                        parseInt((e.target as HTMLInputElement).value, 10) || 0,
                                        dailyMinutes,
                                        dailySeconds,
                                    )}
                                class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                            >
                            <span class="text-sm text-gray-500 dark:text-gray-400">h</span>
                            <label class="sr-only" for="group-daily-minutes">Daily minutes</label>
                            <input
                                id="group-daily-minutes"
                                type="number"
                                value={dailyMinutes}
                                min="0"
                                max="59"
                                onchange={(e) =>
                                    setDaily(
                                        dailyHours,
                                        parseInt((e.target as HTMLInputElement).value, 10) || 0,
                                        dailySeconds,
                                    )}
                                class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                            >
                            <span class="text-sm text-gray-500 dark:text-gray-400">m</span>
                            <label class="sr-only" for="group-daily-seconds">Daily seconds</label>
                            <input
                                id="group-daily-seconds"
                                type="number"
                                value={dailySeconds}
                                min="0"
                                max="59"
                                onchange={(e) =>
                                    setDaily(
                                        dailyHours,
                                        dailyMinutes,
                                        parseInt((e.target as HTMLInputElement).value, 10) || 0,
                                    )}
                                class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                            >
                            <span class="text-sm text-gray-500 dark:text-gray-400">s</span>
                            <span class="text-xs text-gray-500 ml-1"
                                >({formatLimitSeconds(dailyTotal)})</span
                            >
                        </div>
                    {/if}
                </div>

                <!-- Weekly limit -->
                <div>
                    <div class="flex items-center justify-between mb-2">
                        <label
                            class="text-sm font-medium text-gray-700 dark:text-gray-300"
                            for="group-weekly-toggle"
                        >
                            Weekly limit
                        </label>
                        <input
                            id="group-weekly-toggle"
                            type="checkbox"
                            checked={useWeeklyLimit}
                            onchange={(e) => toggleWeekly((e.target as HTMLInputElement).checked)}
                            class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                        >
                    </div>
                    {#if useWeeklyLimit}
                        <div class="flex items-center gap-2">
                            <label class="sr-only" for="group-weekly-hours">Weekly hours</label>
                            <input
                                id="group-weekly-hours"
                                type="number"
                                value={weeklyHours}
                                min="0"
                                max="168"
                                onchange={(e) =>
                                    setWeekly(
                                        parseInt((e.target as HTMLInputElement).value, 10) || 0,
                                        weeklyMinutes,
                                        weeklySeconds,
                                    )}
                                class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                            >
                            <span class="text-sm text-gray-500 dark:text-gray-400">h</span>
                            <label class="sr-only" for="group-weekly-minutes">Weekly minutes</label>
                            <input
                                id="group-weekly-minutes"
                                type="number"
                                value={weeklyMinutes}
                                min="0"
                                max="59"
                                onchange={(e) =>
                                    setWeekly(
                                        weeklyHours,
                                        parseInt((e.target as HTMLInputElement).value, 10) || 0,
                                        weeklySeconds,
                                    )}
                                class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                            >
                            <span class="text-sm text-gray-500 dark:text-gray-400">m</span>
                            <label class="sr-only" for="group-weekly-seconds">Weekly seconds</label>
                            <input
                                id="group-weekly-seconds"
                                type="number"
                                value={weeklySeconds}
                                min="0"
                                max="59"
                                onchange={(e) =>
                                    setWeekly(
                                        weeklyHours,
                                        weeklyMinutes,
                                        parseInt((e.target as HTMLInputElement).value, 10) || 0,
                                    )}
                                class="w-20 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                            >
                            <span class="text-sm text-gray-500 dark:text-gray-400">s</span>
                            <span class="text-xs text-gray-500 ml-1"
                                >({formatLimitSeconds(weeklyTotal)})</span
                            >
                        </div>
                    {/if}
                </div>

                <!-- Members -->
                <fieldset>
                    <legend class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        Members
                    </legend>
                    {#if domains.length === 0}
                        <p class="text-xs text-gray-500 dark:text-gray-400">
                            Add tracked sites first, then include them in a group.
                        </p>
                    {:else}
                        <div class="space-y-1 max-h-48 overflow-y-auto pr-1">
                            {#each domains as domain (domain)}
                                {@const owner = ownerGroup(domain)}
                                <label
                                    class="flex items-center gap-2 text-sm {owner
                                        ? 'text-gray-400 dark:text-gray-500'
                                        : 'text-gray-700 dark:text-gray-300'}"
                                >
                                    <input
                                        type="checkbox"
                                        checked={draft.members.includes(domain)}
                                        disabled={owner !== undefined}
                                        onchange={(e) =>
                                            toggleMember(
                                                domain,
                                                (e.target as HTMLInputElement).checked,
                                            )}
                                        class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
                                    >
                                    <span class="font-mono truncate">{domain}</span>
                                    {#if owner}
                                        <span
                                            class="text-xs text-gray-500 dark:text-gray-400 shrink-0"
                                            >in {owner.name}</span
                                        >
                                    {/if}
                                </label>
                            {/each}
                        </div>
                    {/if}
                </fieldset>

                {#if error}
                    <p class="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>
                {/if}

                <div class="flex justify-end gap-3">
                    <button
                        type="button"
                        onclick={cancelEdit}
                        class="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 transition-colors"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onclick={save}
                        disabled={saving}
                        class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                        {saving ? 'Saving...' : 'Save Group'}
                    </button>
                </div>
            </div>
        {/if}
    </div>
</section>

<ConfirmDialog
    open={showDeleteConfirm}
    title="Delete Group"
    message={`Are you sure you want to delete "${deletingGroup?.name ?? ''}"? Its members stay tracked, but they lose the shared budget.`}
    confirmLabel="Delete"
    onconfirm={confirmDelete}
    oncancel={() => {
        showDeleteConfirm = false;
        deletingGroup = null;
    }}
/>

<DestructiveConfirmDialog
    open={showDestructiveConfirm}
    title="Change Group Budget"
    message={frictionMessage}
    confirmText={pendingSave?.name ?? ''}
    confirmLabel="Save change"
    onconfirm={confirmDestructiveSave}
    oncancel={cancelDestructiveSave}
/>

<script lang="ts">
import { type BackupFile, type BackupSummary, parseBackup, summarizeBackup } from '$lib/backup';
import { exportData, importData } from '$lib/messaging';
import ConfirmDialog from './ConfirmDialog.svelte';

interface Props {
    /** Reload the settings page data after a successful restore. */
    onimported: () => void | Promise<void>;
}

let { onimported }: Props = $props();

let backup = $state<BackupFile | null>(null);
let summary = $state<BackupSummary | null>(null);
let selectedFileName = $state('');
let includeUsage = $state(false);
let showConfirm = $state(false);
let exporting = $state(false);
let importing = $state(false);
let errorMessage = $state('');
let successMessage = $state('');
let fileInput = $state<HTMLInputElement | null>(null);

function formatExportedAt(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function describeError(err: unknown, fallback: string): string {
    return err instanceof Error ? err.message : fallback;
}

function resetSelection() {
    backup = null;
    summary = null;
    selectedFileName = '';
    includeUsage = false;
    if (fileInput) fileInput.value = '';
}

async function handleExport() {
    exporting = true;
    errorMessage = '';
    successMessage = '';

    try {
        const data = await exportData();
        const blob = new Blob([JSON.stringify(data, null, 2)], {
            type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `timewarden-backup-${data.exportedAt.slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        // Release the blob after the browser has started the download.
        setTimeout(() => URL.revokeObjectURL(url), 0);
        successMessage = 'Backup exported.';
    } catch (err) {
        errorMessage = describeError(err, 'Could not export your data.');
    } finally {
        exporting = false;
    }
}

async function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0] ?? null;

    errorMessage = '';
    successMessage = '';
    backup = null;
    summary = null;
    selectedFileName = '';
    includeUsage = false;

    if (!file) return;

    selectedFileName = file.name;

    try {
        const text = await file.text();
        const result = parseBackup(text);
        if (!result.ok) {
            errorMessage = result.error;
            return;
        }
        backup = result.backup;
        summary = summarizeBackup(result.backup);
    } catch {
        errorMessage = 'Could not read the selected file.';
    }
}

function handleRestoreClick() {
    if (!backup || importing) return;
    showConfirm = true;
}

async function handleConfirmImport() {
    showConfirm = false;
    if (!backup) return;

    importing = true;
    errorMessage = '';
    successMessage = '';

    const restoreHistory = includeUsage;

    try {
        const result = await importData(JSON.stringify(backup), restoreHistory);
        resetSelection();
        successMessage = restoreHistory
            ? `Backup restored: ${result.domainCount} domain${result.domainCount === 1 ? '' : 's'} ` +
              `and ${result.usageDays} day${result.usageDays === 1 ? '' : 's'} of history.`
            : `Backup restored: ${result.domainCount} domain${result.domainCount === 1 ? '' : 's'}. ` +
              'Usage history was kept.';
        await onimported();
    } catch (err) {
        errorMessage = describeError(err, 'The backup could not be restored.');
    } finally {
        importing = false;
    }
}
</script>

<section
    class="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-sm"
    aria-label="Backup and restore"
>
    <div class="px-6 py-4 border-b border-gray-200 dark:border-gray-700">
        <h2 class="text-lg font-semibold text-gray-900 dark:text-gray-100">Backup &amp; Restore</h2>
    </div>

    <div class="p-6 space-y-6">
        <!-- Export -->
        <div class="flex items-start justify-between gap-4">
            <div>
                <p class="text-sm font-medium text-gray-700 dark:text-gray-300">Export your data</p>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Download a JSON file with your domains, settings and usage history.
                </p>
            </div>
            <button
                type="button"
                onclick={handleExport}
                disabled={exporting}
                class="shrink-0 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
                {exporting ? 'Exporting...' : 'Export backup'}
            </button>
        </div>

        <hr class="border-gray-200 dark:border-gray-700">

        <!-- Import -->
        <div class="space-y-3">
            <div>
                <label
                    for="backup-file-input"
                    class="block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                    Restore from a backup
                </label>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Choose a TimeWarden backup file. Nothing is changed until you confirm.
                </p>
            </div>

            <input
                id="backup-file-input"
                bind:this={fileInput}
                type="file"
                accept=".json,application/json"
                onchange={handleFileChange}
                class="block w-full text-sm text-gray-700 dark:text-gray-300 file:me-3 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-blue-600 dark:file:text-blue-400 file:bg-blue-50 dark:file:bg-blue-900/30 file:border-0 file:rounded-md file:cursor-pointer hover:file:bg-blue-100 dark:hover:file:bg-blue-900/50 focus:outline-none focus:ring-2 focus:ring-blue-500 rounded-md"
            >

            {#if selectedFileName && !summary && !errorMessage}
                <p class="text-xs text-gray-500 dark:text-gray-400">
                    Reading {selectedFileName}...
                </p>
            {/if}

            {#if summary && backup}
                <div
                    class="rounded-md border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50 p-4"
                    role="group"
                    aria-label="Backup preview"
                >
                    <p class="text-xs text-gray-500 dark:text-gray-400 mb-2">
                        Backup preview{selectedFileName ? ` — ${selectedFileName}` : ''}
                    </p>
                    <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                        <dt class="text-gray-500 dark:text-gray-400">Domains</dt>
                        <dd class="text-gray-900 dark:text-gray-100">{summary.domainCount}</dd>
                        <dt class="text-gray-500 dark:text-gray-400">History</dt>
                        <dd class="text-gray-900 dark:text-gray-100">
                            {summary.usageDays} day{summary.usageDays === 1 ? '' : 's'}
                        </dd>
                        <dt class="text-gray-500 dark:text-gray-400">Exported</dt>
                        <dd class="text-gray-900 dark:text-gray-100">
                            {formatExportedAt(summary.exportedAt)}
                        </dd>
                    </dl>

                    <div class="mt-4 flex items-start gap-2">
                        <input
                            id="backup-include-usage"
                            type="checkbox"
                            bind:checked={includeUsage}
                            class="mt-0.5 h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-2 focus:ring-blue-500"
                        >
                        <label
                            for="backup-include-usage"
                            class="text-sm text-gray-700 dark:text-gray-300"
                        >
                            Also restore usage history (your current day is kept)
                        </label>
                    </div>

                    <div class="mt-4 flex justify-end">
                        <button
                            type="button"
                            onclick={handleRestoreClick}
                            disabled={importing}
                            class="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-md hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-500 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {importing ? 'Restoring...' : 'Restore backup'}
                        </button>
                    </div>
                </div>
            {/if}

            {#if errorMessage}
                <p class="text-sm text-red-600 dark:text-red-400" role="alert">{errorMessage}</p>
            {/if}
            {#if successMessage}
                <p class="text-sm text-green-600 dark:text-green-400" role="status">
                    {successMessage}
                </p>
            {/if}
        </div>
    </div>
</section>

<ConfirmDialog
    open={showConfirm}
    title="Restore Backup"
    message="This will replace all of your domains and settings with the contents of this backup. If you chose to restore usage history, older days will be replaced too — your current day is kept. This cannot be undone."
    confirmLabel="Restore"
    onconfirm={handleConfirmImport}
    oncancel={() => {
        showConfirm = false;
    }}
/>

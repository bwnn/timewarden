<script lang="ts">
import {
    type BackupFile,
    type BackupSummary,
    backupToJson,
    buildBackup,
    parseBackup,
    summarizeBackup,
} from '$core/backup';
import type { Config, Day } from '$core/model';
import Button from '../../ui/components/Button.svelte';
import Card from '../../ui/components/Card.svelte';
import Dialog from '../../ui/components/Dialog.svelte';
import Field from '../../ui/components/Field.svelte';
import Toggle from '../../ui/components/Toggle.svelte';
import { send } from '../../ui/messages';

interface Props {
    /** The saved config; unsaved edits are not exported. */
    config: Config;
    days: readonly Day[];
    /** Reload the page data after a successful import. */
    onimported: () => void | Promise<void>;
}

let { config, days, onimported }: Props = $props();

let includeHistory = $state(false);
let fileName = $state('');
let backup = $state<BackupFile | null>(null);
let summary = $state<BackupSummary | null>(null);
let replaceHistory = $state(false);
let error = $state<string | null>(null);
let message = $state<string | null>(null);
let busy = $state(false);
let confirmOpen = $state(false);

function describeError(value: unknown, fallback: string): string {
    return value instanceof Error ? value.message : fallback;
}

function download(name: string, text: string): void {
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Release the blob once Firefox has started the download.
    setTimeout(() => URL.revokeObjectURL(url), 0);
}

function exportBackup(): void {
    error = null;
    message = null;
    try {
        const file = buildBackup(
            $state.snapshot(config),
            includeHistory ? $state.snapshot(days) : null,
            Date.now(),
        );
        download(`timewarden-backup-${file.exportedAt.slice(0, 10)}.json`, backupToJson(file));
        message = includeHistory
            ? 'Backup downloaded with your usage history.'
            : 'Backup downloaded without usage history.';
    } catch (value) {
        error = describeError(value, 'Could not build the backup.');
    }
}

async function chooseFile(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    input.value = '';

    error = null;
    message = null;
    backup = null;
    summary = null;
    replaceHistory = false;
    fileName = '';

    if (!file) return;
    fileName = file.name;

    try {
        const result = parseBackup(await file.text());
        if (!result.ok) {
            error = result.error;
            return;
        }
        backup = result.backup;
        summary = summarizeBackup(result.backup);
        replaceHistory = (result.backup.days?.length ?? 0) > 0;
    } catch {
        error = 'Could not read the selected file.';
    }
}

function clearSelection(): void {
    backup = null;
    summary = null;
    fileName = '';
    replaceHistory = false;
}

async function runImport(): Promise<void> {
    if (!backup) return;
    busy = true;
    error = null;
    message = null;

    try {
        const result = await send({
            type: 'backup.import',
            json: JSON.stringify(backup),
            includeDays: replaceHistory,
        });

        if (!result.ok) {
            error = result.error;
            return;
        }

        const rules = `${result.rules} rule${result.rules === 1 ? '' : 's'}`;
        const history = `${result.days} day${result.days === 1 ? '' : 's'} of history`;
        message = replaceHistory
            ? `Backup restored: ${rules} and ${history}.`
            : `Backup restored: ${rules}. Usage history was kept.`;
        clearSelection();
        await onimported();
    } catch (value) {
        error = describeError(value, 'The backup could not be restored.');
    } finally {
        busy = false;
    }
}

function confirmImport(): void {
    if (!backup || busy) return;
    confirmOpen = true;
}

function formatExportedAt(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}
</script>

<Card title="Backup">
    <div class="space-y-5">
        <div class="space-y-2">
            <h3 class="text-xs font-semibold text-[var(--text)]">Export</h3>
            <label class="flex cursor-pointer items-start gap-2">
                <input
                    type="checkbox"
                    class="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--primary)]"
                    aria-describedby="export-history-hint"
                    bind:checked={includeHistory}
                >
                <span class="min-w-0">
                    <span class="block text-sm text-[var(--text)]">Include usage history</span>
                    <span
                        id="export-history-hint"
                        class="block text-[11px] text-[var(--text-muted)]"
                    >
                        Without it the file holds only rules and settings.
                    </span>
                </span>
            </label>
            <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="text-[11px] text-[var(--text-muted)]">
                    Downloads a JSON file with your saved rules and settings.
                </p>
                <Button variant="secondary" size="sm" onclick={exportBackup}>
                    Export backup
                </Button>
            </div>
        </div>

        <div class="space-y-2 border-t border-[var(--border)] pt-4">
            <h3 class="text-xs font-semibold text-[var(--text)]">Import</h3>
            <Field
                label="Backup file"
                hint="Choose a TimeWarden backup (.json). Nothing changes until you confirm."
            >
                {#snippet children({ id, describedBy })}
                    <input
                        {id}
                        type="file"
                        accept=".json,application/json"
                        aria-describedby={describedBy}
                        onchange={chooseFile}
                        class="block w-full text-sm text-[var(--text)] file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-[var(--surface-muted)] file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-[var(--text)]"
                    >
                {/snippet}
            </Field>

            {#if summary && backup}
                <fieldset class="rounded-lg border border-[var(--border)] p-3">
                    <legend class="px-1 text-[11px] text-[var(--text-muted)]">
                        Backup preview{fileName ? ` — ${fileName}` : ''}
                    </legend>
                    <dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">
                        <dt class="text-[var(--text-muted)]">Rules</dt>
                        <dd class="text-[var(--text)]">{summary.ruleCount}</dd>
                        <dt class="text-[var(--text-muted)]">History</dt>
                        <dd class="text-[var(--text)]">
                            {summary.dayCount} day{summary.dayCount === 1 ? '' : 's'}
                        </dd>
                        <dt class="text-[var(--text-muted)]">Exported</dt>
                        <dd class="text-[var(--text)]">{formatExportedAt(summary.exportedAt)}</dd>
                    </dl>

                    <div class="mt-3">
                        <Toggle
                            label="Also replace usage history"
                            hint="Replaces every stored day; current rules are always replaced."
                            disabled={summary.dayCount === 0}
                            bind:checked={replaceHistory}
                        />
                    </div>

                    <div class="mt-3 flex justify-end">
                        <Button variant="danger" size="sm" disabled={busy} onclick={confirmImport}>
                            Restore backup
                        </Button>
                    </div>
                </fieldset>
            {/if}

            {#if error}
                <p class="text-sm text-[var(--danger)]" role="alert">{error}</p>
            {/if}
            {#if message}
                <p class="text-sm text-[var(--success)]" role="status">{message}</p>
            {/if}
        </div>
    </div>
</Card>

<Dialog
    bind:open={confirmOpen}
    title="Restore backup"
    message="This replaces your current rules and settings with the backup. If you chose to restore usage history, the stored days are replaced too. This cannot be undone."
    confirmLabel="Restore"
    danger
    onconfirm={runImport}
/>

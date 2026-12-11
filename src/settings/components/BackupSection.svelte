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
import Alert from '../../ui/components/Alert.svelte';
import Button from '../../ui/components/Button.svelte';
import Card from '../../ui/components/Card.svelte';
import Checkbox from '../../ui/components/Checkbox.svelte';
import Dialog from '../../ui/components/Dialog.svelte';
import Icon from '../../ui/components/Icon.svelte';
import SettingRow from '../../ui/components/SettingRow.svelte';
import Stat from '../../ui/components/Stat.svelte';
import Tag from '../../ui/components/Tag.svelte';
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

<Card
    id="backup"
    icon="archive"
    title="Backup"
    description="Export your rules and settings to a file, or restore them from one."
>
    <div class="divide-y divide-[var(--border)]">
        <SettingRow
            label="Export"
            description="Downloads a JSON file with your saved rules and settings."
            controlWidth="lg"
        >
            {#snippet children()}
                <div>
                    <Checkbox
                        label="Include usage history"
                        hint="Without it the file holds only rules and settings."
                        bind:checked={includeHistory}
                    />
                    <Button
                        class="mt-3"
                        variant="secondary"
                        size="sm"
                        icon="download"
                        onclick={exportBackup}
                    >
                        Export backup
                    </Button>
                </div>
            {/snippet}
        </SettingRow>

        <SettingRow
            label="Import"
            description="Choose a TimeWarden backup (.json). Nothing changes until you confirm."
            controlWidth="lg"
        >
            {#snippet children({ id, describedBy })}
                <div class="flex items-center gap-3">
                    <input
                        {id}
                        type="file"
                        accept=".json,application/json"
                        aria-describedby={describedBy}
                        onchange={chooseFile}
                        class="peer sr-only"
                    >
                    <label
                        for={id}
                        class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[13px] font-medium text-[var(--text)] peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--primary)] hover:bg-[var(--surface-muted)]"
                    >
                        <Icon name="upload" size={14} />
                        Choose file…
                    </label>
                    <span class="min-w-0 truncate text-xs text-[var(--text-muted)]">
                        {fileName || 'No file chosen'}
                    </span>
                </div>
            {/snippet}
        </SettingRow>
    </div>

    {#if summary && backup}
        <div class="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-4">
            <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-sm font-semibold">Backup preview</h3>
                {#if fileName}
                    <Tag title={fileName}>{fileName}</Tag>
                {/if}
            </div>

            <dl class="mt-3 grid grid-cols-3 gap-4">
                <Stat size="md" label="Rules" value={String(summary.ruleCount)} />
                <Stat
                    size="md"
                    label="History"
                    value={`${summary.dayCount} day${summary.dayCount === 1 ? '' : 's'}`}
                />
                <Stat size="md" label="Exported" value={formatExportedAt(summary.exportedAt)} />
            </dl>

            <div class="mt-4">
                <Toggle
                    label="Also replace usage history"
                    hint="Replaces every stored day; current rules are always replaced."
                    disabled={summary.dayCount === 0}
                    bind:checked={replaceHistory}
                />
            </div>

            <div class="mt-4 flex justify-end">
                <Button variant="danger" size="sm" disabled={busy} onclick={confirmImport}>
                    Restore backup
                </Button>
            </div>
        </div>
    {/if}

    {#if error}
        <div class="mt-4">
            <Alert tone="danger">{error}</Alert>
        </div>
    {/if}
    {#if message}
        <div class="mt-4">
            <Alert tone="success">{message}</Alert>
        </div>
    {/if}
</Card>

<Dialog
    bind:open={confirmOpen}
    title="Restore backup"
    message="This replaces your current rules and settings with the backup. If you chose to restore usage history, the stored days are replaced too. This cannot be undone."
    confirmLabel="Restore"
    danger
    onconfirm={runImport}
/>

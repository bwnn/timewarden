<script lang="ts">
import { formatDuration } from '$core/format';
import Badge from '../../ui/components/Badge.svelte';
import Button from '../../ui/components/Button.svelte';
import { send } from '../../ui/messages';
import { EXEMPT_REFUSAL_TEXT, type ExemptionView } from '../view';

interface Props {
    tabId: number | null;
    /** Show the section: the tab matches at least one rule. */
    enabled: boolean;
    view: ExemptionView;
    allowanceLeftSeconds: number;
}

let { tabId, enabled, view, allowanceLeftSeconds }: Props = $props();

let busy = $state(false);
let refusal = $state<string | null>(null);

async function startExemption(): Promise<void> {
    if (tabId === null) return;
    busy = true;
    refusal = null;
    try {
        const result = await send({ type: 'exempt.start', tabId });
        if (!result.ok) refusal = EXEMPT_REFUSAL_TEXT[result.reason];
    } catch {
        refusal = 'The exemption could not be started.';
    } finally {
        busy = false;
    }
}

async function endExemption(): Promise<void> {
    busy = true;
    refusal = null;
    try {
        await send({ type: 'exempt.end' });
    } catch {
        refusal = 'The exemption could not be ended.';
    } finally {
        busy = false;
    }
}
</script>

{#if enabled}
    <section class="border-b border-[var(--border)] px-4 py-4" aria-label="Exempt this page">
        {#if view.kind === 'active'}
            <div class="flex min-h-8 items-center justify-between gap-3">
                <div class="flex items-center gap-2" role="status">
                    <Badge tone="success" dot>Exempt</Badge>
                    <span class="text-sm tabular-nums"
                        >{formatDuration(view.allowanceLeftSeconds, 'short')} left</span
                    >
                </div>
                <Button variant="secondary" size="sm" disabled={busy} onclick={endExemption}>
                    End
                </Button>
            </div>
        {:else if view.kind === 'pending'}
            <div class="flex min-h-8 items-center justify-between gap-3" aria-live="polite">
                <span class="text-sm text-[var(--warning)]"
                    >Exempting in {view.startsInSeconds}s…</span
                >
                <Button variant="secondary" size="sm" disabled={busy} onclick={endExemption}>
                    Cancel
                </Button>
            </div>
        {:else if view.kind === 'other'}
            <p class="text-sm text-[var(--text-muted)]">
                Another page is exempt (<span class="break-all text-[var(--text)]">{view.url}</span
                >). End it here before exempting this one.
            </p>
            <div class="mt-2">
                <Button variant="secondary" size="sm" disabled={busy} onclick={endExemption}>
                    End exemption
                </Button>
            </div>
        {:else}
            <Button
                variant="secondary"
                block
                icon="hourglass"
                disabled={busy}
                onclick={startExemption}
            >
                Exempt this page
                <span class="text-xs font-normal tabular-nums text-[var(--text-muted)]">
                    ({formatDuration(allowanceLeftSeconds, 'short')} left today)
                </span>
            </Button>
        {/if}

        {#if refusal}
            <p class="mt-2 text-xs text-[var(--danger)]" role="alert">{refusal}</p>
        {/if}
    </section>
{/if}

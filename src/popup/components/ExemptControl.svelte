<script lang="ts">
import { formatDuration } from '$core/format';
import Button from '../../ui/components/Button.svelte';
import { send } from '../../ui/messages';
import { EXEMPT_REFUSAL_TEXT, type ExemptionView } from '../view';

interface Props {
    tabId: number | null;
    ruleId: string | null;
    view: ExemptionView;
    allowanceLeftSeconds: number;
}

let { tabId, ruleId, view, allowanceLeftSeconds }: Props = $props();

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

{#if ruleId}
    <section class="border-b border-[var(--border)] px-4 py-3">
        <div class="flex items-center justify-between gap-2">
            <h2 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Exempt this page
            </h2>
            <span class="text-[11px] text-[var(--text-muted)]">
                {formatDuration(allowanceLeftSeconds, 'short')} left today
            </span>
        </div>

        {#if view.kind === 'active'}
            <div class="mt-2 flex items-center justify-between gap-2">
                <p class="text-sm font-medium text-[var(--success)]" role="status">
                    Exempt — {formatDuration(view.allowanceLeftSeconds, 'short')} left
                </p>
                <Button variant="secondary" size="sm" disabled={busy} onclick={endExemption}>
                    End
                </Button>
            </div>
        {:else if view.kind === 'pending'}
            <div class="mt-2 flex items-center justify-between gap-2" aria-live="polite">
                <p class="text-sm text-[var(--warning)]">Exempting in {view.startsInSeconds}s…</p>
                <Button variant="secondary" size="sm" disabled={busy} onclick={endExemption}>
                    Cancel
                </Button>
            </div>
        {:else if view.kind === 'other'}
            <p class="mt-2 text-sm text-[var(--text-muted)]">
                Another page is exempt. End it here before exempting this one.
            </p>
            <div class="mt-2">
                <Button variant="secondary" size="sm" disabled={busy} onclick={endExemption}>
                    End exemption
                </Button>
            </div>
        {:else}
            <div class="mt-2">
                <Button size="sm" disabled={busy} onclick={startExemption}>
                    Exempt this page
                </Button>
            </div>
        {/if}

        {#if refusal}
            <p class="mt-2 text-[11px] text-[var(--danger)]" role="alert">{refusal}</p>
        {/if}
    </section>
{/if}

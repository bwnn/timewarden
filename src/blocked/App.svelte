<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import { formatCountdown, formatDuration } from '$core/format';
import { untilLabel } from '../ui/block';
import Button from '../ui/components/Button.svelte';
import Card from '../ui/components/Card.svelte';
import Status from '../ui/components/Status.svelte';
import { AppStore } from '../ui/store.svelte';
import { blockedView, parseBlockedQuery, ruleDayStats } from './view';

const store = new AppStore({ tick: true });
const query = parseBlockedQuery(window.location.search);

const view = $derived(blockedView(store.config, store.evaluation, query.ruleId));
const status = $derived(view.ruleId ? (store.evaluation.rules[view.ruleId] ?? null) : null);
const stats = $derived(
    ruleDayStats(store.days, store.evaluation.today, status?.usedTodaySeconds ?? null, view.ruleId),
);

const until = $derived(view.until === null ? null : untilLabel(view.until, store.now));
const countdown = $derived.by(() => {
    if (view.until === null) return null;
    const seconds = Math.max(0, Math.ceil((view.until - store.now) / 1_000));
    return formatCountdown(seconds);
});

const headingColour = $derived(
    view.kind === 'available'
        ? 'text-[var(--success)]'
        : view.reason === 'focus'
          ? 'text-[var(--focus)]'
          : 'text-[var(--danger)]',
);

function closeTab(): void {
    void (async () => {
        try {
            const tab = await browser.tabs.getCurrent();
            if (tab.id !== undefined) await browser.tabs.remove(tab.id);
        } catch {
            window.close();
        }
    })();
}

function openDashboard(): void {
    void browser.tabs.create({ url: browser.runtime.getURL('dashboard.html') });
}

onMount(() => {
    void store.load();
});

onDestroy(() => store.destroy());
</script>

<main
    class="flex min-h-screen items-start justify-center bg-[var(--surface)] p-4 text-[var(--text)]"
>
    <div class="w-full max-w-md py-8">
        <Status loading={store.loading} error={store.error} onretry={() => store.load()}>
            <div class="text-center">
                <h1 class="text-2xl font-bold {headingColour}">{view.copy.heading}</h1>
                <p class="mt-2 text-sm text-[var(--text-muted)]">{view.copy.explanation}</p>

                {#if view.kind === 'blocked'}
                    <p class="mt-3 text-sm text-[var(--text)]">
                        {#if view.ruleName}
                            <span class="font-medium">{view.ruleName}</span>
                            {#if until}
                                · until {until}
                            {/if}
                        {/if}
                    </p>
                    {#if countdown && view.until}
                        <p class="mt-1 text-xs text-[var(--text-muted)]">In {countdown}</p>
                    {/if}
                {:else if view.kind === 'available' && view.ruleName}
                    <p class="mt-3 text-sm text-[var(--text)]">
                        {view.ruleName} can be used again.
                    </p>
                {/if}
            </div>

            {#if view.kind !== 'unknown'}
                <div class="mt-6">
                    <Card title="Today">
                        <dl class="flex items-center justify-between gap-4 text-sm">
                            <div class="text-center">
                                <dt class="text-[11px] text-[var(--text-muted)]">Used</dt>
                                <dd class="font-semibold tabular-nums">
                                    {formatDuration(stats.usedSeconds, 'long')}
                                </dd>
                            </div>
                            <div class="text-center">
                                <dt class="text-[11px] text-[var(--text-muted)]">Visits</dt>
                                <dd class="font-semibold tabular-nums">{stats.visits}</dd>
                            </div>
                            <div class="text-center">
                                <dt class="text-[11px] text-[var(--text-muted)]">Sessions</dt>
                                <dd class="font-semibold tabular-nums">{stats.sessions}</dd>
                            </div>
                        </dl>
                    </Card>
                </div>
            {/if}

            <div class="mt-6 flex gap-3">
                {#if view.kind === 'available' && query.originalUrl}
                    <a
                        href={query.originalUrl}
                        class="inline-flex flex-1 cursor-pointer items-center justify-center rounded-md bg-[var(--primary)] px-3 py-2 text-sm font-medium text-[var(--surface)] transition-colors hover:bg-[var(--primary-strong)]"
                    >
                        Go back to the page
                    </a>
                {/if}
                <Button variant="secondary" class="flex-1" onclick={closeTab}>Close tab</Button>
                <Button variant="secondary" class="flex-1" onclick={openDashboard}>
                    Open dashboard
                </Button>
            </div>

            <p class="mt-8 text-center text-xs text-[var(--text-muted)]">TimeWarden</p>
        </Status>
    </div>
</main>

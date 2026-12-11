<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import Button from '../ui/components/Button.svelte';
import Status from '../ui/components/Status.svelte';
import { AppStore } from '../ui/store.svelte';
import ExemptControl from './components/ExemptControl.svelte';
import FocusPanel from './components/FocusPanel.svelte';
import RuleList from './components/RuleList.svelte';
import SiteCard from './components/SiteCard.svelte';
import { currentSite, exemptionView } from './view';

const store = new AppStore({ tick: true });
let tab = $state<{ id?: number; url?: string } | null>(null);
let tabLoaded = $state(false);

const site = $derived(currentSite(store.config, tab));
const rule = $derived(
    site.ruleId ? (store.config.rules.find((item) => item.id === site.ruleId) ?? null) : null,
);
const status = $derived(site.ruleId ? (store.evaluation.rules[site.ruleId] ?? null) : null);
const exemption = $derived(exemptionView(store.runtime, store.evaluation, site.tabId, store.now));

async function loadTab(): Promise<void> {
    try {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        tab = tabs[0] ?? null;
    } catch {
        tab = null;
    } finally {
        tabLoaded = true;
    }
}

function reload(): void {
    void store.load();
    void loadTab();
}

function openSettings(): void {
    void browser.runtime.openOptionsPage();
    window.close();
}

function openDashboard(): void {
    void browser.tabs.create({ url: browser.runtime.getURL('dashboard.html') });
    window.close();
}

onMount(() => {
    void store.load();
    void loadTab();
});

onDestroy(() => store.destroy());
</script>

<main
    class="max-h-[600px] w-[360px] overflow-y-auto bg-[var(--surface)] text-[var(--text)]"
    aria-label="TimeWarden popup"
>
    <header
        class="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5"
    >
        <span class="text-sm font-semibold">TimeWarden</span>
        <div class="flex items-center gap-1">
            <Button variant="ghost" size="sm" label="Open settings" onclick={openSettings}>
                <svg
                    class="h-4 w-4"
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
            </Button>
            <Button variant="ghost" size="sm" label="Open dashboard" onclick={openDashboard}>
                <svg
                    class="h-4 w-4"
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
            </Button>
        </div>
    </header>

    <Status loading={store.loading || !tabLoaded} error={store.error} onretry={reload}>
        {#if rule && status}
            <SiteCard
                ruleName={rule.name}
                pattern={site.pattern ?? rule.patterns[0] ?? ''}
                {status}
                now={store.now}
            />
            <ExemptControl
                tabId={site.tabId}
                ruleId={site.ruleId}
                view={exemption}
                allowanceLeftSeconds={store.evaluation.exemptLeftSeconds}
            />
        {:else}
            <section
                class="border-b border-[var(--border)] px-4 py-4 text-center text-sm text-[var(--text-muted)]"
            >
                {#if site.url}
                    No rule applies to this page.
                {:else}
                    This tab has no readable URL.
                {/if}
            </section>
        {/if}

        <FocusPanel focus={store.evaluation.focus} now={store.now} />

        <RuleList config={store.config} evaluation={store.evaluation} currentRuleId={site.ruleId} />
    </Status>
</main>

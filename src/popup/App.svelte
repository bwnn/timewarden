<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import Button from '../ui/components/Button.svelte';
import Icon from '../ui/components/Icon.svelte';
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
const cards = $derived(
    site.rules.flatMap((match) => {
        const rule = store.config.rules.find((item) => item.id === match.ruleId);
        const status = store.evaluation.rules[match.ruleId];
        return rule && status
            ? [{ ruleId: match.ruleId, ruleName: rule.name, pattern: match.pattern, status }]
            : [];
    }),
);
const currentRuleId = $derived(site.rules[0]?.ruleId ?? null);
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
        class="sticky top-0 z-10 flex h-12 items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4"
    >
        <span class="flex items-center gap-2 text-sm font-semibold">
            <img src="icons/icon-32.png" alt="" class="h-5 w-5">
            TimeWarden
        </span>
        <div class="flex items-center gap-1">
            <Button
                variant="ghost"
                size="sm"
                iconOnly
                icon="chart"
                label="Open dashboard"
                onclick={openDashboard}
            />
            <Button
                variant="ghost"
                size="sm"
                iconOnly
                icon="settings"
                label="Open settings"
                onclick={openSettings}
            />
        </div>
    </header>

    <Status loading={store.loading || !tabLoaded} error={store.error} onretry={reload}>
        {#if cards.length > 0}
            {#each cards as card (card.ruleId)}
                <SiteCard
                    ruleName={card.ruleName}
                    pattern={card.pattern}
                    status={card.status}
                    now={store.now}
                />
            {/each}
        {:else}
            <section class="border-b border-[var(--border)] px-4 py-6">
                <div class="flex flex-col items-center gap-2 text-center">
                    <Icon name="globe" size={20} class="text-[var(--text-muted)]" />
                    <p class="text-sm text-[var(--text-muted)]">
                        {#if site.url}
                            No rule applies to this page.
                        {:else}
                            This tab has no readable URL.
                        {/if}
                    </p>
                </div>
            </section>
        {/if}

        <FocusPanel focus={store.evaluation.focus} now={store.now} />

        {#if cards.length > 0}
            <ExemptControl
                tabId={site.tabId}
                enabled={true}
                view={exemption}
                allowanceLeftSeconds={store.evaluation.exemptLeftSeconds}
            />
        {/if}

        <RuleList config={store.config} evaluation={store.evaluation} {currentRuleId} />
    </Status>
</main>

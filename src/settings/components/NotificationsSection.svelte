<script lang="ts">
import type { Settings } from '$core/model';
import type { FieldError } from '$core/validate';
import Card from '../../ui/components/Card.svelte';
import ThresholdListEditor from '../../ui/components/ThresholdListEditor.svelte';
import Toggle from '../../ui/components/Toggle.svelte';
import { errorAt, errorsByRow } from '../draft';

interface Props {
    settings: Settings;
    errors: readonly FieldError[];
}

let { settings = $bindable(), errors }: Props = $props();

const dailyPath = 'settings.notifications.daily';
const weeklyPath = 'settings.notifications.weekly';
</script>

<Card
    id="notifications"
    title="Default notifications"
    description="Thresholds every rule uses unless it sets its own."
>
    <div class="space-y-6">
        <Toggle
            label="Send notifications"
            hint="Off disables every threshold below and all per-rule overrides."
            bind:checked={settings.notifications.enabled}
        />

        <div class="border-t border-[var(--border)] pt-6">
            <h3 class="text-sm font-semibold">Daily thresholds</h3>
            <p class="mt-1 text-xs text-[var(--text-muted)]">
                Each fires once a day while a rule is in use.
            </p>
            <div class="mt-3">
                <ThresholdListEditor
                    bind:thresholds={settings.notifications.daily}
                    rowErrors={errorsByRow(errors, dailyPath, settings.notifications.daily.length)}
                    listError={errorAt(errors, dailyPath)}
                />
            </div>
        </div>

        <div class="border-t border-[var(--border)] pt-6">
            <h3 class="text-sm font-semibold">Weekly thresholds</h3>
            <p class="mt-1 text-xs text-[var(--text-muted)]">
                Each fires once a week, for rules with a weekly limit.
            </p>
            <div class="mt-3">
                <ThresholdListEditor
                    bind:thresholds={settings.notifications.weekly}
                    rowErrors={errorsByRow(
                        errors,
                        weeklyPath,
                        settings.notifications.weekly.length,
                    )}
                    listError={errorAt(errors, weeklyPath)}
                />
            </div>
        </div>
    </div>
</Card>

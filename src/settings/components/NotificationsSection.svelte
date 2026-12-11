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

<Card title="Default notifications">
    <div class="space-y-5">
        <Toggle
            label="Send notifications"
            hint="Off disables every threshold below and all per-rule overrides."
            bind:checked={settings.notifications.enabled}
        />

        <div class="space-y-2">
            <h3 class="text-xs font-semibold text-[var(--text)]">Daily thresholds</h3>
            <p class="text-[11px] text-[var(--text-muted)]">
                Fire while a rule is in use, once per day each, when the remaining time drops to the
                configured amount (or the used share reaches the percentage).
            </p>
            <ThresholdListEditor
                bind:thresholds={settings.notifications.daily}
                rowErrors={errorsByRow(errors, dailyPath, settings.notifications.daily.length)}
                listError={errorAt(errors, dailyPath)}
            />
        </div>

        <div class="space-y-2">
            <h3 class="text-xs font-semibold text-[var(--text)]">Weekly thresholds</h3>
            <p class="text-[11px] text-[var(--text-muted)]">
                Weekly thresholds only apply to rules with a weekly limit; rules without one ignore
                them.
            </p>
            <ThresholdListEditor
                bind:thresholds={settings.notifications.weekly}
                rowErrors={errorsByRow(errors, weeklyPath, settings.notifications.weekly.length)}
                listError={errorAt(errors, weeklyPath)}
            />
        </div>
    </div>
</Card>

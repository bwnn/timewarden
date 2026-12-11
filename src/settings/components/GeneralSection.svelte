<script lang="ts">
import {
    MAX_EXEMPTION_ALLOWANCE_SECONDS,
    MAX_EXEMPTION_DELAY_SECONDS,
    MAX_GRACE_SECONDS,
} from '$core/defaults';
import type { Settings, Weekday } from '$core/model';
import type { FieldError } from '$core/validate';
import Card from '../../ui/components/Card.svelte';
import DurationInput from '../../ui/components/DurationInput.svelte';
import Field from '../../ui/components/Field.svelte';
import TimeInput from '../../ui/components/TimeInput.svelte';
import { errorAt, WEEKDAY_NAMES } from '../draft';

interface Props {
    settings: Settings;
    errors: readonly FieldError[];
}

let { settings = $bindable(), errors }: Props = $props();

const THEMES: readonly { value: Settings['theme']; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
];

const WEEKDAYS: readonly { value: Weekday; label: string }[] = WEEKDAY_NAMES.map(
    (label, value) => ({ value: value as Weekday, label }),
);
</script>

<Card title="General">
    <div class="grid gap-4 sm:grid-cols-2">
        <Field
            label="Daily reset time"
            hint="A day starts at this time; the weekly counter also resets here."
            error={errorAt(errors, 'settings.resetTime')}
        >
            {#snippet children({ id, describedBy })}
                <TimeInput {id} {describedBy} bind:value={settings.resetTime} />
            {/snippet}
        </Field>

        <Field
            label="Week starts on"
            hint="Weekly limits reset at this weekday, at the reset time."
            error={errorAt(errors, 'settings.weekStartDay')}
        >
            {#snippet children({ id, describedBy })}
                <select
                    {id}
                    aria-describedby={describedBy}
                    bind:value={settings.weekStartDay}
                    class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                >
                    {#each WEEKDAYS as weekday (weekday.value)}
                        <option value={weekday.value}>{weekday.label}</option>
                    {/each}
                </select>
            {/snippet}
        </Field>

        <Field
            label="Grace period (seconds)"
            hint="When a limit runs out while you are on the site, block after this long. 0 blocks immediately."
            error={errorAt(errors, 'settings.graceSeconds')}
        >
            {#snippet children({ id, describedBy })}
                <input
                    {id}
                    type="number"
                    min="0"
                    max={MAX_GRACE_SECONDS}
                    step="1"
                    aria-describedby={describedBy}
                    bind:value={settings.graceSeconds}
                    class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                >
            {/snippet}
        </Field>

        <Field
            label="Exemption allowance per day"
            hint="How much exempted time all your exempted pages share in one day."
            error={errorAt(errors, 'settings.exemption.allowanceSeconds')}
        >
            {#snippet children()}
                <DurationInput
                    minSeconds={0}
                    maxSeconds={MAX_EXEMPTION_ALLOWANCE_SECONDS}
                    bind:seconds={settings.exemption.allowanceSeconds}
                />
            {/snippet}
        </Field>

        <Field
            label="Exemption countdown (seconds)"
            hint="Time still counts while the exemption counts down before it starts."
            error={errorAt(errors, 'settings.exemption.delaySeconds')}
        >
            {#snippet children({ id, describedBy })}
                <input
                    {id}
                    type="number"
                    min="0"
                    max={MAX_EXEMPTION_DELAY_SECONDS}
                    step="1"
                    aria-describedby={describedBy}
                    bind:value={settings.exemption.delaySeconds}
                    class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                >
            {/snippet}
        </Field>

        <Field label="Theme" error={errorAt(errors, 'settings.theme')}>
            {#snippet children({ id, describedBy })}
                <select
                    {id}
                    aria-describedby={describedBy}
                    bind:value={settings.theme}
                    class="w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]"
                >
                    {#each THEMES as theme (theme.value)}
                        <option value={theme.value}>{theme.label}</option>
                    {/each}
                </select>
            {/snippet}
        </Field>
    </div>
</Card>

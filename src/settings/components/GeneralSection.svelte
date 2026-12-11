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
import Input from '../../ui/components/Input.svelte';
import SegmentedControl from '../../ui/components/SegmentedControl.svelte';
import Select from '../../ui/components/Select.svelte';
import SettingRow from '../../ui/components/SettingRow.svelte';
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

<Card
    id="general"
    icon="sliders"
    title="General"
    description="When days and weeks start, and how blocking and exemptions behave."
>
    <div class="divide-y divide-[var(--border)]">
        <SettingRow
            label="Daily reset time"
            description="A day starts at this time; the weekly counter also resets here."
            error={errorAt(errors, 'settings.resetTime')}
            controlWidth="md"
        >
            {#snippet children({ id, describedBy, invalid })}
                <TimeInput {id} {describedBy} {invalid} bind:value={settings.resetTime} />
            {/snippet}
        </SettingRow>

        <SettingRow
            label="Week starts on"
            description="Weekly limits reset at this weekday, at the reset time."
            error={errorAt(errors, 'settings.weekStartDay')}
            controlWidth="md"
        >
            {#snippet children({ id, describedBy, invalid })}
                <Select {id} {describedBy} {invalid} bind:value={settings.weekStartDay}>
                    {#each WEEKDAYS as weekday (weekday.value)}
                        <option value={weekday.value}>{weekday.label}</option>
                    {/each}
                </Select>
            {/snippet}
        </SettingRow>

        <SettingRow
            label="Grace period"
            description="When a limit runs out while you are on the site, block after this long. 0 blocks immediately."
            error={errorAt(errors, 'settings.graceSeconds')}
            controlWidth="md"
        >
            {#snippet children({ id, describedBy, invalid })}
                <Input
                    {id}
                    {describedBy}
                    {invalid}
                    type="number"
                    min={0}
                    max={MAX_GRACE_SECONDS}
                    step={1}
                    suffix="sec"
                    bind:value={settings.graceSeconds}
                />
            {/snippet}
        </SettingRow>

        <SettingRow
            label="Exemption allowance per day"
            description="How much exempted time all your exempted pages share in one day."
            error={errorAt(errors, 'settings.exemption.allowanceSeconds')}
            controlWidth="md"
        >
            {#snippet children({ id, describedBy, invalid })}
                <DurationInput
                    {id}
                    {describedBy}
                    {invalid}
                    label="Exemption allowance"
                    minSeconds={0}
                    maxSeconds={MAX_EXEMPTION_ALLOWANCE_SECONDS}
                    bind:seconds={settings.exemption.allowanceSeconds}
                />
            {/snippet}
        </SettingRow>

        <SettingRow
            label="Exemption countdown"
            description="Time still counts while the exemption counts down before it starts."
            error={errorAt(errors, 'settings.exemption.delaySeconds')}
            controlWidth="md"
        >
            {#snippet children({ id, describedBy, invalid })}
                <Input
                    {id}
                    {describedBy}
                    {invalid}
                    type="number"
                    min={0}
                    max={MAX_EXEMPTION_DELAY_SECONDS}
                    step={1}
                    suffix="sec"
                    bind:value={settings.exemption.delaySeconds}
                />
            {/snippet}
        </SettingRow>

        <SettingRow
            label="Theme"
            error={errorAt(errors, 'settings.theme')}
            controlWidth="md"
            labelFor={false}
        >
            {#snippet children({ labelId })}
                <SegmentedControl
                    block
                    size="md"
                    options={THEMES}
                    legend="Theme"
                    labelledBy={labelId}
                    bind:value={settings.theme}
                />
            {/snippet}
        </SettingRow>
    </div>
</Card>

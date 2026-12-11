<script lang="ts">
import type { Evaluation } from '$core/evaluate';
import { formatDuration } from '$core/format';
import type { Day } from '$core/model';
import Card from '../../ui/components/Card.svelte';
import Stat from '../../ui/components/Stat.svelte';
import { buildExemption } from '../aggregate';

interface Props {
    days: Day[];
    evaluation: Evaluation;
    rangeDays: number;
}

let { days, evaluation, rangeDays }: Props = $props();

const usage = $derived(buildExemption(days, evaluation, rangeDays));
</script>

<Card title="Exempt time" icon="hourglass" class="h-full">
    <dl>
        <Stat
            label="In range"
            value={formatDuration(usage.rangeSeconds, 'long')}
            hint="{formatDuration(
                usage.todaySeconds,
                'long',
            )} today · charged to the exemption allowance"
        />
    </dl>
</Card>

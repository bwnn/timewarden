<script lang="ts">
import type { Evaluation } from '$core/evaluate';
import { formatDuration } from '$core/format';
import type { Day } from '$core/model';
import Card from '../../ui/components/Card.svelte';
import { buildExemption } from '../aggregate';

interface Props {
    days: Day[];
    evaluation: Evaluation;
    rangeDays: number;
}

let { days, evaluation, rangeDays }: Props = $props();

const usage = $derived(buildExemption(days, evaluation, rangeDays));
</script>

<Card title="Exempt time">
    <p class="text-xl font-semibold tabular-nums text-[var(--text)]">
        {formatDuration(usage.rangeSeconds, 'long')}
    </p>
    <p class="mt-0.5 text-xs text-[var(--text-muted)]">
        {formatDuration(usage.todaySeconds, 'long')} today · charged to the exemption allowance over
        the last {rangeDays} days
    </p>
</Card>

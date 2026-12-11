<script lang="ts">
import type { Snippet } from 'svelte';
import Icon, { type IconName } from './Icon.svelte';

type Tone = 'info' | 'success' | 'warning' | 'danger';

/** An inline message box: errors, confirmations, notes. */
interface Props {
    tone?: Tone;
    class?: string;
    children: Snippet;
}

const TONES: Record<Tone, { box: string; icon: IconName }> = {
    info: { box: 'bg-[var(--primary-soft)] text-[var(--text)]', icon: 'info' },
    success: { box: 'bg-[var(--success-soft)] text-[var(--success)]', icon: 'check' },
    warning: { box: 'bg-[var(--warning-soft)] text-[var(--warning)]', icon: 'alert-circle' },
    danger: { box: 'bg-[var(--danger-soft)] text-[var(--danger)]', icon: 'alert-circle' },
};

let { tone = 'info', class: className = '', children }: Props = $props();
</script>

<div
    class="flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm {TONES[tone].box} {className}"
    role={tone === 'danger' ? 'alert' : 'status'}
>
    <Icon name={TONES[tone].icon} size={16} class="mt-px" />
    <div class="min-w-0">{@render children()}</div>
</div>

<script lang="ts">
import { onDestroy } from 'svelte';
import Button from '../../ui/components/Button.svelte';
import Tag from '../../ui/components/Tag.svelte';

interface Props {
    id: string;
}

let { id }: Props = $props();

let copied = $state(false);
let timer: ReturnType<typeof setTimeout> | null = null;

async function copy(): Promise<void> {
    try {
        await navigator.clipboard.writeText(id);
        copied = true;
    } catch {
        copied = false;
        return;
    }
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
        timer = null;
        copied = false;
    }, 2_000);
}

onDestroy(() => {
    if (timer !== null) clearTimeout(timer);
});
</script>

<span class="flex items-center gap-1.5">
    <Tag title={id}>{id.slice(0, 8)}</Tag>
    <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon={copied ? 'check' : 'copy'}
        label="Copy rule id {id}"
        onclick={copy}
    />
</span>

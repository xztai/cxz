<script lang="ts">
	import type { Payment } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { statusLabel } from './format.js';

	let { status }: { status: Payment['status'] } = $props();
	const icons = { succeeded: 'check', canceled: 'close', review: 'eye' } as const;
</script>

<span class={status}>
	{#if status === 'queued' || status === 'pending'}
		<svg
			width="15"
			height="15"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.7"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<circle cx="12" cy="12" r="8" />
			<path d="M12 8v4l3 2" />
		</svg>
	{:else}
		<Icon name={icons[status]} size={15} />
	{/if}
	{statusLabel(status)}
</span>

<style>
	span {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 8px;
		border-radius: 8px;
		background: #eceff5;
		color: var(--ink);
		font-size: 13px;
		font-weight: 750;
		line-height: 1.35;
	}

	span :global(svg) {
		flex: none;
	}

	.pending {
		background: #fff5da;
		color: #66451a;
	}
	.succeeded {
		background: #e8f5ee;
		color: #19573c;
	}
	.canceled {
		background: #fceef0;
		color: var(--error);
	}
	.review {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
</style>

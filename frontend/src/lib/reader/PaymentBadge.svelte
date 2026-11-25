<script lang="ts">
	import type { Payment } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { statusLabel } from './format.js';

	let { status, iconOnly = false }: { status: Payment['status']; iconOnly?: boolean } = $props();
	const icons = { succeeded: 'check', canceled: 'close', review: 'eye' } as const;
	const iconSize = $derived(iconOnly ? 26 : 15);
</script>

<span class={[status, { 'icon-only': iconOnly }]} aria-hidden={iconOnly || undefined}>
	{#if status === 'queued' || status === 'pending'}
		<svg
			width={iconSize}
			height={iconSize}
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
		<Icon name={icons[status]} size={iconSize} />
	{/if}
	{#if !iconOnly}{statusLabel(status)}{/if}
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

	.icon-only {
		display: grid;
		place-items: center;
		inline-size: 48px;
		block-size: 48px;
		padding: 0;
		border-radius: 12px;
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

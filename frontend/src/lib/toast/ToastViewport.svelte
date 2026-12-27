<script lang="ts">
	import { fly } from 'svelte/transition';
	import Icon from '#lib/components/Icon.svelte';
	import type { ToastStore } from './store.svelte.js';

	let { store }: { store: ToastStore } = $props();
	const icons = { success: 'check', error: 'warning', info: 'info' } as const;

	function slide(node: Element) {
		const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		return fly(node, { y: 8, duration: reducedMotion ? 0 : 180 });
	}
</script>

{#snippet toast(item: ToastStore['items'][number])}
	<div class={['toast', item.type]} transition:slide>
		<span class="toast-icon"><Icon name={icons[item.type]} size={19} /></span>
		<p>{item.message}</p>
		<button type="button" aria-label="Закрыть уведомление" onclick={() => store.dismiss(item.id)}
			><Icon name="close" size={18} /></button
		>
	</div>
{/snippet}

<div class="toast-viewport">
	<div class="toast-group" aria-live="polite">
		{#each store.items.filter(({ type }) => type !== 'error') as item (item.id)}
			{@render toast(item)}
		{/each}
	</div>
	<div class="toast-group" aria-live="assertive">
		{#each store.items.filter(({ type }) => type === 'error') as item (item.id)}
			{@render toast(item)}
		{/each}
	</div>
</div>

<style>
	.toast-viewport {
		position: fixed;
		z-index: 30;
		inset-inline-end: max(20px, env(safe-area-inset-right));
		inset-block-end: calc(16px + env(safe-area-inset-bottom));
		display: grid;
		gap: 8px;
		width: min(360px, calc(100% - 40px));
		pointer-events: none;
	}
	.toast-group {
		display: grid;
		gap: 8px;
	}
	.toast-group:empty {
		position: absolute;
	}
	.toast {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
		padding: 4px 6px 4px 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--white);
		box-shadow: 0 5px 18px #171a241a;
		color: var(--ink);
		pointer-events: auto;
	}
	.toast p {
		margin: 8px 0;
		font-size: 14px;
		font-weight: 700;
		line-height: 1.45;
		overflow-wrap: anywhere;
	}
	.toast-icon {
		display: grid;
		width: 30px;
		height: 30px;
		place-items: center;
		border-radius: 8px;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.error .toast-icon {
		background: #fff1f3;
		color: var(--error);
	}
	button {
		display: grid;
		width: 44px;
		height: 44px;
		place-items: center;
		border-radius: 8px;
		color: var(--muted);
		cursor: pointer;
	}
	button:hover {
		background: var(--surface);
		color: var(--ink);
	}
	button:focus-visible {
		outline-offset: -2px;
	}
	@media (max-width: 600px) {
		.toast-viewport {
			inset-inline: max(12px, env(safe-area-inset-left)) max(12px, env(safe-area-inset-right));
			width: auto;
		}
	}
</style>

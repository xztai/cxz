<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Icon from '#lib/components/Icon.svelte';
	import { getSession } from '#lib/session.svelte.js';
	import NotificationPanel from './NotificationPanel.svelte';
	import { unreadBadge } from './presentation.js';

	let { owner }: { owner: string } = $props();
	const notifications = getSession().notifications;
	const id = $props.id();
	const badge = $derived(unreadBadge(notifications.unreadCount));
	const label = $derived(badge ? `Уведомления, непрочитанных: ${badge}` : 'Уведомления');
	let open = $state(false);
	let container: HTMLDivElement;
	let trigger: HTMLButtonElement;

	function close() {
		open = false;
	}

	function desktop() {
		return !window.matchMedia('(max-width: 768px)').matches;
	}

	function watchSummary() {
		return notifications.watchPanel(owner, desktop);
	}

	function prefetch() {
		notifications.prefetchPanel(owner);
	}

	function outside(event: FocusEvent | PointerEvent) {
		const target = event.type === 'focusout' ? (event as FocusEvent).relatedTarget : event.target;
		if (open && (!(target instanceof Node) || !container.contains(target))) close();
	}

	function escape(event: KeyboardEvent) {
		if (!open || event.key !== 'Escape') return;
		event.preventDefault();
		close();
		trigger.focus();
	}

	afterNavigate(close);
</script>

<svelte:document onpointerdown={outside} onkeydown={escape} />
<svelte:window
	onresize={() => {
		if (!desktop()) close();
	}}
/>

{#snippet icon()}
	<Icon name="bell" size={22} />
	{#if badge}<span class="badge" aria-hidden="true">{badge}</span>{/if}
{/snippet}

<div
	class="bell"
	{@attach (node) => {
		container = node;
	}}
	{@attach watchSummary}
	onfocusout={outside}
>
	<button
		class="trigger desktop"
		type="button"
		aria-label={label}
		aria-expanded={open}
		aria-controls={id}
		{@attach (node) => {
			trigger = node;
		}}
		onpointerenter={prefetch}
		onfocus={prefetch}
		onclick={() => (open = !open)}
	>
		{@render icon()}
	</button>
	<a
		class="trigger mobile"
		href={resolve('/notifications')}
		aria-label={label}
		aria-current={page.route.id === '/notifications' ? 'page' : undefined}>{@render icon()}</a
	>
	<section class="panel" {id} hidden={!open} aria-label="Последние уведомления">
		{#if open}<NotificationPanel {owner} {close} />{/if}
	</section>
</div>

<style>
	.bell {
		position: relative;
		flex: none;
	}
	.trigger {
		position: relative;
		display: grid;
		place-items: center;
		inline-size: 44px;
		block-size: 44px;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--white);
		color: var(--ink);
		cursor: pointer;
	}
	.trigger:hover,
	.trigger[aria-expanded='true'],
	.trigger[aria-current='page'] {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.trigger[aria-expanded='true'] {
		border-color: var(--outline-line);
	}
	.badge {
		position: absolute;
		inset-block-start: -3px;
		inset-inline-end: -4px;
		min-inline-size: 19px;
		padding: 1px 4px;
		border: 2px solid var(--white);
		border-radius: 10px;
		background: var(--blue-hover);
		color: var(--white);
		font-size: 0.6875rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		line-height: 15px;
		text-align: center;
	}
	.panel {
		position: absolute;
		z-index: 2;
		inset-block-start: calc(100% + 8px);
		inset-inline-end: 0;
		inline-size: 424px;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--white);
		box-shadow: 0 12px 28px #202e5a26;
		--notification-padding: 10px 14px;
	}
	.mobile {
		display: none;
	}
	@media (max-width: 768px) {
		.desktop,
		.panel {
			display: none;
		}
		.mobile {
			display: grid;
		}
	}
</style>

<script lang="ts">
	import type { Notification } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { notificationTime } from './dates.js';
	import { describe } from './presentation.js';

	let {
		item,
		now,
		onOpen,
		onDelete,
		busy = false
	}: {
		item: Notification;
		now: Date;
		onOpen: (item: Notification) => void;
		onDelete?: (item: Notification) => void;
		busy?: boolean;
	} = $props();

	const description = $derived(describe(item));
	const time = $derived(notificationTime(item.updatedAt, now));
</script>

<li
	class={['notification', { unread: !item.read, unavailable: !item.available }]}
	data-notification-id={item.id}
	tabindex="-1"
>
	<span class="category"><Icon name={description.icon} size={19} /></span>
	<div class="body">
		{#if description.href}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- describe resolves local routes. -->
			<a class="notification-link" href={description.href} onclick={() => onOpen(item)}>
				{description.text}
			</a>
		{:else}
			<span>{description.text}</span>
		{/if}
		{#if description.secondary}<p>{description.secondary}</p>{/if}
		<div class="metadata">
			{#if !item.read}
				<span class="dot" aria-hidden="true"></span>
				<span class="sr-only">Непрочитано</span>
			{/if}
			<time datetime={item.updatedAt} title={time.title}>{time.text}</time>
		</div>
	</div>
	{#if onDelete}
		<button
			class="remove"
			type="button"
			aria-label="Удалить"
			title="Удалить уведомление"
			aria-disabled={busy}
			onclick={() => onDelete?.(item)}
		>
			<Icon name="close" size={18} />
		</button>
	{/if}
</li>

<style>
	.notification {
		position: relative;
		display: flex;
		align-items: flex-start;
		gap: 12px;
		min-block-size: 64px;
		padding: var(--notification-padding, 12px 14px);
		border-bottom: 1px solid var(--line);
		color: var(--ink);
		font-size: 0.875rem;
		line-height: 1.5;
	}
	.notification:last-child {
		border-bottom: 0;
	}
	.notification.unread {
		background: var(--surface);
	}
	.notification:has(.notification-link):hover {
		background: var(--blue-soft);
	}
	.notification:has(.notification-link:focus-visible) {
		z-index: 1;
		outline: 3px solid var(--blue);
		outline-offset: -3px;
	}
	.category {
		display: grid;
		flex: none;
		place-items: center;
		inline-size: 36px;
		block-size: 36px;
		border-radius: 9px;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.unavailable .category {
		background: var(--line);
		color: var(--muted);
	}
	.body {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.unread .body {
		font-weight: 750;
	}
	.unavailable .body {
		color: var(--muted);
	}
	.notification-link {
		text-decoration: none;
	}
	.notification-link::after {
		position: absolute;
		inset: 0;
		content: '';
	}
	.notification-link:focus-visible {
		outline: none;
	}
	.notification-link:focus-visible,
	.notification:hover .notification-link {
		text-decoration: underline;
		text-underline-offset: 0.15em;
	}
	p,
	.metadata {
		margin: 3px 0 0;
		color: var(--muted);
		font-size: 0.8125rem;
		font-weight: 500;
	}
	.metadata {
		display: flex;
		align-items: center;
		gap: 7px;
	}
	.dot {
		inline-size: 7px;
		block-size: 7px;
		border-radius: 50%;
		background: var(--blue);
	}
	.remove {
		position: relative;
		z-index: 1;
		display: grid;
		flex: none;
		place-items: center;
		min-inline-size: 44px;
		min-block-size: 44px;
		margin: -4px -6px -4px 0;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
	}
	.remove:hover {
		background: var(--blue-soft);
		color: var(--ink);
	}
	.remove[aria-disabled='true'] {
		cursor: wait;
	}
</style>

<script lang="ts">
	import { resolve } from '$app/paths';
	import { onDestroy, untrack } from 'svelte';
	import type { Notification } from '#lib/api/client.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import NotificationRow from './NotificationRow.svelte';

	let { owner, close }: { owner: string; close: () => void } = $props();
	const notifications = getSession().notifications;
	const now = new Date();
	let heading: HTMLHeadingElement;
	let mounted = true;
	const items = $derived(notifications.panelItems);
	const issue = $derived(notifications.panelIssue);
	const busy = $derived(!notifications.isOwner(owner) || notifications.panelLoading);
	const waitingForItems = $derived(busy && items === undefined);
	let showSkeleton = $state(false);
	let holdingSkeleton = $state(false);
	let retryWaiting = $state(false);
	let actionIssue = $state.raw<RequestIssue>();
	let marking = $state(false);
	let actionWaiting = $state(false);
	let announcement = $state('');
	const canMarkAll = $derived(
		!busy &&
			!holdingSkeleton &&
			!marking &&
			!actionWaiting &&
			!!items?.length &&
			(notifications.unreadCount > 0 || items.some((item) => !item.read))
	);

	function loadOnOpen() {
		if (notifications.isOwner(owner)) untrack(load);
	}

	function load() {
		notifications.openPanel(owner);
	}

	function retry() {
		heading.focus({ preventScroll: true });
		load();
	}

	function timeSkeleton() {
		let hold: ReturnType<typeof setTimeout>;
		const delay = setTimeout(() => {
			showSkeleton = true;
			holdingSkeleton = true;
			hold = setTimeout(() => (holdingSkeleton = false), 300);
		}, 150);
		return () => {
			clearTimeout(delay);
			clearTimeout(hold);
			showSkeleton = false;
			holdingSkeleton = false;
		};
	}

	function waitForRetry() {
		const delay = (issue?.retryAt ?? 0) - Date.now();
		retryWaiting = delay > 0;
		if (delay <= 0) return;
		const timer = setTimeout(() => (retryWaiting = false), delay);
		return () => clearTimeout(timer);
	}

	function openItem(item: Notification) {
		void notifications.read(owner, item);
		close();
	}

	async function markAll() {
		if (!canMarkAll || (actionIssue && actionIssue.retryAt > Date.now())) return;
		marking = true;
		actionIssue = undefined;
		announcement = '';
		try {
			if ((await notifications.readAllInPanel(owner)) && mounted)
				announcement = 'Уведомления отмечены прочитанными';
		} catch (error) {
			if (mounted) actionIssue = requestIssue(error);
		} finally {
			if (mounted) marking = false;
		}
	}

	onDestroy(() => (mounted = false));
</script>

<div class="heading">
	<h2
		tabindex="-1"
		{@attach (node) => {
			heading = node;
		}}
	>
		Уведомления
	</h2>
	<button type="button" class="action" aria-disabled={!canMarkAll} onclick={() => void markAll()}
		>Отметить все прочитанными</button
	>
</div>
<div class="panel-body" aria-busy={busy || holdingSkeleton} {@attach loadOnOpen}>
	{#if waitingForItems || holdingSkeleton}
		<div aria-hidden="true" {@attach timeSkeleton}>
			{#if showSkeleton}
				<div class="skeleton">
					<div class="skeleton-row"><div><span></span><span></span></div></div>
					<div class="skeleton-row"><div><span></span><span></span></div></div>
				</div>
			{/if}
		</div>
	{:else if items === undefined && issue}
		<div class="state load-error" {@attach waitForRetry}>
			<p class="feedback error-feedback">
				{!retryWaiting && issue.retryAt
					? 'Слишком много запросов. Теперь можно повторить.'
					: issue.text}
			</p>
			<button class="button button-outline" type="button" disabled={retryWaiting} onclick={retry}>
				Повторить
			</button>
		</div>
	{:else if items?.length === 0}
		<p class="state empty">Уведомлений пока нет</p>
	{:else if items}
		<ul class="list" role="list" aria-label="Последние уведомления">
			{#each items as item (item.id)}
				<NotificationRow {item} {now} onOpen={openItem} />
			{/each}
		</ul>
	{/if}
	{#if actionIssue}
		<div class="state">
			<ReaderIssue issue={actionIssue} retry={() => void markAll()} bind:waiting={actionWaiting} />
		</div>
	{/if}
</div>
<a class="footer-link action" href={resolve('/notifications')} onclick={close}>Все уведомления</a>
<p class="sr-only" aria-live="polite">{announcement}</p>

<style>
	.heading {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0 8px;
		padding: 4px 12px 4px 16px;
		border-bottom: 1px solid var(--line);
	}
	h2 {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 800;
	}
	.action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-block-size: 44px;
		padding: 0 6px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--blue-hover);
		font-size: 0.8125rem;
		font-weight: 750;
		text-decoration: none;
		cursor: pointer;
	}
	.action:hover {
		text-decoration: underline;
		text-underline-offset: 0.15em;
	}
	.action[aria-disabled='true'] {
		color: var(--muted);
		cursor: default;
		text-decoration: none;
	}
	.panel-body {
		--notification-row-min: 64px;
		display: flex;
		flex-direction: column;
		min-block-size: calc(2 * var(--notification-row-min));
		max-block-size: min(480px, calc(100dvh - var(--header-height) - 112px));
		overflow: auto;
		overscroll-behavior: contain;
	}
	.state {
		padding: 12px 16px;
	}
	.empty,
	.load-error {
		display: grid;
		flex: auto;
		place-content: center;
		justify-items: center;
		text-align: center;
	}
	.load-error {
		gap: 8px;
	}
	.load-error p {
		margin: 0;
	}
	.empty {
		margin: 0;
		color: var(--muted);
	}
	.skeleton-row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-block-size: var(--notification-row-min);
		padding: var(--notification-padding, 10px 14px);
	}
	.skeleton-row + .skeleton-row {
		border-top: 1px solid var(--line);
	}
	.skeleton-row::before {
		flex: none;
		inline-size: 36px;
		block-size: 36px;
		border-radius: 9px;
		background: var(--surface);
		content: '';
	}
	.skeleton-row div {
		display: grid;
		flex: 1;
		gap: 8px;
	}
	.skeleton-row span {
		inline-size: 65%;
		block-size: 10px;
		border-radius: 5px;
		background: var(--line);
	}
	.skeleton-row span + span {
		inline-size: 30%;
		background: var(--surface);
	}
	@media (prefers-reduced-motion: no-preference) {
		.empty,
		.load-error,
		.list {
			animation: appear 100ms ease-out;
		}
	}
	@keyframes appear {
		from {
			opacity: 0.8;
		}
		to {
			opacity: 1;
		}
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.footer-link {
		display: flex;
		border-top: 1px solid var(--line);
		border-radius: 0 0 16px 16px;
	}
	.footer-link:focus-visible {
		outline-offset: -4px;
	}
</style>

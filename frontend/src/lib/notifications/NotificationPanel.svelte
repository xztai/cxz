<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { api, type Notification } from '#lib/api/client.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import { handleUnauthorized, requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import NotificationRow from './NotificationRow.svelte';

	let { owner, close }: { owner: string; close: () => void } = $props();
	const session = getSession();
	const controller = new AbortController();
	let items = $state.raw<Notification[]>([]);
	let issue = $state.raw<RequestIssue>();
	let actionIssue = $state.raw<RequestIssue>();
	let busy = $state(true);
	let marking = $state(false);
	let actionWaiting = $state(false);
	let announcement = $state('');
	let now = $state(new Date());
	const canMarkAll = $derived(
		items.length > 0 && (session.notifications.unreadCount > 0 || items.some((item) => !item.read))
	);

	async function load() {
		if (issue && issue.retryAt > Date.now()) return;
		busy = true;
		issue = undefined;
		try {
			const result = await api.notifications({ limit: 8 }, controller.signal);
			if (controller.signal.aborted || session.user?.id !== owner) return;
			items = result.notifications;
			now = new Date();
		} catch (error) {
			if (!controller.signal.aborted && !handleUnauthorized(error, session, owner))
				issue = requestIssue(error);
		} finally {
			if (!controller.signal.aborted) busy = false;
		}
	}

	function openItem(item: Notification) {
		void session.notifications.read(owner, item);
		close();
	}

	async function markAll() {
		if (marking || !canMarkAll || (actionIssue && actionIssue.retryAt > Date.now())) return;
		const until = items[0].updatedAt;
		marking = true;
		actionIssue = undefined;
		announcement = '';
		try {
			const result = await session.notifications.mutate(owner, (signal) =>
				api.readAllNotifications({ until }, signal)
			);
			if (!result || controller.signal.aborted) return;
			items = items.map((item) => ({ ...item, read: true }));
			announcement = 'Уведомления отмечены прочитанными';
		} catch (error) {
			if (!controller.signal.aborted) actionIssue = requestIssue(error);
		} finally {
			if (!controller.signal.aborted) marking = false;
		}
	}

	onMount(() => {
		void load();
		return () => controller.abort();
	});
</script>

<div class="heading">
	<h2>Уведомления</h2>
	<button
		type="button"
		class="action"
		aria-disabled={busy || marking || !canMarkAll || actionWaiting}
		onclick={() => void markAll()}>Отметить все прочитанными</button
	>
</div>
<div class="panel-body" aria-busy={busy}>
	{#if busy}
		<div class="state"><ReaderSkeleton rows={3} label="Загружаем уведомления…" /></div>
	{:else if issue}
		<div class="state"><ReaderIssue {issue} retry={() => void load()} /></div>
	{:else if !items.length}
		<p class="state empty">Уведомлений пока нет</p>
	{:else}
		<ul role="list" aria-label="Последние уведомления">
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
		max-height: min(480px, calc(100dvh - var(--header-height) - 112px));
		overflow: auto;
		overscroll-behavior: contain;
	}
	.state {
		padding: 14px 16px;
	}
	.empty {
		margin: 0;
		padding-block: 28px;
		color: var(--muted);
		text-align: center;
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

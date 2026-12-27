<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { api, ApiError, type Notification, type NotificationCategory } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { atOrBefore, groupNotifications } from '#lib/notifications/dates.js';
	import NotificationRow from '#lib/notifications/NotificationRow.svelte';
	import { PagedList } from '#lib/reader/paged-list.svelte.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import { handleUnauthorized, requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { getToasts } from '#lib/toast/store.svelte.js';

	let {
		owner,
		unread,
		category
	}: { owner: string; unread: boolean; category?: NotificationCategory } = $props();
	const session = getSession();
	const toasts = getToasts();
	const store = session.notifications;
	const list = new PagedList<Notification, string | null>(
		null,
		async (cursor, signal) => {
			const page = await api.notifications(
				{ cursor: cursor ?? undefined, unread: unread || undefined, category },
				signal
			);
			const seen = new SvelteSet(list.items.map((item) => item.id));
			const items = page.notifications.filter(({ id }) => {
				if (seen.has(id)) return false;
				seen.add(id);
				return true;
			});
			return { items, next: page.nextCursor };
		},
		(error) => handleUnauthorized(error, session, owner)
	);

	let now = $state(new Date());
	let announcement = $state('');
	let seenIncreases = $state(0);
	let afterCutoff = $state(false);
	let busy = $state(false);
	let listWaiting = $state(false);
	let actionIssue = $state.raw<RequestIssue>();
	let actionRetry = $state.raw<(() => void) | undefined>();
	let actionWaiting = $state(false);
	let content: HTMLDivElement;
	let mounted = false;
	const visibleItems = $derived(unread ? list.items.filter((item) => !item.read) : list.items);
	const groups = $derived(groupNotifications(visibleItems, now));

	async function focusItem(id?: string) {
		await tick();
		if (!mounted) return;
		const row =
			id && content.querySelector<HTMLElement>(`[data-notification-id="${CSS.escape(id)}"]`);
		if (row) row.focus();
		else content.closest('main')?.querySelector('h1')?.focus();
	}

	async function loadMore() {
		if (list.busy || busy || list.done) return;
		const previous = list.items.length;
		await list.load();
		if (!mounted || list.issue) return;
		const added = list.items.length - previous;
		announcement = added ? `Загружено ещё ${added}` : 'Новых записей в этой части списка нет';
		if (added) await focusItem(list.items[previous].id);
		else if (list.done) await focusItem(list.items.at(-1)?.id);
	}

	async function showNew() {
		if (list.busy || busy || (list.issue && Date.now() < list.issue.retryAt)) return;
		seenIncreases = store.increases;
		afterCutoff = false;
		await list.reload();
		if (!mounted || list.issue) return;
		announcement = 'Список уведомлений обновлён';
		await focusItem(list.items[0]?.id);
	}

	function openItem(item: Notification) {
		void store.read(owner, item, (state) => {
			if (!mounted) return;
			if (state === 'missing') list.items = list.items.filter(({ id }) => id !== item.id);
			else
				list.items = list.items.map((entry) =>
					entry.id === item.id ? { ...entry, read: state === 'read' } : entry
				);
		});
	}

	function startAction() {
		if (busy || list.busy || (actionIssue && Date.now() < actionIssue.retryAt)) return false;
		busy = true;
		announcement = '';
		actionIssue = undefined;
		actionRetry = undefined;
		return true;
	}

	async function markAll(until = list.items[0]?.updatedAt) {
		if (!until || !startAction()) return;
		try {
			const result = await store.mutate(owner, (signal) =>
				api.readAllNotifications({ until, category }, signal)
			);
			if (!result || !mounted) return;
			const latest = until === list.items[0]?.updatedAt;
			list.items = unread
				? list.items.filter((item) => !atOrBefore(item.updatedAt, until))
				: list.items.map((item) =>
						atOrBefore(item.updatedAt, until) ? { ...item, read: true } : item
					);
			if (unread && latest) list.done = true;
			if (category === undefined) afterCutoff = result.unreadCount > 0;
			toasts.show('success', 'Уведомления отмечены прочитанными');
		} catch (error) {
			if (!mounted) return;
			actionIssue = requestIssue(error);
			actionRetry = () => void markAll(until);
		} finally {
			if (mounted) busy = false;
		}
	}

	async function deleteItem(item: Notification) {
		if (!startAction()) return;
		let removed = false;
		try {
			removed = !!(await store.mutate(owner, (signal) => api.deleteNotification(item.id, signal)));
		} catch (error) {
			if (error instanceof ApiError && error.status === 404) {
				removed = true;
				store.refresh();
			} else if (mounted) {
				actionIssue = requestIssue(error);
				actionRetry = () => void deleteItem(item);
			}
		} finally {
			if (mounted) busy = false;
		}
		if (!mounted || !removed) return;
		const position = list.items.findIndex(({ id }) => id === item.id);
		const hadFocus = content
			.querySelector(`[data-notification-id="${CSS.escape(item.id)}"]`)
			?.contains(document.activeElement);
		list.items = list.items.filter(({ id }) => id !== item.id);
		toasts.show('success', 'Уведомление удалено');
		if (hadFocus) await focusItem((list.items[position] ?? list.items.at(-1))?.id);
	}

	onMount(() => {
		mounted = true;
		seenIncreases = store.increases;
		void list.load();
		const clock = setInterval(() => {
			if (!document.hidden) now = new Date();
		}, 60_000);
		return () => {
			mounted = false;
			clearInterval(clock);
			list.dispose();
		};
	});
</script>

<div class="actions">
	<button
		class="button button-outline compact"
		type="button"
		aria-disabled={!list.items.length || list.busy || busy || actionWaiting}
		onclick={() => void markAll()}>Отметить все прочитанными</button
	>
</div>

{#if afterCutoff || store.increases > seenIncreases}
	<button
		class="button button-outline new-items"
		type="button"
		aria-disabled={list.busy || busy || listWaiting}
		onclick={() => void showNew()}
	>
		<Icon name="arrow" size={18} />
		Есть новые уведомления, показать
	</button>
{/if}
{#if actionIssue}
	<ReaderIssue issue={actionIssue} retry={actionRetry} bind:waiting={actionWaiting} />
{/if}
<div
	class="content"
	aria-busy={list.busy}
	{@attach (node) => {
		content = node;
	}}
>
	{#if list.busy && !list.items.length}
		<ReaderSkeleton label="Загружаем уведомления…" rows={6} />
	{/if}
	{#each groups as group (group.id)}
		<section class="day">
			<h2>{group.label}</h2>
			<ul role="list" aria-label={group.label}>
				{#each group.items as item (item.id)}
					<NotificationRow
						{item}
						{now}
						busy={busy || list.busy || actionWaiting}
						onOpen={openItem}
						onDelete={(item) => void deleteItem(item)}
					/>
				{/each}
			</ul>
		</section>
	{/each}

	{#if list.issue}
		<ReaderIssue
			issue={list.issue}
			bind:waiting={listWaiting}
			retry={() => void (list.items.length ? loadMore() : list.load())}
		/>
	{:else if !list.busy && list.done && !visibleItems.length}
		<div class="empty">
			<span class="empty-icon"><Icon name="bell" size={24} /></span>
			<p>
				{category
					? 'В этой категории ничего нет'
					: unread
						? 'Непрочитанных нет'
						: 'Уведомлений пока нет'}
			</p>
			<a href={resolve('/settings#notifications')}>Настроить уведомления</a>
		</div>
	{:else if !list.done && (list.items.length || !list.busy)}
		<div class="more">
			<button
				class="button button-outline"
				type="button"
				aria-disabled={list.busy || busy}
				onclick={() => void loadMore()}>{list.busy ? 'Загружаем…' : 'Показать ещё'}</button
			>
		</div>
	{/if}
</div>

<p class="sr-only" aria-live="polite" aria-atomic="true">{announcement}</p>

<style>
	.actions {
		display: flex;
		justify-content: flex-end;
		padding-block: 12px;
	}
	.compact {
		min-block-size: 44px;
		padding: 8px 13px;
		font-size: 0.875rem;
	}
	button[aria-disabled='true'] {
		opacity: 0.65;
		cursor: default;
	}
	.new-items {
		width: 100%;
		margin-block-end: 12px;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.new-items :global(svg) {
		transform: rotate(-90deg);
	}
	.day + .day {
		margin-block-start: 20px;
	}
	h2 {
		margin: 0 0 8px;
		color: var(--muted);
		font-size: 0.875rem;
		font-weight: 800;
	}
	ul {
		margin: 0;
		padding: 0;
		overflow: clip;
		border: 1px solid var(--line);
		border-radius: 12px;
		list-style: none;
	}
	ul :global(li) {
		scroll-margin-block-start: calc(var(--header-height) + 12px);
	}
	ul :global(li:focus-visible) {
		outline-offset: -3px;
	}
	.empty {
		display: grid;
		justify-items: center;
		gap: 12px;
		padding: 36px 12px;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--surface);
		text-align: center;
	}
	.empty-icon {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 10px;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.empty p {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 800;
	}
	.empty a {
		display: flex;
		align-items: center;
		min-block-size: 44px;
		color: var(--blue-hover);
		font-size: 0.875rem;
	}
	.more {
		display: grid;
		justify-content: center;
		margin-top: 18px;
	}
	@media (max-width: 520px) {
		.actions .button {
			width: 100%;
		}
	}
</style>

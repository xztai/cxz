<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount, tick, untrack } from 'svelte';
	import { api, type Subscription } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import PaymentsUnavailable from '#lib/reader/PaymentsUnavailable.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderNav from '#lib/reader/ReaderNav.svelte';
	import SubscriptionCard from '#lib/reader/SubscriptionCard.svelte';
	import { PagedList } from '#lib/reader/paged-list.svelte.js';
	import { handleUnauthorized, maxOffset } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { subscriptionAuthors } from './authors.js';
	import SubscriptionDialog from './SubscriptionDialog.svelte';

	const session = getSession();
	const ownerId = untrack(() => session.user?.id);
	const authors = subscriptionAuthors();
	type Action = { subscription: Subscription; mode: 'tier' | 'cancel'; trigger: HTMLButtonElement };
	let action = $state.raw<Action>();
	let message = $state('');
	let main: HTMLElement | undefined;

	const list = new PagedList<Subscription, number>(
		0,
		async (offset, signal) => {
			const result = await api.subscriptions(offset, signal);
			if (!signal.aborted && session.user?.id === ownerId)
				session.readerPaymentsEnabled = result.paymentsEnabled;
			const next = offset + result.subscriptions.length;
			return {
				items: result.subscriptions,
				next: result.hasMore && result.subscriptions.length && next <= maxOffset ? next : null
			};
		},
		(error) => handleUnauthorized(error, session, ownerId)
	);

	onMount(() => {
		void list.load();
		return () => {
			list.dispose();
			authors.dispose();
		};
	});

	function trackMain(element: HTMLElement) {
		main = element;
		return () => (main = undefined);
	}

	function findCard(id: string) {
		return main?.querySelector<HTMLElement>(`[data-subscription-id="${CSS.escape(id)}"] article`);
	}

	async function loadMore() {
		if (list.busy) return;
		const previousCount = list.items.length;
		await list.load();
		const first = list.items[previousCount];
		if (first && previousCount > 0) {
			await tick();
			findCard(first.id)?.focus();
			message = 'Загружены новые подписки.';
		}
	}

	function openAction(
		subscription: Subscription,
		mode: Action['mode'],
		trigger: HTMLButtonElement
	) {
		message = '';
		action = { subscription, mode, trigger };
	}

	async function closeAction() {
		const previous = action;
		if (!previous) return;
		action = undefined;
		await tick();
		const card = findCard(previous.subscription.id);
		const replacement = card?.querySelector<HTMLButtonElement>(
			`[data-action="${previous.mode}"]:enabled`
		);
		const target = previous.trigger.isConnected ? previous.trigger : (replacement ?? card ?? main);
		target?.focus();
	}

	async function saved(text: string) {
		session.readerFeed.clear();
		await list.reload();
		await closeAction();
		message = text;
	}
</script>

<svelte:head><title>Мои подписки — etheyl</title></svelte:head>

<main
	id="main"
	class="shell simple-page reader-page subscriptions"
	tabindex="-1"
	{@attach trackMain}
>
	<ReaderNav current="subscriptions" title="Мои подписки" />
	{#if session.readerPaymentsEnabled === false}<PaymentsUnavailable />{/if}
	<div role="status" aria-atomic="true">
		{#if message}<p class="result">{message}</p>{/if}
	</div>

	<div aria-busy={list.busy}>
		{#if list.busy && !list.items.length}
			<span class="sr-only" role="status">Загружаем подписки…</span>
			<div class="reader-list" aria-hidden="true">
				{#each [1, 2, 3] as row (row)}
					<div class="reader-panel skeleton">
						<div class="skeleton-heading">
							<span class="skeleton-avatar"></span>
							<div><span class="skeleton-name"></span><span class="skeleton-nickname"></span></div>
							<span class="skeleton-badge"></span>
						</div>
						<span class="skeleton-tier"></span>
						<span class="skeleton-period"></span>
						<div class="skeleton-actions"><span></span><span></span></div>
					</div>
				{/each}
			</div>
		{/if}

		{#if list.items.length}
			<ul class="reader-list" role="list" aria-label="Подписки">
				{#each list.items as subscription (subscription.id)}
					<li data-subscription-id={subscription.id}>
						<SubscriptionCard
							{subscription}
							paymentsEnabled={session.readerPaymentsEnabled === true}
							loadAuthor={authors.loadCard}
							onChange={(trigger) => openAction(subscription, 'tier', trigger)}
							onCancel={(trigger) => openAction(subscription, 'cancel', trigger)}
						/>
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	{#if list.issue}
		<ReaderIssue issue={list.issue} retry={() => void loadMore()} />
	{:else if list.done && !list.items.length}
		<section class="reader-panel reader-empty" aria-labelledby="subscriptions-empty">
			<span class="empty-icon"><Icon name="layers" size={26} /></span>
			<h2 id="subscriptions-empty">У вас пока нет подписок</h2>
			<a class="button button-primary" href={resolve('/')}>Найти авторов</a>
		</section>
	{:else if !list.done && list.items.length}
		<div class="pagination">
			<button
				class="button button-outline"
				type="button"
				aria-disabled={list.busy}
				onclick={() => void loadMore()}>{list.busy ? 'Загружаем подписки…' : 'Показать ещё'}</button
			>
		</div>
	{/if}
</main>

{#if action}
	<SubscriptionDialog
		subscription={action.subscription}
		mode={action.mode}
		loadAuthor={authors.loadAuthor}
		onClose={() => void closeAction()}
		onSuccess={saved}
	/>
{/if}

<style>
	.subscriptions {
		width: min(720px, calc(100% - 48px));
		padding-top: 30px;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.result {
		margin: 0 0 12px;
		color: var(--blue-hover);
		font-size: 14px;
		font-weight: 700;
	}
	.reader-empty {
		display: grid;
		justify-items: center;
		gap: 16px;
		padding-block: 44px;
		text-align: center;
	}
	.reader-empty h2 {
		margin: 0;
		font-size: 22px;
		font-weight: 800;
	}
	.empty-icon {
		display: grid;
		place-items: center;
		width: 52px;
		height: 52px;
		border-radius: 12px;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.pagination {
		display: grid;
		justify-items: center;
		margin-top: 16px;
	}
	.pagination button[aria-disabled='true'] {
		cursor: wait;
	}
	.skeleton {
		display: grid;
		gap: 12px;
	}
	.skeleton span {
		display: block;
		border-radius: 8px;
		background: var(--surface);
	}
	.skeleton-heading,
	.skeleton-actions {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.skeleton-avatar {
		width: 40px;
		height: 40px;
	}
	.skeleton-name,
	.skeleton-tier {
		width: 132px;
		height: 16px;
	}
	.skeleton-nickname {
		width: 80px;
		height: 10px;
		margin-top: 5px;
	}
	.skeleton-badge {
		width: 152px;
		height: 26px;
		margin-inline-start: auto;
	}
	.skeleton-period {
		width: min(100%, 316px);
		height: 16px;
	}
	.skeleton-actions {
		padding-top: 10px;
		border-top: 1px solid var(--line);
	}
	.skeleton-actions span {
		width: 132px;
		height: 44px;
	}
	@media (max-width: 540px) {
		.subscriptions {
			width: calc(100% - 32px);
			padding-top: 18px;
		}
		.skeleton-heading {
			flex-wrap: wrap;
		}
		.skeleton-badge {
			flex-basis: 100%;
			max-width: 152px;
			margin-inline-start: 0;
		}
		.skeleton-actions {
			display: grid;
			gap: 8px;
		}
		.skeleton-actions span,
		.pagination button,
		.reader-empty a {
			width: 100%;
		}
	}
</style>

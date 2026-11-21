<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { api, type Subscription } from '#lib/api/client.js';
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import PaymentsUnavailable from '#lib/reader/PaymentsUnavailable.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderNav from '#lib/reader/ReaderNav.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import SubscriptionCard from '#lib/reader/SubscriptionCard.svelte';
	import TestStore from '#lib/reader/TestStore.svelte';
	import { PagedList } from '#lib/reader/paged-list.svelte.js';
	import { handleUnauthorized, maxOffset } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import SubscriptionDialog from './SubscriptionDialog.svelte';

	const session = getSession();
	const ownerId = session.user?.id;
	let action = $state.raw<{ subscription: Subscription; mode: 'tier' | 'cancel' }>();
	let message = $state('');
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
		return () => list.dispose();
	});

	function saved(text: string) {
		action = undefined;
		message = text;
		void list.reload();
	}
</script>

<svelte:head><title>Мои подписки — etheyl</title></svelte:head>
<SiteHeader />

<main id="main" class="shell simple-page reader-page reader-narrow">
	<ReaderNav current="subscriptions" />
	<h1>Мои подписки</h1>
	<TestStore />
	{#if session.readerPaymentsEnabled === false}<PaymentsUnavailable />{/if}
	<p class="feedback" role="status">{message}</p>

	<div class="reader-list" aria-busy={list.busy}>
		{#each list.items as subscription (subscription.id)}
			<SubscriptionCard
				{subscription}
				paymentsEnabled={session.readerPaymentsEnabled === true}
				onChange={() => {
					message = '';
					action = { subscription, mode: 'tier' };
				}}
				onCancel={() => {
					message = '';
					action = { subscription, mode: 'cancel' };
				}}
			/>
		{/each}
		{#if list.busy}
			<ReaderSkeleton rows={list.items.length ? 1 : 3} label="Загружаем подписки…" />
		{/if}
	</div>
	{#if list.issue}
		<ReaderIssue issue={list.issue} retry={() => void list.load()} />
	{:else if list.done && !list.items.length}
		<div class="reader-panel reader-empty">
			<p>У вас пока нет подписок</p>
			<a class="button button-primary" href={resolve('/authors')}>Найти авторов</a>
		</div>
	{:else if !list.done && list.items.length}
		<button
			class="button button-outline reader-pagination"
			type="button"
			disabled={list.busy}
			onclick={() => void list.load()}>Показать ещё</button
		>
	{/if}
</main>

{#if action}
	<SubscriptionDialog {...action} onClose={() => (action = undefined)} onSuccess={saved} />
{/if}

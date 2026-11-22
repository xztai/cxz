<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount, tick, untrack } from 'svelte';
	import { api, type PaymentHistory } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderNav from '#lib/reader/ReaderNav.svelte';
	import { PagedList } from '#lib/reader/paged-list.svelte.js';
	import { handleUnauthorized, maxOffset } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { addedPayments } from './history.js';
	import PaymentHistoryTable from './PaymentHistoryTable.svelte';

	const session = getSession();
	const ownerId = untrack(() => session.user?.id);
	const authors = session.readerFeed;
	let announcement = $state('');
	let main: HTMLElement | undefined;
	const list = new PagedList<PaymentHistory, number>(
		0,
		async (offset, signal) => {
			const { payments, hasMore } = await api.payments(offset, signal);
			if (!signal.aborted && session.user?.id === ownerId) {
				for (const { id, nickname, displayName, tierName } of payments) {
					session.readerPaymentHistory.set(id, { nickname, displayName, tierName });
				}
			}
			// Advance by server records consumed, including any repeated IDs.
			const next = offset + payments.length;
			return {
				items: payments,
				next: hasMore && payments.length && next <= maxOffset ? next : null
			};
		},
		(error) => handleUnauthorized(error, session, ownerId)
	);

	onMount(() => {
		void list.load();
		return () => {
			list.dispose();
			authors.stopAuthorLoads();
		};
	});

	function trackMain(element: HTMLElement) {
		main = element;
		return () => (main = undefined);
	}

	function focusPayment(id: string) {
		main?.querySelector<HTMLAnchorElement>(`[data-payment-id="${CSS.escape(id)}"]`)?.focus();
	}

	async function loadMore() {
		if (list.busy) return;
		const previousCount = list.items.length;
		announcement = '';
		await list.load();
		const first = list.items[previousCount];
		if (first) announcement = addedPayments(list.items.length - previousCount);
		await tick();
		if (first) {
			focusPayment(first.id);
		} else if (list.issue) {
			const feedback = main?.querySelector<HTMLElement>('.pagination-issue');
			(feedback?.querySelector<HTMLButtonElement>('button:enabled') ?? feedback)?.focus();
		} else if (list.done && previousCount) {
			focusPayment(list.items[previousCount - 1].id);
		}
	}
</script>

<svelte:head><title>Платежи — etheyl</title></svelte:head>

<main id="main" class="shell simple-page reader-page payments" {@attach trackMain}>
	<ReaderNav current="payments" title="Платежи" />

	{#if list.busy && !list.items.length}
		<p class="sr-only" role="status">Загружаем платежи…</p>
	{/if}
	<div aria-busy={list.busy}>
		{#if list.items.length || list.busy}
			<PaymentHistoryTable items={list.items} loading={!list.items.length} {authors} />
		{/if}
	</div>

	{#if list.issue}
		<div class="pagination-issue" tabindex="-1">
			<ReaderIssue issue={list.issue} retry={() => void loadMore()} />
		</div>
	{:else if list.done && !list.items.length}
		<section class="reader-panel reader-empty" aria-labelledby="payments-empty">
			<span class="empty-icon"><Icon name="wallet" size={24} /></span>
			<h2 id="payments-empty">Платежей пока нет</h2>
			<p>Здесь появятся оплаты подписок</p>
			<div class="empty-actions">
				<a class="button button-primary" href={resolve('/')}>Найти авторов</a>
				<a class="reader-link" href={resolve('/(reader)/subscriptions')}>Мои подписки</a>
			</div>
		</section>
	{:else if !list.done && list.items.length}
		<div class="pagination">
			<button
				class="button button-outline"
				type="button"
				aria-disabled={list.busy}
				onclick={() => void loadMore()}>{list.busy ? 'Загружаем платежи…' : 'Показать ещё'}</button
			>
		</div>
	{/if}
	<p class="sr-only" aria-live="polite" aria-atomic="true">{announcement}</p>
</main>

<style>
	.payments {
		width: min(720px, calc(100% - 48px));
		padding-top: 30px;
	}

	.reader-empty {
		display: grid;
		justify-items: center;
		gap: 12px;
		padding-block: 44px;
		text-align: center;
	}

	.reader-empty h2 {
		margin: 0;
		font-size: 22px;
		font-weight: 800;
	}

	.reader-empty p {
		margin: 0;
		color: var(--muted);
		font-size: 14px;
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

	.empty-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 4px 16px;
		margin-top: 4px;
	}

	.empty-actions .reader-link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-size: 14px;
	}

	.pagination {
		display: grid;
		justify-items: center;
		margin-top: 16px;
	}

	.pagination button[aria-disabled='true'] {
		cursor: wait;
	}

	@media (max-width: 540px) {
		.payments {
			width: calc(100% - 32px);
			padding-top: 18px;
		}
	}
</style>

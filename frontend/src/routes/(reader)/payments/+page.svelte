<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { api, type PaymentHistory } from '#lib/api/client.js';
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderNav from '#lib/reader/ReaderNav.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import PaymentBadge from '#lib/reader/PaymentBadge.svelte';
	import TestStore from '#lib/reader/TestStore.svelte';
	import { formatDate, formatMoney, paymentType } from '#lib/reader/format.js';
	import { PagedList } from '#lib/reader/paged-list.svelte.js';
	import { handleUnauthorized, maxOffset } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';

	const session = getSession();
	const ownerId = session.user?.id;
	const list = new PagedList<PaymentHistory, number>(
		0,
		async (offset, signal) => {
			const { payments, hasMore } = await api.payments(offset, signal);
			if (!signal.aborted && session.user?.id === ownerId) {
				for (const { id, nickname, displayName, tierName } of payments) {
					session.readerPaymentHistory.set(id, { nickname, displayName, tierName });
				}
			}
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
		return () => list.dispose();
	});
</script>

<svelte:head><title>История платежей — etheyl</title></svelte:head>
<SiteHeader />

<main id="main" class="shell simple-page reader-page">
	<ReaderNav current="payments" />
	<h1>История платежей</h1>
	<TestStore test={list.items[0]?.test} />

	<div aria-busy={list.busy}>
		{#if list.items.length}
			<!-- svelte-ignore a11y_no_redundant_roles (Preserve mobile table semantics in Safari.) -->
			<table role="table" aria-label="История платежей">
				<thead>
					<tr>
						<th role="columnheader" scope="col">Дата</th>
						<th role="columnheader" scope="col">Автор</th>
						<th role="columnheader" scope="col">Уровень</th>
						<th role="columnheader" scope="col">Сумма</th>
						<th role="columnheader" scope="col">Тип</th>
						<th role="columnheader" scope="col">Статус</th>
					</tr>
				</thead>
				<!-- svelte-ignore a11y_no_redundant_roles (Preserve mobile table semantics in Safari.) -->
				<tbody role="rowgroup">
					{#each list.items as payment (payment.id)}
						<!-- svelte-ignore a11y_no_redundant_roles (Preserve mobile table semantics in Safari.) -->
						<tr role="row">
							<td role="cell">
								<span class="mobile-label" aria-hidden="true">Дата</span>
								<a
									class="reader-link payment-link"
									href={resolve('/(reader)/payments/[id]', { id: payment.id })}
								>
									<span class="sr-only">Открыть платёж от </span>
									<time datetime={payment.createdAt}>{formatDate(payment.createdAt, true)}</time>
								</a>
							</td>
							<td role="cell">
								<span class="mobile-label" aria-hidden="true">Автор</span>
								<a
									class="reader-link author"
									href={resolve('/authors/[nickname]', { nickname: payment.nickname })}
									>{payment.displayName}</a
								>
							</td>
							<td role="cell"
								><span class="mobile-label" aria-hidden="true">Уровень</span>{payment.tierName}</td
							>
							<td role="cell"
								><span class="mobile-label" aria-hidden="true">Сумма</span><strong
									class="reader-amount">{formatMoney(payment.amountKopecks)}</strong
								></td
							>
							<td role="cell"
								><span class="mobile-label" aria-hidden="true">Тип</span>{paymentType(
									payment.renewal
								)}</td
							>
							<td role="cell"
								><span class="mobile-label" aria-hidden="true">Статус</span><PaymentBadge
									status={payment.status}
								/></td
							>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
		{#if list.busy}
			<ReaderSkeleton rows={list.items.length ? 1 : 3} label="Загружаем платежи…" />
		{/if}
	</div>
	{#if list.issue}
		<ReaderIssue issue={list.issue} retry={() => void list.load()} />
	{:else if list.done && !list.items.length}
		<p class="reader-panel reader-empty">Платежей пока нет</p>
	{:else if !list.done && list.items.length}
		<button
			class="button button-outline reader-pagination"
			type="button"
			disabled={list.busy}
			onclick={() => void list.load()}>Показать ещё</button
		>
	{/if}
</main>

<style>
	table {
		width: 100%;
		font-size: 14px;
		text-align: left;
		border-collapse: separate;
		border-spacing: 0;
	}
	th,
	td {
		padding: 12px;
		border-bottom: 1px solid var(--line);
	}
	th {
		color: var(--muted);
		font-size: 13px;
		font-weight: 700;
	}
	tbody tr {
		position: relative;
	}
	tbody tr:hover,
	tbody tr:focus-within {
		background: var(--surface);
	}
	.author {
		position: relative;
		z-index: 1;
	}
	.payment-link::after {
		content: '';
		position: absolute;
		inset: 0;
	}
	.payment-link:focus-visible::after {
		outline: 3px solid var(--blue);
		outline-offset: -3px;
	}
	.mobile-label {
		display: none;
	}
	@media (max-width: 760px) {
		table,
		tbody,
		tr {
			display: block;
		}
		thead {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		tbody {
			display: grid;
			gap: 12px;
		}
		tbody tr {
			border: 1px solid var(--line);
			border-radius: 12px;
			padding: 12px;
		}
		td {
			display: grid;
			grid-template-columns: 5rem minmax(0, 1fr);
			align-items: baseline;
			gap: 8px;
			padding: 4px;
			border: 0;
			overflow-wrap: anywhere;
		}
		td > a {
			justify-self: start;
		}
		.mobile-label {
			display: block;
			color: var(--muted);
		}
		.payment-link::after {
			border-radius: 12px;
		}
	}
</style>

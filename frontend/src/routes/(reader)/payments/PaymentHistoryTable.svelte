<script lang="ts">
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import type { PaymentHistory } from '#lib/api/client.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import type { FeedCache } from '#lib/reader/feed-cache.js';
	import { formatSubscriptionPrice, paymentType, statusLabel } from '#lib/reader/format.js';
	import PaymentBadge from '#lib/reader/PaymentBadge.svelte';
	import { groupPayments, paymentAuthor, paymentDate, paymentStatusDetail } from './history.js';

	let {
		items,
		loading,
		authors
	}: {
		items: PaymentHistory[];
		loading: boolean;
		authors: FeedCache;
	} = $props();

	const currentYear = new Date().getFullYear();
	const groups = $derived(groupPayments(items));
	const skeletonRows = [1, 2, 3, 4, 5];
	const authorTargets = new SvelteMap<Element, { nickname: string; visible: boolean }>();
	let observer: IntersectionObserver | undefined;

	function loadAuthor(nickname: string) {
		authors.loadAuthor(nickname, () => {
			for (const target of authorTargets.values()) {
				if (target.nickname === nickname && target.visible) return true;
			}
			return false;
		});
	}

	function observeAuthor(element: HTMLElement, nickname: string | null) {
		if (!nickname) return;
		const target = { nickname, visible: typeof IntersectionObserver === 'undefined' };
		authorTargets.set(element, target);
		if (target.visible) {
			untrack(() => loadAuthor(nickname));
		} else {
			observer ??= new IntersectionObserver((entries) => {
				const entering = new SvelteSet<string>();
				for (const { target: element, isIntersecting } of entries) {
					const target = authorTargets.get(element);
					if (!target) continue;
					target.visible = isIntersecting;
					if (isIntersecting) entering.add(target.nickname);
				}
				for (const author of entering) loadAuthor(author);
			});
			observer.observe(element);
		}
		return () => {
			observer?.unobserve(element);
			authorTargets.delete(element);
			if (!authorTargets.size) {
				observer?.disconnect();
				observer = undefined;
			}
		};
	}
</script>

<!-- Explicit table roles preserve the relationships when CSS switches rows to grid. -->
<!-- svelte-ignore a11y_no_redundant_roles -->
<table role="table" aria-hidden={loading || undefined}>
	<caption class="visually-hidden sr-only">История платежей</caption>
	<thead>
		<tr>
			<th scope="col">Платёж</th>
			<th scope="col">Автор и уровень</th>
			<th scope="col" class="amount">Сумма</th>
			<th scope="col">Статус</th>
		</tr>
	</thead>
	{#if loading}
		<tbody>
			{#each skeletonRows as row (row)}
				<tr class="skeleton">
					<td class="date">
						<span class="placeholder day-placeholder"></span>
						<span class="placeholder time-placeholder"></span>
						<span class="placeholder type-placeholder"></span>
					</td>
					<td class="author">
						<div class="author-content">
							<span class="placeholder avatar-placeholder"></span>
							<div>
								<span class="placeholder name-placeholder"></span>
								<span class="placeholder tier-placeholder"></span>
							</div>
						</div>
					</td>
					<td class="amount"><span class="placeholder amount-placeholder"></span></td>
					<td class="status"><span class="placeholder status-placeholder"></span></td>
				</tr>
			{/each}
		</tbody>
	{:else}
		{#each groups as group (group.id)}
			<!-- svelte-ignore a11y_no_redundant_roles -->
			<tbody role="rowgroup">
				<!-- svelte-ignore a11y_no_redundant_roles -->
				<tr role="row" class="month">
					<th role="rowheader" scope="rowgroup" colspan="4">{group.label}</th>
				</tr>
				{#each group.payments as payment (payment.id)}
					{@const date = paymentDate(payment.createdAt, currentYear)}
					{@const amount = formatSubscriptionPrice(payment.amountKopecks)}
					{@const nickname = paymentAuthor(payment)}
					{@const detail = paymentStatusDetail(payment)}
					{#snippet author()}
						<Avatar
							image={nickname ? authors.avatar(nickname) : null}
							name={payment.displayName}
							nickname={nickname ?? undefined}
							size={32}
							--avatar-radius="8px"
							--avatar-font-size="12px"
						/>
						<span>
							<span class="author-name">{payment.displayName}</span>
							<span class="secondary">{payment.tierName}</span>
						</span>
					{/snippet}
					<!-- svelte-ignore a11y_no_redundant_roles -->
					<tr role="row" class="payment">
						<td role="cell" class="date">
							<a
								class="payment-link"
								data-payment-id={payment.id}
								href={resolve('/(reader)/payments/[id]', { id: payment.id })}
								aria-label={`Платёж от ${date.day}, ${amount}, ${statusLabel(payment.status).toLocaleLowerCase('ru-RU')}, ${payment.displayName}`}
							>
								<time datetime={payment.createdAt} title={date.full}>
									<span class="payment-day">{date.day}</span>
									<span class="secondary">{date.time}</span>
								</time>
							</a>
							<span class="secondary">{paymentType(payment.renewal)}</span>
						</td>
						<td role="cell" class="author" {@attach (element) => observeAuthor(element, nickname)}>
							{#if nickname}
								<a
									class="author-content author-link"
									href={resolve('/authors/[nickname]', { nickname })}
									aria-label={payment.displayName}
								>
									{@render author()}
								</a>
							{:else}
								<div class="author-content">{@render author()}</div>
							{/if}
						</td>
						<td role="cell" class="amount"><strong>{amount}</strong></td>
						<td role="cell" class="status">
							<PaymentBadge status={payment.status} />
							{#if detail}<span class="secondary status-detail">{detail}</span>{/if}
							<span class="chevron"><Icon name="chevron" size={16} /></span>
						</td>
					</tr>
				{/each}
			</tbody>
		{/each}
	{/if}
</table>

<style>
	table {
		inline-size: 100%;
		table-layout: fixed;
		border-collapse: separate;
		border-spacing: 0;
		text-align: start;
		font-size: 14px;
		line-height: 1.4;
	}

	th,
	td {
		padding: 12px;
		vertical-align: middle;
	}

	th {
		text-align: start;
	}

	thead th {
		border-bottom: 1px solid var(--line);
		color: var(--muted);
		font-size: 13px;
		font-weight: 700;
	}

	thead th:nth-child(1) {
		inline-size: 23%;
	}
	thead th:nth-child(2) {
		inline-size: 27%;
	}
	thead th:nth-child(3) {
		inline-size: 18%;
	}

	.month th {
		padding-block: 9px;
		background: var(--surface);
		color: var(--muted);
		font-size: 13px;
		font-weight: 800;
	}

	.payment {
		position: relative;
	}

	.payment:focus-within {
		background: var(--surface);
		outline: 3px solid var(--blue);
		outline-offset: -3px;
	}

	.payment td,
	.skeleton td {
		border-bottom: 1px solid var(--line);
	}

	.payment-link {
		font-weight: 800;
		text-decoration: none;
		scroll-margin-block-start: var(--header-height);
	}

	.payment-link::after {
		position: absolute;
		z-index: 1;
		inset: 0;
		content: '';
	}

	.payment-link:focus-visible {
		outline: none;
	}

	time {
		position: relative;
		z-index: 1;
		display: inline-block;
	}

	.secondary {
		display: block;
		color: var(--muted);
		font-size: 13px;
		font-weight: 500;
		overflow-wrap: anywhere;
	}

	.date > .secondary {
		margin-top: 3px;
	}

	.author-content {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		max-inline-size: 100%;
		overflow-wrap: anywhere;
	}

	.author-name {
		display: block;
		font-weight: 750;
	}

	.author-link {
		position: relative;
		z-index: 2;
		min-inline-size: 44px;
		min-block-size: 44px;
		text-decoration: none;
	}

	.author-link:focus-visible {
		border-radius: 8px;
		outline-offset: 2px;
	}

	.amount {
		padding-inline-start: 4px;
		text-align: end;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.status {
		padding-inline-end: 34px;
	}

	.status-detail {
		margin-top: 4px;
	}

	.chevron {
		position: absolute;
		inset-block-start: 50%;
		inset-inline-end: 12px;
		color: var(--muted);
		transform: translateY(-50%) rotate(-90deg);
	}

	@media (hover: hover) {
		.payment:hover {
			background: var(--surface);
		}

		.payment:hover .chevron {
			color: var(--blue-hover);
		}

		.payment-link:hover .payment-day,
		.author-link:hover .author-name {
			text-decoration: underline;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.payment {
			transition: background-color 0.16s ease;
		}
	}

	.placeholder {
		display: block;
		block-size: 12px;
		max-inline-size: 100%;
		border-radius: 5px;
		background: #eceff5;
	}

	.day-placeholder {
		inline-size: 88px;
		block-size: 16px;
	}
	.time-placeholder {
		inline-size: 36px;
		margin-block: 5px 7px;
	}
	.type-placeholder {
		inline-size: 96px;
	}
	.avatar-placeholder {
		flex: none;
		inline-size: 32px;
		block-size: 32px;
		border-radius: 8px;
	}
	.name-placeholder {
		inline-size: 96px;
		margin-bottom: 6px;
	}
	.tier-placeholder {
		inline-size: 62px;
	}
	.amount-placeholder {
		inline-size: 54px;
		margin-inline-start: auto;
	}
	.status-placeholder {
		inline-size: 100px;
		block-size: 25px;
		border-radius: 8px;
	}

	@media (max-width: 640px) {
		table {
			display: block;
		}

		thead {
			position: absolute;
			inline-size: 1px;
			block-size: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}

		tbody {
			display: grid;
			gap: 8px;
		}

		tbody + tbody {
			margin-top: 16px;
		}

		.month {
			display: block;
		}

		.month th {
			display: block;
			padding: 4px 0;
			background: transparent;
		}

		.payment,
		.skeleton {
			display: grid;
			grid-template-areas:
				'date amount'
				'author author'
				'status status';
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 8px 12px;
			align-items: start;
			padding: 12px;
			border: 1px solid var(--line);
			border-radius: 12px;
		}

		.payment td,
		.skeleton td {
			display: block;
			padding: 0;
			border: 0;
		}

		.date {
			grid-area: date;
		}
		.author {
			grid-area: author;
		}
		.amount {
			grid-area: amount;
		}
		td.amount {
			padding-inline-end: 20px;
		}
		.status {
			grid-area: status;
		}
		.chevron {
			inset-block-start: 14px;
			transform: rotate(-90deg);
		}

		.payment-link::after {
			border-radius: 12px;
		}
	}
</style>

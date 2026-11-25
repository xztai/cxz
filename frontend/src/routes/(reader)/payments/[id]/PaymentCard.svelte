<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Payment } from '#lib/api/client.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import { confirmationLink } from '#lib/reader/billing.js';
	import type { FeedCache } from '#lib/reader/feed-cache.js';
	import { formatSubscriptionPrice, paymentType } from '#lib/reader/format.js';
	import PaymentBadge from '#lib/reader/PaymentBadge.svelte';
	import { isChecking } from '#lib/reader/payment-poll.js';
	import { subscribeHref } from '#lib/reader/requests.js';
	import { paymentAuthor, paymentDate } from '../history.js';
	import {
		paymentDescription,
		paymentHeading,
		paymentPeriod,
		retryTierId,
		type CheckPhase,
		type PaymentMetadata
	} from './detail.js';

	let {
		payment,
		metadata,
		authors,
		phase,
		now,
		justPaid,
		waiting,
		retry
	}: {
		payment: Payment;
		metadata: PaymentMetadata | undefined;
		authors: FeedCache;
		phase: CheckPhase;
		now: Date;
		justPaid: boolean;
		waiting: boolean;
		retry: () => void;
	} = $props();

	const nickname = $derived(metadata?.displayName ? paymentAuthor(metadata) : '');
	const authorHref = $derived(nickname ? resolve('/authors/[nickname]', { nickname }) : null);
	const payHref = $derived(
		payment.status === 'pending' ? confirmationLink(payment.confirmationUrl) : null
	);
	const checkAgain = $derived(isChecking(payment.status) && phase === 'stopped');
	const retryHref = $derived(
		payment.status === 'canceled' && nickname
			? subscribeHref(nickname, retryTierId(metadata?.tierName ?? '', authors.tierNames(nickname)))
			: null
	);
	const showFeed = $derived(payment.status === 'succeeded' || !!payHref);
	const mainAuthorAction = $derived(!payHref && !retryHref && !checkAgain);
	const created = $derived(
		payment.createdAt ? paymentDate(payment.createdAt, now.getFullYear()) : null
	);
	const period = $derived(paymentPeriod(payment, now));

	function observeAvatar(element: HTMLElement, author: string) {
		let visible = true;
		if (typeof IntersectionObserver === 'undefined') {
			authors.loadAuthor(author, () => visible);
			return () => (visible = false);
		}

		visible = false;
		const observer = new IntersectionObserver(([entry]) => {
			visible = entry.isIntersecting;
			if (visible) authors.loadAuthor(author, () => visible);
		});
		observer.observe(element);
		return () => {
			visible = false;
			observer.disconnect();
		};
	}
</script>

<section class={['reader-panel payment', { confirmed: justPaid }]} aria-labelledby="payment-status">
	<div class="status" role="status" aria-live="polite" aria-atomic="true">
		<div class="status-icon"><PaymentBadge status={payment.status} iconOnly /></div>
		<h2 id="payment-status">{paymentHeading(payment.status)}</h2>
		<p class="reader-amount amount">{formatSubscriptionPrice(payment.amountKopecks)}</p>
		<p class="description">{paymentDescription(payment, phase, period)}</p>
	</div>

	<dl>
		{#if metadata?.displayName}
			<div>
				<dt>Автор</dt>
				<dd>
					{#if authorHref}
						<a
							class="author reader-link"
							href={authorHref}
							{@attach (element) => observeAvatar(element, nickname)}
						>
							<Avatar
								image={authors.avatar(nickname)}
								name={metadata.displayName}
								{nickname}
								size={32}
							/>
							<span>{metadata.displayName}</span>
						</a>
					{:else}
						{metadata.displayName}
					{/if}
				</dd>
			</div>
		{/if}
		{#if metadata?.tierName}
			<div>
				<dt>Уровень</dt>
				<dd>{metadata.tierName}</dd>
			</div>
		{/if}
		{#if period && payment.periodStart && payment.periodEnd}
			<div>
				<dt>Период доступа</dt>
				<dd>
					<time datetime={payment.periodStart}>{period.start}</time
					>{period.separator}{#if period.end}<time datetime={payment.periodEnd}>{period.end}</time
						>{period.suffix}{/if}
					<span class="relative">{period.relative}</span>
				</dd>
			</div>
		{/if}
		<div>
			<dt>Тип</dt>
			<dd>{paymentType(payment.renewal)}</dd>
		</div>
		{#if created}
			<div>
				<dt>Создан</dt>
				<dd>
					<time datetime={payment.createdAt} title={created.full}
						>{created.day}, {created.time}</time
					>
				</dd>
			</div>
		{/if}
	</dl>

	<div class="reader-actions actions">
		{#if payHref}
			<a class="button button-primary" href={payHref} rel="external noreferrer">Продолжить оплату</a
			>
		{/if}
		{#if retryHref}
			<a class="button button-primary" href={retryHref}>Повторить оплату</a>
		{/if}
		{#if checkAgain}
			<button
				type="button"
				class={['button', payHref ? 'button-outline' : 'button-primary']}
				disabled={waiting}
				onclick={retry}>Проверить ещё раз</button
			>
		{/if}
		{#if authorHref}
			<a
				class={['button', mainAuthorAction ? 'button-primary' : 'button-outline']}
				href={authorHref}>Перейти к автору</a
			>
		{/if}
		{#if showFeed}
			<a
				class={['button', !authorHref && !payHref ? 'button-primary' : 'button-outline']}
				href={resolve('/(reader)/feed')}>Открыть ленту</a
			>
		{/if}
		<a class="reader-link history" href={resolve('/(reader)/payments')}>К платежам</a>
	</div>
</section>

<style>
	.payment {
		padding: clamp(16px, 3vw, 24px);
	}

	.payment.confirmed {
		animation: confirmed 220ms ease-out;
	}

	@keyframes confirmed {
		from {
			background-color: var(--surface);
			border-color: var(--outline-line);
		}
	}

	.status {
		display: grid;
		grid-template-columns: 48px minmax(0, 1fr) auto;
		grid-template-areas:
			'icon title amount'
			'icon description amount';
		align-items: start;
		gap: 4px 14px;
	}

	.status-icon {
		grid-area: icon;
	}

	h2 {
		grid-area: title;
		margin: 0;
		font-size: 24px;
		font-weight: 800;
		line-height: 1.25;
		text-wrap: balance;
	}

	.amount {
		grid-area: amount;
		margin: 0;
		font-size: 30px;
		font-weight: 800;
		letter-spacing: -0.025em;
		line-height: 1.1;
	}

	.description {
		grid-area: description;
		margin: 0;
		color: var(--muted);
		font-size: 14px;
		line-height: 1.6;
		text-wrap: pretty;
	}

	dl {
		margin: 20px 0 0;
		border-top: 1px solid var(--line);
		padding-block: 8px;
		font-size: 14px;
	}

	dl > div {
		display: grid;
		grid-template-columns: 144px minmax(0, 1fr);
		align-items: baseline;
		gap: 4px 12px;
		padding-block: 8px;
	}

	dt,
	.relative {
		color: var(--muted);
	}

	dd {
		margin: 0;
		font-weight: 700;
	}

	.relative {
		display: block;
		margin-top: 2px;
		font-size: 13px;
		font-weight: 400;
	}

	.author {
		--avatar-radius: 8px;
		--avatar-font-size: 13px;

		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		text-decoration: none;
	}

	.author > span {
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	dl > div:has(.author) {
		align-items: center;
		padding-block: 0;
	}

	.actions {
		border-top: 1px solid var(--line);
		padding-top: 16px;
	}

	.history {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding-inline: 12px;
		color: var(--muted);
		font-size: 14px;
	}

	.history:hover {
		color: var(--blue-hover);
	}

	@media (max-width: 540px) {
		.status {
			grid-template-columns: 48px minmax(0, 1fr);
			grid-template-areas:
				'icon title'
				'icon amount'
				'. description';
			gap: 6px 10px;
		}

		h2 {
			font-size: 20px;
		}

		.amount {
			font-size: 28px;
			white-space: normal;
		}

		dl > div {
			grid-template-columns: minmax(0, 1fr);
		}

		dl > div:has(.author) {
			gap: 0;
			padding-top: 8px;
		}

		.actions {
			display: grid;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.payment.confirmed {
			animation: none;
		}
	}
</style>

<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { api, ApiError, type Payment, type PaymentHistory } from '#lib/api/client.js';
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import ReaderNav from '#lib/reader/ReaderNav.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import TestStore from '#lib/reader/TestStore.svelte';
	import PaymentsUnavailable from '#lib/reader/PaymentsUnavailable.svelte';
	import { getSession } from '#lib/session.svelte.js';
	import { confirmationLink, failureLabel, selectableTier } from '#lib/reader/billing.js';
	import { formatDate, formatMoney, paymentType, statusLabel } from '#lib/reader/format.js';
	import { isChecking, pollPayment } from '#lib/reader/payment-poll.js';
	import {
		handleUnauthorized,
		requestIssue,
		subscribeHref,
		type RequestIssue
	} from '#lib/reader/requests.js';

	let { id }: { id: string } = $props();
	type Metadata = Pick<PaymentHistory, 'nickname' | 'displayName' | 'tierName'>;

	const session = getSession();
	const ownerId = session.user?.id;
	const supplemental = new AbortController();
	let payment = $state.raw<Payment>();
	let metadata = $state.raw<Metadata>();
	let retryTierId = $state<string>();
	let issue = $state.raw<RequestIssue | null>(null);
	let waiting = $state(false);
	let metadataIssue = $state.raw<RequestIssue | null>(null);
	let phase = $state<'checking' | 'slow' | 'stopped'>('checking');
	let checking = $derived(payment && isChecking(payment.status));
	let payLink = $derived(
		payment?.status === 'pending' ? confirmationLink(payment.confirmationUrl) : null
	);
	const statusDescription: Record<Payment['status'], string> = {
		queued: 'Готовим ссылку на оплату.',
		pending: 'Ждём подтверждения от платёжного сервиса.',
		succeeded: 'Оплаченный доступ открыт.',
		canceled: 'Этот платёж завершён без оплаты.',
		review: 'Результат уточняется. Пока не создавайте новый платёж.'
	};
	const statusIcons = {
		queued: 'wallet',
		pending: 'wallet',
		succeeded: 'check',
		canceled: 'close',
		review: 'warning'
	} as const;

	async function findMetadata(signal: AbortSignal) {
		// Payment lacks author and tier fields. Prefer the history page's session
		// cache, then read at most five pages for a direct link or provider return.
		const cached = session.readerPaymentHistory.get(id);
		if (cached) return cached;
		let offset = 0;
		for (let index = 0; index < 5; index++) {
			const { payments, hasMore } = await api.payments(offset, signal);
			const found = payments.find((item) => item.id === id);
			if (found) return found;
			if (!hasMore || !payments.length) break;
			offset += payments.length;
		}
	}

	let lookingUp = false;
	let hasLookedUp = false;
	let hasResolvedRetry = false;

	async function loadMetadata() {
		if (lookingUp) return;
		lookingUp = true;
		metadataIssue = null;
		const signal = supplemental.signal;
		try {
			if (!hasLookedUp) {
				const result = await findMetadata(signal);
				if (signal.aborted || session.user?.id !== ownerId) return;
				metadata = result;
				hasLookedUp = true;
			}
			if (payment?.status === 'canceled' && metadata && !hasResolvedRetry) {
				if (session.readerPaymentsEnabled === undefined) {
					const result = await api.subscriptions(0, signal);
					if (signal.aborted || session.user?.id !== ownerId) return;
					session.readerPaymentsEnabled = result.paymentsEnabled;
				}
				if (session.readerPaymentsEnabled) {
					const { tiers } = await api.author(metadata.nickname, signal);
					if (signal.aborted || session.user?.id !== ownerId) return;
					// PaymentHistory exposes only the tier name. Offer the retry only
					// when exactly one current public tier matches that name.
					const matches = tiers.filter((tier) => tier.name === metadata?.tierName);
					if (matches.length === 1) retryTierId = selectableTier(matches[0])?.id;
				}
				hasResolvedRetry = true;
			}
		} catch (error) {
			if (!signal.aborted && !handleUnauthorized(error, session, ownerId)) {
				if (!(error instanceof ApiError && error.status === 404)) {
					metadataIssue = requestIssue(
						error,
						'Не удалось загрузить сведения об авторе или повторной оплате.'
					);
				}
			}
		} finally {
			lookingUp = false;
		}
	}

	const poll = pollPayment({
		fetchPayment: async (signal) => (await api.payment(id, signal)).payment,
		onPayment: (current) => {
			if (session.user?.id !== ownerId) return;
			const previous = payment?.status;
			payment = current;
			issue = null;
			if (current.status === 'succeeded' && previous !== 'succeeded') {
				session.resetReaderCache();
				void refreshAll();
			}
			if (
				(previous === undefined || (current.status === 'canceled' && previous !== 'canceled')) &&
				!metadataIssue
			)
				void loadMetadata();
		},
		onError: (error, failures, stopped) => {
			if (handleUnauthorized(error, session, ownerId)) return;
			if (
				!payment ||
				stopped ||
				failures >= 3 ||
				(error instanceof ApiError && error.status === 429)
			) {
				issue = requestIssue(
					error,
					error instanceof ApiError && error.status === 404
						? 'Платёж не найден.'
						: error instanceof ApiError && error.status === 429
							? undefined
							: payment && !stopped
								? 'Не удаётся обновить статус платежа. Продолжаем проверять.'
								: undefined
				);
			}
		},
		onPhase: (value) => (phase = value)
	});

	function visibility() {
		poll.setVisible(!document.hidden);
	}

	onMount(() => {
		visibility();
		return () => {
			poll.dispose();
			supplemental.abort();
		};
	});
</script>

<svelte:document onvisibilitychange={visibility} />
<svelte:head>
	<title>Статус платежа — etheyl</title>
	<meta name="referrer" content="no-referrer" />
</svelte:head>
<SiteHeader />

<main id="main" class="shell simple-page reader-page reader-narrow">
	<ReaderNav current="payments" />
	<h1>Статус платежа</h1>
	<TestStore test={payment?.test} />

	{#if !payment && !issue}
		<ReaderSkeleton rows={2} label="Загружаем статус платежа…" />
	{/if}
	{#if payment}
		<section class="reader-panel payment">
			<div class={['status', payment.status]} role="status" aria-live="polite" aria-atomic="true">
				<span class="symbol"><Icon name={statusIcons[payment.status]} size={26} /></span>
				<div>
					<h2>{checking ? 'Проверяем' : statusLabel(payment.status)}</h2>
					<p>{statusDescription[payment.status]}</p>
					{#if payment.status === 'canceled'}<p>{failureLabel(payment.failureCode)}</p>{/if}
					{#if checking && phase === 'slow'}<p>Проверяем дольше обычного</p>{/if}
					{#if checking && phase === 'stopped'}<p>Автоматическая проверка остановлена.</p>{/if}
				</div>
			</div>
			<dl>
				<div>
					<dt>Сумма</dt>
					<dd class="reader-amount">{formatMoney(payment.amountKopecks)}</dd>
				</div>
				{#if metadata}
					<div>
						<dt>Автор</dt>
						<dd>{metadata.displayName}</dd>
					</div>
					<div>
						<dt>Уровень</dt>
						<dd>{metadata.tierName}</dd>
					</div>
				{/if}
				<div>
					<dt>Период доступа</dt>
					<dd>
						{payment.periodStart || payment.periodEnd
							? `${formatDate(payment.periodStart)} – ${formatDate(payment.periodEnd)}`
							: '—'}
					</dd>
				</div>
				<div>
					<dt>Тип платежа</dt>
					<dd>{paymentType(payment.renewal)}</dd>
				</div>
				<div>
					<dt>Дата создания</dt>
					<dd>{formatDate(payment.createdAt, true)}</dd>
				</div>
			</dl>
		</section>
	{/if}
	{#if issue}
		<ReaderIssue {issue} bind:waiting retry={!payment ? () => poll.restart() : undefined} />
	{/if}
	{#if metadataIssue}
		<ReaderIssue issue={metadataIssue} retry={() => void loadMetadata()} />
	{/if}
	{#if payment?.status === 'pending' && payment.confirmationUrl && !payLink}
		<p class="feedback error-feedback" role="alert">Не удалось начать оплату.</p>
	{/if}
	{#if payment?.status === 'canceled' && metadata && session.readerPaymentsEnabled === false}
		<PaymentsUnavailable />
	{/if}

	<div class="reader-actions">
		{#if payLink}
			<a class="button button-primary" href={payLink} rel="external noreferrer">Продолжить оплату</a
			>
		{/if}
		{#if payment?.status === 'canceled' && metadata && retryTierId && session.readerPaymentsEnabled}
			<a class="button button-primary" href={subscribeHref(metadata.nickname, retryTierId)}
				>Повторить оплату</a
			>
		{/if}
		{#if checking && phase === 'stopped'}
			<button
				type="button"
				class="button button-outline"
				disabled={!!issue?.retryAt && waiting}
				onclick={() => poll.restart()}>Проверить ещё раз</button
			>
		{/if}
		{#if metadata}
			<a
				class="button button-outline"
				href={resolve('/authors/[nickname]', { nickname: metadata.nickname })}>Перейти к автору</a
			>
		{/if}
		{#if payment?.status === 'succeeded'}
			<a class="button button-primary" href={resolve('/(reader)/feed')}>Открыть ленту</a>
		{/if}
		<a class="button button-outline" href={resolve('/(reader)/payments')}>К платежам</a>
	</div>
</main>

<style>
	.payment {
		margin-bottom: 16px;
	}
	.status {
		display: flex;
		align-items: start;
		gap: 12px;
	}
	.symbol {
		display: grid;
		place-items: center;
		width: 46px;
		height: 46px;
		flex: none;
		border-radius: 12px;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.succeeded .symbol {
		background: #e8f5ee;
		color: #19573c;
	}
	.canceled .symbol {
		background: #fceef0;
		color: var(--error);
	}
	.review .symbol {
		background: #fff5da;
		color: #66451a;
	}
	h2 {
		margin-bottom: 4px;
		font-size: 24px;
		font-weight: 800;
	}
	p {
		margin-bottom: 4px;
	}
	dl {
		margin: 20px 0 0;
		font-size: 14px;
	}
	dl div {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr);
		gap: 8px;
		padding-block: 8px;
		border-top: 1px solid var(--line);
	}
	dt {
		color: var(--muted);
	}
	dd {
		font-weight: 700;
	}
	.reader-actions {
		margin-top: 16px;
	}
</style>

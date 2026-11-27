<script lang="ts">
	import { goto, refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount, untrack } from 'svelte';
	import { api, ApiError, type Payment } from '#lib/api/client.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderNav from '#lib/reader/ReaderNav.svelte';
	import { isChecking, pollPayment } from '#lib/reader/payment-poll.js';
	import { handleUnauthorized, requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import PaymentCard from './PaymentCard.svelte';
	import { paymentHeading, type CheckPhase } from './detail.js';

	let { id }: { id: string } = $props();
	const session = getSession();
	const ownerId = untrack(() => session.user?.id);
	let payment = $state.raw<Payment>();
	let issue = $state.raw<RequestIssue | null>(null);
	let waiting = $state(false);
	let phase = $state<CheckPhase>('checking');
	let now = $state(new Date());
	let justPaid = $state(false);
	let missing = $state(false);

	const poll = pollPayment({
		fetchPayment: async (signal) => (await api.payment(id, signal)).payment,
		onPayment(current) {
			if (session.user?.id !== ownerId) return;
			const previous = payment?.status;
			payment = current;
			issue = null;
			waiting = false;
			now = new Date();

			if (current.status === 'succeeded' && previous !== 'succeeded') {
				justPaid = previous !== undefined && isChecking(previous);
				session.resetReaderCache();
				void refreshAll();
			}
			if (!isChecking(current.status) && current.status !== previous)
				session.notifications.refresh();
		},
		onError(error, failures, permanent) {
			if (handleUnauthorized(error, session, ownerId)) return true;
			if (error instanceof ApiError && error.status === 404) {
				missing = true;
				payment = undefined;
				void goto(resolve('/404'), { replaceState: true });
				return true;
			}
			if (!payment || permanent || (error instanceof ApiError && error.status === 429)) {
				issue = requestIssue(error);
			} else if (failures >= 3) {
				issue = requestIssue(error, 'Не удаётся обновить статус платежа. Продолжаем проверять.');
			}
			return !payment;
		},
		onPhase(value) {
			phase = value;
			if (value === 'stopped' && !payment && !issue && !missing && session.user?.id === ownerId)
				issue = requestIssue(null);
		}
	});

	function visibility() {
		if (!document.hidden) now = new Date();
		poll.setVisible(!document.hidden);
	}

	function retry() {
		if (waiting) return;
		issue = null;
		poll.restart();
	}

	onMount(() => {
		visibility();
		const clock = setInterval(() => {
			if (!document.hidden) now = new Date();
		}, 60_000);
		return () => {
			clearInterval(clock);
			poll.dispose();
		};
	});
</script>

<svelte:document onvisibilitychange={visibility} />
<svelte:head>
	<title>{payment ? paymentHeading(payment.status) : 'Статус платежа'} — etheyl</title>
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<main id="main" class="shell simple-page reader-page reader-narrow">
	<ReaderNav current="payments" title="Статус платежа" />

	{#if payment}
		<PaymentCard {payment} {phase} {now} {justPaid} {waiting} {retry} />
	{:else if !issue && !missing}
		<div class="reader-panel skeleton" role="status">
			<span class="sr-only">Загружаем статус платежа…</span>
			<div class="skeleton-status" aria-hidden="true"><span></span><span></span><span></span></div>
			<div class="skeleton-details" aria-hidden="true"><span></span><span></span><span></span></div>
		</div>
	{/if}

	{#if issue && !missing}
		<ReaderIssue
			{issue}
			bind:waiting
			polite={!!payment}
			retry={!payment || !isChecking(payment.status) ? retry : undefined}
		/>
	{/if}
</main>

<style>
	.skeleton {
		display: grid;
		gap: 20px;
		padding: clamp(16px, 3vw, 24px);
	}

	.skeleton-status {
		display: grid;
		grid-template-columns: 48px minmax(0, 1fr) minmax(0, 90px);
		align-items: center;
		gap: 14px;
	}

	.skeleton span:not(.sr-only) {
		display: block;
		height: 16px;
		background: var(--line);
		border-radius: 6px;
	}

	.skeleton-status span:nth-child(1) {
		height: 48px;
		border-radius: 12px;
	}

	.skeleton-status span:nth-child(2) {
		width: min(100%, 170px);
	}

	.skeleton-status span:nth-child(3) {
		height: 24px;
	}

	.skeleton-details {
		display: grid;
		gap: 12px;
		border-top: 1px solid var(--line);
		padding-top: 16px;
	}

	.skeleton-details span {
		width: min(100%, 290px);
	}

	.skeleton-details span:nth-child(2) {
		width: min(70%, 180px);
	}

	@media (max-width: 540px) {
		.skeleton-status {
			grid-template-columns: 48px minmax(0, 1fr);
		}

		.skeleton-status span:nth-child(1) {
			grid-row: span 2;
		}

		.skeleton-status span:nth-child(3) {
			width: min(75%, 90px);
		}
	}
</style>

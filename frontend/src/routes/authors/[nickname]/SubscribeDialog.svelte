<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onDestroy, onMount } from 'svelte';
	import { api, ApiError, type Payment, type Profile, type Tier } from '#lib/api/client.js';
	import ReaderDialog from '#lib/reader/ReaderDialog.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import TestStore from '#lib/reader/TestStore.svelte';
	import PaymentsUnavailable from '#lib/reader/PaymentsUnavailable.svelte';
	import TierPicker from '#lib/reader/TierPicker.svelte';
	import {
		billingError,
		checkoutUnavailable,
		unavailableCheckout,
		checkoutResult,
		priceChanged,
		priceError,
		selectableTier,
		sortTiers
	} from '#lib/reader/billing.js';
	import { formatMoney } from '#lib/reader/format.js';
	import {
		handleUnauthorized,
		readerLogin,
		requestIssue,
		subscribeHref,
		type RequestIssue
	} from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';

	let {
		nickname,
		initialTierId,
		initialAuthor,
		current = false,
		checking = false,
		showTestStore = true,
		onClose
	}: {
		nickname: string;
		initialTierId?: string;
		initialAuthor?: { profile: Profile; tiers: Tier[] };
		current?: boolean;
		checking?: boolean;
		showTestStore?: boolean;
		onClose: () => void;
	} = $props();

	const session = getSession();
	const lifetime = new AbortController();
	let author = $state.raw<{ profile: Profile; tiers: Tier[] }>();
	let tiers = $derived(sortTiers(author?.tiers ?? []));
	let selectedId = $state<string>();
	let rejected = $state<string>();
	let selected = $derived(selectableTier(tiers.find((item) => item.id === selectedId)));
	let autoRenew = $state(false);
	let sending = $state(false);
	let loading = $state(true);
	let needsAuthor = $state(true);
	let unavailable = $state(false);
	let issue = $state.raw<RequestIssue | null>(null);
	let waiting = $state(false);
	let priceToRefresh = $state<string>();
	let activeSubscription = $state(false);
	let termsConflict = $state(false);
	let openPayment = $state.raw<{ payment: Payment; link: string | null }>();
	let own = $derived(author?.profile.id === session.user?.id);
	let renewalLocked = $derived(
		current || activeSubscription || own || session.readerPaymentsEnabled === false
	);

	onMount(() => {
		if (initialAuthor) {
			applyAuthor(initialAuthor, initialTierId);
			loading = needsAuthor = false;
		} else {
			void loadAuthor();
		}
	});
	onDestroy(() => lifetime.abort());

	function applyAuthor(value: { profile: Profile; tiers: Tier[] }, tierId?: string) {
		author = value;
		selectedId = selectableTier(value.tiers.find((tier) => tier.id === tierId))?.id;
		rejected = undefined;
	}

	async function report(error: unknown) {
		if (lifetime.signal.aborted) return;
		if (handleUnauthorized(error, session, session.user?.id)) {
			// The reader layout handles direct visits. The profile's modal also
			// returns to the protected checkout entry point after sign-in.
			if (initialAuthor) {
				await goto(readerLogin(subscribeHref(nickname, selectedId ?? initialTierId)), {
					replaceState: true
				});
			}
			return;
		}
		if (unavailableCheckout(error)) {
			unavailable = true;
			author = undefined;
			openPayment = undefined;
			issue = { text: checkoutUnavailable, retryAt: 0 };
			return;
		}
		if (error instanceof ApiError) {
			if (error.code === 'payments_disabled') {
				session.readerPaymentsEnabled = false;
				return;
			}
			activeSubscription = error.code === 'subscription_active';
			termsConflict = error.code === 'checkout_terms_conflict';
		}
		issue = requestIssue(error, billingError(error));
	}

	async function loadAuthor(changedId?: string) {
		loading = needsAuthor = true;
		issue = null;
		try {
			const result = await api.author(nickname, lifetime.signal);
			if (lifetime.signal.aborted) return;
			applyAuthor(result, changedId ?? initialTierId);
			needsAuthor = false;
			priceToRefresh = undefined;
			if (changedId) {
				issue = {
					text: priceChanged(result.tiers.find((tier) => tier.id === changedId)),
					retryAt: 0
				};
			}
		} catch (error) {
			await report(error);
		} finally {
			if (!lifetime.signal.aborted) loading = false;
		}
	}

	function resetOnReturn(event: PageTransitionEvent) {
		if (!event.persisted || unavailable) return;
		sending = false;
		autoRenew = false;
		issue = null;
		openPayment = undefined;
		void loadAuthor();
	}

	async function checkout(event: SubmitEvent) {
		event.preventDefault();
		const tier = selected;
		const owner = session.user?.id;
		if (
			!owner ||
			!tier ||
			sending ||
			loading ||
			needsAuthor ||
			checking ||
			renewalLocked ||
			openPayment ||
			tier.id === rejected ||
			(issue && Date.now() < issue.retryAt)
		)
			return;

		sending = true;
		issue = null;
		termsConflict = false;
		try {
			const { payment } = await api.checkout(
				{
					tierId: tier.id,
					priceKopecks: tier.priceKopecks,
					autoRenew
				},
				lifetime.signal
			);
			if (lifetime.signal.aborted || session.user?.id !== owner) return;
			const next = checkoutResult(payment, tier);
			switch (next.kind) {
				case 'redirect':
					window.location.assign(next.link);
					break;
				case 'open':
					openPayment = { payment, link: next.link };
					if (payment.confirmationUrl && !next.link) {
						issue = { text: 'Не удалось начать оплату.', retryAt: 0 };
					}
					break;
				case 'status':
					// The worker may not have assigned a confirmation URL yet.
					await goto(resolve('/(reader)/payments/[id]', { id: payment.id }));
					break;
				case 'invalid-url':
					issue = { text: 'Не удалось начать оплату.', retryAt: 0 };
			}
		} catch (error) {
			if (lifetime.signal.aborted || session.user?.id !== owner) return;
			switch (priceError(error)) {
				case 'changed':
					selectedId = undefined;
					priceToRefresh = tier.id;
					await loadAuthor(tier.id);
					break;
				case 'invalid':
					selectedId = undefined;
					rejected = tier.id;
					issue = { text: 'Этот уровень нельзя оформить', retryAt: 0 };
					break;
				default:
					await report(error);
			}
		} finally {
			if (!lifetime.signal.aborted) sending = false;
		}
	}
</script>

<svelte:window onpageshow={resetOnReturn} />
<svelte:head><meta name="referrer" content="no-referrer" /></svelte:head>

<ReaderDialog title="Оформить подписку" busy={sending} {onClose}>
	{#snippet children(close)}
		{#if author && !openPayment}
			<div class="author">
				{#if author.profile.avatar}
					<img src={author.profile.avatar.url} alt="" width="44" height="44" />
				{:else}
					<span class="initial" aria-hidden="true"
						>{Array.from(author.profile.displayName.trim())[0]?.toLocaleUpperCase('ru-RU')}</span
					>
				{/if}
				<div>
					<strong>{author.profile.displayName}</strong>
					<span class="nickname">@{author.profile.nickname}</span>
				</div>
			</div>
		{/if}
		{#if showTestStore}<TestStore />{/if}
		{#if session.readerPaymentsEnabled === false}<PaymentsUnavailable />{/if}
		{#if issue}<ReaderIssue
				{issue}
				bind:waiting
				retry={needsAuthor && !unavailable ? () => void loadAuthor(priceToRefresh) : undefined}
			/>{/if}
		{#if current || activeSubscription}
			<p class="hint">
				Подписка уже оплачена. Сменить уровень можно в <a href={resolve('/(reader)/subscriptions')}
					>управлении подписками</a
				>.
			</p>
		{:else if own}
			<p class="hint">Нельзя подписаться на себя.</p>
		{/if}
		{#if termsConflict}<p class="hint">
				<a href={resolve('/(reader)/payments')}>К платежам</a>
			</p>{/if}

		{#if loading}
			<ReaderSkeleton rows={2} label="Загружаем уровни…" />
		{:else if openPayment}
			<div role="status">
				<p>
					У вас уже есть неоплаченный счёт на
					<strong>{formatMoney(openPayment.payment.amountKopecks)}</strong>
				</p>
				<p>Автор счёта: {openPayment.payment.displayName}</p>
				<p>Счёт на уровень {openPayment.payment.tierName}</p>
			</div>
			<div class="actions">
				{#if openPayment.link}
					<button
						class="button button-primary"
						type="button"
						onclick={() => {
							if (openPayment?.link) window.location.assign(openPayment.link);
						}}>Продолжить оплату</button
					>
				{:else}
					<a
						class="button button-primary"
						href={resolve('/(reader)/payments/[id]', { id: openPayment.payment.id })}
						>Продолжить оплату</a
					>
				{/if}
				<a class="button button-outline" href={resolve('/(reader)/payments')}>К платежам</a>
				<button class="button button-outline" type="button" onclick={close}>Закрыть</button>
			</div>
		{:else if !needsAuthor && !unavailable}
			<form onsubmit={checkout} aria-busy={sending}>
				<TierPicker
					{tiers}
					selected={selectedId}
					{rejected}
					busy={sending || renewalLocked}
					onSelect={(id) => {
						selectedId = id;
						if (!issue?.retryAt) issue = null;
						termsConflict = false;
					}}
				/>
				<label class="renewal">
					<input type="checkbox" bind:checked={autoRenew} disabled={sending || renewalLocked} />
					<span>
						<strong>Автопродление</strong>
						<span class="hint"
							>После оплаты сумма будет списываться автоматически за каждый следующий календарный
							месяц по цене оформления. Отменить продление можно в разделе «Мои подписки».</span
						>
					</span>
				</label>
				<div class="total">
					<span>За период в один календарный месяц</span>
					<output aria-live="polite">{selected ? formatMoney(selected.priceKopecks) : '—'}</output>
				</div>
				<div class="actions">
					<button class="button button-outline" type="button" onclick={close} disabled={sending}
						>Отмена</button
					>
					<button
						class="button button-primary"
						type="submit"
						disabled={(!!issue?.retryAt && waiting) ||
							!selected ||
							sending ||
							checking ||
							renewalLocked ||
							rejected === selected.id}
					>
						{sending ? 'Готовим оплату…' : checking ? 'Проверяем подписку…' : 'Перейти к оплате'}
					</button>
				</div>
			</form>
		{/if}
		{#if (needsAuthor || unavailable) && !sending}
			<div class="actions">
				<button class="button button-outline" type="button" onclick={close}>Закрыть</button>
			</div>
		{/if}
	{/snippet}
</ReaderDialog>

<style>
	.author {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-bottom: 16px;
	}
	img,
	.initial {
		width: 44px;
		height: 44px;
		flex: none;
		border-radius: 10px;
		object-fit: cover;
	}
	.initial {
		display: grid;
		place-items: center;
		background: var(--blue-soft);
		color: var(--blue-hover);
		font-weight: 800;
	}
	.nickname,
	.hint {
		display: block;
		color: var(--muted);
		font-size: 13px;
		line-height: 1.6;
	}
	.hint a {
		color: var(--blue-hover);
		text-decoration: underline;
	}
	.total {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 4px 12px;
		padding: 12px 0;
		border-block: 1px solid var(--line);
		font-size: 14px;
		font-weight: 700;
	}
	output {
		font-size: 21px;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}
	.renewal {
		display: flex;
		align-items: start;
		gap: 10px;
		margin: 16px 0;
		font-size: 14px;
		cursor: pointer;
	}
	.renewal input {
		flex: none;
		width: 18px;
		height: 18px;
		margin-top: 2px;
		accent-color: var(--blue);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 16px;
	}
	.actions .button {
		min-height: 44px;
		padding: 8px 16px;
	}
</style>

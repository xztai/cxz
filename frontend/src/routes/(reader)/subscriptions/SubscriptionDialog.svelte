<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { api, type Subscription, type Tier } from '#lib/api/client.js';
	import { getSession } from '#lib/session.svelte.js';
	import ReaderDialog from '#lib/reader/ReaderDialog.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import TierPicker from '#lib/reader/TierPicker.svelte';
	import {
		billingError,
		priceChanged,
		priceError,
		selectableTier,
		sortTiers
	} from '#lib/reader/billing.js';
	import { formatDate } from '#lib/reader/format.js';
	import { handleUnauthorized, requestIssue, type RequestIssue } from '#lib/reader/requests.js';

	let {
		subscription,
		mode,
		onClose,
		onSuccess
	}: {
		subscription: Subscription;
		mode: 'cancel' | 'tier';
		onClose: () => void;
		onSuccess: (message: string) => void;
	} = $props();
	const session = getSession();
	const ownerId = session.user?.id;
	const controller = new AbortController();
	let tiers = $state.raw<Tier[]>([]);
	let picked = $state<string>();
	let rejected = $state<string>();
	let selected = $derived(selectableTier(tiers.find((tier) => tier.id === picked)));
	let busy = $state(false);
	let loading = $state(false);
	let issue = $state.raw<RequestIssue | null>(null);
	let waiting = $state(false);
	let priceToRefresh = $state<string>();
	let needsTiers = $state(false);

	onMount(() => {
		if (mode === 'tier') void loadTiers();
	});
	onDestroy(() => controller.abort());

	function report(error: unknown) {
		if (!controller.signal.aborted && !handleUnauthorized(error, session, ownerId)) {
			issue = requestIssue(error, billingError(error));
		}
	}

	async function loadTiers(changedId?: string) {
		loading = true;
		needsTiers = true;
		issue = null;
		try {
			const result = await api.author(subscription.nickname, controller.signal);
			if (controller.signal.aborted) return;
			tiers = sortTiers(result.tiers);
			needsTiers = false;
			priceToRefresh = undefined;
			rejected = undefined;
			if (changedId) {
				const refreshed = tiers.find((tier) => tier.id === changedId);
				picked = selectableTier(refreshed)?.id;
				issue = { text: priceChanged(refreshed), retryAt: 0 };
			}
		} catch (error) {
			report(error);
		} finally {
			if (!controller.signal.aborted) loading = false;
		}
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (busy || loading || needsTiers || (issue && Date.now() < issue.retryAt)) return;
		const tier = selected;
		if (mode === 'tier' && (!tier || tier.id === rejected)) return;
		busy = true;
		issue = null;
		try {
			const { message } = tier
				? await api.changeSubscriptionTier(
						subscription.id,
						{ tierId: tier.id, priceKopecks: tier.priceKopecks },
						controller.signal
					)
				: await api.cancelSubscription(subscription.id, controller.signal);
			if (!controller.signal.aborted) onSuccess(message);
		} catch (error) {
			if (controller.signal.aborted) return;
			if (tier && priceError(error) === 'changed') {
				picked = undefined;
				priceToRefresh = tier.id;
				await loadTiers(tier.id);
			} else if (tier && priceError(error) === 'invalid') {
				picked = undefined;
				rejected = tier.id;
				issue = { text: 'Этот уровень нельзя оформить', retryAt: 0 };
			} else {
				report(error);
			}
		} finally {
			if (!controller.signal.aborted) busy = false;
		}
	}
</script>

<ReaderDialog
	title={mode === 'tier' ? 'Сменить уровень' : 'Отменить автопродление'}
	{busy}
	{onClose}
>
	{#snippet children(close)}
		<form onsubmit={submit} aria-busy={busy || loading}>
			{#if mode === 'tier'}
				<p>Уровень изменится со следующего оплаченного периода.</p>
				{#if loading}<ReaderSkeleton rows={2} label="Загружаем уровни…" />
				{:else if !needsTiers}
					<TierPicker
						{tiers}
						selected={picked}
						current={subscription.tierId}
						{rejected}
						{busy}
						onSelect={(id) => {
							picked = id;
							if (!issue?.retryAt) issue = null;
						}}
					/>
				{/if}
			{:else}
				<p>
					{subscription.paidUntil
						? `Доступ сохранится до ${formatDate(subscription.paidUntil, true)}.`
						: 'Оплаченный доступ сохранится.'}
				</p>
			{/if}
			{#if issue}<ReaderIssue
					{issue}
					bind:waiting
					retry={needsTiers ? () => void loadTiers(priceToRefresh) : undefined}
				/>{/if}
			<div class="reader-actions">
				<button class="button button-outline" type="button" onclick={close} disabled={busy}
					>Назад</button
				>
				<button
					class="button button-primary"
					type="submit"
					disabled={(!!issue?.retryAt && waiting) ||
						busy ||
						loading ||
						needsTiers ||
						(mode === 'tier' && (!selected || selected.id === rejected))}
				>
					{busy ? 'Сохраняем…' : mode === 'tier' ? 'Подтвердить' : 'Отменить автопродление'}
				</button>
			</div>
		</form>
	{/snippet}
</ReaderDialog>

<style>
	p {
		margin: 0 0 16px;
		font-size: 14px;
	}
	.reader-actions {
		margin-top: 16px;
		justify-content: flex-end;
	}
</style>

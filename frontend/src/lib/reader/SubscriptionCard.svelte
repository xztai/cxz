<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Subscription } from '#lib/api/client.js';
	import { formatDate, formatMoney } from './format.js';
	import { paymentsUnavailable, stoppedLabel } from './billing.js';
	import { subscribeHref } from './requests.js';

	let {
		subscription,
		paymentsEnabled,
		onChange,
		onCancel
	}: {
		subscription: Subscription;
		paymentsEnabled: boolean;
		onChange: () => void;
		onCancel: () => void;
	} = $props();
	const heading = $props.id();
	let paidUntil = $derived(formatDate(subscription.paidUntil, true));
</script>

<article class="reader-panel" aria-labelledby={heading}>
	<div class="card-heading">
		<div>
			<h2 id={heading}>
				<a
					class="reader-link"
					href={resolve('/authors/[nickname]', { nickname: subscription.nickname })}
					>{subscription.displayName}</a
				>
			</h2>
			<p>
				{subscription.tierName} ·
				<strong class="reader-amount">{formatMoney(subscription.priceKopecks)}</strong> за период
			</p>
		</div>
		<span class={['status', { renewal: subscription.active && subscription.autoRenew }]}>
			{#if !subscription.active}Подписка закончилась
			{:else if subscription.stoppedReason === 'canceled'}Автопродление отменено
			{:else if subscription.autoRenew}Продлевается автоматически
			{:else}Не продлевается{/if}
		</span>
	</div>
	{#if subscription.active}
		<p>Оплачено до <strong>{paidUntil}</strong></p>
		{#if !subscription.autoRenew}
			{#if subscription.stoppedReason}<p>{stoppedLabel(subscription.stoppedReason)}</p>{/if}
			{#if subscription.paidUntil}<p class="reader-muted">
					Доступ сохранится до конца оплаченного периода.
				</p>{/if}
		{/if}
	{:else}
		<p>Доступ закончился <strong>{paidUntil}</strong></p>
		{#if subscription.stoppedReason}<p>{stoppedLabel(subscription.stoppedReason)}</p>{/if}
	{/if}
	{#if subscription.nextTierId}
		<p class="next">
			Со следующего периода: <strong>{subscription.nextTierName}</strong>,
			{subscription.nextPriceKopecks === null ? '—' : formatMoney(subscription.nextPriceKopecks)}
		</p>
	{/if}
	{#if !subscription.active || subscription.autoRenew}
		<div class="reader-actions" title={paymentsEnabled ? undefined : paymentsUnavailable}>
			{#if !subscription.active}
				{#if paymentsEnabled}
					<a
						class="button button-primary"
						href={subscribeHref(subscription.nickname, subscription.tierId)}>Оформить снова</a
					>
				{:else}
					<button class="button button-primary" type="button" disabled>Оформить снова</button>
				{/if}
			{:else if subscription.autoRenew}
				<button
					class="button button-outline"
					type="button"
					disabled={!paymentsEnabled || !subscription.paidUntil}
					onclick={onChange}>Сменить уровень</button
				>
				<button
					class="button button-outline"
					type="button"
					disabled={!paymentsEnabled}
					onclick={onCancel}>Отменить</button
				>
			{/if}
		</div>
	{/if}
</article>

<style>
	article {
		display: grid;
		gap: 8px;
		font-size: 14px;
	}
	.card-heading {
		display: flex;
		align-items: start;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px 16px;
	}
	h2 {
		margin-bottom: 4px;
		font-size: 18px;
		font-weight: 800;
	}
	p {
		margin: 0;
	}
	.status {
		padding: 4px 9px;
		border-radius: 8px;
		background: var(--surface);
		font-size: 13px;
		font-weight: 700;
	}
	.renewal,
	.next {
		color: var(--blue-hover);
		background: var(--blue-soft);
	}
	.next {
		padding: 8px 12px;
		border-radius: 8px;
	}
	.reader-actions {
		margin-top: 4px;
	}
</style>

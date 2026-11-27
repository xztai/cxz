<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Tier } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { minimumPrice, minimumPriceNote } from '#lib/reader/billing.js';
	import { formatMoney } from '#lib/reader/format.js';
	import type { subscribeHref } from '#lib/reader/requests.js';
	import ExpandableDescription from './ExpandableDescription.svelte';

	let {
		tier,
		isOwner = false,
		isCurrent = false,
		hasSubscription = false,
		subscribeLink,
		onSubscribe
	}: {
		tier: Tier;
		isOwner?: boolean;
		isCurrent?: boolean;
		hasSubscription?: boolean;
		subscribeLink?: ReturnType<typeof subscribeHref>;
		onSubscribe?: () => void;
	} = $props();
	const noteId = $props.id();

	// A zero-price tier keeps its access position, but checkout cannot grant it on its own.
	let belowMinimum = $derived(tier.priceKopecks < minimumPrice);
	let subscribeLabel = $derived(`Подписаться на уровень «${tier.name}»`);
</script>

<li class={['tier', { current: isCurrent }]}>
	<h3>{tier.name}</h3>
	{#if isCurrent}
		<span class="current-label"><Icon name="check" size={16} />Ваш уровень</span>
	{/if}
	<p class="price">
		<strong>{tier.priceKopecks === 0 ? '0 ₽' : formatMoney(tier.priceKopecks)}</strong>
		<span>/ мес</span>
	</p>

	{#if isCurrent}
		<a class="button button-outline tier-action" href={resolve('/(reader)/subscriptions')}>
			Управлять подпиской
		</a>
	{:else if !isOwner}
		{#if subscribeLink && !belowMinimum && !hasSubscription}
			<a class="button button-outline tier-action" href={subscribeLink} aria-label={subscribeLabel}>
				Подписаться
			</a>
		{:else}
			<button
				class="button button-outline tier-action"
				type="button"
				disabled={belowMinimum || hasSubscription}
				aria-disabled={onSubscribe ? undefined : true}
				aria-label={belowMinimum ? `Недоступно оформление уровня «${tier.name}»` : subscribeLabel}
				aria-describedby={belowMinimum
					? noteId
					: hasSubscription
						? 'active-subscription-note'
						: undefined}
				onclick={onSubscribe}
			>
				{belowMinimum ? 'Недоступно' : 'Подписаться'}
			</button>
		{/if}
	{/if}
	{#if belowMinimum && !isCurrent}
		<p id={noteId} class="minimum-note">{minimumPriceNote}</p>
	{/if}

	{#if tier.description.trim()}
		<div class="description">
			<ExpandableDescription text={tier.description} lines={5} moreLabel="Подробнее" />
		</div>
	{/if}
</li>

<style>
	.tier {
		display: grid;
		min-inline-size: 0;
		align-content: start;
		padding: 18px;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--white);
		overflow-wrap: anywhere;
	}
	.current {
		background: var(--blue-soft);
		border-color: #b8c8fb;
	}
	h3 {
		margin: 0;
		font-size: 1.125rem;
		font-weight: 800;
		line-height: 1.35;
		text-wrap: wrap;
	}
	.price {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 8px;
		margin: 6px 0 0;
		font-variant-numeric: tabular-nums;
	}
	.price strong {
		font-size: 1.75rem;
		font-weight: 800;
		letter-spacing: -0.035em;
	}
	.price span,
	.minimum-note {
		color: var(--muted);
		font-size: 0.875rem;
	}
	.tier-action {
		justify-self: stretch;
		margin-top: 12px;
		min-block-size: 44px;
		padding: 9px 10px;
		color: var(--blue-hover);
		text-align: center;
	}
	.tier-action:disabled {
		border-color: var(--line);
		background: var(--surface);
		color: var(--muted);
		cursor: default;
		opacity: 1;
	}
	.minimum-note {
		margin: 8px 0 0;
		line-height: 1.45;
	}
	.description {
		margin-top: 12px;
	}
	.current-label {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin-top: 4px;
		color: var(--blue-hover);
		font-size: 0.875rem;
		font-weight: 800;
	}
</style>

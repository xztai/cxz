<script lang="ts">
	import { resolve } from '$app/paths';
	import { ApiError, type Profile, type Subscription } from '#lib/api/client.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { cancelLabel, subscriptionDate, subscriptionState } from './subscription.js';
	import { checkoutUnavailable, paymentsUnavailable, stoppedLabel } from './billing.js';
	import { formatSubscriptionPrice } from './format.js';
	import { subscribeHref } from './requests.js';

	let {
		subscription,
		paymentsEnabled,
		onChange,
		onCancel,
		loadAuthor
	}: {
		subscription: Subscription;
		paymentsEnabled: boolean;
		onChange: (trigger: HTMLButtonElement) => void;
		onCancel: (trigger: HTMLButtonElement) => void;
		loadAuthor?: (nickname: string, visible: () => boolean) => Promise<Profile['avatar']>;
	} = $props();
	const uid = $props.id();
	const statuses = {
		renewing: { label: 'Продлевается автоматически', icon: 'check' },
		manual: { label: 'Не продлевается', icon: 'archive' },
		canceled: { label: 'Отменена', icon: 'close' },
		stopped: { label: 'Остановлена', icon: 'lock' },
		expired: { label: 'Закончилась', icon: 'archive' }
	} as const;
	let avatar = $state.raw<Profile['avatar']>(null);
	let authorPublic = $state<boolean>();
	const subscriptionStatus = $derived(subscriptionState(subscription));
	const status = $derived(statuses[subscriptionStatus]);
	const date = $derived(subscriptionDate(subscription.paidUntil));
	const authorBlocked = $derived(subscription.stoppedReason === 'author_blocked');
	const authorUnavailable = $derived(
		authorBlocked &&
			(authorPublic === false ||
				(authorPublic === undefined && subscriptionStatus === 'stopped' && !subscription.active))
	);
	const reason = $derived(
		authorBlocked && authorPublic !== false && (authorPublic === true || subscription.active)
			? 'Автор был заблокирован. Продления остановлены'
			: stoppedLabel(subscription.stoppedReason)
	);
	const authorHref = $derived(resolve('/authors/[nickname]', { nickname: subscription.nickname }));
	const paymentNote = $derived(
		!paymentsEnabled &&
			(subscriptionStatus === 'renewing' ||
				(subscriptionStatus === 'expired' && !authorUnavailable))
	);
	const reasonId = uid + '-payment-note';

	function observeAuthor(element: HTMLElement) {
		if (!loadAuthor) return;
		const load = loadAuthor;
		const nickname = subscription.nickname;
		let mounted = true;
		let visible = false;
		async function getAuthor() {
			try {
				const image = await load(nickname, () => visible);
				if (!mounted) return;
				authorPublic = true;
				if (image) avatar = image;
			} catch (error) {
				if (mounted && error instanceof ApiError && error.status === 404) authorPublic = false;
			}
		}
		const observer =
			typeof IntersectionObserver === 'undefined'
				? undefined
				: new IntersectionObserver(([entry]) => {
						visible = entry?.isIntersecting ?? false;
						if (visible) void getAuthor();
					});
		if (observer) observer.observe(element);
		else {
			visible = true;
			void getAuthor();
		}
		return () => {
			mounted = false;
			visible = false;
			observer?.disconnect();
		};
	}
</script>

{#snippet paidDate()}
	{#if date && subscription.paidUntil}
		<time datetime={subscription.paidUntil} title={date.title}>{date.label}</time>
	{/if}
{/snippet}

{#snippet authorName()}
	<h2 id={uid}>{subscription.displayName}</h2>
	<p class="nickname">@{subscription.nickname}</p>
{/snippet}

<article
	class={['reader-panel', { expired: subscriptionStatus === 'expired' }]}
	aria-labelledby={uid}
	tabindex="-1"
	{@attach observeAuthor}
>
	<div class="card-heading">
		<div class="author">
			<Avatar
				image={avatar}
				name={subscription.displayName}
				nickname={subscription.nickname}
				size={40}
				--avatar-radius="10px"
				--avatar-font-size="14px"
			/>
			{#if authorUnavailable}
				<div>{@render authorName()}</div>
			{:else}
				<a class="author-link" href={authorHref} aria-labelledby={uid}>{@render authorName()}</a>
			{/if}
		</div>
		<span class={['status', subscriptionStatus]}>
			<Icon name={status.icon} size={16} />
			{status.label}
		</span>
	</div>

	<div class="details">
		<p class="tier">
			<strong>{subscription.tierName}</strong>
			<span aria-hidden="true">·</span>
			<span class="reader-amount">{formatSubscriptionPrice(subscription.priceKopecks)} / мес</span>
		</p>
		<p class="period">
			{#if date}
				{#if subscriptionStatus === 'renewing'}
					Оплачено до {@render paidDate()}, продление автоматически
				{:else if subscriptionStatus === 'manual'}
					Доступ до {@render paidDate()}, дальше не продлится
				{:else if subscriptionStatus === 'canceled'}
					Доступ сохранится до {@render paidDate()}
				{:else if subscriptionStatus === 'stopped'}
					Оплачено до {@render paidDate()}
				{:else}
					Доступ закончился {@render paidDate()}
				{/if}
				<span class="relative">({date.relative})</span>
			{:else}
				Оплаченного доступа пока нет.
			{/if}
		</p>
		{#if reason}<p class="note">{reason}</p>{/if}
		{#if authorUnavailable}<p class="note">Материалы автора сейчас недоступны.</p>{/if}
	</div>

	{#if subscription.nextTierId}
		<p class="next">
			Со следующего периода: <strong>{subscription.nextTierName}</strong
			>{#if subscription.nextPriceKopecks !== null},
				<span class="reader-amount">{formatSubscriptionPrice(subscription.nextPriceKopecks)}</span
				>{/if}
		</p>
	{/if}

	{#if !authorUnavailable || subscriptionStatus === 'expired'}
		<div class="reader-actions">
			{#if subscriptionStatus === 'expired'}
				{#if paymentsEnabled && !authorUnavailable}
					<a
						class="button button-primary"
						aria-label={'Оформить снова подписку на ' + subscription.displayName}
						href={subscribeHref(subscription.nickname, subscription.tierId)}>Оформить снова</a
					>
				{:else}
					<button
						class="button button-primary"
						type="button"
						disabled
						aria-label={'Оформить снова подписку на ' + subscription.displayName}
						aria-describedby={reasonId}>Оформить снова</button
					>
				{/if}
			{:else if subscriptionStatus === 'renewing'}
				<button
					class="button button-outline"
					type="button"
					disabled={!paymentsEnabled || !date}
					aria-label={'Сменить уровень подписки на ' + subscription.displayName}
					aria-describedby={paymentNote ? reasonId : undefined}
					data-action="tier"
					onclick={(event) => onChange(event.currentTarget)}>Сменить уровень</button
				>
			{/if}
			{#if !authorUnavailable}
				<a
					class="secondary-action"
					href={authorHref}
					aria-label={'К автору ' + subscription.displayName}
					>К автору <Icon name="arrow" size={16} /></a
				>
			{/if}
			{#if subscriptionStatus === 'renewing'}
				<button
					class="secondary-action cancel"
					type="button"
					disabled={!paymentsEnabled}
					aria-label={cancelLabel + ' подписки на ' + subscription.displayName}
					aria-describedby={paymentNote ? reasonId : undefined}
					data-action="cancel"
					onclick={(event) => onCancel(event.currentTarget)}>{cancelLabel}</button
				>
			{/if}
		</div>
	{/if}
	{#if paymentNote || (authorUnavailable && subscriptionStatus === 'expired')}
		<p class="note" id={reasonId}>{paymentNote ? paymentsUnavailable : checkoutUnavailable}</p>
	{/if}
</article>

<style>
	article {
		display: grid;
		gap: 14px;
		background: var(--white);
		font-size: 14px;
		line-height: 1.55;
	}
	article.expired {
		background: var(--surface);
	}
	article:focus-visible {
		outline-offset: 2px;
	}
	.card-heading,
	.author {
		display: flex;
		align-items: center;
		gap: 10px 12px;
	}
	.card-heading {
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 12px 20px;
	}
	.author {
		min-width: 0;
	}
	h2 {
		margin: 0;
		color: var(--ink);
		font-size: 18px;
		font-weight: 800;
		line-height: 1.3;
		text-wrap: wrap;
	}
	.author-link {
		display: grid;
		align-content: center;
		min-width: 44px;
		min-height: 44px;
		text-decoration: none;
	}
	.author-link:hover h2,
	.author-link:focus-visible h2 {
		text-decoration: underline;
	}
	p {
		margin: 0;
	}
	.nickname,
	.note,
	.relative {
		color: var(--muted);
		font-size: 13px;
	}
	.status {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 9px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--surface);
		color: var(--muted);
		font-size: 12px;
		font-weight: 800;
	}
	.status :global(svg) {
		flex: none;
	}
	.status.renewing {
		border-color: var(--blue-soft);
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.status.stopped {
		border-color: #efd4d9;
		background: #fdf1f3;
		color: var(--error);
	}
	.details {
		display: grid;
		gap: 4px;
	}
	.tier {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: 8px;
	}
	.tier .reader-amount {
		font-weight: 700;
	}
	time {
		font-weight: 800;
		white-space: nowrap;
	}
	.next {
		padding: 8px 12px;
		border-radius: 8px;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.reader-actions {
		padding-top: 10px;
		border-top: 1px solid var(--line);
	}
	.secondary-action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 44px;
		padding: 8px 12px;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--blue-hover);
		font-weight: 700;
		text-align: center;
		text-decoration: none;
		cursor: pointer;
	}
	.secondary-action:hover {
		text-decoration: underline;
	}
	.cancel {
		margin-inline-start: auto;
		color: var(--error);
	}
	button:disabled {
		opacity: 1;
		background: var(--surface);
		color: var(--muted);
		border-color: var(--line);
		cursor: not-allowed;
	}
	.cancel:disabled:hover {
		text-decoration: none;
	}
	@media (max-width: 540px) {
		.card-heading {
			align-items: flex-start;
			flex-direction: column;
			gap: 10px;
		}
		.reader-actions {
			display: grid;
		}
		.cancel {
			margin-inline-start: 0;
		}
	}
</style>

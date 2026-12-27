<script lang="ts">
	import { resolve } from '$app/paths';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { subscribeHref, type RequestIssue } from '#lib/reader/requests.js';
	import { api, ApiError, type Profile, type Subscription, type Tier } from '#lib/api/client.js';
	import { getSession } from '#lib/session.svelte.js';
	import AuthorSkeleton from './AuthorSkeleton.svelte';
	import AuthorTierCard from './AuthorTierCard.svelte';
	import SubscribeDialog from './SubscribeDialog.svelte';

	let {
		profile,
		tiers,
		isOwner,
		preview = false,
		issue,
		onRetry
	}: {
		profile: Profile;
		tiers?: Tier[];
		isOwner: boolean;
		preview?: boolean;
		issue?: RequestIssue | null;
		onRetry?: () => void;
	} = $props();
	const session = getSession();
	let viewerId = $derived(session.user?.id);
	let selected = $state.raw<Tier | null>(null);
	let checking = $state(false);
	let current = $state.raw<Subscription | null>(null);
	let currentIsArchived = $derived(current && !tiers?.some((tier) => tier.id === current?.tierId));

	function checkSubscription() {
		const nickname = profile.nickname.toLowerCase();
		const canCheck = !preview && !!viewerId && !isOwner;
		selected = null;
		current = null;
		checking = canCheck;
		if (!canCheck) return;

		const controller = new AbortController();
		void loadSubscription(nickname, controller.signal);
		return () => controller.abort();
	}

	async function loadSubscription(nickname: string, signal: AbortSignal) {
		try {
			let offset = 0;
			for (let page = 0; page < 5; page++) {
				const result = await api.subscriptions(offset, signal);
				if (signal.aborted) return;
				session.readerPaymentsEnabled = result.paymentsEnabled;
				const subscription = result.subscriptions.find(
					(item) => item.active && item.nickname.toLowerCase() === nickname
				);
				if (subscription) {
					current = subscription;
					return;
				}
				if (!result.hasMore || !result.subscriptions.length) return;
				offset += result.subscriptions.length;
			}
		} catch (error) {
			if (!signal.aborted && error instanceof ApiError && error.status === 401) {
				void session.refresh();
			}
		} finally {
			if (!signal.aborted) checking = false;
		}
	}
</script>

<section aria-labelledby="author-tiers-heading" {@attach checkSubscription}>
	<h2 id="author-tiers-heading" tabindex="-1">Уровни подписки</h2>
	{#if tiers?.length}
		<p class="section-note">
			В подписку входят материалы выбранного уровня и уровней с меньшей ценой
		</p>
	{/if}
	{#if current && tiers?.some((tier) => tier.id !== current?.tierId)}
		<p id="active-subscription-note" class="subscription-note">
			Подписка уже оплачена. Уровень можно сменить в управлении подпиской.
		</p>
	{/if}
	{#if currentIsArchived && current}
		<div class="archived-current">
			<p><strong>Ваш уровень</strong> {current.tierName}</p>
			<a class="button button-outline" href={resolve('/(reader)/subscriptions')}>
				Управлять подпиской
			</a>
		</div>
	{/if}
	{#if issue}
		<ReaderIssue {issue} retry={onRetry} />
	{:else if !tiers}
		<div aria-busy="true"><AuthorSkeleton kind="tiers" /></div>
		<span class="sr-only" role="status">Загружаем уровни подписки…</span>
	{:else if !tiers.length}
		<p class="empty">Автор пока не открыл подписку</p>
	{:else}
		<ul class={['tiers', { 'four-tiers': tiers.length === 4 }]}>
			{#each tiers as tier (tier.id)}
				<AuthorTierCard
					{tier}
					{isOwner}
					isCurrent={tier.id === current?.tierId}
					hasSubscription={!!current}
					subscribeLink={!preview && session.ready && !session.user
						? subscribeHref(profile.nickname, tier.id)
						: undefined}
					onSubscribe={preview ? undefined : () => (selected = tier)}
				/>
			{/each}
		</ul>
	{/if}
</section>

{#if selected && tiers && !isOwner && !preview}
	<SubscribeDialog
		nickname={profile.nickname}
		initialAuthor={{ profile, tiers }}
		initialTierId={selected.id}
		current={!!current}
		{checking}
		onClose={() => (selected = null)}
	/>
{/if}

<style>
	h2 {
		margin: 0 0 6px;
		font-size: clamp(1.5rem, 3vw, 1.8125rem);
		line-height: 1.2;
		font-weight: 800;
		letter-spacing: -0.025em;
		scroll-margin-top: var(--author-scroll-margin, 0px);
	}
	.section-note,
	.subscription-note {
		margin: 0 0 16px;
		color: var(--muted);
		font-size: 0.9375rem;
	}
	.tiers {
		display: grid;
		grid-template-columns: repeat(
			auto-fit,
			minmax(min(100%, max(15rem, calc((100% - 16px) / 2))), 1fr)
		);
		align-items: start;
		gap: 16px;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.tiers > :global(li:last-child:nth-child(odd)) {
		grid-column: 1 / -1;
	}
	.archived-current,
	.empty {
		margin: 14px 0 16px;
		padding: 16px 18px;
		border-radius: 12px;
		background: var(--surface);
	}
	.empty {
		color: var(--muted);
	}
	.archived-current {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10px 16px;
		overflow-wrap: anywhere;
	}
	.archived-current p {
		margin: 0;
	}
	.archived-current strong {
		color: var(--blue-hover);
	}
	.archived-current .button {
		min-height: 44px;
		padding: 9px 14px;
	}
	@media (min-width: 1120px) {
		.four-tiers {
			grid-template-columns: repeat(
				auto-fit,
				minmax(min(100%, max(15rem, calc((100% - 48px) / 4))), 1fr)
			);
		}
	}
</style>

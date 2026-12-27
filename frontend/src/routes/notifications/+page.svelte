<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { authHref, currentPath } from '#lib/auth/navigation.js';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import type { NotificationCategory } from '#lib/api/client.js';
	import {
		categories,
		categoryOrder,
		notificationCategory
	} from '#lib/notifications/presentation.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import { requestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import Inbox from './Inbox.svelte';

	const session = getSession();
	const unread = $derived(page.url.searchParams.get('unread') === '1');
	const category = $derived(notificationCategory(page.url.searchParams.get('category')));

	function href(unread: boolean, category?: NotificationCategory) {
		const params = new SvelteURLSearchParams();
		if (unread) params.set('unread', '1');
		if (category) params.set('category', category);
		return params.size ? resolve(`/notifications?${params}`) : resolve('/notifications');
	}

	function redirectGuest() {
		void goto(authHref('/login', currentPath(page.url)), { replace: true });
	}
</script>

<svelte:head>
	<title>Уведомления — etheyl</title>
	<meta name="robots" content="noindex" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<main id="main" class="shell notifications">
	<h1 tabindex="-1">Уведомления</h1>
	{#if session.user}
		<div class="filters">
			<nav class="tabs" aria-label="Фильтр уведомлений">
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- href resolves the filter URL. -->
				<a
					href={href(false, category)}
					aria-current={!unread ? 'page' : undefined}
					data-sveltekit-reset={false}>Все</a
				>
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- href resolves the filter URL. -->
				<a
					href={href(true, category)}
					aria-current={unread ? 'page' : undefined}
					data-sveltekit-reset={false}>Непрочитанные</a
				>
			</nav>
			<label class="category">
				<span class="sr-only">Категория</span>
				<select
					value={category ?? ''}
					onchange={(event) =>
						void goto(href(unread, notificationCategory(event.currentTarget.value)), {
							reset: false
						})}
				>
					<option value="">Все категории</option>
					{#each categoryOrder as value (value)}
						<option {value}>{categories[value].label}</option>
					{/each}
				</select>
			</label>
		</div>
		{#key JSON.stringify([session.user.id, unread, category])}
			<Inbox owner={session.user.id} {unread} {category} />
		{/key}
	{:else if session.refreshIssue}
		<ReaderIssue issue={requestIssue(session.refreshIssue)} retry={() => void session.refresh()} />
	{:else}
		<div {@attach session.verified && !session.loggingOut ? redirectGuest : undefined}>
			<ReaderSkeleton label="Проверяем вход…" rows={6} />
		</div>
	{/if}
</main>

<style>
	.notifications {
		width: min(720px, calc(100% - 32px));
		padding-block: clamp(24px, 5vw, 48px) 64px;
	}
	h1 {
		margin: 0 0 20px;
		font-size: clamp(1.875rem, 4.2vw, 2.5rem);
		font-weight: 800;
		letter-spacing: -0.035em;
		line-height: 1.2;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px 20px;
		padding-block-end: 12px;
		border-bottom: 1px solid var(--line);
	}
	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.tabs a {
		display: flex;
		align-items: center;
		min-inline-size: 44px;
		min-block-size: 44px;
		padding: 0 12px;
		border-radius: 8px;
		font-size: 0.875rem;
		font-weight: 750;
		text-decoration: none;
	}
	.tabs a:hover,
	.tabs a[aria-current] {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.category select {
		min-block-size: 44px;
		max-inline-size: 100%;
		padding: 0 28px 0 12px;
		border: 1px solid var(--field-line);
		border-radius: 9px;
		background-color: var(--white);
		color: var(--ink);
		font: inherit;
		font-size: 0.875rem;
	}
	@media (max-width: 520px) {
		.category,
		.category select {
			width: 100%;
		}
	}
</style>

<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getSession } from '#lib/session.svelte.js';
	import { authHref, authNext, currentPath, goHome } from '#lib/auth/navigation.js';
	import NotificationBell from '#lib/notifications/NotificationBell.svelte';
	import { readerTabs } from '#lib/reader/navigation.js';
	import AccountLinks from './AccountLinks.svelte';
	import AccountMenu from './AccountMenu.svelte';
	import MobileNavigation from './MobileNavigation.svelte';
	import { primaryNavigation } from './header-navigation.js';

	const session = getSession();
	const next = $derived(
		page.route.id === '/login' ||
			page.route.id === '/register' ||
			page.route.id === '/auth/check-email'
			? authNext(page.url)
			: currentPath(page.url)
	);
	const links = $derived(primaryNavigation(session.user, session.profile, page.route.id));

	function logout() {
		return session.logout(goHome);
	}

	function skipToMain(event: MouseEvent) {
		const main = document.getElementById('main');
		if (!main) return;
		event.preventDefault();
		main.tabIndex = -1;
		main.focus({ preventScroll: true });
		main.scrollIntoView({ block: 'start' });
	}
</script>

{#snippet navigation()}
	<nav class="primary-nav" aria-label="Основная">
		{#each links as { path, label, current } (path)}
			{@const inReaderSection = path === readerTabs.feed.path && page.route.id !== path}
			<a
				href={resolve(path)}
				aria-current={current ? (inReaderSection ? 'location' : 'page') : undefined}>{label}</a
			>
		{/each}
	</nav>
{/snippet}

{#snippet guestActions()}
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- authHref resolves the destination. -->
	<a class="button button-outline header-action login-link" href={authHref('/login', next)}>Войти</a
	>
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- authHref resolves the destination. -->
	<a class="button button-primary header-action register-link" href={authHref('/register', next)}
		>Регистрация</a
	>
{/snippet}

<a class="skip-link" href="#main" onclick={skipToMain}>Перейти к содержимому</a>
<header class="site-header">
	<div class={['shell', 'header-inner', { 'catalog-header': page.route.id === '/authors' }]}>
		<a class="wordmark" href={resolve('/')} aria-label="etheyl — главная"
			>etheyl<span aria-hidden="true">.</span></a
		>
		{#if session.ready}
			<div class="desktop-navigation">{@render navigation()}</div>
		{/if}
		<div class="header-actions">
			{#if !session.ready}
				<div class="skeleton" role="status" aria-label="Проверяем сеанс">
					<span></span><span></span>
				</div>
			{:else}
				{#if session.user}
					{#key session.user.id}
						<NotificationBell owner={session.user.id} />
						<AccountMenu
							user={session.user}
							profile={session.profile}
							loggingOut={session.loggingOut}
							onLogout={logout}
						/>
					{/key}
				{:else}
					<div class="guest-actions">{@render guestActions()}</div>
				{/if}
				<MobileNavigation>
					{@render navigation()}
					<div class="drawer-account">
						{#if session.user}
							<AccountLinks
								user={session.user}
								profile={session.profile}
								loggingOut={session.loggingOut}
								onLogout={logout}
							/>
						{:else}
							<div class="drawer-guest-actions">{@render guestActions()}</div>
						{/if}
					</div>
				</MobileNavigation>
			{/if}
		</div>
	</div>
</header>

<style>
	.site-header {
		position: sticky;
		z-index: 5;
		inset-block-start: 0;
		border-bottom: 1px solid var(--line);
		background: var(--white);
	}

	.header-inner {
		min-block-size: calc(var(--header-height) - 1px);
		display: flex;
		align-items: center;
		gap: clamp(12px, 4vw, 48px);
	}

	.catalog-header {
		max-inline-size: 1136px;
	}

	.wordmark {
		display: inline-flex;
		align-items: center;
		flex: none;
		min-block-size: 44px;
		color: var(--ink);
		font-size: 2rem;
		font-weight: 800;
		letter-spacing: -0.04em;
		text-decoration: none;
	}

	.wordmark span {
		color: var(--blue);
	}

	.primary-nav,
	.header-actions,
	.guest-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.primary-nav a {
		display: flex;
		align-items: center;
		min-block-size: 44px;
		padding-inline: 12px;
		border-radius: 8px;
		font-size: 0.875rem;
		font-weight: 700;
		text-decoration: none;
		white-space: nowrap;
	}

	.primary-nav a:hover {
		background: var(--surface);
		color: var(--blue-hover);
	}

	.primary-nav a[aria-current] {
		background: var(--blue-soft);
		color: var(--blue-hover);
		font-weight: 800;
	}

	.header-actions {
		min-width: 0;
		margin-inline-start: auto;
	}

	.header-action {
		min-height: 44px;
		padding: 8px 15px;
		font-size: 0.875rem;
	}

	.skeleton {
		display: flex;
		align-items: center;
		gap: 10px;
		padding-inline: 4px;
		min-block-size: 44px;
	}

	.skeleton span {
		display: block;
		background: var(--line);
		border-radius: 10px;
	}

	.skeleton span:first-child {
		inline-size: 34px;
		block-size: 34px;
		border-radius: 50%;
	}

	.skeleton span:last-child {
		inline-size: 51px;
		block-size: 10px;
	}

	.drawer-account {
		border-top: 1px solid var(--line);
		margin-block-start: 12px;
		padding-block-start: 12px;
	}

	.drawer-guest-actions {
		display: grid;
		gap: 8px;
	}

	@media (max-width: 768px) {
		.desktop-navigation,
		.guest-actions .register-link {
			display: none;
		}

		.primary-nav {
			display: grid;
			gap: 3px;
		}

		.primary-nav a:focus-visible {
			outline-offset: -3px;
		}

		.wordmark {
			font-size: 1.875rem;
		}
	}
</style>

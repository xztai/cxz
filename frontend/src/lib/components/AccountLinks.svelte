<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { errorMessage, type Profile, type User } from '#lib/api/client.js';
	import { getNotice } from '#lib/moderation/feedback.js';
	import Avatar from './Avatar.svelte';
	import Icon from './Icon.svelte';
	import { accountNavigation } from './header-navigation.js';

	let {
		user,
		profile,
		loggingOut,
		onLogout,
		onNavigate
	}: {
		user: User;
		profile: Profile | null | undefined;
		loggingOut: boolean;
		onLogout: () => Promise<void>;
		onNavigate?: () => void;
	} = $props();

	const name = $derived(profile?.displayName || '@' + user.nickname);
	const notify = getNotice();

	async function logout() {
		if (loggingOut) return;
		try {
			await onLogout();
		} catch (error) {
			notify(errorMessage(error));
		}
	}
</script>

<div class="identity">
	<Avatar
		image={profile?.avatar ?? null}
		{name}
		nickname={user.nickname}
		size={36}
		--avatar-radius="50%"
		--avatar-font-size="0.8125rem"
	/>
	<strong>{name}</strong>
</div>
<ul>
	{#each accountNavigation(user, profile) as { path, label, icon } (path)}
		<li>
			<a
				href={path === '/authors/[nickname]'
					? resolve(path, { nickname: user.nickname })
					: resolve(path)}
				data-sveltekit-preload-data={path === '/admin' ? 'off' : undefined}
				onclick={onNavigate}
				aria-current={page.route.id === path &&
				(path !== '/authors/[nickname]' || page.params.nickname === user.nickname)
					? 'page'
					: undefined}
			>
				<Icon name={icon} size={18} />
				{label}
				{#if path === '/admin'}<span class="badge" aria-hidden="true">Админ</span>{/if}
			</a>
		</li>
	{/each}
	<li class="sign-out">
		<button type="button" aria-disabled={loggingOut} onclick={logout}>
			<Icon name="log-out" size={18} />
			{loggingOut ? 'Выходим…' : 'Выйти'}
		</button>
	</li>
</ul>

<style>
	.identity {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 55px;
		padding: 8px 10px 12px;
		border-bottom: 1px solid var(--line);
		margin-block-end: 4px;
		font-size: 0.9375rem;
		overflow-wrap: anywhere;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	a,
	button {
		display: flex;
		align-items: center;
		gap: 10px;
		inline-size: 100%;
		min-block-size: 44px;
		padding: 8px 10px;
		border-radius: 8px;
		font-size: 0.875rem;
		font-weight: 700;
		text-decoration: none;
	}

	a:hover,
	a[aria-current='page'],
	button:hover:not([aria-disabled='true']) {
		background: var(--surface);
	}

	a:focus-visible,
	button:focus-visible {
		outline-offset: -3px;
	}

	.badge {
		margin-inline-start: auto;
		padding: 2px 7px;
		border-radius: 5px;
		background: var(--blue-soft);
		color: var(--blue-hover);
		font-size: 0.6875rem;
		font-weight: 800;
	}

	.sign-out {
		border-top: 1px solid var(--line);
		margin-block-start: 4px;
		padding-block-start: 4px;
	}

	button {
		border: 0;
		background: transparent;
		color: var(--error);
		cursor: pointer;
	}

	button[aria-disabled='true'] {
		opacity: 0.65;
		cursor: wait;
	}
</style>

<script lang="ts">
	import './layout.css';
	import { afterNavigate, goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { studioAccountFailure } from '#lib/api/client.js';
	import { isActionLinkRoute, isEmailChangeRoute } from '#lib/auth/navigation.js';
	import Header from '#lib/components/Header.svelte';
	import ModerationNotice from '#lib/moderation/ModerationNotice.svelte';
	import '@fontsource-variable/manrope';
	import favicon from '#lib/assets/favicon.svg';
	import type { LayoutProps } from './$types';
	import type { StudioAccess } from './studio/+layout.js';
	import { onMount } from 'svelte';
	import { Session, setSession } from '#lib/session.svelte.js';

	let { children }: LayoutProps = $props();
	const session = new Session(
		() => invalidate('studio:profile'),
		() => {
			const access: StudioAccess | undefined = page.data.access;
			return access?.state === 'ready' ? access.ownerId : undefined;
		},
		() => {
			const route = page.route.id;
			if (
				isActionLinkRoute(route) ||
				route === '/settings' ||
				route === '/notifications' ||
				route?.startsWith('/(reader)/') ||
				route === '/admin' ||
				route?.startsWith('/admin/')
			)
				return;
			void goto(resolve('/login'), { replace: true });
		}
	);
	setSession(session);
	onMount(() => {
		const recoverStudio = (event: Event) => {
			const ownerId = (event as CustomEvent<string | null>).detail ?? session.user?.id;
			if (ownerId !== undefined) session.recheckStudio(ownerId);
		};
		window.addEventListener(studioAccountFailure, recoverStudio);
		updateVisibility();
		void session.refresh();
		return () => {
			session.notifications.setOwner(undefined);
			window.removeEventListener(studioAccountFailure, recoverStudio);
		};
	});
	afterNavigate(({ type }) => {
		if (type === 'popstate') void session.refresh();
	});

	function updateVisibility() {
		session.notifications.setVisible(!document.hidden);
	}
</script>

<svelte:document onvisibilitychange={updateVisibility} />
<svelte:window
	onfocus={() => {
		updateVisibility();
		void session.refresh();
	}}
	onpageshow={(event) => {
		if (event.persisted) void session.refresh();
	}}
/>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<ModerationNotice>
	{#if !page.error && !isEmailChangeRoute(page.route.id)}<Header />{/if}
	{@render children()}
</ModerationNotice>

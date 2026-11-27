<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { currentPath } from '#lib/auth/navigation.js';
	import { getSession } from '#lib/session.svelte.js';
	import { isReaderTab } from '#lib/reader/navigation.js';
	import { readerLogin } from '#lib/reader/requests.js';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import type { LayoutProps } from './$types';
	import './reader.css';

	let { children }: LayoutProps = $props();
	const session = getSession();

	let loginHref = $derived(readerLogin(currentPath(page.url)));

	function redirectGuest() {
		void goto(loginHref, { replaceState: true });
	}
</script>

<svelte:head><meta name="robots" content="noindex" /></svelte:head>

<div class={{ 'reader-surface': isReaderTab(page.route.id) }}>
	{#if session.user}
		{#key session.user.id}
			{@render children()}
		{/key}
	{:else}
		<main
			id="main"
			class="shell simple-page reader-page"
			{@attach session.ready && !session.loggingOut ? redirectGuest : undefined}
		>
			<ReaderSkeleton label="Проверяем вход…" />
		</main>
	{/if}
</div>

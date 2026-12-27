<script lang="ts">
	import type { Snippet } from 'svelte';
	import { continueAfterAuth } from '#lib/auth/navigation.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { requestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';

	let { title, next, children }: { title: string; next?: string; children: Snippet } = $props();
	const session = getSession();

	function redirectSignedIn() {
		void continueAfterAuth(next);
	}
</script>

<svelte:head>
	<title>{title} — etheyl</title>
	<meta name="robots" content="noindex" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<main id="main" class="shell simple-page">
	{#if session.user}
		<div {@attach redirectSignedIn}></div>
	{:else if session.refreshIssue}
		<ReaderIssue issue={requestIssue(session.refreshIssue)} retry={() => void session.refresh()} />
	{:else if session.verified}
		{@render children()}
	{:else}
		<p role="status">Проверяем сеанс…</p>
		<noscript
			><p class="feedback">Для работы с аккаунтом включите JavaScript в браузере.</p></noscript
		>
	{/if}
</main>

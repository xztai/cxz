<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { api, ApiError } from '#lib/api/client.js';
	import { requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import AuthorProfileView from './AuthorProfileView.svelte';
	import type { PageProps } from './$types';

	const session = getSession();
	let { data }: PageProps = $props();
	let author = $state.raw<Awaited<ReturnType<typeof api.author>> | null>(null);
	let issue = $state.raw<RequestIssue | null>(null);
	let retryCount = $state(0);
	let isOwner = $derived(
		!!author && session.user?.nickname.toLowerCase() === author.profile.nickname.toLowerCase()
	);

	$effect(loadProfile);

	function showNotFound() {
		void goto(resolve('/404'), { replaceState: true });
	}

	function loadProfile() {
		const nickname = data.nickname;
		// Track retries even when the route parameter is unchanged.
		void retryCount;
		const controller = new AbortController();
		author = null;
		issue = null;
		void load(nickname, controller.signal);
		return () => controller.abort();
	}

	async function load(nickname: string, signal: AbortSignal) {
		try {
			const result = await api.author(nickname, signal);
			if (!signal.aborted) author = result;
		} catch (error) {
			if (signal.aborted) return;
			if (error instanceof ApiError && error.status === 404) showNotFound();
			else issue = requestIssue(error);
		}
	}
</script>

<svelte:head>
	<title>{author?.profile.displayName ?? 'Страница автора'} — etheyl</title>
</svelte:head>

<AuthorProfileView
	mode="public"
	profile={author?.profile ?? null}
	tiers={author?.tiers}
	publishedNickname={author?.profile.nickname ?? null}
	{isOwner}
	{issue}
	onRetry={() => retryCount++}
	onMissing={showNotFound}
/>

<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { api, ApiError, type PostSummary, type Tier } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import {
		appendUnique,
		maxOffset,
		requestIssue,
		type RequestIssue
	} from '#lib/reader/requests.js';
	import AuthorPostCard from './AuthorPostCard.svelte';
	import AuthorSkeleton from './AuthorSkeleton.svelte';

	let {
		nickname,
		tiers,
		preview = false,
		onMissing
	}: {
		nickname: string | null;
		tiers: Tier[];
		preview?: boolean;
		onMissing?: () => void;
	} = $props();
	let tierNames = $derived(new Map(tiers.map((tier) => [tier.id, tier.name])));
	let posts = $state.raw<PostSummary[]>([]);
	let hasMore = $state(true);
	let busy = $state(true);
	let initial = $state(true);
	let issue = $state.raw<RequestIssue | null>(null);
	let waiting = $state(false);
	let nextOffset = 0;
	const controller = new AbortController();

	onMount(() => {
		void loadPosts();
		return () => controller.abort();
	});

	async function loadPosts(trigger?: HTMLButtonElement) {
		if (!nickname || (trigger && busy) || waiting || !hasMore) return;
		busy = true;
		issue = null;
		const previousCount = posts.length;
		const section = trigger?.closest('section');
		const initialFocus = document.activeElement;
		try {
			const result = await api.authorPosts(nickname, nextOffset, controller.signal);
			if (controller.signal.aborted) return;
			posts = appendUnique(posts, result.posts);
			nextOffset += result.posts.length;
			hasMore = result.hasMore && result.posts.length > 0 && nextOffset <= maxOffset;
		} catch (error) {
			if (!controller.signal.aborted) {
				if (error instanceof ApiError && error.status === 404 && onMissing) onMissing();
				else issue = requestIssue(error);
			}
			return;
		} finally {
			if (!controller.signal.aborted) {
				busy = false;
				initial = false;
			}
		}

		if (trigger && section) {
			await tick();
			if (controller.signal.aborted) return;
			const focused = document.activeElement;
			if (focused === initialFocus || focused === trigger || focused === document.body) {
				const firstNew = section.querySelector('ul')?.children[previousCount]?.querySelector('a');
				(firstNew ?? (hasMore ? trigger : section.querySelector('h2')))?.focus();
			}
		}
	}
</script>

<section aria-labelledby="author-posts-heading">
	<h2 id="author-posts-heading" tabindex="-1">Публикации</h2>
	<div aria-busy={!!nickname && busy}>
		{#if posts.length}
			<ul class="posts">
				{#each posts as post (post.id)}
					<AuthorPostCard {post} tierName={tierNames.get(post.minimumTierId ?? '')} {preview} />
				{/each}
			</ul>
		{:else if nickname && busy}
			<AuthorSkeleton kind="posts" />
			<span class="sr-only" role="status">Загружаем публикации…</span>
		{:else if !issue && (!nickname || !hasMore)}
			<p class="empty">Пока нет публикаций</p>
		{/if}
	</div>
	{#if issue}<ReaderIssue {issue} bind:waiting />{/if}
	{#if hasMore && !initial}
		<button
			class="button button-outline more"
			type="button"
			disabled={waiting}
			aria-disabled={busy || waiting}
			onclick={(event) => void loadPosts(event.currentTarget)}
		>
			{#if busy}
				Загружаем…
			{:else if issue}
				Повторить
			{:else}
				Показать ещё <Icon name="chevron" size={16} />
			{/if}
		</button>
	{/if}
</section>

<style>
	h2 {
		margin: 0 0 14px;
		font-size: clamp(1.5rem, 3vw, 1.8125rem);
		line-height: 1.2;
		font-weight: 800;
		letter-spacing: -0.025em;
		scroll-margin-top: var(--author-scroll-margin, 0px);
	}
	.posts,
	.empty {
		margin: 0;
		border: 1px solid var(--line);
		border-radius: 16px;
	}
	.posts {
		list-style: none;
		padding: 0;
	}
	.empty {
		padding: 16px 18px;
		color: var(--muted);
		background: var(--surface);
	}
	.more {
		margin-top: 14px;
		min-height: 44px;
		padding: 9px 16px;
	}
	.more[aria-disabled='true'] {
		cursor: wait;
	}
</style>

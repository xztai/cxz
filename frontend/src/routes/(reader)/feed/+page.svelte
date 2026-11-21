<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount, untrack } from 'svelte';
	import { api, type FeedPost } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderNav from '#lib/reader/ReaderNav.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import { formatDate } from '#lib/reader/format.js';
	import { PagedList } from '#lib/reader/paged-list.svelte.js';
	import { handleUnauthorized } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';

	const session = getSession();
	const ownerId = session.user?.id;
	const authorTiers = new SvelteMap<string, ReadonlyMap<string, string>>();
	const queued = new SvelteSet<string>();
	const queue: string[] = [];
	let inFlight = 0;
	const authors = new AbortController();

	function fetchNextAuthor() {
		while (queue.length && inFlight < 3 && !authors.signal.aborted) {
			const nickname = queue.shift()!;
			inFlight++;
			void api
				.author(nickname, authors.signal)
				.then(
					({ tiers }) => {
						if (!authors.signal.aborted)
							authorTiers.set(nickname, new Map(tiers.map((tier) => [tier.id, tier.name])));
					},
					() => {
						// Tier names are optional enrichment. Keep the teaser and access state.
					}
				)
				.finally(() => {
					inFlight--;
					fetchNextAuthor();
				});
		}
	}

	function enqueue(nickname: string) {
		if (queued.has(nickname)) return;
		queued.add(nickname);
		queue.push(nickname);
		fetchNextAuthor();
	}

	const authorTargets = new WeakMap<Element, string>();
	let authorObserver: IntersectionObserver | undefined;

	function observeAuthor(element: HTMLElement, nickname: string) {
		if (untrack(() => queued.has(nickname))) return;
		if (typeof IntersectionObserver === 'undefined') {
			untrack(() => enqueue(nickname));
			return;
		}
		authorObserver ??= new IntersectionObserver(
			(entries, observer) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					observer.unobserve(entry.target);
					const author = authorTargets.get(entry.target);
					if (author) enqueue(author);
				}
			},
			{ rootMargin: '160px' }
		);
		authorTargets.set(element, nickname);
		authorObserver.observe(element);
		return () => authorObserver?.unobserve(element);
	}

	const list = new PagedList<FeedPost, string | null>(
		null,
		async (cursor, signal) => {
			const result = await api.feed(cursor, signal);
			return { items: result.posts, next: result.nextCursor === cursor ? null : result.nextCursor };
		},
		(error) => handleUnauthorized(error, session, ownerId)
	);

	onMount(() => {
		void list.load();
		return () => {
			list.dispose();
			authors.abort();
			authorObserver?.disconnect();
		};
	});

	function observeNext(element: HTMLElement) {
		if (typeof IntersectionObserver === 'undefined') return;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry?.isIntersecting) void list.load();
			},
			{ rootMargin: '160px' }
		);
		observer.observe(element);
		return () => observer.disconnect();
	}
</script>

<svelte:head><title>Лента — etheyl</title></svelte:head>
<SiteHeader />

<main id="main" class="shell simple-page reader-page reader-narrow">
	<ReaderNav current="feed" />
	<h1>Лента</h1>
	<div class="reader-list" aria-busy={list.busy}>
		{#each list.items as post (post.id)}
			{@const tiers = authorTiers.get(post.authorNickname)}
			{@const tier = post.minimumTierId === null ? 'Публично' : tiers?.get(post.minimumTierId)}
			<article
				class="reader-panel post"
				{@attach post.minimumTierId === null
					? undefined
					: (element) => observeAuthor(element, post.authorNickname)}
			>
				<div class="metadata">
					<a
						class="reader-link author"
						href={resolve('/authors/[nickname]', { nickname: post.authorNickname })}
					>
						{post.authorName}
					</a>
					<time datetime={post.publishedAt}>{formatDate(post.publishedAt)}</time>
				</div>
				<h2>
					<a
						class="post-link"
						aria-label={post.canRead ? `Читать «${post.title}»` : undefined}
						href={resolve('/posts/[id]', { id: post.id })}>{post.title}</a
					>
				</h2>
				<p class="teaser">{post.teaser}</p>
				<div class="post-footer">
					{#if tier || tiers}<span class="tier">{tier ?? 'Закрытый уровень'}</span>{/if}
					{#if post.canRead}
						<span class="button button-outline read" aria-hidden="true"
							>Читать <Icon name="arrow" size={16} /></span
						>
					{:else}
						<span class="locked">
							<Icon name="lock" size={16} />
							{!tier || post.minimumTierId === null ? 'Закрытый пост' : `Нужен уровень ${tier}`}
						</span>
					{/if}
				</div>
			</article>
		{/each}
		{#if list.busy}
			<ReaderSkeleton rows={list.items.length ? 1 : 3} label="Загружаем ленту…" />
		{/if}
	</div>
	{#if list.issue}
		<ReaderIssue issue={list.issue} retry={() => void list.load()} />
	{:else if list.done && !list.items.length}
		<div class="reader-panel reader-empty">
			<p>Подпишитесь на авторов</p>
			<a class="button button-primary" href={resolve('/')}>Найти авторов</a>
		</div>
	{:else if list.done}
		<p class="reader-pagination reader-muted">Вы дошли до конца</p>
	{:else if !list.busy || list.items.length}
		<div class="reader-pagination" {@attach list.busy ? undefined : observeNext}>
			<button
				class="button button-outline"
				type="button"
				disabled={list.busy}
				onclick={() => void list.load()}>Показать ещё</button
			>
		</div>
	{/if}
</main>

<style>
	.post {
		position: relative;
	}
	.post:hover,
	.post:focus-within {
		border-color: #bdc3d3;
	}
	.metadata,
	.post-footer {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		font-size: 14px;
		color: var(--muted);
	}
	.author {
		position: relative;
		z-index: 1;
	}
	h2 {
		font-size: 19px;
		font-weight: 800;
		margin: 10px 0 6px;
	}
	.post-link::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: 16px;
	}
	.post-link:focus-visible::after {
		outline: 3px solid var(--blue);
		outline-offset: 2px;
	}
	.post-link:hover {
		text-decoration: underline;
	}
	.teaser {
		margin: 0 0 14px;
		color: var(--muted);
		font-size: 14px;
		white-space: pre-wrap;
	}
	.tier {
		padding: 4px 9px;
		border-radius: 8px;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.read,
	.locked {
		margin-left: auto;
	}
	.read {
		min-height: 36px;
		padding: 4px 12px;
		font-size: 14px;
	}
	.locked {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
</style>

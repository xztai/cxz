<script lang="ts">
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { onMount, tick, untrack } from 'svelte';
	import { SvelteMap, SvelteSet, SvelteURLSearchParams } from 'svelte/reactivity';
	import { api, ApiError, type FeedAuthor, type FeedQuery } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderNav from '#lib/reader/ReaderNav.svelte';
	import {
		appendUnique,
		handleUnauthorized,
		requestIssue,
		type RequestIssue
	} from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { nicknameError } from '#lib/validation.js';
	import FeedCard from './FeedCard.svelte';
	import FeedFilters from './FeedFilters.svelte';
	import FeedSkeleton from './FeedSkeleton.svelte';

	type Filters = Pick<FeedQuery, 'author' | 'accessibleOnly'>;

	function readFilters(url: typeof page.url): Filters {
		const author = url.searchParams.get('author');
		return {
			author: author && !nicknameError(author) ? author.toLowerCase() : undefined,
			accessibleOnly: url.searchParams.get('accessible') === '1' || undefined
		};
	}

	function filterKey({ author, accessibleOnly }: Filters) {
		return JSON.stringify([author, accessibleOnly]);
	}

	const session = getSession();
	const ownerId = untrack(() => session.user?.id);
	const cache = session.readerFeed;
	const initialFilters = untrack(() => readFilters(navigating.to?.url ?? page.url));
	const initialFeed = untrack(() =>
		navigating.type === 'popstate' ? cache.restore(filterKey(initialFilters)) : undefined
	);
	const revision = cache.revision;

	let filters = $state.raw(initialFilters);
	let restored = $state.raw(initialFeed);
	let authors = $state.raw<FeedAuthor[]>(initialFeed?.authors ?? []);
	let posts = $state.raw(initialFeed?.posts ?? []);
	let nextCursor = $state(initialFeed?.nextCursor ?? null);
	let loadedAt = $state(initialFeed?.loadedAt);
	let restoring = $state(!!initialFeed);
	let busy = $state(!initialFeed);
	let issue = $state.raw<RequestIssue | null>(initialFeed?.issue ?? null);
	let announcement = $state('');
	let list: HTMLUListElement | undefined;
	let request: AbortController | undefined;
	const done = $derived(loadedAt !== undefined && nextCursor === null);
	const plurals = new Intl.PluralRules('ru');

	function changeFilters(next: Filters, reset = false) {
		if (filterKey(next) === filterKey(filters)) return;
		const query = new SvelteURLSearchParams(page.url.search);
		query.delete('author');
		query.delete('accessible');
		if (next.author) query.set('author', next.author);
		if (next.accessibleOnly) query.set('accessible', '1');
		const route = query.size ? (`/(reader)/feed?${query}` as const) : '/(reader)/feed';
		void goto(resolve(route), { reset });
	}

	async function loadAuthors(signal: AbortSignal) {
		try {
			const result = await api.feedAuthors(signal);
			if (!signal.aborted && ownerId === session.user?.id) authors = result.authors;
		} catch (error) {
			if (!signal.aborted) handleUnauthorized(error, session, ownerId);
		}
	}

	async function load(manual = false) {
		if (request || done || (issue && Date.now() < issue.retryAt)) return;
		const controller = new AbortController();
		request = controller;
		const cursor = nextCursor;
		const key = filterKey(filters);
		busy = true;
		issue = null;
		announcement = '';
		let firstAdded: string | undefined;
		try {
			const page = await api.feed({ ...filters, cursor: cursor ?? undefined }, controller.signal);
			if (controller.signal.aborted || ownerId !== session.user?.id) return;
			const previousCount = posts.length;
			posts = appendUnique(posts, page.posts);
			nextCursor = cursor === page.nextCursor ? null : page.nextCursor;
			loadedAt ??= Date.now();
			const count = posts.length - previousCount;
			firstAdded = posts[previousCount]?.id;
			if (cursor !== null && count) {
				const plural = plurals.select(count);
				const noun =
					plural === 'one' ? 'публикация' : plural === 'few' ? 'публикации' : 'публикаций';
				announcement = `Загружено ещё ${count} ${noun}`;
			}
		} catch (error) {
			if (!controller.signal.aborted && !handleUnauthorized(error, session, ownerId)) {
				const unavailable = error instanceof ApiError && error.status === 503;
				issue = requestIssue(
					error,
					unavailable ? 'Лента временно недоступна. Попробуйте позже.' : undefined
				);
			}
		} finally {
			if (request === controller) {
				busy = false;
				request = undefined;
			}
		}
		if (manual && firstAdded) {
			await tick();
			if (key === filterKey(filters)) {
				findPost(firstAdded)?.querySelector<HTMLAnchorElement>('h2 a')?.focus();
			}
		}
	}

	function trackList(element: HTMLUListElement) {
		list = element;
		return () => (list = undefined);
	}

	function findPost(id: string) {
		return list?.querySelector<HTMLLIElement>(`li[data-post-id="${CSS.escape(id)}"]`);
	}

	beforeNavigate(({ to, willUnload }) => {
		if (willUnload || to?.route.id === '/(reader)/feed' || loadedAt === undefined || !list) return;
		const itemHeights: Record<string, number> = Object.create(null);
		let anchor: { id: string; top: number } | undefined;
		for (const item of list.querySelectorAll<HTMLLIElement>('li[data-post-id]')) {
			const id = item.dataset.postId;
			if (!id) continue;
			const { height, bottom, top } = item.getBoundingClientRect();
			itemHeights[id] = height;
			if (!anchor && bottom > 0) anchor = { id, top };
		}
		cache.save(revision, {
			filterKey: filterKey(filters),
			authors,
			posts,
			nextCursor,
			loadedAt,
			scrollY: window.scrollY,
			anchor,
			itemHeights,
			issue
		});
	});

	afterNavigate(({ type }) => {
		const next = readFilters(page.url);
		if (filterKey(next) !== filterKey(filters)) {
			request?.abort();
			request = undefined;
			filters = next;
			restored = undefined;
			restoring = false;
			posts = [];
			nextCursor = null;
			loadedAt = undefined;
			issue = null;
			void load();
			return;
		}
		if (type !== 'popstate' || !restoring || !restored) return;
		const anchor = restored.anchor;
		const item = anchor && findPost(anchor.id);
		// SvelteKit restores the scroll offset first. Align to the same post even
		// when previously skipped content or a viewport resize changes the layout.
		const top =
			item && anchor
				? window.scrollY + item.getBoundingClientRect().top - anchor.top
				: restored.scrollY;
		window.scrollTo({ top, behavior: 'instant' });
		restoring = false;
	});

	onMount(() => {
		const authorsRequest = new AbortController();
		void loadAuthors(authorsRequest.signal);
		if (!initialFeed) void load();
		return () => {
			authorsRequest.abort();
			request?.abort();
			authorObserver?.disconnect();
			authorObserver = undefined;
			cache.stopAuthorLoads();
		};
	});

	const authorTargets = new WeakMap<Element, string>();
	const visibleAuthors = new SvelteMap<string, SvelteSet<Element>>();
	let authorObserver: IntersectionObserver | undefined;

	function hideAuthor(element: Element, nickname: string) {
		const cards = visibleAuthors.get(nickname);
		cards?.delete(element);
		if (cards?.size === 0) visibleAuthors.delete(nickname);
	}

	function observeAuthor(element: HTMLElement, nickname: string, hasTier: boolean) {
		if (typeof IntersectionObserver === 'undefined') {
			if (hasTier) cache.loadAuthor(nickname);
			return;
		}
		authorObserver ??= new IntersectionObserver((entries, observer) => {
			if (observer !== authorObserver || ownerId !== session.user?.id) return;
			const entering = new SvelteSet<string>();
			for (const { target, isIntersecting } of entries) {
				const author = authorTargets.get(target);
				if (!author) continue;
				if (isIntersecting) {
					let cards = visibleAuthors.get(author);
					if (!cards) visibleAuthors.set(author, (cards = new SvelteSet()));
					cards.add(target);
					entering.add(author);
				} else {
					hideAuthor(target, author);
				}
			}
			for (const author of entering) {
				cache.loadAuthor(author, () => visibleAuthors.has(author));
			}
		});
		authorTargets.set(element, nickname);
		authorObserver.observe(element);
		return () => {
			authorObserver?.unobserve(element);
			authorTargets.delete(element);
			hideAuthor(element, nickname);
		};
	}

	function observeNext(element: HTMLElement) {
		if (typeof IntersectionObserver === 'undefined') return;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry?.isIntersecting && !element.matches(':focus-visible')) void load();
			},
			{ rootMargin: '400px' }
		);
		observer.observe(element);
		return () => observer.disconnect();
	}
</script>

<svelte:head><title>Лента — etheyl</title></svelte:head>

<main id="main" class="shell simple-page reader-page reader-tab-page">
	<ReaderNav current="feed" />
	<FeedFilters
		{authors}
		author={filters.author}
		accessibleOnly={!!filters.accessibleOnly}
		onAuthor={(author) => changeFilters({ ...filters, author })}
		onAccess={() =>
			changeFilters({ ...filters, accessibleOnly: !filters.accessibleOnly || undefined })}
	/>

	{#if busy && !posts.length}<FeedSkeleton />{/if}
	<ul role="list" class="posts" {@attach trackList} aria-label="Публикации" aria-busy={busy}>
		{#each posts as post (post.id)}
			{@const height = restored?.itemHeights[post.id]}
			<li
				data-post-id={post.id}
				style:--post-height={height === undefined ? undefined : height + 'px'}
				{@attach (element) =>
					observeAuthor(element, post.authorNickname, post.minimumTierId !== null)}
			>
				<FeedCard
					{post}
					tiers={cache.tierNames(post.authorNickname)}
					avatar={cache.avatar(post.authorNickname)}
				/>
			</li>
		{/each}
	</ul>

	<div class="feed-footer">
		{#if issue}
			<ReaderIssue {issue} retry={() => void load(true)} />
		{:else if done && !posts.length && (filters.author || filters.accessibleOnly)}
			<section class="empty filtered" aria-labelledby="feed-empty">
				<h2 id="feed-empty">Постов пока нет</h2>
				<p>Попробуйте изменить фильтры</p>
				<button class="button button-outline" type="button" onclick={() => changeFilters({}, true)}
					>Сбросить фильтры</button
				>
			</section>
		{:else if done && !posts.length}
			<section class="empty" aria-labelledby="feed-empty">
				<span class="empty-icon"><Icon name="post" size={28} /></span>
				<h2 id="feed-empty">Здесь появятся публикации ваших авторов</h2>
				<div class="empty-actions">
					<a class="button button-primary" href={resolve('/authors')}>Найти авторов</a>
					<a class="button button-outline" href={resolve('/(reader)/subscriptions')}>Мои подписки</a
					>
				</div>
			</section>
		{:else if done}
			<div class="feed-end">
				<p>Вы дошли до конца</p>
				<a class="reader-link" href={resolve('/authors')}>Найти авторов</a>
			</div>
		{/if}

		<button
			class="button button-outline more"
			type="button"
			hidden={done || !!issue || loadedAt === undefined}
			aria-disabled={busy}
			{@attach !restoring && !busy && !done && !issue && loadedAt !== undefined
				? observeNext
				: undefined}
			onclick={() => void load(true)}
		>
			{#if busy}<span class="spinner" aria-hidden="true"></span>{/if}
			<span>Показать ещё</span>
		</button>
		{#if busy && posts.length}<span class="sr-only" role="status">Загружаем публикации…</span>{/if}
	</div>
	<p class="sr-only" aria-live="polite" aria-atomic="true">{announcement}</p>
</main>

<style>
	.posts {
		display: grid;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.posts > li {
		content-visibility: auto;
		/* Keep the saved layout while offscreen cards are still skipped on Back. */
		contain-intrinsic-size: auto var(--post-height, 132px);
	}
	.feed-footer {
		display: grid;
		justify-items: center;
		text-align: center;
		margin-top: 16px;
	}
	.more[hidden] {
		display: none;
	}
	.more[aria-disabled='true'] {
		cursor: wait;
	}
	.spinner {
		width: 16px;
		height: 16px;
		border: 2px solid var(--line);
		border-top-color: var(--blue);
		border-radius: 50%;
		animation: spin 0.75s linear infinite;
	}
	.feed-end {
		color: var(--muted);
	}
	.feed-end p {
		margin: 0;
	}
	.feed-end a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.empty {
		display: grid;
		justify-items: center;
		gap: 16px;
		width: 100%;
		padding: clamp(24px, 7vw, 56px) 16px;
		border-radius: 16px;
		border: 1px solid var(--line);
		background: var(--white);
	}
	.empty-icon {
		display: grid;
		width: 52px;
		height: 52px;
		place-items: center;
		border-radius: 12px;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.empty h2 {
		max-width: 390px;
		margin: 0;
		font-size: clamp(1.25rem, 3.3vw, 1.5rem);
		font-weight: 800;
		line-height: 1.35;
	}
	.empty.filtered {
		width: min(100%, 340px);
		gap: 12px;
		padding-block: 40px;
		border-radius: 12px;
	}
	.filtered h2 {
		font-size: 18px;
	}
	.filtered p {
		margin: 0;
		color: var(--muted);
		font-size: 14px;
	}
	.filtered .button {
		min-height: 44px;
		padding: 8px 16px;
		color: var(--blue-hover);
	}
	.empty-actions {
		display: flex;
		justify-content: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	@keyframes spin {
		to {
			transform: rotate(1turn);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spinner {
			animation: none;
		}
	}
</style>

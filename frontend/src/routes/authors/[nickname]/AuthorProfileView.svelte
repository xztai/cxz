<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { resolve } from '$app/paths';
	import type { Profile, Tier } from '#lib/api/client.js';
	import ReportTrigger from '#lib/moderation/ReportTrigger.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { selectableTier } from '#lib/reader/billing.js';
	import type { RequestIssue } from '#lib/reader/requests.js';
	import AuthorPosts from './AuthorPosts.svelte';
	import AuthorSkeleton from './AuthorSkeleton.svelte';
	import AuthorSubscriptions from './AuthorSubscriptions.svelte';
	import ExpandableDescription from './ExpandableDescription.svelte';
	import PublicProfileHeader from './PublicProfileHeader.svelte';

	let {
		mode,
		profile,
		tiers,
		publishedNickname,
		isOwner = false,
		issue,
		onRetry,
		onMissing,
		focusPreview,
		closePreview
	}: {
		mode: 'public' | 'preview';
		profile: Profile | null;
		tiers?: Tier[];
		publishedNickname: string | null;
		isOwner?: boolean;
		issue: RequestIssue | null;
		onRetry: () => void;
		onMissing?: () => void;
		focusPreview?: Attachment<HTMLHeadingElement>;
		closePreview?: (event: MouseEvent) => void;
	} = $props();

	let preview = $derived(mode === 'preview');
	let owner = $derived(!preview && isOwner);
	let minimumPrice = $derived.by(() => {
		const prices = tiers?.filter(selectableTier).map((tier) => tier.priceKopecks);
		return prices?.length ? Math.min(...prices) : undefined;
	});

	function measureSiteHeader(element: HTMLElement) {
		const header = document.querySelector<HTMLElement>('header.site-header');
		if (!header) return;

		const sync = () => {
			const { position } = getComputedStyle(header);
			const height = position === 'fixed' || position === 'sticky' ? header.offsetHeight : 0;
			element.style.setProperty('--measured-header-height', height + 'px');
		};
		sync();
		const resize = new ResizeObserver(sync);
		resize.observe(header);
		window.addEventListener('resize', sync);
		return () => {
			resize.disconnect();
			window.removeEventListener('resize', sync);
		};
	}

	function restoreSection(nav: HTMLElement) {
		const hash = window.location.hash;
		if (!Array.from(nav.querySelectorAll('a')).some((link) => link.hash === hash)) return;
		const heading = document.getElementById(hash.slice(1));
		heading?.focus({ preventScroll: true });
		heading?.scrollIntoView();
	}
</script>

<svelte:element
	this={preview ? 'div' : 'main'}
	id={preview ? undefined : 'main'}
	class="shell simple-page author-page"
	{@attach measureSiteHeader}
>
	{#if preview}
		<div class="profile-bar preview-bar">
			<h2 tabindex="-1" {@attach focusPreview}>Предпросмотр профиля</h2>
			<a href={resolve('/studio/profile')} onclick={closePreview}>Вернуться к редактированию</a>
		</div>
	{:else}
		<a class="profile-bar" href={resolve('/authors')}>Все авторы</a>
	{/if}
	{#if profile}
		{@const hasDescription = !!profile.description.trim()}
		{#key publishedNickname}
			<PublicProfileHeader {profile} isOwner={owner} {minimumPrice} {preview}>
				{#snippet report()}
					<ReportTrigger
						menu
						target={{ type: 'account', nickname: profile.nickname }}
						own={owner}
						{preview}
						onMissing={onRetry}
					/>
				{/snippet}
			</PublicProfileHeader>
			<nav class="author-nav" aria-label="Разделы страницы автора" {@attach restoreSection}>
				<a href={hasDescription ? '#author-about-heading' : '#author-profile-heading'}>О себе</a>
				<a href="#author-tiers-heading">Уровни</a>
				<a href="#author-posts-heading">Публикации</a>
			</nav>
			<div class="author-content">
				{#if hasDescription}
					<section class="about" aria-labelledby="author-about-heading">
						<h2 id="author-about-heading" tabindex="-1">О себе</h2>
						<ExpandableDescription
							text={profile.description}
							lines={4}
							moreLabel="Показать полностью"
						/>
					</section>
				{/if}
				<AuthorSubscriptions {profile} {tiers} isOwner={owner} {preview} {issue} {onRetry} />
				<AuthorPosts nickname={publishedNickname} tiers={tiers ?? []} {preview} {onMissing} />
			</div>
		{/key}
	{:else if issue}
		<h1>Не удалось открыть страницу автора</h1>
		<ReaderIssue {issue} retry={onRetry} />
	{:else}
		<span class="sr-only" role="status">Загружаем страницу автора…</span>
		<div aria-busy="true">
			<AuthorSkeleton kind="profile" />
			<div class="author-content pending">
				<AuthorSkeleton kind="tiers" />
				<AuthorSkeleton kind="posts" />
			</div>
		</div>
	{/if}
</svelte:element>

<style>
	.author-page {
		--author-header-offset: var(--header-height, var(--measured-header-height, 0px));
		--author-nav-height: 54px;
		--author-scroll-margin: calc(var(--author-header-offset) + var(--author-nav-height));
		max-width: 1120px;
		padding-top: 12px;
	}
	.profile-bar {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		margin-bottom: 6px;
		color: var(--blue-hover);
		font-size: 0.875rem;
		font-weight: 700;
	}
	a.profile-bar:hover,
	.preview-bar a:hover {
		text-decoration: underline;
	}
	.preview-bar {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		line-height: 1.35;
	}
	.preview-bar h2 {
		margin: 0;
		color: var(--ink);
		font-size: inherit;
		font-weight: 800;
		text-wrap: wrap;
	}
	.preview-bar a {
		display: flex;
		min-height: 44px;
		align-items: center;
		text-align: end;
	}
	.author-nav {
		position: sticky;
		z-index: 1;
		top: var(--author-header-offset);
		display: flex;
		align-items: center;
		gap: clamp(4px, 2vw, 20px);
		min-height: var(--author-nav-height);
		margin-top: 16px;
		padding-block: 4px;
		border-block: 1px solid var(--line);
		background: var(--white);
	}
	.author-nav a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding-inline: 10px;
		border-radius: 8px;
		color: var(--ink);
		font-size: 0.875rem;
		font-weight: 800;
		text-decoration: none;
	}
	.author-nav a:hover {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.author-nav a:focus-visible {
		outline-offset: -3px;
	}
	.author-content {
		display: grid;
		gap: 32px;
		margin-top: 22px;
	}
	.about {
		--description-size: 1rem;
		max-width: 75ch;
	}
	.about h2 {
		margin: 0 0 8px;
		font-size: 1.375rem;
		font-weight: 800;
		line-height: 1.25;
		scroll-margin-top: var(--author-scroll-margin);
	}
	.author-page :global(#author-profile-heading) {
		scroll-margin-top: var(--author-scroll-margin);
	}
	.pending {
		margin-top: 48px;
	}
</style>

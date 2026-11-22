<script lang="ts">
	import { resolve } from '$app/paths';
	import type { FeedPost } from '#lib/api/client.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import type { TierNames } from '#lib/reader/feed-cache.js';
	import { accessLabel, formatFeedDate } from './format.js';

	let { post, tiers }: { post: FeedPost; tiers?: TierNames } = $props();
	const date = $derived(formatFeedDate(post.publishedAt));
	const access = $derived(accessLabel(post, tiers));
	const accessId = $derived(`feed-access-${post.id}`);
	const teaser = $derived(post.teaser.replace(/\s+/g, ' ').trim());
</script>

<article class={{ locked: access.kind === 'locked' }}>
	<div class="metadata">
		<div class="byline">
			<a
				class="author"
				href={resolve('/authors/[nickname]', { nickname: post.authorNickname })}
				title={post.authorName}
			>
				<!-- Initials avoid private, no-store image requests for repeated authors in the feed. -->
				<Avatar image={null} name={post.authorName} nickname={post.authorNickname} size={26} />
				<span>{post.authorName}</span>
			</a>
			{#if date && post.publishedAt}
				<span aria-hidden="true">·</span>
				<time datetime={post.publishedAt} title={date.title}>{date.text}</time>
			{/if}
		</div>
		<span class={['access', access.kind]} id={accessId} title={access.text}>
			{#if access.kind !== 'accessible'}
				<Icon name={access.kind === 'locked' ? 'lock' : 'eye'} size={14} />
			{/if}
			<span class="access-text">{access.text}</span>
		</span>
	</div>

	<h2>
		<a
			class="post-link"
			href={resolve('/posts/[id]', { id: post.id })}
			title={post.title}
			aria-describedby={accessId}>{post.title}</a
		>
	</h2>
	{#if teaser}<p>{teaser}</p>{/if}
</article>

<style>
	article {
		position: relative;
		display: grid;
		gap: 4px;
		padding: 4px 16px 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--white);
		transition: border-color 0.16s ease;
	}
	article.locked {
		background: var(--surface);
	}
	article:hover {
		border-color: var(--outline-line, #bdc3d3);
	}
	article:focus-within {
		outline: 3px solid var(--blue);
		outline-offset: -3px;
	}
	.metadata,
	.byline,
	.author,
	.access {
		display: flex;
		align-items: center;
		min-width: 0;
	}
	.metadata {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 220px);
		gap: 8px 16px;
		min-height: 44px;
		color: var(--muted);
		font-size: 13px;
	}
	.byline,
	.author {
		gap: 8px;
	}
	.author {
		position: relative;
		z-index: 1;
		min-width: 44px;
		min-height: 44px;
		color: var(--ink);
		font-weight: 700;
		text-decoration: none;
		--avatar-radius: 7px;
		--avatar-font-size: 11px;
	}
	.author:hover,
	.author:focus-visible {
		text-decoration: underline;
	}
	.author:focus-visible {
		border-radius: 7px;
		outline-offset: -2px;
	}
	.author span,
	.access-text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	time {
		white-space: nowrap;
	}
	.access {
		justify-self: end;
		gap: 5px;
		max-width: 220px;
		min-height: 26px;
		padding: 2px 8px;
		border: 1px solid var(--line);
		border-radius: 7px;
		background: var(--white);
		color: var(--muted);
		font-size: 12px;
		font-weight: 700;
	}
	.access :global(svg) {
		flex: none;
	}
	.access.public {
		background: var(--surface);
	}
	.access.accessible {
		border-color: var(--blue-soft);
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	h2 {
		margin: 0;
		color: var(--ink);
		font-size: clamp(18px, 2.6vw, 21px);
		font-weight: 800;
		letter-spacing: -0.02em;
		line-height: 1.32;
		text-wrap: wrap;
	}
	.post-link,
	p {
		display: -webkit-box;
		overflow: hidden;
		overflow-wrap: anywhere;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
	.post-link {
		text-decoration: none;
	}
	.post-link::after {
		position: absolute;
		inset: 0;
		border-radius: inherit;
		content: '';
	}
	.post-link:focus-visible {
		outline: none;
	}
	article:hover .post-link,
	.post-link:focus-visible {
		text-decoration: underline;
	}
	p {
		margin: 0;
		color: var(--muted);
		font-size: 14px;
		line-height: 1.55;
	}
	@media (max-width: 540px) {
		article {
			padding-inline: 12px;
		}
		.metadata {
			grid-template-columns: minmax(0, 1fr);
			row-gap: 0;
			margin-bottom: 4px;
		}
		.access {
			justify-self: start;
			max-width: 100%;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		article {
			transition: none;
		}
	}
</style>

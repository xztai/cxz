<script lang="ts">
	import { resolve } from '$app/paths';
	import type { FeedPost, Profile } from '#lib/api/client.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import type { TierNames } from '#lib/reader/feed-cache.js';
	import { accessLabel, feedTier, formatFeedDate, formatFeedMedia } from './format.js';

	let {
		post,
		tiers,
		avatar = null
	}: { post: FeedPost; tiers?: TierNames; avatar?: Profile['avatar'] } = $props();
	const date = $derived(formatFeedDate(post.publishedAt));
	const access = $derived(accessLabel(post, tiers));
	const accessId = $derived(`feed-access-${post.id}`);
	const teaser = $derived(post.teaser.replace(/\s+/g, ' ').trim());
	const preview = $derived(post.canRead ? post.previewThumbnailUrl : null);
	const media = $derived(formatFeedMedia(post.mediaSummary));
	const lockedTier = $derived(access.kind === 'locked' ? feedTier(post, tiers) : undefined);
</script>

<article>
	<div class="metadata">
		<div class="byline">
			<a
				class="author"
				href={resolve('/authors/[nickname]', { nickname: post.authorNickname })}
				title={post.authorName}
			>
				<Avatar image={avatar} name={post.authorName} nickname={post.authorNickname} size={26} />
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
			{#if lockedTier}
				<span class="sr-only">{access.text}</span>
				<span class="access-text" aria-hidden="true">{lockedTier}</span>
			{:else}
				<span class="access-text">{access.text}</span>
			{/if}
		</span>
	</div>

	<div class={['post-content', { 'with-preview': !!preview }]}>
		<div class="post-text">
			<h2>
				<a
					class="post-link"
					href={resolve('/posts/[id]', { id: post.id })}
					title={post.title}
					aria-describedby={accessId}>{post.title}</a
				>
			</h2>
			{#if teaser}<p class="teaser">{teaser}</p>{/if}
		</div>
		{#if preview}
			<img
				class="preview"
				src={preview}
				alt=""
				width="160"
				height="100"
				loading="lazy"
				decoding="async"
			/>
		{/if}
	</div>

	{#if media.length || !post.canRead}
		<div class="card-footer">
			{#if media.length}
				<ul class="media" role="list" aria-label="Вложения">
					{#each media as { icon, count, noun } (icon)}
						<li><Icon name={icon} size={14} />{count} {noun}</li>
					{/each}
				</ul>
			{/if}
			{#if !post.canRead}
				<a
					class="upgrade-link"
					href={resolve('/authors/[nickname]#author-tiers-heading', {
						nickname: post.authorNickname
					})}
				>
					Повысить уровень <Icon name="arrow" size={15} />
				</a>
			{/if}
		</div>
	{/if}
</article>

<style>
	article {
		position: relative;
		display: grid;
		gap: 8px;
		padding: 6px 16px 14px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--white);
		transition: border-color 0.16s ease;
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
		border-radius: 7px;
		color: var(--muted);
		font-size: 12px;
		font-weight: 700;
	}
	.access :global(svg) {
		flex: none;
	}
	.access.public {
		padding-inline: 0;
		font-weight: 650;
	}
	.access.accessible {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.access.locked {
		background: #eef0f4;
		color: #51596b;
	}
	.post-content {
		display: grid;
		gap: 12px;
	}
	.post-content.with-preview {
		grid-template-columns: minmax(0, 1fr) 160px;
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
	.teaser {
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
	.teaser {
		margin: 4px 0 0;
		color: var(--muted);
		font-size: 14px;
		line-height: 1.55;
		-webkit-line-clamp: 3;
		line-clamp: 3;
	}
	.preview {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 8 / 5;
		border-radius: 8px;
		background: var(--surface);
		object-fit: cover;
	}
	.card-footer,
	.media {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
	}
	.card-footer {
		gap: 0 16px;
	}
	.media {
		gap: 4px 16px;
		margin: 0;
		padding: 0;
		list-style: none;
		color: var(--muted);
		font-size: 13px;
	}
	.media li {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.upgrade-link {
		position: relative;
		z-index: 1;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		margin-inline-start: auto;
		color: var(--blue-hover);
		font-size: 13px;
		font-weight: 750;
	}
	.upgrade-link:hover {
		text-decoration: underline;
	}
	@media (max-width: 540px) {
		article {
			padding-inline: 12px;
		}
		.metadata {
			grid-template-columns: minmax(0, 1fr);
			row-gap: 0;
		}
		.access {
			justify-self: start;
			max-width: 100%;
		}
		.post-content.with-preview {
			grid-template-columns: minmax(0, 1fr);
		}
		.preview {
			aspect-ratio: 2 / 1;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		article {
			transition: none;
		}
	}
</style>

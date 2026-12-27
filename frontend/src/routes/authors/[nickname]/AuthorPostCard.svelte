<script lang="ts">
	import { resolve } from '$app/paths';
	import type { PostSummary } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { formatPostDate } from '#lib/studio/format.js';

	let {
		post,
		tierName,
		preview = false
	}: { post: PostSummary; tierName?: string; preview?: boolean } = $props();
	const titleId = $props.id();
	const metaId = titleId + '-meta';
</script>

<li>
	<a
		href={preview ? undefined : resolve('/posts/[id]', { id: post.id })}
		role={preview ? 'link' : undefined}
		tabindex={preview ? 0 : undefined}
		aria-disabled={preview || undefined}
		aria-labelledby={titleId}
		aria-describedby={metaId}
	>
		<div id={metaId} class="post-meta">
			{#if post.minimumTierId}
				<span class="access locked">
					<Icon name="lock" size={16} />
					<span><span class="sr-only">Уровень доступа: </span>{tierName ?? 'Закрытый уровень'}</span
					>
				</span>
			{:else}
				<span class="access">Публично</span>
			{/if}
			{#if post.publishedAt}
				<time datetime={post.publishedAt}>{formatPostDate(post.publishedAt)}</time>
			{/if}
		</div>
		<h3 id={titleId}>{post.title}</h3>
		{#if post.teaser}<p>{post.teaser}</p>{/if}
	</a>
</li>

<style>
	li:not(:first-child) {
		border-block-start: 1px solid var(--line);
	}

	a {
		position: relative;
		display: block;
		min-height: 44px;
		padding: 16px 20px;
		border-radius: 10px;
		text-decoration: none;
		overflow-wrap: anywhere;
		scroll-margin-top: var(--author-scroll-margin, 0px);
	}
	a:hover {
		background: var(--surface);
	}
	a:focus-visible {
		z-index: 1;
		outline-offset: -3px;
	}
	a:hover h3 {
		color: var(--blue-hover);
	}

	.post-meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px 12px;
		margin-bottom: 6px;
		color: var(--muted);
		font-size: 0.875rem;
		font-weight: 600;
	}
	.access {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 3px 8px;
		border-radius: 6px;
		background: var(--surface);
		color: var(--ink);
		font-weight: 800;
	}
	.access :global(svg) {
		flex: none;
	}
	.locked {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}

	h3,
	p {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	h3 {
		-webkit-line-clamp: 2;
		line-clamp: 2;
		margin: 0;
		font-size: 1.125rem;
		font-weight: 800;
		line-height: 1.4;
		text-wrap: wrap;
	}
	p {
		-webkit-line-clamp: 3;
		line-clamp: 3;
		max-inline-size: 75ch;
		margin: 4px 0 0;
		color: var(--muted);
		font-size: 0.9375rem;
		line-height: 1.55;
		white-space: pre-wrap;
	}
	@media (max-width: 640px) {
		a {
			padding-inline: 14px;
		}
	}
</style>

<script lang="ts">
	import { resolve } from '$app/paths';
	import type { CatalogAuthor } from '#lib/api/client.js';
	import { authorCategories } from '#lib/authors/categories.js';
	import Icon from '#lib/components/Icon.svelte';
	import { formatPostDate, formatRubles } from '#lib/studio/format.js';

	let { author }: { author: CatalogAuthor } = $props();
	const titleId = $props.id();
	let failedImages = $state<Record<string, true>>({});
	const cover = $derived(author.cover && !failedImages[author.cover.url] ? author.cover : null);
	const avatar = $derived(author.avatar && !failedImages[author.avatar.url] ? author.avatar : null);
	const previews = $derived(author.previewThumbnailUrls.filter((url) => !failedImages[url]));
	const initial = $derived(Array.from(author.displayName)[0]?.toLocaleUpperCase('ru'));
	const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });

	function postDate(value: string) {
		const date = new Date(value);
		const today = new Date();
		if (date.toDateString() === today.toDateString()) return 'сегодня';
		return date.getFullYear() === today.getFullYear()
			? shortDate.format(date)
			: formatPostDate(value);
	}
</script>

<a
	class="card"
	href={resolve('/authors/[nickname]', { nickname: author.nickname })}
	aria-labelledby={titleId}
>
	<div class="artwork" data-category={author.category}>
		{#if cover}
			{@const url = cover.url}
			<img src={url} alt="" loading="lazy" onerror={() => (failedImages[url] = true)} />
		{:else if previews.length}
			<div class="previews">
				{#each previews as url (url)}
					<img src={url} alt="" loading="lazy" onerror={() => (failedImages[url] = true)} />
				{/each}
			</div>
		{/if}
		{#if author.category}
			<span class="category">{authorCategories[author.category]}</span>
		{/if}
	</div>
	<div class="details">
		<div class="avatar" aria-hidden="true">
			{#if avatar}
				{@const url = avatar.url}
				<img src={url} alt="" loading="lazy" onerror={() => (failedImages[url] = true)} />
			{:else}
				{initial}
			{/if}
		</div>
		<h2 id={titleId}>{author.displayName}</h2>
		<p class="nickname">@{author.nickname}</p>
		<p class="description">{author.description}</p>
		<div class="metadata">
			{#if author.subscribed}
				<span class="subscribed"><Icon name="check" size={14} /> Вы подписаны</span>
			{:else if author.minPriceKopecks === null}
				<span>Нет уровней</span>
			{:else if author.minPriceKopecks === 0}
				<strong>Бесплатно</strong>
			{:else}
				<span class="price"><strong>от {formatRubles(author.minPriceKopecks)}</strong> / мес</span>
			{/if}
			{#if author.lastPostAt}
				<time datetime={author.lastPostAt}>Пост {postDate(author.lastPostAt)}</time>
			{/if}
		</div>
	</div>
</a>

<style>
	.card {
		display: flex;
		flex-direction: column;
		height: 100%;
		border: 1px solid var(--line);
		border-radius: 14px;
		overflow: hidden;
		background: var(--white);
		text-decoration: none;
	}

	.card:hover {
		border-color: #b9c7f1;
	}

	.card:hover h2 {
		color: var(--blue-hover);
	}

	.artwork {
		position: relative;
		height: 96px;
		background: #e7e9f1;
	}

	.artwork[data-category='illustration'] {
		background: #f4dfd4;
	}

	.artwork[data-category='3d'] {
		background: #dce5f4;
	}

	.artwork[data-category='design'] {
		background: #f0deea;
	}

	.artwork[data-category='photo'] {
		background: #d7e5ed;
	}

	.artwork[data-category='music'] {
		background: #e3ddf2;
	}

	.artwork[data-category='writing'] {
		background: #dce7d7;
	}

	.artwork[data-category='crafts'] {
		background: #f1e6cd;
	}

	.artwork[data-category='blogs'] {
		background: #d4e9e5;
	}

	.artwork > img,
	.previews,
	.previews img,
	.avatar img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.previews {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr);
		gap: 2px;
		background: var(--white);
	}

	.category {
		position: absolute;
		inset: 10px 10px auto auto;
		padding: 4px 10px;
		border-radius: 999px;
		background: var(--white);
		color: #3c4253;
		font-size: 12px;
		font-weight: 750;
		line-height: 17px;
	}

	.details {
		display: flex;
		flex: 1;
		flex-direction: column;
		padding: 0 16px 14px;
	}

	.avatar {
		position: relative;
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		margin: -28px 0 9px;
		border: 3px solid var(--white);
		border-radius: 16px;
		overflow: hidden;
		background: var(--blue-soft);
		color: var(--blue-hover);
		font-size: 18px;
		font-weight: 800;
	}

	h2 {
		overflow: hidden;
		margin: 0 0 2px;
		font-size: 17px;
		font-weight: 800;
		line-height: 1.4;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.nickname {
		margin: 0;
		color: var(--muted);
		font-size: 12px;
		line-height: 18px;
		overflow-wrap: anywhere;
	}

	.description {
		display: -webkit-box;
		min-height: 42px;
		overflow: hidden;
		margin: 10px 0;
		color: #484f62;
		font-size: 14px;
		line-height: 21px;
		overflow-wrap: anywhere;
		line-clamp: 2;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
	}

	.metadata {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 4px 10px;
		margin-top: auto;
		border-top: 1px solid var(--line);
		padding-top: 14px;
		color: var(--muted);
		font-size: 13px;
		line-height: 20px;
	}

	.metadata strong {
		color: var(--ink);
		font-size: 14px;
		font-weight: 800;
	}

	.subscribed {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--blue-hover);
		font-weight: 750;
	}

	.price,
	time {
		white-space: nowrap;
	}
</style>

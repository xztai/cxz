<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { toStore } from 'svelte/store';
	import {
		api,
		errorMessage,
		type AuthorCategory,
		type CatalogAuthor,
		type CatalogQuery
	} from '#lib/api/client.js';
	import { authorCategoryOptions } from '#lib/authors/categories.js';
	import Icon from '#lib/components/Icon.svelte';
	import { getSession } from '#lib/session.svelte.js';
	import AuthorCard from './AuthorCard.svelte';

	const session = getSession();
	const viewer = toStore(() => session.user?.id);
	const pageSize = 9;
	const plural = new Intl.PluralRules('ru');
	const countFormat = new Intl.NumberFormat('ru');
	const sortOptions = [
		{ value: 'recommended', label: 'Рекомендуемые' },
		{ value: 'recent', label: 'Свежие посты' },
		{ value: 'popular', label: 'Популярные' }
	] as const;
	const priceOptions = [
		{ value: '', label: 'Любая цена' },
		{ value: 30000, label: 'До 300 ₽' },
		{ value: 50000, label: 'До 500 ₽' },
		{ value: 100000, label: 'До 1 000 ₽' }
	] as const;

	let query = $state('');
	let activeSearch = $state('');
	let category = $state<AuthorCategory>();
	let maxPrice = $state<number | ''>('');
	let hasPublicPosts = $state(false);
	let sort = $state<NonNullable<CatalogQuery['sort']>>('recommended');
	let hiddenFor = $state<string>();
	const hideSubscribed = $derived(!!hiddenFor && hiddenFor === session.user?.id);
	const filtered = $derived(
		!!(activeSearch || category || maxPrice !== '' || hasPublicPosts || hideSubscribed)
	);
	let authors = $state.raw<CatalogAuthor[]>([]);
	let total = $state<number>();
	let busy = $state(true);
	let message = $state('');
	let hasMore = $state(false);
	let controller: AbortController | undefined;
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	let nextOffset = 0;

	onMount(() => {
		const unsubscribe = viewer.subscribe(() => {
			untrack(() => {
				void load();
			});
		});
		return () => {
			unsubscribe();
			controller?.abort();
			clearTimeout(searchTimer);
		};
	});

	function countLabel(count: number) {
		const form = plural.select(count);
		const noun = form === 'one' ? 'автор' : form === 'few' ? 'автора' : 'авторов';
		return `${countFormat.format(count)} ${noun}`;
	}

	function searchChanged() {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => void load(), 300);
	}

	async function load(more = false) {
		clearTimeout(searchTimer);
		controller?.abort();
		const current = new AbortController();
		controller = current;
		busy = true;
		message = '';
		const search = query.trim();
		more = more && activeSearch === search;
		if (!more) {
			activeSearch = search;
			nextOffset = 0;
			authors = [];
			total = undefined;
			hasMore = false;
		}
		try {
			const result = await api.authors(
				{
					q: search,
					category,
					maxPriceKopecks: maxPrice === '' ? undefined : maxPrice,
					hasPublicPosts: hasPublicPosts || undefined,
					hideSubscribed,
					sort,
					offset: nextOffset,
					limit: pageSize
				},
				current.signal
			);
			if (current.signal.aborted) return;
			if (more) {
				const ids = new Set(authors.map((author) => author.id));
				authors = [...authors, ...result.authors.filter((author) => !ids.has(author.id))];
			} else {
				authors = result.authors;
			}
			nextOffset += result.authors.length;
			total = result.total;
			hasMore = result.hasMore;
		} catch (error) {
			if (!current.signal.aborted) message = errorMessage(error);
		} finally {
			if (!current.signal.aborted) busy = false;
		}
	}

	function reset() {
		query = '';
		category = undefined;
		maxPrice = '';
		hasPublicPosts = false;
		sort = 'recommended';
		hiddenFor = undefined;
		void load();
	}
</script>

<svelte:head>
	<title>Найти авторов — etheyl</title>
	<meta name="description" content="Найдите авторов на etheyl по имени, никнейму или теме." />
</svelte:head>

<main id="main" class="catalog-page">
	<div class="shell catalog">
		<h1>Найти авторов</h1>
		<form
			class="search-form"
			role="search"
			onsubmit={(event) => {
				event.preventDefault();
				void load();
			}}
		>
			<button type="submit" class="search-button" aria-label="Найти">
				<Icon name="search" size={20} />
			</button>
			<label class="sr-only" for="author-search">Поиск авторов</label>
			<input
				id="author-search"
				name="q"
				type="search"
				bind:value={query}
				oninput={searchChanged}
				maxlength="100"
				placeholder="Имя, никнейм или тема"
			/>
		</form>

		<div class="categories" role="group" aria-label="Категории авторов">
			<button
				type="button"
				aria-pressed={!category}
				onclick={() => {
					category = undefined;
					void load();
				}}>Все</button
			>
			{#each authorCategoryOptions as [value, label] (value)}
				<button
					type="button"
					aria-pressed={category === value}
					onclick={() => {
						category = value;
						void load();
					}}>{label}</button
				>
			{/each}
		</div>

		<div class="toolbar">
			<p class="count" aria-live="polite">{total === undefined ? '' : countLabel(total)}</p>
			<div class="filters">
				<label class="filter-toggle">
					Есть открытые посты
					<input
						type="checkbox"
						role="switch"
						checked={hasPublicPosts}
						onchange={(event) => {
							hasPublicPosts = event.currentTarget.checked;
							void load();
						}}
					/>
				</label>
				{#if session.user}
					<label class="filter-toggle">
						Скрыть мои подписки
						<input
							type="checkbox"
							role="switch"
							checked={hideSubscribed}
							onchange={(event) => {
								hiddenFor = event.currentTarget.checked ? session.user?.id : undefined;
								void load();
							}}
						/>
					</label>
				{/if}
				<select
					aria-label="Цена подписки"
					bind:value={
						() => maxPrice,
						(value) => {
							maxPrice = value;
							void load();
						}
					}
				>
					{#each priceOptions as { value, label } (label)}
						<option {value}>{label}</option>
					{/each}
				</select>
				<select
					aria-label="Сортировка"
					bind:value={
						() => sort,
						(value) => {
							sort = value;
							void load();
						}
					}
				>
					{#each sortOptions as { value, label } (value)}
						<option {value}>{label}</option>
					{/each}
				</select>
			</div>
		</div>

		<section aria-label="Результаты поиска" aria-busy={busy}>
			{#if authors.length}
				<ul class="authors">
					{#each authors as author (author.id)}
						<li><AuthorCard {author} /></li>
					{/each}
				</ul>
			{/if}
			{#if message}
				<div class="empty-state">
					<p class="error-feedback" role="alert">{message}</p>
					<button
						class="button button-outline"
						type="button"
						onclick={() => load(authors.length > 0)}
					>
						Попробовать ещё раз
					</button>
				</div>
			{:else if busy && !authors.length}
				<p class="status-note" role="status">Загружаем авторов…</p>
			{:else if !authors.length}
				<div class="empty-state">
					<h2>{filtered ? 'Никого не нашлось' : 'Здесь появятся авторы'}</h2>
					<p>
						{filtered
							? 'Измените запрос или уберите часть фильтров'
							: 'Публичных страниц пока нет. Загляните позже.'}
					</p>
					{#if filtered}
						<button class="button button-outline" type="button" onclick={reset}>Сбросить всё</button
						>
					{/if}
				</div>
			{/if}
		</section>

		{#if hasMore && !message}
			<div class="pagination">
				<button
					class="button button-outline"
					type="button"
					disabled={busy}
					onclick={() => load(true)}
				>
					{busy ? 'Загружаем…' : 'Показать ещё'}
				</button>
			</div>
		{/if}
	</div>
</main>

<style>
	.catalog-page {
		min-height: calc(100dvh - var(--header-height));
		background: #f5f6fa;
	}

	.catalog {
		max-inline-size: 1136px;
		padding-block: 32px 64px;
	}

	h1 {
		margin: 0 0 16px;
		font-size: clamp(24px, 3vw, 28px);
		font-weight: 800;
		letter-spacing: -0.025em;
		line-height: 1.25;
	}

	.search-form {
		display: flex;
		align-items: center;
		gap: 4px;
		min-height: 52px;
		border: 1px solid #c4cad9;
		border-radius: 12px;
		background: var(--white);
		padding-inline: 4px 14px;
	}

	.search-form:focus-within {
		border-color: var(--blue);
		outline: 2px solid var(--blue);
		outline-offset: 1px;
	}

	.search-button {
		display: grid;
		flex: none;
		place-items: center;
		width: 42px;
		height: 42px;
		border-radius: 8px;
		color: var(--muted);
		cursor: pointer;
	}

	.search-button:hover {
		color: var(--blue-hover);
	}

	.search-form input {
		width: 100%;
		min-width: 0;
		min-height: 50px;
		outline: none;
		font-size: 16px;
	}

	.search-form input::placeholder {
		color: #696e7c;
	}

	.categories {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 16px;
	}

	.categories button,
	select {
		min-height: 44px;
		border: 1px solid #d9deea;
		background: var(--white);
		font-size: 14px;
		font-weight: 750;
		cursor: pointer;
	}

	.categories button {
		border-radius: 999px;
		padding: 8px 16px;
	}

	.categories button:hover,
	select:hover {
		border-color: #b5bfd6;
	}

	.categories button[aria-pressed='true'] {
		border-color: var(--ink);
		background: var(--ink);
		color: var(--white);
	}

	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px 16px;
		margin-block: 24px 16px;
	}

	.count {
		margin: 0;
		color: #535a6e;
		font-size: 14px;
		font-weight: 700;
	}

	.count:empty {
		min-width: 1px;
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}

	.filter-toggle {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		margin-inline-end: 4px;
		color: #3c4253;
		font-size: 14px;
		font-weight: 700;
		cursor: pointer;
	}

	.filter-toggle input {
		display: grid;
		align-items: center;
		width: 36px;
		height: 20px;
		margin: 0;
		border-radius: 999px;
		background: #858da1;
		padding-inline: 2px;
		appearance: none;
		cursor: pointer;
	}

	.filter-toggle input::before {
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--white);
		content: '';
	}

	.filter-toggle input:checked {
		justify-items: end;
		background: var(--blue-hover);
	}

	select {
		max-width: 100%;
		min-inline-size: 146px;
		border-radius: 10px;
		padding: 8px 12px;
		color: var(--ink);
	}

	select + select {
		min-inline-size: 176px;
	}

	.authors {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 16px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.empty-state {
		display: grid;
		justify-items: center;
		max-inline-size: 420px;
		margin-block-start: 16px;
		margin-inline: auto;
		border: 1px solid var(--line);
		border-radius: 14px;
		background: var(--white);
		padding: 48px 24px;
		text-align: center;
	}

	.empty-state h2 {
		margin: 0 0 12px;
		font-size: 18px;
		font-weight: 800;
	}

	.empty-state p,
	.status-note {
		color: var(--muted);
		font-size: 14px;
	}

	.empty-state p {
		margin: 0 0 12px;
		max-inline-size: 32ch;
	}

	.empty-state .error-feedback {
		color: var(--error);
	}

	.empty-state .button {
		min-height: 44px;
		padding: 10px 16px;
		color: var(--blue-hover);
	}

	.pagination {
		display: flex;
		justify-content: center;
		margin-top: 24px;
	}

	.pagination .button {
		min-height: 48px;
		padding-block: 10px;
	}

	@media (max-width: 980px) {
		.authors {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	@media (max-width: 620px) {
		.catalog {
			padding-block: 24px 40px;
		}

		.authors {
			grid-template-columns: minmax(0, 1fr);
		}

		.toolbar {
			flex-direction: column-reverse;
			align-items: stretch;
		}

		.count:empty {
			display: none;
		}

		.filters {
			display: grid;
			grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr);
		}

		.filter-toggle {
			grid-column: 1 / -1;
			justify-content: space-between;
			margin: 0;
		}

		select,
		select + select {
			min-inline-size: 0;
			padding-inline: 8px;
		}
	}

	@media (forced-colors: active) {
		.filter-toggle input {
			appearance: auto;
		}
	}
</style>

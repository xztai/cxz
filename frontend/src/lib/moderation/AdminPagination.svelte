<script lang="ts">
	import { resolve } from '$app/paths';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { page } from '$app/state';
	import { maxOffset } from '#lib/reader/requests.js';

	let {
		offset,
		hasMore,
		count,
		path
	}: {
		offset: number;
		hasMore: boolean;
		count: number;
		path: '/admin/reports' | '/admin/audit';
	} = $props();
	const pageSize = 24;
	const canGoNext = $derived(hasMore && offset + pageSize <= maxOffset);

	function href(next: number) {
		const query = new SvelteURLSearchParams(page.url.searchParams.toString());
		if (next > 0) query.set('offset', String(next));
		else query.delete('offset');
		return query.size ? resolve(`${path}?${query}`) : resolve(path);
	}
</script>

{#if offset > 0 || canGoNext}
	<nav aria-label="Страницы" class="pagination">
		{#if offset > 0}<a class="button button-outline" href={href(offset - pageSize)}>Назад</a>{/if}
		{#if count}<span>{offset + 1}–{offset + count}</span>{/if}
		{#if canGoNext}<a class="button button-outline" href={href(offset + pageSize)}>Далее</a>{/if}
	</nav>
{/if}

<style>
	.pagination {
		display: flex;
		align-items: center;
		justify-content: end;
		gap: 12px;
		margin-top: 14px;
	}
	span {
		color: var(--muted);
		font-size: 13px;
		font-variant-numeric: tabular-nums;
	}
</style>

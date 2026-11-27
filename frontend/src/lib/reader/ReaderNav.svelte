<script lang="ts">
	import { resolve } from '$app/paths';
	import { readerTabs } from './navigation.js';
	let { current, title }: { current: 'feed' | 'subscriptions' | 'payments'; title?: string } =
		$props();
</script>

{#snippet navigation()}
	<nav aria-label="Раздел читателя">
		{#each Object.values(readerTabs) as { path, label } (path)}
			<a href={resolve(path)} aria-current={readerTabs[current].path === path ? 'page' : undefined}
				>{label}</a
			>
		{/each}
	</nav>
{/snippet}

<header class={{ 'with-title': !!title }}>
	<h1 class={{ 'sr-only': !title }}>{title ?? readerTabs[current].label}</h1>
	{@render navigation()}
</header>

<style>
	header {
		margin-bottom: 16px;
	}
	.with-title {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px 24px;
	}
	.with-title h1 {
		margin: 0;
		font-size: clamp(1.875rem, 4.2vw, 2.25rem);
	}
	@media (max-width: 540px) {
		header {
			margin-bottom: 12px;
		}
		.with-title {
			flex-direction: column;
			align-items: stretch;
		}
	}
	nav {
		display: flex;
		gap: 4px 20px;
		flex-wrap: wrap;
		border-bottom: 1px solid var(--line);
		font-size: 15px;
		font-weight: 750;
	}
	a {
		display: inline-flex;
		align-items: center;
		min-width: 44px;
		padding-inline: 4px;
		min-height: 44px;
		border-bottom: 2px solid transparent;
	}
	a:hover {
		color: var(--blue-hover);
		text-decoration: underline;
	}
	a[aria-current] {
		border-color: var(--blue);
		color: var(--blue-hover);
	}
</style>

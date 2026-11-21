<script lang="ts">
	import { resolve } from '$app/paths';
	let { current }: { current: 'feed' | 'subscriptions' | 'payments' } = $props();
</script>

<nav aria-label="Раздел читателя">
	<a href={resolve('/(reader)/feed')} aria-current={current === 'feed' ? 'page' : undefined}
		>Лента</a
	>
	<a
		href={resolve('/(reader)/subscriptions')}
		aria-current={current === 'subscriptions' ? 'page' : undefined}
	>
		Мои подписки
	</a>
	<a
		href={resolve('/(reader)/payments')}
		aria-current={current === 'payments' ? 'page' : undefined}
	>
		Платежи
	</a>
</nav>

<style>
	nav {
		display: flex;
		gap: 4px 16px;
		flex-wrap: wrap;
		border-bottom: 1px solid var(--line);
		font-size: 14px;
		font-weight: 700;
	}
	a {
		display: inline-flex;
		align-items: center;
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

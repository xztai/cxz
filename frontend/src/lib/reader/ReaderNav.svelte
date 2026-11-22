<script lang="ts">
	import { resolve } from '$app/paths';
	let { current, title }: { current: 'feed' | 'subscriptions' | 'payments'; title?: string } =
		$props();
</script>

{#snippet navigation()}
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
{/snippet}

{#if title}
	<header>
		<h1>{title}</h1>
		{@render navigation()}
	</header>
{:else}
	{@render navigation()}
{/if}

<style>
	header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px 24px;
		margin-bottom: 16px;
	}
	header h1 {
		margin: 0;
		font-size: clamp(1.875rem, 4.2vw, 2.25rem);
	}
	@media (max-width: 540px) {
		header {
			flex-direction: column;
			align-items: stretch;
			margin-bottom: 12px;
		}
	}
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

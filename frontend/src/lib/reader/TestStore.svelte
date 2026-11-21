<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	let { test }: { test?: true } = $props();
</script>

{#if test ?? true}
	<p><Icon name="warning" /> <strong>Тестовый магазин: списания не настоящие</strong></p>
{/if}

<style>
	p {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 0 0 16px;
		padding: 12px 16px;
		background: #fff5da;
		color: #66451a;
		border: 1px solid #eddab1;
		border-radius: 12px;
		font-size: 14px;
	}
	p :global(svg) {
		flex: none;
	}
</style>

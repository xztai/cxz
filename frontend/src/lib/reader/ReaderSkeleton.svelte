<script lang="ts">
	let { label = 'Загружаем…', rows = 3 }: { label?: string; rows?: number } = $props();
</script>

<div class="skeleton" role="status">
	<span class="sr-only">{label}</span>
	{#each Array.from({ length: rows }, (_, index) => index) as row (row)}
		<div class="row" aria-hidden="true"><span></span><span></span></div>
	{/each}
</div>

<style>
	.skeleton {
		display: grid;
		gap: 12px;
	}
	.row {
		display: grid;
		gap: 10px;
		padding: 20px;
		border: 1px solid var(--line);
		border-radius: 16px;
	}
	span:not(.sr-only) {
		width: min(40%, 240px);
		height: 12px;
		border-radius: 5px;
		background: var(--line);
	}
	span:nth-child(2) {
		width: min(75%, 460px);
		background: var(--surface);
	}
</style>

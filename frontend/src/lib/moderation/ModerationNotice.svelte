<script lang="ts">
	import { onDestroy, type Snippet } from 'svelte';
	import { setNotice } from './feedback.js';

	let { children }: { children: Snippet } = $props();
	let notice = $state<{ text: string }>();
	let timer: ReturnType<typeof setTimeout>;

	setNotice((text) => {
		clearTimeout(timer);
		notice = { text };
		timer = setTimeout(() => (notice = undefined), 6500);
	});
	onDestroy(() => clearTimeout(timer));
</script>

{@render children()}
<div class="notice" aria-live="polite" aria-atomic="true">
	{#if notice}
		{#key notice}<p>{notice.text}</p>{/key}
	{/if}
</div>

<style>
	.notice {
		position: fixed;
		z-index: 20;
		inset-inline-end: max(16px, env(safe-area-inset-right));
		inset-block-end: max(16px, env(safe-area-inset-bottom));
		max-width: min(350px, calc(100% - 32px));
		pointer-events: none;
	}
	p {
		margin: 0;
		padding: 12px 18px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--ink);
		color: var(--white);
		font-weight: 700;
	}
</style>

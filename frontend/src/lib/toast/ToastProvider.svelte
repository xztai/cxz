<script lang="ts">
	import { onDestroy, type Snippet } from 'svelte';
	import ToastViewport from './ToastViewport.svelte';
	import { setToasts, ToastStore } from './store.svelte.js';

	let { children }: { children: Snippet } = $props();
	const store = setToasts(new ToastStore());
	onDestroy(() => store.clear());
</script>

{@render children()}
<ToastViewport {store} />

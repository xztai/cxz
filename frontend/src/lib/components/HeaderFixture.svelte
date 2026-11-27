<script lang="ts">
	import '../../routes/layout.css';
	import ToastProvider from '#lib/toast/ToastProvider.svelte';
	import { setSession, type Session } from '#lib/session.svelte.js';
	import { untrack } from 'svelte';
	import Header from './Header.svelte';

	let { session }: { session: Session } = $props();
	untrack(() => setSession(session));
</script>

<ToastProvider>
	<Header />
	<main id="main">
		<button type="button">Содержание</button>
	</main>
</ToastProvider>

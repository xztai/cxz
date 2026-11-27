<script lang="ts">
	import { continueAfterAuth } from '#lib/auth/navigation.js';
	import Landing from '#lib/components/Landing.svelte';
	import { getSession } from '#lib/session.svelte.js';

	const session = getSession();

	function toFeed() {
		void continueAfterAuth();
	}
</script>

{#if session.user}
	<main id="main" class="shell simple-page" {@attach toFeed}></main>
{:else}
	<Landing />
{/if}

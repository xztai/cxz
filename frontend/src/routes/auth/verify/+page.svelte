<script lang="ts">
	import { page } from '$app/state';
	import { authNext } from '#lib/auth/navigation.js';
	import AuthPanel from '#lib/components/AuthPanel.svelte';
</script>

<main id="main" class="shell simple-page">
	<AuthPanel mode="verify" next={authNext(page.url)} />
</main>

<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { authNext } from '#lib/auth/navigation.js';
	import AuthPanel from '#lib/components/AuthPanel.svelte';

	const author = $derived(page.url.searchParams.get('author') ?? '');
	const post = $derived(page.url.searchParams.get('post') ?? '');
	const next = $derived(
		authNext(page.url) ??
			(/^[1-9]\d{0,18}$/.test(post)
				? resolve('/posts/[id]#comments', { id: post })
				: /^[A-Za-z0-9_-]{3,30}$/.test(author)
					? resolve('/authors/[nickname]', { nickname: author })
					: undefined)
	);
</script>

<main id="main" class="shell simple-page">
	<AuthPanel mode="login" {next} />
</main>

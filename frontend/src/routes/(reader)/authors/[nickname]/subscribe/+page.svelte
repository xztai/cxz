<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SubscribeDialog from '../../../../authors/[nickname]/SubscribeDialog.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let authorLink = $derived(resolve('/authors/[nickname]', { nickname: data.nickname }));
</script>

<svelte:head><title>Оформить подписку — etheyl</title></svelte:head>
<SiteHeader />
<main id="main" class="shell simple-page reader-page reader-narrow">
	<h1>Оформить подписку</h1>
	<a class="reader-link" href={authorLink}>Вернуться к автору</a>
</main>

{#key JSON.stringify([data.nickname, data.tier])}
	<SubscribeDialog
		nickname={data.nickname}
		initialTierId={data.tier}
		onClose={() => void goto(authorLink, { replaceState: true })}
	/>
{/key}

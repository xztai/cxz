<script lang="ts">
	import { page } from '$app/state';
	import { api } from '#lib/api/client.js';
	import AdminDetail from '#lib/moderation/AdminDetail.svelte';
	import AdminRequest from '#lib/moderation/AdminRequest.svelte';
</script>

<svelte:head><title>Комментарий · Модерация — etheyl</title></svelte:head>

<AdminRequest
	load={(signal) => api.adminComment(page.params.id ?? '', signal)}
	notFound="Комментарий не найден"
>
	{#snippet children(data, refresh)}<AdminDetail {data} {refresh} />{/snippet}
</AdminRequest>

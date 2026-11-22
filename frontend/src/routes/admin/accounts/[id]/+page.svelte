<script lang="ts">
	import { page } from '$app/state';
	import { api } from '#lib/api/client.js';
	import AdminDetail from '#lib/moderation/AdminDetail.svelte';
	import AdminRequest from '#lib/moderation/AdminRequest.svelte';
</script>

<svelte:head><title>Аккаунт · Модерация — etheyl</title></svelte:head>

<AdminRequest
	load={(signal) => api.adminAccount(page.params.id ?? '', signal)}
	notFound="Аккаунт не найден"
>
	{#snippet children(data, refresh)}<AdminDetail {data} {refresh} />{/snippet}
</AdminRequest>

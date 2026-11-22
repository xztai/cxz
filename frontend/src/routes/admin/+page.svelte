<script lang="ts">
	import { resolve } from '$app/paths';
	import { api } from '#lib/api/client.js';
	import AdminRequest from '#lib/moderation/AdminRequest.svelte';
</script>

<svelte:head><title>Администрирование — etheyl</title></svelte:head>

<h1>Обзор</h1>
<div class="admin-stack">
	<section class="admin-panel">
		<h2>Статус API</h2>
		<AdminRequest load={api.adminStatus} label="Проверяем статус API…">
			{#snippet children(result)}
				<p role="status">
					{result.status === 'ok' ? 'API доступен' : 'Не удалось проверить статус'}
				</p>
			{/snippet}
		</AdminRequest>
	</section>
	<section class="admin-panel">
		<h2><a class="admin-link" href={resolve('/admin/reports')}>Очередь жалоб</a></h2>
		<AdminRequest
			load={(signal) => api.adminReports({ status: 'open' }, signal)}
			label="Считаем открытые жалобы…"
		>
			{#snippet children(queue)}
				<!-- The queue exposes hasMore, with no aggregate count. -->
				<p>Открытые жалобы <strong>{queue.reports.length}{queue.hasMore ? '+' : ''}</strong></p>
			{/snippet}
		</AdminRequest>
	</section>
	<section class="admin-panel">
		<h2><a class="admin-link" href={resolve('/admin/audit')}>Журнал аудита</a></h2>
		<p>Действия администраторов и причины решений.</p>
	</section>
</div>

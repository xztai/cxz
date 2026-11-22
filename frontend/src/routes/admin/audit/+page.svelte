<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { page } from '$app/state';
	import { api, type AdminAuditQuery } from '#lib/api/client.js';
	import AdminAuditTable from '#lib/moderation/AdminAuditTable.svelte';
	import AdminRequest from '#lib/moderation/AdminRequest.svelte';
	import AdminPagination from '#lib/moderation/AdminPagination.svelte';
	import { auditActions, targetTypes } from '#lib/moderation/labels.js';

	const path = '/admin/audit';
	let filters: AdminAuditQuery = $derived({
		offset: Number(page.url.searchParams.get('offset') ?? 0),
		actorId: page.url.searchParams.get('actorId') || undefined,
		action: (page.url.searchParams.get('action') || undefined) as AdminAuditQuery['action'],
		targetType: (page.url.searchParams.get('targetType') ||
			undefined) as AdminAuditQuery['targetType'],
		targetId: page.url.searchParams.get('targetId') || undefined,
		from: page.url.searchParams.get('from') || undefined,
		to: page.url.searchParams.get('to') || undefined
	});

	function dateInput(value?: string) {
		const timestamp = value && Date.parse(value);
		return typeof timestamp === 'number' && Number.isFinite(timestamp)
			? new Date(timestamp).toISOString().slice(0, 19)
			: '';
	}

	function filter(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
		event.preventDefault();
		const query = new SvelteURLSearchParams();
		for (const [name, value] of new FormData(event.currentTarget)) {
			if (typeof value !== 'string' || !value) continue;
			query.set(
				name,
				name === 'from' || name === 'to' ? `${value.length === 16 ? value + ':00' : value}Z` : value
			);
		}
		void goto(query.size ? resolve(`${path}?${query}`) : resolve(path));
	}
</script>

<svelte:head><title>Аудит — etheyl</title></svelte:head>

<h1>Аудит</h1>
<form class="admin-filters admin-panel" onsubmit={filter}>
	<label
		>ID исполнителя
		<input
			name="actorId"
			value={filters.actorId ?? ''}
			inputmode="numeric"
			pattern={'[1-9][0-9]{0,18}'}
		/>
	</label>
	<label
		>Действие
		<select name="action" value={filters.action ?? ''}>
			<option value="">Все действия</option>
			{#each Object.entries(auditActions) as [action, label] (action)}
				<option value={action}>{label}</option>
			{/each}
		</select>
	</label>
	<label
		>Тип цели
		<select name="targetType" value={filters.targetType ?? ''}>
			<option value="">Все типы</option>
			{#each Object.entries(targetTypes) as [type, label] (type)}
				<option value={type}>{label}</option>
			{/each}
		</select>
	</label>
	<label
		>ID цели
		<input
			name="targetId"
			value={filters.targetId ?? ''}
			inputmode="numeric"
			pattern={'[1-9][0-9]{0,18}'}
		/>
	</label>
	<label class="audit-date"
		>С (UTC)
		<input name="from" type="datetime-local" step="1" value={dateInput(filters.from)} />
	</label>
	<label class="audit-date"
		>До (UTC, не включительно)
		<input name="to" type="datetime-local" step="1" value={dateInput(filters.to)} />
	</label>
	<button class="button button-primary" type="submit">Применить</button>
</form>

<AdminRequest load={(signal) => api.adminAudit(filters, signal)} label="Загружаем журнал аудита…">
	{#snippet children(result)}
		<div class="admin-panel"><AdminAuditTable entries={result.audit} /></div>
		<AdminPagination
			{path}
			offset={filters.offset ?? 0}
			hasMore={result.hasMore}
			count={result.audit.length}
		/>
	{/snippet}
</AdminRequest>

<style>
	.audit-date {
		flex-basis: 220px;
	}
	@media (max-width: 540px) {
		.audit-date {
			flex-basis: 100%;
		}
	}
</style>

<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { page } from '$app/state';
	import { api, type AdminReportsQuery } from '#lib/api/client.js';
	import AdminDate from '#lib/moderation/AdminDate.svelte';
	import AdminRequest from '#lib/moderation/AdminRequest.svelte';
	import AdminPagination from '#lib/moderation/AdminPagination.svelte';
	import { reportHref, targetHref } from '#lib/moderation/admin.js';
	import {
		otherReportsLabel,
		reportReasons,
		targetStateLabel,
		targetTypes
	} from '#lib/moderation/labels.js';

	const path = '/admin/reports';
	let filters: AdminReportsQuery = $derived({
		offset: Number(page.url.searchParams.get('offset') ?? 0),
		status: (page.url.searchParams.get('status') || 'open') as AdminReportsQuery['status'],
		targetType: (page.url.searchParams.get('targetType') ||
			undefined) as AdminReportsQuery['targetType']
	});

	function filter(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const query = new SvelteURLSearchParams();
		const status = form.get('status');
		const targetType = form.get('targetType');
		if (typeof status === 'string' && status !== 'open') query.set('status', status);
		if (typeof targetType === 'string' && targetType) query.set('targetType', targetType);
		void goto(query.size ? resolve(`${path}?${query}`) : resolve(path));
	}
</script>

<svelte:head><title>Жалобы — etheyl</title></svelte:head>

<h1>Жалобы</h1>
<form class="admin-filters admin-panel" onsubmit={filter}>
	<label
		>Статус
		<select name="status" value={filters.status}>
			<option value="open">Открытые</option>
			<option value="resolved">Обработанные</option>
			<option value="dismissed">Отклонённые</option>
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
	<button class="button button-primary" type="submit">Применить</button>
</form>

<AdminRequest load={(signal) => api.adminReports(filters, signal)} label="Загружаем очередь жалоб…">
	{#snippet children(result)}
		<div class="admin-panel">
			{#if result.reports.length}
				<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
				<table class="admin-table" aria-label="Очередь жалоб" role="table">
					<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
					<thead role="rowgroup">
						<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
						<tr role="row">
							<th scope="col" role="columnheader">Дата</th>
							<th scope="col" role="columnheader" class="target-column">Цель</th>
							<th scope="col" role="columnheader">Причина</th>
							<th scope="col" role="columnheader">Заявитель</th>
							<th scope="col" role="columnheader">Состояние</th>
						</tr></thead
					>
					<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
					<tbody role="rowgroup">
						{#each result.reports as report (report.id)}
							{@const target = report.target}
							{@const others = Math.max(0, report.openCount - Number(report.status === 'open'))}
							<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
							<tr role="row">
								<td data-label="Дата" role="cell"><AdminDate value={report.createdAt} /></td>
								<td data-label="Цель" role="cell">
									<div>
										<a class="admin-link" href={reportHref(report.id)}
											>{targetTypes[target.type]} · жалоба №{report.id}</a
										>
										{#if target.state !== 'deleted'}
											<a
												class="admin-clip"
												href={targetHref(target)}
												title={target.label ?? undefined}
												>{target.label || target.nickname || `№${target.id}`}</a
											>
											{#if target.nickname}<small
													class="admin-muted admin-clip"
													title={target.nickname}>@{target.nickname}</small
												>{/if}
										{:else}
											<small class="admin-muted">Цель №{target.id}</small>
										{/if}
										{#if others}<small class="admin-muted">{otherReportsLabel(others)}</small>{/if}
									</div>
								</td>
								<td data-label="Причина" role="cell"
									><span class="admin-chip">{reportReasons[report.reason].label}</span></td
								>
								<td data-label="Заявитель" role="cell">
									{#if report.reporter.nickname}<a
											class="admin-link admin-clip"
											title={report.reporter.nickname}
											href={targetHref({ type: 'account', id: report.reporter.id })}
											>@{report.reporter.nickname}</a
										>
									{:else}<span class="admin-muted">Удалён</span>{/if}
								</td>
								<td data-label="Состояние" role="cell"
									><span class="admin-chip" data-state={target.state}
										>{targetStateLabel(target)}</span
									></td
								>
							</tr>
						{/each}
					</tbody>
				</table>
			{:else}
				<p role="status">Очередь пуста</p>
			{/if}
		</div>
		<AdminPagination
			{path}
			offset={filters.offset ?? 0}
			hasMore={result.hasMore}
			count={result.reports.length}
		/>
	{/snippet}
</AdminRequest>

<style>
	.target-column {
		width: 32%;
	}
</style>

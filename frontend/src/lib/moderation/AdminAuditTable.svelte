<script lang="ts">
	import AdminDate from './AdminDate.svelte';
	import { reportHref, targetHref, type AdminAudit, type AdminTargetHistory } from './admin.js';
	import { auditActions, targetTypes } from './labels.js';

	let { entries, target }: { entries: AdminAudit[]; target?: AdminTargetHistory['target'] } =
		$props();
</script>

{#if entries.length}
	<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
	<table class="admin-table" aria-label="Записи аудита" role="table">
		<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
		<thead role="rowgroup">
			<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
			<tr role="row">
				<th scope="col" role="columnheader">Время (UTC)</th>
				<th scope="col" role="columnheader">Исполнитель</th>
				<th scope="col" role="columnheader">Действие</th>
				<th scope="col" role="columnheader">Цель</th>
				<th scope="col" role="columnheader">Жалоба</th>
				<th scope="col" role="columnheader" class="audit-reason">Причина</th>
			</tr></thead
		>
		<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
		<tbody role="rowgroup">
			{#each entries as entry (entry.id)}
				{@const targetLabel = `${targetTypes[entry.targetType]} №${entry.targetId}`}
				<!-- svelte-ignore a11y_no_redundant_roles (Card layout changes the table display at narrow widths.) -->
				<tr role="row">
					<td data-label="Время (UTC)" role="cell"><AdminDate value={entry.createdAt} /></td>
					<td data-label="Исполнитель" role="cell">
						<a class="admin-link" href={targetHref({ type: 'account', id: entry.actorId })}
							>№{entry.actorId}</a
						>
					</td>
					<td data-label="Действие" role="cell">{auditActions[entry.action]}</td>
					<td data-label="Цель" role="cell">
						<!-- The standalone audit has IDs but no live state; its target route handles deletion. -->
						{#if target?.state === 'deleted' && target.type === entry.targetType && target.id === entry.targetId}
							<span>{targetLabel} · удалён</span>
						{:else}
							<a
								class="admin-link"
								href={targetHref({ type: entry.targetType, id: entry.targetId })}>{targetLabel}</a
							>
						{/if}
					</td>
					<td data-label="Жалоба" role="cell">
						{#if entry.reportId}<a class="admin-link" href={reportHref(entry.reportId)}
								>№{entry.reportId}</a
							>
						{:else}<span>—</span>{/if}
					</td>
					<td data-label="Причина" role="cell">
						<div>
							{#if entry.reason.length > 90}
								<details>
									<summary>Показать причину</summary>
									<p class="admin-plain">{entry.reason}</p>
								</details>
							{:else}<p class="admin-plain">{entry.reason}</p>{/if}
							{#if Object.keys(entry.details).length}
								<details>
									<summary>Подробности</summary>
									<dl>
										{#each Object.entries(entry.details) as [key, value] (key)}
											<dt>{key}</dt>
											<dd>{value}</dd>
										{/each}
									</dl>
								</details>
							{/if}
						</div>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
{:else}
	<p role="status">Записей нет</p>
{/if}

<style>
	.audit-reason {
		width: 26%;
	}
	summary {
		cursor: pointer;
		color: var(--blue-hover);
		font-weight: 700;
	}
	details {
		margin-top: 4px;
	}
	p {
		margin-block: 0 4px;
	}
	dl {
		margin-top: 6px;
	}
	dt {
		font-weight: 700;
	}
	dd {
		margin-bottom: 4px;
	}
</style>

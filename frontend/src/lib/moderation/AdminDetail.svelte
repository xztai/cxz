<script lang="ts">
	import { resolve } from '$app/paths';
	import { tick } from 'svelte';
	import { api } from '#lib/api/client.js';
	import { getSession } from '#lib/session.svelte.js';
	import AdminActionDialog from './AdminActionDialog.svelte';
	import AdminAuditTable from './AdminAuditTable.svelte';
	import AdminComparison from './AdminComparison.svelte';
	import AdminDate from './AdminDate.svelte';
	import AdminRequest from './AdminRequest.svelte';
	import {
		accountAction,
		actions,
		adminAccessError,
		contentAction,
		reportHref,
		targetHref,
		type ActionChoice,
		type AdminAccount,
		type AdminLive,
		type AdminReportDetail,
		type AdminTargetHistory
	} from './admin.js';
	import { getNotice } from './feedback.js';
	import { reportReasons, reportStatuses, targetTypes } from './labels.js';

	let {
		data,
		refresh
	}: {
		data: AdminTargetHistory & { live: AdminLive; report?: AdminReportDetail['report'] };
		refresh: () => void;
	} = $props();
	const session = getSession();
	const notice = getNotice();
	let target = $derived(data.target);
	let report = $derived(data.report);
	let openId = $derived(report?.status === 'open' ? report.id : undefined);
	let action = $derived(contentAction(data.live));
	let related = $derived(data.reports.filter(({ id }) => id !== report?.id));
	let owner = $derived(data.live && 'moderation' in data.live ? target.ownerId : null);
	let choice = $state.raw<ActionChoice>();

	function complete(message: string) {
		notice(message);
		refresh();
		// The old control is removed while the current state reloads.
		void tick().then(() => document.getElementById('main')?.focus({ preventScroll: true }));
	}
</script>

{#snippet accountControls(account: AdminAccount, inAccount: boolean)}
	{@const option = accountAction(account, session.user?.id ?? '')}
	<div class="account-controls">
		<button
			class="button button-outline"
			type="button"
			disabled={option.disabled}
			onclick={() => {
				choice = {
					action: option.action,
					target: { type: 'account', id: account.id },
					// The API links reports only to actions on the very same target.
					reportId: inAccount ? openId : undefined
				};
			}}>{`${actions[option.action].label}${inAccount ? '' : ' автора'}`}</button
		>
		{#if option.disabled}<p class="admin-muted">Нельзя заблокировать администратора.</p>{/if}
	</div>
{/snippet}

<div class="admin-stack">
	<header>
		<a class="admin-muted" href={resolve('/admin/reports')}>Очередь жалоб</a>
		<div class="detail-heading">
			<h1>{report ? `Жалоба №${report.id}` : `${targetTypes[target.type]} №${target.id}`}</h1>
			<a class="admin-link" href="#moderation-actions">К действиям</a>
		</div>
		{#if report}
			<div class="detail-meta">
				{#if target.state !== 'deleted'}
					<a class="admin-link" href={targetHref(target)}>{targetTypes[target.type]} №{target.id}</a
					>
				{:else}
					<span>{targetTypes[target.type]} №{target.id}</span>
				{/if}
				<span class="admin-chip">{reportStatuses[report.status]}</span>
				<span class="admin-chip">{reportReasons[report.reason].label}</span>
				<AdminDate value={report.createdAt} />
				{#if report.reporter.nickname}
					<a class="admin-link" href={targetHref({ type: 'account', id: report.reporter.id })}
						>@{report.reporter.nickname}</a
					>
				{:else}
					<span>Заявитель удалён</span>
				{/if}
			</div>
			{#if report.comment}<p class="report-comment admin-plain">{report.comment}</p>{/if}
			{#if report.closedAt}
				<p class="admin-muted">
					Закрыта <AdminDate value={report.closedAt} />
					{#if report.closedBy}
						· <a class="admin-link" href={targetHref({ type: 'account', id: report.closedBy })}
							>Администратор №{report.closedBy}</a
						>
					{/if}
				</p>
				{#if report.closeReason}<p class="admin-plain admin-muted">{report.closeReason}</p>{/if}
			{/if}
		{/if}
	</header>

	<AdminComparison {target} live={data.live} evidence={report?.evidence} />

	<div class="detail-lower">
		<section
			class="admin-panel action-panel"
			id="moderation-actions"
			tabindex="-1"
			aria-label="Действия модерации"
		>
			<h2>Действия</h2>
			<div class="controls">
				{#if report}
					<button
						type="button"
						class="button button-primary"
						disabled={!openId}
						onclick={() => (choice = { action: 'resolve', id: report.id })}
						>{actions.resolve.label}</button
					>
					<button
						type="button"
						class="button button-outline"
						disabled={!openId}
						onclick={() => (choice = { action: 'dismiss', id: report.id })}
						>{actions.dismiss.label}</button
					>
				{/if}
				{#if action && target.type !== 'account'}
					{@const type = target.type}
					<button
						type="button"
						class="button button-outline"
						onclick={() => {
							choice = { action, target: { type, id: target.id }, reportId: openId };
						}}>{actions[action].label}</button
					>
				{/if}
				{#if data.live && 'isAdmin' in data.live}
					{@render accountControls(data.live, true)}
				{:else if owner}
					<AdminRequest
						load={(signal) => api.adminAccount(owner, signal)}
						label="Проверяем аккаунт автора…"
						notFound="Аккаунт автора недоступен"
					>
						{#snippet children(account)}{@render accountControls(account.live, false)}{/snippet}
					</AdminRequest>
				{/if}
			</div>
			{#if report && !openId}<p class="admin-muted">Жалоба уже закрыта.</p>{/if}
			{#if !data.live}<p class="admin-muted">
					Цель удалена. Действия с материалом недоступны.
				</p>{/if}
		</section>

		<div class="admin-stack detail-history">
			<section class="admin-panel">
				<h2>{report ? 'Другие жалобы на эту цель' : 'Жалобы на эту цель'}</h2>
				{#if related.length}
					<ul class="related">
						{#each related as item (item.id)}
							<li>
								<a class="admin-link" href={reportHref(item.id)}
									>{reportReasons[item.reason].label} · №{item.id}</a
								>
								<span class="admin-chip">{reportStatuses[item.status]}</span>
								{#if item.reporter.nickname}
									<a href={targetHref({ type: 'account', id: item.reporter.id })}
										>@{item.reporter.nickname}</a
									>
								{:else}<span class="admin-muted">Заявитель удалён</span>{/if}
								<span class="admin-muted"><AdminDate value={item.createdAt} /></span>
							</li>
						{/each}
					</ul>
				{:else}
					<p role="status">Жалоб нет</p>
				{/if}
			</section>

			<section class="admin-panel">
				<h2>История действий</h2>
				<AdminAuditTable entries={data.audit} {target} />
			</section>
		</div>
	</div>
</div>

{#if choice}
	<AdminActionDialog
		{choice}
		onClose={() => (choice = undefined)}
		onApplied={complete}
		onAccessError={(error) => adminAccessError(error, session, session.user?.id)}
	/>
{/if}

<style>
	.detail-heading {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 14px;
	}
	.detail-heading a {
		font-size: 13px;
	}
	header h1 {
		margin: 3px 0 8px;
	}
	.detail-meta,
	.related li {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 6px 12px;
		font-size: 13px;
	}
	.report-comment {
		margin-top: 10px;
	}
	.detail-lower {
		display: grid;
		gap: 16px;
		align-items: start;
	}
	.detail-history {
		min-width: 0;
	}
	.controls {
		display: flex;
		align-items: start;
		flex-wrap: wrap;
		gap: 8px;
	}
	.account-controls p,
	.action-panel p {
		margin: 6px 0 0;
	}
	.related {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.related li {
		padding: 7px 0;
	}
	.related li + li {
		border-top: 1px solid var(--line);
	}
	@media (min-width: 1230px) {
		.detail-lower {
			grid-template-columns: minmax(0, 1fr) minmax(220px, 245px);
		}
		.action-panel {
			position: sticky;
			top: 16px;
			grid-area: 1 / 2;
		}
		.detail-history {
			grid-area: 1 / 1;
		}
		.controls {
			flex-direction: column;
		}
	}
</style>

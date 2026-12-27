<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick, untrack } from 'svelte';
	import {
		api,
		ApiError,
		errorMessage,
		type OwnTier,
		type Tier,
		type TierInput
	} from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { studioEditorIsActive } from '#lib/session.svelte.js';
	import { formatRubles } from '#lib/studio/format.js';
	import { getToasts } from '#lib/toast/store.svelte.js';
	import TierDialog, { type TierDialogAction } from './TierDialog.svelte';
	import type { PageProps } from './$types';

	const limit = 50;
	const minimumPaymentKopecks = 100;
	const count = new Intl.NumberFormat('ru-RU');
	const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 2 });

	let { data }: PageProps = $props();
	const ownerId = untrack(() => (data.access.state === 'ready' ? data.access.ownerId : ''));
	const isActive = studioEditorIsActive(ownerId);
	const toasts = getToasts();
	const tiers = $derived(data.tierList?.tiers);
	const total = $derived(data.tierList?.totalMonthlyRevenueKopecks ?? 0);
	const active = $derived(tiers?.filter((tier) => !tier.archived) ?? []);
	const archived = $derived(tiers?.filter((tier) => tier.archived) ?? []);
	const atLimit = $derived(active.length >= limit);
	let heading: HTMLHeadingElement;
	let newTierButton: HTMLButtonElement | undefined;
	let dialogTrigger: HTMLButtonElement | undefined;
	let dialog = $state.raw<TierDialogAction>();
	let retrying = $state(false);
	let restoringId = $state<string>();
	let restoreError = $state.raw<{ id: string; message: string }>();
	const busy = $derived(retrying || restoringId !== undefined);

	function restoreFocus(trigger?: HTMLButtonElement) {
		if (trigger?.isConnected && !trigger.disabled) trigger.focus();
		else if (newTierButton?.isConnected && !newTierButton.disabled) newTierButton.focus();
		else heading.focus();
	}

	async function retry() {
		retrying = true;
		try {
			await invalidate('studio:tiers');
		} finally {
			retrying = false;
		}
		if (tiers && isActive()) heading.focus();
	}

	function openDialog(action: TierDialogAction, trigger: HTMLButtonElement) {
		if (busy || dialog || (action.type === 'create' && (!tiers || atLimit))) return;
		dialogTrigger = trigger;
		dialog = action;
	}

	async function closeDialog() {
		const trigger = dialogTrigger;
		dialog = undefined;
		dialogTrigger = undefined;
		await tick();
		if (isActive()) restoreFocus(trigger);
	}

	function refreshLists() {
		return Promise.all([invalidate('studio:tiers'), invalidate('studio:overview')]);
	}

	async function saveTier(input: TierInput, tier?: Tier) {
		if (!isActive()) return;
		try {
			if (tier) await api.updateTier(ownerId, tier.id, input);
			else await api.createTier(ownerId, input);
		} catch (error) {
			if (
				isActive() &&
				error instanceof ApiError &&
				(error.code === 'tier_limit' || error.status === 404)
			) {
				await refreshLists();
			}
			throw error;
		}
		if (!isActive()) return;
		await refreshLists();
		if (!isActive()) return;
		restoreError = undefined;
		toasts.show('success', tier ? 'Изменения сохранены.' : 'Уровень создан.');
	}

	async function retireTier(tier: Tier, action: 'delete' | 'archive') {
		if (!isActive()) return;
		const result =
			action === 'archive'
				? await api.archiveTier(ownerId, tier.id)
				: await api.deleteTier(ownerId, tier.id);
		if (!isActive()) return;
		await refreshLists();
		if (!isActive()) return;
		restoreError = undefined;
		const movedToArchive =
			result.archived || tiers?.some((current) => current.id === tier.id && current.archived);
		toasts.show('success', movedToArchive ? 'Уровень перемещён в архив.' : 'Уровень удалён.');
	}

	async function unarchiveTier(tier: OwnTier) {
		if (busy || dialog || atLimit || !isActive()) return;
		restoringId = tier.id;
		restoreError = undefined;
		try {
			await api.unarchiveTier(ownerId, tier.id);
			if (!isActive()) return;
			await refreshLists();
			if (!isActive()) return;
			toasts.show('success', 'Уровень восстановлен.');
			heading.focus();
		} catch (error) {
			if (!isActive()) return;
			restoreError = { id: tier.id, message: errorMessage(error) };
			if (error instanceof ApiError && error.code === 'tier_limit') await refreshLists();
		} finally {
			restoringId = undefined;
		}
	}
</script>

<svelte:head><title>Уровни подписки — etheyl</title></svelte:head>

{#snippet tierInfo(tier: OwnTier)}
	{@const belowMinimum = !tier.archived && tier.priceKopecks < minimumPaymentKopecks}
	<div class="tier-content">
		<div class="tier-title">
			<h2>{tier.name}</h2>
			{#if tier.used}<span class="badge-used">Используется</span>{/if}
		</div>
		{#if tier.description || belowMinimum}
			<div class="tier-details">
				{#if tier.description}<p class="tier-description">{tier.description}</p>{/if}
				{#if belowMinimum}
					<p class="price-warning">
						<Icon name="warning" size={16} />
						Этот уровень нельзя оформить как подписку, минимальный платёж 1 ₽
					</p>
				{/if}
			</div>
		{/if}
		<dl class="tier-stats">
			<div>
				<dt>Активные подписки</dt>
				<dd>{count.format(tier.activeSubscribers)}</dd>
			</div>
			<div>
				<dt>Доход в месяц</dt>
				<dd>{formatRubles(tier.monthlyRevenueKopecks)}</dd>
			</div>
			<div>
				<dt>Доля дохода</dt>
				<dd>{percent.format(total > 0 ? tier.monthlyRevenueKopecks / total : 0)}</dd>
			</div>
		</dl>
	</div>
{/snippet}

{#snippet tierPrice(tier: Tier)}
	<p class="tier-price">{formatRubles(tier.priceKopecks)} <span>/ мес.</span></p>
{/snippet}

<div class="tiers-page">
	<header class="tiers-header">
		<div class="heading-group">
			<h1
				class="studio-heading"
				{@attach (element) => {
					heading = element;
				}}
				tabindex="-1"
			>
				Уровни подписки
			</h1>
			{#if tiers}
				<span class="active-count">
					<span class="sr-only">Активные уровни:</span>
					{active.length} / {limit}
				</span>
			{/if}
		</div>
		{#if data.access.state === 'ready' && data.access.profile}
			<div class="create-action">
				<button
					{@attach (element) => {
						newTierButton = element;
					}}
					type="button"
					class="button button-primary"
					disabled={!tiers || atLimit}
					aria-disabled={busy}
					aria-describedby={atLimit ? 'tier-limit' : undefined}
					onclick={(event) => openDialog({ type: 'create' }, event.currentTarget)}
				>
					<Icon name="plus" size={18} />
					Новый уровень
				</button>
				{#if atLimit}<p id="tier-limit">Достигнут лимит активных уровней.</p>{/if}
			</div>
		{/if}
	</header>

	{#if data.access.state === 'ready' && data.access.profile}
		{#if !tiers}
			<div class="studio-panel load-error">
				<p role="alert">Не удалось загрузить уровни подписки.</p>
				<button class="button button-outline" type="button" disabled={retrying} onclick={retry}>
					{retrying ? 'Загружаем…' : 'Повторить'}
				</button>
			</div>
		{:else}
			{#if active.length}
				<p class="access-guide">
					<Icon name="arrow-up" size={16} />
					<span>Подписка открывает посты своего уровня и уровней с такой же или меньшей ценой.</span
					>
				</p>
				<ol class="studio-panel tier-list" role="list" aria-label="Активные уровни">
					{#each active as tier (tier.id)}
						<li class="tier-row">
							{@render tierInfo(tier)}
							<div class="row-actions">
								{@render tierPrice(tier)}
								<div class="manage-actions">
									<button
										class="row-button"
										type="button"
										aria-disabled={busy}
										onclick={(event) => openDialog({ type: 'edit', tier }, event.currentTarget)}
										>Изменить</button
									>
									{#if tier.used}
										<button
											class="row-button warning"
											type="button"
											aria-disabled={busy}
											onclick={(event) =>
												openDialog({ type: 'archive', tier }, event.currentTarget)}
											>Архивировать</button
										>
									{:else}
										<button
											class="row-button danger"
											type="button"
											aria-disabled={busy}
											onclick={(event) => openDialog({ type: 'delete', tier }, event.currentTarget)}
											>Удалить</button
										>
									{/if}
								</div>
							</div>
						</li>
					{/each}
				</ol>
			{:else}
				<div class="studio-panel empty">Создайте первый уровень подписки.</div>
			{/if}

			<details class="studio-panel archive">
				<summary>
					<span>Архив</span>
					<span class="archive-count">{archived.length}</span>
					<span class="archive-chevron"><Icon name="chevron" size={18} /></span>
				</summary>
				{#if archived.length}
					<ul class="archive-list" role="list" aria-label="Архивные уровни">
						{#each archived as tier (tier.id)}
							<li class="tier-row archive-row" aria-busy={restoringId === tier.id}>
								{@render tierInfo(tier)}
								<div class="row-actions">
									{@render tierPrice(tier)}
									<button
										type="button"
										class="row-button"
										disabled={atLimit}
										aria-disabled={busy}
										aria-describedby={atLimit ? 'tier-limit' : undefined}
										onclick={() => unarchiveTier(tier)}
									>
										{restoringId === tier.id ? 'Восстанавливаем…' : 'Восстановить'}
									</button>
								</div>
								{#if restoreError?.id === tier.id}
									<p class="restore-error" role="alert">{restoreError.message}</p>
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="archive-empty">В архиве пока нет уровней.</p>
				{/if}
			</details>
		{/if}
	{:else}
		<div class="studio-panel profile-required">
			<p class="studio-copy">Уровни подписки доступны после сохранения профиля автора.</p>
			<a class="button button-primary" href={resolve('/studio/profile')}>Создать профиль</a>
		</div>
	{/if}
</div>

{#if dialog}
	<TierDialog action={dialog} onsave={saveTier} onretire={retireTier} onclose={closeDialog} />
{/if}

<style>
	.tiers-page {
		container-type: inline-size;
	}

	.tiers-header {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 12px 20px;
		margin-bottom: 16px;
	}

	.create-action {
		display: grid;
		justify-items: start;
		gap: 6px;
	}

	.create-action p,
	.empty,
	.archive-empty,
	.load-error p {
		color: var(--muted);
		font-size: 14px;
		line-height: 1.55;
	}

	.create-action p {
		margin: 0;
		font-size: 12px;
	}

	.create-action button:disabled {
		background: var(--blue);
		cursor: default;
	}

	.create-action button[aria-disabled='true']:not(:disabled) {
		opacity: 0.65;
		cursor: wait;
	}

	.heading-group {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
	}

	.access-guide {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 0 0 12px;
		color: var(--muted);
		font-size: 13px;
		line-height: 1.55;
	}

	.access-guide :global(svg) {
		flex: none;
		align-self: flex-start;
		margin-top: 2px;
	}

	.active-count {
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--white);
		padding: 3px 7px;
		color: var(--muted);
		font-size: 12px;
		font-weight: 750;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.load-error p {
		margin-bottom: 12px;
	}

	.tiers-page .studio-panel.tier-list,
	.tiers-page .studio-panel.archive,
	.archive-list {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.tier-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) max-content;
		align-items: start;
		column-gap: 12px;
		padding: 12px 16px;
	}

	.tier-row + .tier-row,
	.archive-row,
	.archive-empty {
		border-block-start: 1px solid var(--line);
	}

	.tier-row button {
		scroll-margin-block-start: var(--header-height);
	}

	.tier-title {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		min-width: 0;
		padding-block: 10px 4px;
		overflow-wrap: anywhere;
	}

	.tier-title h2 {
		font-size: 16px;
		font-weight: 800;
		line-height: 1.5;
	}

	.tier-title h2,
	.tier-description,
	.tier-price,
	.price-warning {
		margin: 0;
	}

	.badge-used {
		min-height: 24px;
		border-radius: 6px;
		background: var(--blue-soft);
		padding: 3px 7px;
		color: var(--blue-hover);
		font-size: 12px;
		font-weight: 750;
		line-height: 1.4;
	}

	.archive-row .badge-used {
		background: var(--line);
		color: var(--muted);
	}

	.tier-details {
		display: grid;
		gap: 5px;
		padding-bottom: 3px;
		overflow-wrap: anywhere;
	}

	.tier-description {
		max-width: 65ch;
		color: var(--muted);
		font-size: 14px;
		line-height: 1.55;
		white-space: pre-wrap;
	}

	.tier-stats {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 12px;
		margin: 8px 0 0;
		font-size: 13px;
		line-height: 1.55;
	}

	.tier-stats dt {
		color: var(--muted);
	}

	.tier-stats dd {
		margin: 0;
		font-weight: 750;
		font-variant-numeric: tabular-nums;
	}

	.restore-error {
		grid-column: 1 / -1;
		margin: 6px 0 0;
		color: var(--error);
		font-size: 13px;
	}

	.price-warning {
		display: flex;
		align-items: start;
		gap: 6px;
		color: #82510e;
		font-size: 13px;
		font-weight: 700;
		line-height: 1.55;
	}

	.price-warning :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.tier-price {
		padding-block: 10px;
		text-align: right;
		font-size: 15px;
		font-weight: 800;
		line-height: 22px;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.tier-price span {
		color: var(--muted);
		font-size: 13px;
		font-weight: 600;
	}

	.row-actions {
		display: grid;
		grid-template-columns: 144px minmax(calc(12rem + 2px), max-content);
		align-items: start;
		justify-items: start;
		gap: 10px;
	}

	.manage-actions {
		display: grid;
		grid-template-columns: 5rem 7rem;
		justify-items: start;
		gap: 2px;
	}

	.row-actions .tier-price {
		justify-self: end;
	}

	.row-button {
		min-height: 44px;
		border-radius: 8px;
		padding: 0 7px;
		color: var(--blue-hover);
		font-size: 13px;
		font-weight: 750;
		cursor: pointer;
	}

	.row-button.danger {
		color: var(--error);
	}

	.row-button.warning {
		color: #82510e;
	}

	.row-button:not(:disabled, [aria-disabled='true']):hover {
		background: var(--blue-soft);
	}

	.row-button.danger:not([aria-disabled='true']):hover {
		background: #fff1f3;
	}

	.row-button.warning:not([aria-disabled='true']):hover {
		background: #fff4e3;
	}

	.row-button:disabled,
	.row-button[aria-disabled='true'] {
		color: var(--muted);
		opacity: 0.55;
		cursor: default;
	}

	.tiers-page .studio-panel.archive {
		margin-top: 16px;
	}

	summary {
		display: flex;
		align-items: center;
		gap: 9px;
		min-height: 56px;
		border-radius: 15px;
		padding: 12px 18px;
		list-style: none;
		font-size: 16px;
		font-weight: 800;
		cursor: pointer;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	summary:hover {
		color: var(--blue-hover);
	}

	.archive-count {
		min-width: 24px;
		border-radius: 6px;
		background: var(--surface);
		padding: 2px 5px;
		color: var(--muted);
		text-align: center;
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}

	.archive-chevron {
		margin-inline-start: auto;
		color: var(--muted);
	}

	details[open] .archive-chevron {
		transform: rotate(180deg);
	}

	.archive-row {
		background: var(--surface);
	}

	.archive-row:last-child {
		border-radius: 0 0 15px 15px;
	}

	.archive-empty {
		margin: 0;
		padding: 12px 18px 16px;
	}

	.profile-required .studio-copy {
		margin-top: 0;
	}

	@container (max-width: 680px) {
		.tier-row {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
			padding: 10px 12px;
		}

		.tier-title {
			padding-top: 5px;
		}

		.tier-stats {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 2px 10px;
			max-width: 22rem;
			overflow-wrap: anywhere;
		}

		.tier-stats > div {
			display: grid;
			grid-row: span 2;
			grid-template-rows: subgrid;
		}

		.row-actions {
			grid-template-columns: minmax(0, 1fr);
			justify-items: start;
			gap: 0;
		}

		.row-actions .tier-price {
			justify-self: start;
			padding-block: 4px;
			text-align: left;
		}

		.row-actions > .row-button,
		.manage-actions {
			margin-inline-start: -7px;
		}
	}

	@container (max-width: 325px) {
		.heading-group .studio-heading {
			font-size: clamp(24px, 8.5cqw, 29px);
		}
	}
</style>

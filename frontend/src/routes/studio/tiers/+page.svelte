<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick, untrack } from 'svelte';
	import {
		api,
		ApiError,
		errorMessage,
		type Tier,
		type TierInput,
		type TierOrderConflictCode
	} from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { studioEditorIsActive } from '#lib/session.svelte.js';
	import { formatRubles } from '#lib/studio/format.js';
	import { getToasts } from '#lib/toast/store.svelte.js';
	import TierDialog, { type TierDialogAction } from './TierDialog.svelte';
	import type { PageProps } from './$types';

	const limit = 50;
	const minimumPaymentKopecks = 100;
	const lockedOrderCode = 'tier_order_locked' satisfies TierOrderConflictCode;
	const orderConflictMessage = 'Порядок изменился, обновляем список';
	const lockedTierHint = 'Взаимный порядок используемых и архивных уровней закреплён.';
	const directions = [
		{ offset: -1, label: 'Выше', icon: 'arrow-up' },
		{ offset: 1, label: 'Ниже', icon: 'arrow-down' }
	] as const;

	let { data }: PageProps = $props();
	const ownerId = untrack(() => (data.access.state === 'ready' ? data.access.ownerId : ''));
	const isActive = studioEditorIsActive(ownerId);
	const toasts = getToasts();
	let tiers = $derived(data.tiers);
	const ordered = $derived((tiers ?? []).toSorted((a, b) => b.position - a.position));
	const savedActive = $derived(ordered.filter((tier) => !tier.archived));
	const archived = $derived(ordered.filter((tier) => tier.archived));
	const orderLayout = $derived(
		JSON.stringify(
			ordered.map(({ id, position, used, archived }) => [id, position, used, archived])
		)
	);
	let draft = $state.raw<{ layout: string; ids: string[] }>();
	const active = $derived.by(() => {
		const current = draft;
		if (!current || current.layout !== orderLayout) return savedActive;
		return savedActive.toSorted((a, b) => current.ids.indexOf(a.id) - current.ids.indexOf(b.id));
	});
	const orderChanged = $derived(active.some((tier, index) => tier.id !== savedActive[index].id));
	const atLimit = $derived(savedActive.length >= limit);
	let heading: HTMLHeadingElement;
	let newTierButton: HTMLButtonElement | undefined;
	let dialogTrigger: HTMLButtonElement | undefined;
	let dialog = $state.raw<TierDialogAction>();
	let activity = $state<'reload' | 'reorder'>();
	let lastMoveControl: HTMLButtonElement | undefined;
	let openHint = $state<string>();
	let draggedId = $state<string>();
	let targetId = $state<string>();
	const draggedIndex = $derived(active.findIndex((tier) => tier.id === draggedId));

	function canMove(from: Tier | undefined, to: Tier | undefined) {
		return !!from && !from.used && !!to && from.id !== to.id;
	}

	function restoreFocus(trigger?: HTMLButtonElement, options?: FocusOptions) {
		if (trigger?.isConnected && !trigger.disabled) trigger.focus(options);
		else if (newTierButton?.isConnected && !newTierButton.disabled) newTierButton.focus(options);
		else heading.focus(options);
	}

	async function retry() {
		activity = 'reload';
		try {
			await invalidate('studio:tiers');
		} finally {
			activity = undefined;
		}
		if (tiers && isActive()) heading.focus();
	}

	function openDialog(action: TierDialogAction, trigger: HTMLButtonElement) {
		if (activity || dialog || (action.type === 'create' && (!tiers || atLimit))) return;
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

	async function refreshLists() {
		const previousDraft = orderChanged ? draft : undefined;
		await Promise.all([invalidate('studio:tiers'), invalidate('studio:overview')]);
		if (!isActive()) return;
		if (previousDraft && previousDraft.layout !== orderLayout) {
			draft = undefined;
			toasts.show('info', 'Список уровней изменился. Черновик порядка сброшен.');
		}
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
		const movedToArchive =
			result.archived || tiers?.some((current) => current.id === tier.id && current.archived);
		toasts.show('success', movedToArchive ? 'Уровень перемещён в архив.' : 'Уровень удалён.');
	}

	async function moveTier(id: string, destination: number, trigger?: HTMLButtonElement) {
		const source = active.findIndex((tier) => tier.id === id);
		if (activity || dialog || !canMove(active[source], active[destination])) return;
		const document = trigger?.ownerDocument;
		const hadFocus = trigger && document?.activeElement === trigger;
		const ids = active.map((tier) => tier.id);
		ids.splice(source, 1);
		ids.splice(destination, 0, id);
		lastMoveControl = trigger;
		draft = ids.some((id, index) => id !== savedActive[index].id)
			? { layout: orderLayout, ids }
			: undefined;
		await tick();
		if (isActive() && hadFocus && document?.activeElement === document?.body)
			restoreFocus(trigger, { preventScroll: true });
	}

	async function discardOrder() {
		if (activity) return;
		draft = undefined;
		await tick();
		if (isActive()) restoreFocus(lastMoveControl);
	}

	async function saveOrder() {
		if (!orderChanged || !draft || activity || dialog || !isActive()) return;
		activity = 'reorder';
		try {
			const result = await api.reorderTiers(ownerId, { ids: draft.ids });
			if (!isActive()) return;
			tiers = result.tiers;
			draft = undefined;
			toasts.show('success', 'Порядок уровней сохранён.');
		} catch (error) {
			if (!isActive()) return;
			if (error instanceof ApiError && error.status === 409 && error.code === lockedOrderCode) {
				toasts.show('info', orderConflictMessage);
				await invalidate('studio:tiers');
				if (!isActive()) return;
				draft = undefined;
			} else if (error instanceof ApiError && error.code === 'validation') {
				toasts.show('info', 'Список уровней изменился. Проверьте его и повторите попытку.');
				await invalidate('studio:tiers');
				if (!isActive()) return;
				draft = undefined;
			} else {
				toasts.show('error', `Не удалось изменить порядок. ${errorMessage(error)}`);
			}
		} finally {
			activity = undefined;
			await tick();
			if (
				isActive() &&
				!orderChanged &&
				heading.ownerDocument.activeElement === heading.ownerDocument.body
			)
				restoreFocus(lastMoveControl);
		}
	}

	function startDrag(event: DragEvent, id: string) {
		if (activity || dialog || !event.dataTransfer) {
			event.preventDefault();
			return;
		}
		draggedId = id;
		event.dataTransfer.effectAllowed = 'move';
		event.dataTransfer.setData('text/plain', id);
	}

	function hoverRow(event: DragEvent, tier: Tier) {
		if (!canMove(active[draggedIndex], tier)) {
			targetId = undefined;
			return;
		}
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
		targetId = tier.id;
	}

	function leaveRow(event: DragEvent, id: string) {
		const row = event.currentTarget as HTMLElement;
		if (targetId === id && !row.contains(event.relatedTarget as Node | null)) targetId = undefined;
	}

	function clearDrag() {
		draggedId = undefined;
		targetId = undefined;
	}

	function dropTier(event: DragEvent, index: number) {
		if (!draggedId || targetId !== active[index]?.id) return;
		event.preventDefault();
		const id = draggedId;
		clearDrag();
		void moveTier(id, index);
	}
</script>

<svelte:head><title>Уровни подписки — etheyl</title></svelte:head>

{#snippet tierInfo(tier: Tier, invertedPrice = false)}
	{@const belowMinimum = !tier.archived && tier.priceKopecks < minimumPaymentKopecks}
	<div class="tier-content">
		<div class="tier-title">
			<h2>{tier.name}</h2>
			{#if tier.used}
				<button
					type="button"
					class="badge-used"
					title={openHint === tier.id ? undefined : lockedTierHint}
					aria-describedby={`tier-lock-${tier.id}`}
					aria-expanded={openHint === tier.id}
					onclick={() => (openHint = openHint === tier.id ? undefined : tier.id)}
					onblur={() => (openHint = undefined)}
					onkeydown={(event) => {
						if (event.key === 'Escape') openHint = undefined;
					}}
				>
					Используется
				</button>
				<span
					class={['tier-tooltip', { visible: openHint === tier.id }]}
					role="tooltip"
					id={`tier-lock-${tier.id}`}>{lockedTierHint}</span
				>
			{/if}
		</div>
		{#if tier.description || invertedPrice || belowMinimum}
			<div class="tier-details">
				{#if tier.description}<p class="tier-description">{tier.description}</p>{/if}
				{#if invertedPrice}
					<p class="price-warning">
						<Icon name="warning" size={16} />
						Выше в иерархии, но дешевле уровня ниже
					</p>
				{/if}
				{#if belowMinimum}
					<p class="price-warning">
						<Icon name="warning" size={16} />
						Этот уровень нельзя оформить как подписку, минимальный платёж 1 ₽
					</p>
				{/if}
			</div>
		{/if}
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
					aria-disabled={activity !== undefined}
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
				<button
					class="button button-outline"
					type="button"
					disabled={activity === 'reload'}
					onclick={retry}
				>
					{activity === 'reload' ? 'Загружаем…' : 'Повторить'}
				</button>
			</div>
		{:else}
			{#if active.length}
				<p class="order-guide">
					<Icon name="arrow-up" size={16} />
					<span><strong>Высшие уровни сверху.</strong> Порядок определяет доступ к постам.</span>
				</p>
				<ol
					class="studio-panel tier-list"
					role="list"
					aria-label="Активные уровни"
					aria-busy={activity === 'reorder'}
				>
					{#each active as tier, index (tier.id)}
						{@const invertedPrice = active
							.slice(index + 1)
							.some((lower) => lower.priceKopecks > tier.priceKopecks)}
						<li
							class={[
								'tier-row',
								{
									dragging: draggedId === tier.id,
									'drop-above': targetId === tier.id && index < draggedIndex,
									'drop-below': targetId === tier.id && index > draggedIndex
								}
							]}
							ondragover={(event) => hoverRow(event, tier)}
							ondragleave={(event) => leaveRow(event, tier.id)}
							ondrop={(event) => dropTier(event, index)}
						>
							<div class="move-actions">
								{#if tier.used}
									<span class="row-symbol" title={lockedTierHint}>
										<Icon name="lock" size={17} />
									</span>
								{:else}
									<span
										class="row-symbol grip"
										aria-hidden="true"
										draggable={active.length > 1 && !activity}
										ondragstart={(event) => startDrag(event, tier.id)}
										ondragend={clearDrag}><Icon name="grip" size={22} /></span
									>
									{#each directions as { offset, label, icon } (offset)}
										{@const available = canMove(tier, active[index + offset])}
										<button
											class="move-button"
											type="button"
											aria-label={label}
											title={label}
											aria-disabled={!available || activity !== undefined}
											tabindex={available ? undefined : -1}
											onclick={(event) => moveTier(tier.id, index + offset, event.currentTarget)}
										>
											<Icon name={icon} size={16} />
										</button>
									{/each}
								{/if}
							</div>
							{@render tierInfo(tier, invertedPrice)}
							<div class="row-actions">
								{@render tierPrice(tier)}
								<div class="manage-actions">
									<button
										class="row-button"
										type="button"
										aria-disabled={activity !== undefined}
										onclick={(event) => openDialog({ type: 'edit', tier }, event.currentTarget)}
										>Изменить</button
									>
									{#if tier.used}
										<button
											class="row-button warning"
											type="button"
											aria-disabled={activity !== undefined}
											onclick={(event) =>
												openDialog({ type: 'archive', tier }, event.currentTarget)}
											>Архивировать</button
										>
									{:else}
										<button
											class="row-button danger"
											type="button"
											aria-disabled={activity !== undefined}
											onclick={(event) => openDialog({ type: 'delete', tier }, event.currentTarget)}
											>Удалить</button
										>
									{/if}
								</div>
							</div>
						</li>
					{/each}
				</ol>
				{#if orderChanged}
					<div class="tier-order-toolbar">
						<strong role="status">Порядок изменён</strong>
						<div class="order-actions">
							<button
								class="button button-outline"
								type="button"
								aria-disabled={activity !== undefined}
								onclick={discardOrder}>Отменить</button
							>
							<button
								class="button button-primary"
								type="button"
								aria-disabled={activity !== undefined}
								onclick={saveOrder}
							>
								{activity === 'reorder' ? 'Сохраняем…' : 'Сохранить'}
							</button>
						</div>
					</div>
				{/if}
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
							<li class="archive-row">
								{@render tierInfo(tier)}
								{@render tierPrice(tier)}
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

	.order-guide {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 0 0 12px;
		color: var(--muted);
		font-size: 13px;
		line-height: 1.55;
	}

	.order-guide :global(svg) {
		flex: none;
		align-self: flex-start;
		margin-top: 2px;
	}

	.order-guide strong {
		color: var(--ink);
	}

	:global(html:has(.tier-order-toolbar)) {
		--tier-order-clearance: 72px;
		scroll-padding-block-end: calc(
			var(--tier-order-clearance) + 16px + env(safe-area-inset-bottom)
		);
	}

	:global(html:has(.tier-order-toolbar) .toast-viewport:not(dialog *)) {
		margin-block-end: var(--tier-order-clearance);
	}

	.tiers-page:has(.tier-order-toolbar) {
		/* The studio content already supplies bottom padding. */
		padding-block-end: calc(var(--tier-order-clearance) - 32px + env(safe-area-inset-bottom));
	}

	.tier-order-toolbar {
		position: fixed;
		z-index: 4;
		inset-block-end: calc(16px + env(safe-area-inset-bottom));
		inline-size: 100cqi;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 6px 16px;
		padding: 6px 8px 6px 14px;
		border: 1px solid #c6d1fa;
		border-radius: 12px;
		background: var(--blue-soft);
		box-shadow: 0 6px 18px #202e5a1f;
		font-size: 14px;
	}

	.order-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-inline-start: auto;
	}

	.order-actions .button {
		min-height: 44px;
		padding: 6px 12px;
		font-size: 13px;
	}

	.order-actions .button[aria-disabled='true'] {
		opacity: 0.65;
		cursor: wait;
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
		position: relative;
		display: grid;
		grid-template-columns: 88px minmax(0, 1fr) max-content;
		align-items: start;
		column-gap: 12px;
		padding: 12px 16px;
		overflow-anchor: none;
	}

	.tier-row + .tier-row,
	.archive-row,
	.archive-empty {
		border-block-start: 1px solid var(--line);
	}

	.tier-row button {
		scroll-margin-block-start: var(--header-height);
	}

	.tier-row.dragging {
		background: var(--surface);
	}

	.drop-above::before,
	.drop-below::before {
		content: '';
		position: absolute;
		z-index: 1;
		inset-inline: 12px;
		height: 2px;
		background: var(--blue);
		pointer-events: none;
	}

	.drop-above::before {
		inset-block-start: 0;
	}

	.drop-below::before {
		inset-block-end: 0;
	}

	.row-symbol,
	.move-button {
		display: grid;
		width: 32px;
		height: 44px;
		place-items: center;
		border-radius: 8px;
		color: var(--muted);
	}

	.grip {
		width: 24px;
	}

	.grip[draggable='true'] {
		cursor: grab;
	}

	.grip[draggable='true']:hover {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}

	.grip[draggable='false'] {
		opacity: 0.55;
	}

	.move-button {
		color: var(--ink);
	}

	.move-button[aria-disabled='false'] {
		cursor: pointer;
	}

	.move-button[aria-disabled='false']:hover {
		background: var(--blue-soft);
	}

	.move-button[aria-disabled='true'] {
		opacity: 0.28;
	}

	.tier-title {
		position: relative;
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
		cursor: help;
	}

	.archive-row .badge-used {
		background: var(--line);
		color: var(--muted);
	}

	.tier-tooltip {
		position: absolute;
		z-index: 2;
		inset-block-start: 100%;
		inset-inline-start: 0;
		width: max-content;
		max-width: min(230px, calc(100cqw - 84px));
		border-radius: 8px;
		background: var(--ink);
		padding: 8px 10px;
		color: var(--white);
		font-size: 12px;
		line-height: 1.45;
		pointer-events: none;
		visibility: hidden;
	}

	.tier-tooltip.visible {
		visibility: visible;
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

	.move-actions {
		display: flex;
	}

	.row-actions {
		display: grid;
		grid-template-columns: 144px max-content;
		align-items: start;
		gap: 10px;
	}

	.manage-actions {
		display: grid;
		grid-template-columns: 5rem 7rem;
		justify-items: start;
		gap: 2px;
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

	.row-button:not([aria-disabled='true']):hover {
		background: var(--blue-soft);
	}

	.row-button.danger:not([aria-disabled='true']):hover {
		background: #fff1f3;
	}

	.row-button.warning:not([aria-disabled='true']):hover {
		background: #fff4e3;
	}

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
		display: grid;
		grid-template-columns: minmax(0, 1fr) max-content;
		column-gap: 12px;
		background: var(--surface);
		padding: 8px 18px 12px;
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

	@container (max-width: 620px) {
		.tier-row {
			grid-template-columns: 44px minmax(0, 1fr);
			column-gap: 8px;
			padding: 10px 12px;
		}

		.move-actions {
			grid-row: span 2;
			flex-direction: column;
			align-items: center;
		}

		.move-button {
			width: 44px;
		}

		.grip {
			width: 36px;
			height: 24px;
		}

		.tier-title {
			padding-top: 5px;
		}

		.row-actions {
			align-items: center;
		}

		.row-actions .tier-price {
			padding-block: 4px;
			text-align: left;
		}
	}

	@container (max-width: 440px) {
		.row-actions {
			grid-template-columns: minmax(0, 1fr);
			justify-items: start;
			gap: 0;
		}

		.manage-actions {
			margin-inline-start: -7px;
		}
	}

	@container (max-width: 325px) {
		.heading-group .studio-heading {
			font-size: clamp(24px, 8.5cqw, 29px);
		}
	}

	@media (max-width: 420px) {
		:global(html:has(.tier-order-toolbar)) {
			--tier-order-clearance: 100px;
		}
	}

	@media (pointer: coarse) {
		.grip {
			display: none;
		}
	}
</style>

<script lang="ts">
	import { api, ApiError, errorMessage, type AccountSession } from '#lib/api/client.js';
	import { goHome } from '#lib/auth/navigation.js';
	import { getNotice } from '#lib/moderation/feedback.js';
	import ReaderDialog from '#lib/reader/ReaderDialog.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import { handleUnauthorized, requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { onMount, tick } from 'svelte';
	import { formatSessionDate } from './details.js';

	let { owner }: { owner: string } = $props();
	const session = getSession();
	const notify = getNotice();
	let list = $state.raw<AccountSession[]>([]);
	let hasOther = $derived(list.some((item) => !item.current));
	let loading = $state(true);
	let issue = $state<RequestIssue>();
	let mutationIssue = $state<RequestIssue>();
	let waiting = $state(false);
	let busy = $state(false);
	let confirmation = $state<{ id?: string; device?: string }>();
	let request: AbortController | undefined;
	let heading: HTMLHeadingElement;
	let trigger: HTMLButtonElement | null = null;
	let disposed = false;

	export async function reload() {
		if (disposed || session.user?.id !== owner) return;
		request?.abort();
		const controller = new AbortController();
		request = controller;
		loading = true;
		issue = undefined;
		try {
			const { sessions } = await api.listSessions(controller.signal);
			if (!controller.signal.aborted && session.user?.id === owner) list = sessions;
		} catch (error) {
			if (!controller.signal.aborted && !handleUnauthorized(error, session, owner))
				issue = requestIssue(
					error,
					error instanceof ApiError && error.status === 429
						? errorMessage(error)
						: 'Не удалось загрузить активные сессии.'
				);
		} finally {
			if (request === controller && !controller.signal.aborted) loading = false;
		}
	}

	onMount(() => {
		void reload();
		return () => {
			disposed = true;
			request?.abort();
		};
	});

	function ask(event: MouseEvent, item?: AccountSession) {
		trigger = event.currentTarget as HTMLButtonElement;
		mutationIssue = undefined;
		confirmation = { id: item?.id, device: item?.device };
	}

	async function closeConfirmation() {
		confirmation = undefined;
		await tick();
		if (trigger?.isConnected && !trigger.disabled) trigger.focus();
		else heading?.focus();
		trigger = null;
	}

	async function revoke(close: () => void) {
		if (!confirmation || busy || waiting || session.user?.id !== owner) return;
		const { id } = confirmation;
		busy = true;
		mutationIssue = undefined;
		try {
			if (id) {
				await api.revokeSession(id);
			} else {
				const { revokedCount } = await api.revokeOtherSessions();
				if (!disposed && session.user?.id === owner) notify(`Завершено сессий: ${revokedCount}`);
			}
			if (disposed || session.user?.id !== owner) return;
			request?.abort();
			loading = false;
			list = list.filter((item) => (id ? item.id !== id : item.current));
			busy = false;
			close();
		} catch (error) {
			if (handleUnauthorized(error, session, owner) || disposed) return;
			if (id && error instanceof ApiError && error.status === 404) {
				busy = false;
				close();
				void reload();
			} else mutationIssue = requestIssue(error);
		} finally {
			busy = false;
		}
	}

	async function logout() {
		try {
			await session.logout(goHome);
		} catch (error) {
			if (!handleUnauthorized(error, session, owner)) notify(errorMessage(error));
		}
	}
</script>

{#snippet date(label: string, value: string)}
	{@const formatted = formatSessionDate(value)}
	<div>
		<dt>{label}</dt>
		<dd><time datetime={value} title={formatted.title}>{formatted.text}</time></dd>
	</div>
{/snippet}

<div class="settings-subsection" aria-labelledby="session-heading">
	<h3
		id="session-heading"
		tabindex="-1"
		{@attach (element) => {
			heading = element;
		}}
	>
		Активные сессии
	</h3>
	{#if loading}
		<ReaderSkeleton label="Загружаем активные сессии…" rows={2} />
	{:else if issue}
		<ReaderIssue {issue} retry={reload} />
	{:else}
		{#if list.length}
			<ul class="session-list">
				{#each list as item (item.id)}
					<li class="session-row">
						<div class="session-device">
							<strong>{item.device || 'Неизвестное устройство'}</strong>
							{#if item.current}<span>Это устройство</span>{/if}
						</div>
						<dl>
							{@render date('Создана', item.createdAt)}
							{@render date('Последняя активность', item.lastUsedAt)}
						</dl>
						{#if !item.current}
							<button
								class="button button-outline settings-small"
								type="button"
								aria-label={'Выйти: ' + (item.device || 'Неизвестное устройство')}
								onclick={(event) => ask(event, item)}>Выйти</button
							>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if !hasOther}<p class="settings-muted session-empty">Других активных устройств нет</p>{/if}
	{/if}
	<div class="settings-actions session-actions">
		<button
			class="button button-outline settings-small"
			type="button"
			disabled={loading || !!issue || !hasOther}
			onclick={ask}>Выйти на всех других устройствах</button
		>
		<button class="settings-link" type="button" aria-disabled={session.loggingOut} onclick={logout}
			>{session.loggingOut ? 'Выходим…' : 'Выйти на этом устройстве'}</button
		>
	</div>
</div>

{#if confirmation}
	<ReaderDialog
		title={confirmation.id ? 'Завершить сессию?' : 'Выйти на всех других устройствах?'}
		{busy}
		onClose={closeConfirmation}
	>
		{#snippet children(close)}
			<p class="settings-dialog-intro">
				{#if confirmation?.id}
					На устройстве «{confirmation.device || 'Неизвестное устройство'}» нужно будет войти снова.
				{:else}
					На остальных устройствах нужно будет войти снова. Здесь вы останетесь в аккаунте.
				{/if}
			</p>
			{#if mutationIssue}<ReaderIssue issue={mutationIssue} bind:waiting polite />{/if}
			<div class="settings-actions">
				<button
					class="button button-outline"
					type="button"
					onclick={close}
					disabled={busy}
					data-dialog-initial-focus>Отмена</button
				>
				<button
					class="button button-primary"
					type="button"
					onclick={() => revoke(close)}
					disabled={busy || waiting}>{busy ? 'Завершаем…' : 'Выйти'}</button
				>
			</div>
		{/snippet}
	</ReaderDialog>
{/if}

<style>
	.session-list {
		display: grid;
		gap: 8px;
		padding: 0;
		margin: 12px 0 0;
		list-style: none;
	}
	.session-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr) 84px;
		align-items: center;
		gap: 8px 16px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 10px;
	}
	.session-row button {
		justify-self: end;
		white-space: nowrap;
	}
	.session-device {
		display: grid;
		justify-items: start;
		gap: 4px;
	}
	.session-device span {
		padding: 2px 6px;
		border-radius: 5px;
		background: var(--blue-soft);
		color: var(--blue-hover);
		font-size: 12px;
		font-weight: 750;
	}
	dl {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
		margin: 0;
	}
	dt {
		color: var(--muted);
		font-size: 12px;
	}
	dd {
		margin: 1px 0 0;
		font-weight: 700;
	}
	.session-empty {
		margin-top: 12px;
	}
	.session-actions {
		margin-top: 16px;
	}
	@media (max-width: 640px) {
		.session-row {
			grid-template-columns: minmax(0, 1fr) auto;
			align-items: start;
		}
		dl {
			grid-column: 1 / -1;
		}
		.session-row button {
			grid-column: 2;
			grid-row: 1;
		}
	}
</style>

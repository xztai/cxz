<script lang="ts">
	import { resolve } from '$app/paths';
	import { api, ApiError, type User } from '#lib/api/client.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { handleUnauthorized, requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { getToasts } from '#lib/toast/store.svelte.js';
	import { tick } from 'svelte';
	import SettingsEmailDialog from './SettingsEmailDialog.svelte';

	let { user }: { user: User } = $props();
	const session = getSession();
	const toasts = getToasts();
	const name = $derived(session.profile?.displayName || '@' + user.nickname);
	let dialogEmail = $state<string>();
	let emailIssue = $state<RequestIssue>();
	let cancelIssue = $state<RequestIssue>();
	let cancelling = $state(false);
	let waiting = $state(false);
	let editEmail: HTMLButtonElement;

	function openEmail(email: string) {
		if (!emailIssue?.retryAt || emailIssue.retryAt <= Date.now()) emailIssue = undefined;
		dialogEmail = email;
	}

	function sent(email: string) {
		toasts.show('success', `Мы отправили письмо на ${email}. Адрес изменится после подтверждения`);
		cancelIssue = undefined;
		void session.refresh();
	}

	async function cancelChange() {
		if (cancelling || waiting || dialogEmail !== undefined) return;
		const owner = user.id;
		cancelling = true;
		cancelIssue = undefined;
		try {
			await api.cancelEmailChange();
			if (session.user?.id === owner) toasts.show('success', 'Смена email отменена.');
		} catch (error) {
			if (handleUnauthorized(error, session, owner)) return;
			if (!(error instanceof ApiError && error.status === 404)) {
				cancelIssue = requestIssue(error);
				return;
			}
		} finally {
			cancelling = false;
		}
		await session.refresh();
		await tick();
		editEmail?.focus();
	}
</script>

<section class="settings-card" aria-labelledby="account-title">
	<h2 id="account-title">Аккаунт</h2>
	<div class="account-identity">
		<Avatar image={session.profile?.avatar ?? null} {name} nickname={user.nickname} size={56} />
		<strong>{name}</strong>
	</div>

	<div class="settings-row">
		<div>
			<p class="settings-label">Email</p>
			<p>{user.email}</p>
		</div>
		<button
			class="button button-outline settings-small"
			type="button"
			{@attach (element) => {
				editEmail = element;
			}}
			onclick={() => openEmail('')}
			disabled={cancelling}>Изменить</button
		>
	</div>
	{#if user.pendingEmail}
		<div class="pending-email">
			<p><strong>Ожидает подтверждения:</strong> {user.pendingEmail}. Проверьте почту</p>
			<div class="settings-actions">
				<button
					class="settings-link"
					type="button"
					onclick={() => openEmail(user.pendingEmail ?? '')}
					disabled={cancelling}>Отправить письмо ещё раз</button
				>
				<button
					class="settings-link"
					type="button"
					onclick={cancelChange}
					disabled={cancelling || waiting}>{cancelling ? 'Отменяем…' : 'Отменить смену'}</button
				>
			</div>
		</div>
	{/if}
	{#if cancelIssue}<ReaderIssue issue={cancelIssue} bind:waiting polite />{/if}

	<div class="settings-row">
		<div>
			<p class="settings-label">Ник</p>
			<p>@{user.nickname}</p>
			{#if session.profile === null}<p class="settings-muted">
					Ник можно изменить после создания профиля автора
				</p>{/if}
		</div>
		{#if session.profile}
			<a class="settings-link" href={resolve('/studio/profile')}>Изменить в профиле автора</a>
		{:else if session.profile === null}
			<a class="settings-link" href={resolve('/studio')}>Стать автором</a>
		{/if}
	</div>
</section>

{#if dialogEmail !== undefined}
	<SettingsEmailDialog
		{user}
		initialEmail={dialogEmail}
		bind:issue={emailIssue}
		onClose={() => (dialogEmail = undefined)}
		onSent={sent}
	/>
{/if}

<style>
	.account-identity {
		display: flex;
		align-items: center;
		gap: 14px;
		margin-bottom: 18px;
		font-size: 18px;
	}
	.pending-email {
		margin-bottom: 10px;
		padding: 12px 16px 4px;
		border-radius: 10px;
		background: var(--blue-soft);
		color: var(--ink);
	}
	.pending-email .settings-actions {
		gap: 0 16px;
	}
</style>

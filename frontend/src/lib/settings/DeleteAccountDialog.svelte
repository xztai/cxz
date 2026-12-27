<script lang="ts">
	import { ApiError, api, errorMessage, type User } from '#lib/api/client.js';
	import PasswordField from '#lib/components/PasswordField.svelte';
	import ReaderDialog from '#lib/reader/ReaderDialog.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { handleUnauthorized, requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { onDestroy } from 'svelte';
	import { deletionWarnings } from './details.js';
	import { currentPasswordError } from '#lib/validation.js';

	let {
		user,
		isAuthor,
		onClose,
		onDeleted
	}: {
		user: User;
		isAuthor: boolean | undefined;
		onClose: () => void;
		onDeleted: () => void;
	} = $props();
	const session = getSession();
	const nicknameId = $props.id();
	const warnings = $derived(deletionWarnings(isAuthor !== false));
	let password = $state('');
	let nickname = $state('');
	let passwordMessage = $state('');
	let nicknameMessage = $state('');
	let issue = $state<RequestIssue>();
	let waiting = $state(false);
	let busy = $state(false);
	let confirmed = $derived(nickname.toLowerCase() === user.nickname.toLowerCase());

	function clearFields() {
		password = '';
		nickname = '';
	}
	onDestroy(clearFields);

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (busy || waiting || !confirmed || !password || session.user?.id !== user.id) return;
		issue = undefined;
		passwordMessage = currentPasswordError(password);
		nicknameMessage = '';
		if (passwordMessage) return;
		const owner = user.id;
		busy = true;
		try {
			await api.deleteAccount({ password, nickname });
			clearFields();
			if (session.user?.id === owner) onDeleted();
		} catch (error) {
			if (handleUnauthorized(error, session, owner)) return;
			if (error instanceof ApiError && error.code === 'current_password_invalid')
				passwordMessage = errorMessage(error);
			else if (error instanceof ApiError && error.code === 'confirmation_mismatch')
				nicknameMessage = errorMessage(error);
			else issue = requestIssue(error);
		} finally {
			busy = false;
		}
	}
</script>

<ReaderDialog title="Удалить аккаунт?" {busy} {onClose}>
	{#snippet children(close)}
		{#if warnings.author}
			<div class="author-warning">
				<h3>
					{isAuthor ? 'Последствия для вашего профиля автора' : 'Если у вас есть профиль автора'}
				</h3>
				<p>{warnings.author}</p>
			</div>
		{/if}
		<ul class="consequences">
			{#each warnings.account as warning (warning)}<li>{warning}</li>{/each}
		</ul>

		<form method="POST" novalidate aria-busy={busy} onsubmit={submit}>
			<PasswordField
				label="Пароль"
				bind:value={password}
				error={passwordMessage}
				autocomplete="current-password"
				hint={false}
				disabled={busy}
			/>
			<div class="field">
				<label for={nicknameId}>Введите ваш ник для подтверждения</label>
				<input
					id={nicknameId}
					name="nickname"
					type="text"
					bind:value={nickname}
					disabled={busy}
					autocomplete="off"
					autocapitalize="none"
					spellcheck="false"
					aria-invalid={!!nicknameMessage}
					aria-describedby={`${nicknameId}-hint`}
				/>
				<div aria-live="polite" id={`${nicknameId}-hint`}>
					{#if nicknameMessage}
						<p class="field-error">{nicknameMessage}</p>
					{:else}
						<p class="field-hint">Ваш ник — {user.nickname}</p>
					{/if}
				</div>
			</div>
			{#if issue}<ReaderIssue {issue} bind:waiting polite />{/if}
			<div class="settings-actions">
				<button
					class="button button-outline"
					type="button"
					onclick={close}
					disabled={busy}
					data-dialog-initial-focus>Отмена</button
				>
				<button
					class="button settings-destructive"
					type="submit"
					disabled={busy || waiting || !confirmed || !password}
					>{busy ? 'Удаляем…' : 'Удалить навсегда'}</button
				>
			</div>
		</form>
	{/snippet}
</ReaderDialog>

<style>
	.author-warning {
		padding: 12px 16px;
		border: 1px solid #eac4ca;
		border-radius: 10px;
		background: #fff5f6;
		color: var(--error);
	}
	.author-warning h3 {
		margin-bottom: 4px;
		font-size: 16px;
		font-weight: 800;
	}
	.author-warning p {
		margin: 0;
		font-size: 15px;
		line-height: 1.55;
	}
	.consequences {
		display: grid;
		gap: 5px;
		margin: 14px 0 20px;
		padding-inline-start: 20px;
		list-style: disc;
		font-size: 14px;
		line-height: 1.55;
	}
</style>

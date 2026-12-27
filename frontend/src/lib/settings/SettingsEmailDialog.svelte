<script lang="ts">
	import { ApiError, api, errorMessage, type User } from '#lib/api/client.js';
	import PasswordField from '#lib/components/PasswordField.svelte';
	import ReaderDialog from '#lib/reader/ReaderDialog.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { handleUnauthorized, requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { onDestroy, tick, untrack } from 'svelte';
	import { emailChangeError } from './details.js';
	import { currentPasswordError } from '#lib/validation.js';

	let {
		user,
		initialEmail,
		issue = $bindable(),
		onClose,
		onSent
	}: {
		user: User;
		initialEmail: string;
		issue?: RequestIssue;
		onClose: () => void;
		onSent: (email: string) => void;
	} = $props();

	const session = getSession();
	const emailId = $props.id();
	let email = $state(untrack(() => initialEmail));
	let password = $state('');
	let emailMessage = $state('');
	let passwordMessage = $state('');
	let waiting = $state(false);
	let busy = $state(false);

	function clearFields() {
		email = '';
		password = '';
	}
	onDestroy(clearFields);

	async function submit(event: SubmitEvent, close: () => void) {
		event.preventDefault();
		if (busy || waiting || session.user?.id !== user.id) return;
		const form = event.currentTarget as HTMLFormElement;
		issue = undefined;
		emailMessage = emailChangeError(email, user.email);
		passwordMessage = currentPasswordError(password);
		if (emailMessage || passwordMessage) {
			await tick();
			form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
			return;
		}
		const newEmail = email.trim().toLowerCase();
		const owner = user.id;
		busy = true;
		try {
			await api.requestEmailChange({ newEmail, currentPassword: password });
			if (session.user?.id !== owner) return;
			clearFields();
			busy = false;
			close();
			onSent(newEmail);
		} catch (error) {
			if (handleUnauthorized(error, session, owner)) return;
			if (error instanceof ApiError && error.code === 'current_password_invalid')
				passwordMessage = errorMessage(error);
			else if (error instanceof ApiError && error.code === 'email_unchanged')
				emailMessage = errorMessage(error);
			else issue = requestIssue(error);
		} finally {
			busy = false;
		}
	}
</script>

<ReaderDialog title="Изменить email" {busy} {onClose}>
	{#snippet children(close)}
		<p class="settings-dialog-intro">
			Новый адрес начнёт действовать после подтверждения по ссылке из письма.
		</p>
		<form method="POST" novalidate aria-busy={busy} onsubmit={(event) => submit(event, close)}>
			<div class="field">
				<label for={emailId}>Новый email</label>
				<input
					id={emailId}
					name="email"
					type="email"
					autocomplete="email"
					bind:value={email}
					required
					disabled={busy}
					aria-invalid={!!emailMessage}
					aria-describedby={emailMessage ? `${emailId}-error` : undefined}
					data-dialog-initial-focus
				/>
				<div aria-live="polite">
					{#if emailMessage}<p class="field-error" id={`${emailId}-error`}>{emailMessage}</p>{/if}
				</div>
			</div>
			<PasswordField
				label="Текущий пароль"
				bind:value={password}
				error={passwordMessage}
				autocomplete="current-password"
				hint={false}
				disabled={busy}
			/>
			{#if issue}<ReaderIssue {issue} bind:waiting polite />{/if}
			<div class="settings-actions">
				<button type="button" class="button button-outline" onclick={close} disabled={busy}
					>Отмена</button
				>
				<button type="submit" class="button button-primary" disabled={busy || waiting}
					>{busy ? 'Отправляем…' : 'Отправить письмо'}</button
				>
			</div>
		</form>
	{/snippet}
</ReaderDialog>

<script lang="ts">
	import { ApiError, api, errorMessage, type User } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import PasswordField from '#lib/components/PasswordField.svelte';
	import { getNotice } from '#lib/moderation/feedback.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import {
		handleUnauthorized,
		requestIssue,
		retryDelay,
		type RequestIssue
	} from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { passwordError } from '#lib/validation.js';
	import { onDestroy, tick } from 'svelte';
	import { currentPasswordError } from './details.js';

	let { user, onChanged }: { user: User; onChanged: () => void } = $props();
	const session = getSession();
	const notify = getNotice();
	const resetId = $props.id();
	let currentPassword = $state('');
	let newPassword = $state('');
	let repeat = $state('');
	let errors = $state({ current: '', next: '', repeat: '' });
	let issue = $state<RequestIssue>();
	let busy = $state(false);
	let waiting = $state(false);
	let revision = $state(0);
	let hydrated = $state(false);
	let sending = $state(false);
	let seconds = $state(0);
	let sent = $state(false);
	let resetIssue = $state('');
	let resetOpen = $state(false);
	let timer: ReturnType<typeof setInterval>;
	let mounted = true;

	function clearPasswords() {
		currentPassword = '';
		newPassword = '';
		repeat = '';
	}

	onDestroy(() => {
		mounted = false;
		clearPasswords();
		clearInterval(timer);
	});

	async function changePassword(event: SubmitEvent) {
		event.preventDefault();
		if (!hydrated || busy || waiting || session.user?.id !== user.id) return;
		const form = event.currentTarget as HTMLFormElement;
		issue = undefined;
		errors = {
			current: currentPasswordError(currentPassword),
			next: passwordError(newPassword),
			repeat: repeat === newPassword && repeat ? '' : 'Повторите новый пароль без изменений.'
		};
		if (errors.current || errors.next || errors.repeat) {
			await tick();
			form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
			return;
		}
		const owner = user.id;
		busy = true;
		try {
			await api.changePassword({ currentPassword, newPassword });
			clearPasswords();
			if (session.user?.id !== owner) return;
			void session.refresh();
			if (!mounted) return;
			revision++;
			notify('Пароль изменён. На других устройствах вы вышли');
			onChanged();
		} catch (error) {
			if (handleUnauthorized(error, session, owner)) return;
			if (error instanceof ApiError && error.code === 'current_password_invalid')
				errors.current = errorMessage(error);
			else if (error instanceof ApiError && error.code === 'password_unchanged')
				errors.next = errorMessage(error);
			else issue = requestIssue(error);
		} finally {
			busy = false;
		}
	}

	function startCooldown(milliseconds: number) {
		if (!mounted) return;
		const until = Date.now() + milliseconds;
		seconds = Math.ceil(milliseconds / 1000);
		clearInterval(timer);
		timer = setInterval(() => {
			seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
			if (seconds === 0) clearInterval(timer);
		}, 1000);
	}

	async function sendReset() {
		if (sending || seconds > 0 || session.user?.id !== user.id) return;
		sending = true;
		resetIssue = '';
		try {
			await api.forgot(user.email);
			if (!mounted) return;
			sent = true;
			startCooldown(60_000);
		} catch (error) {
			if (!mounted) return;
			resetIssue = errorMessage(error);
			const delay = retryDelay(error);
			if (delay) startCooldown(delay);
		} finally {
			sending = false;
		}
	}
</script>

<div
	class="settings-subsection"
	{@attach () => {
		hydrated = true;
	}}
>
	<h3>Смена пароля</h3>
	<form
		class="settings-password-form"
		method="POST"
		novalidate
		aria-busy={busy}
		onsubmit={changePassword}
	>
		{#key revision}
			<PasswordField
				label="Текущий пароль"
				name="currentPassword"
				bind:value={currentPassword}
				error={errors.current}
				autocomplete="current-password"
				disabled={!hydrated || busy}
				hint={false}
			/>
			<PasswordField
				label="Новый пароль"
				name="newPassword"
				bind:value={newPassword}
				error={errors.next}
				description={`От 12 символов · до 256 байт · ${[...newPassword].length}/12`}
				disabled={!hydrated || busy}
			/>
			<PasswordField
				label="Повторите новый пароль"
				name="repeatPassword"
				bind:value={repeat}
				error={errors.repeat}
				disabled={!hydrated || busy}
				hint={false}
			/>
		{/key}
		{#if issue}<ReaderIssue {issue} bind:waiting polite />{/if}
		<button type="submit" class="button button-primary" disabled={!hydrated || busy || waiting}
			>{busy ? 'Сохраняем…' : 'Сменить пароль'}</button
		>
	</form>

	<button
		class="settings-link reset-trigger"
		type="button"
		aria-expanded={resetOpen}
		aria-controls={resetId}
		onclick={() => (resetOpen = !resetOpen)}
	>
		Не помните текущий пароль? <Icon name="chevron" size={15} />
	</button>
	<div id={resetId} hidden={!resetOpen}>
		<button
			class="button button-outline settings-small"
			type="button"
			onclick={sendReset}
			disabled={sending || seconds > 0}
		>
			{sending
				? 'Отправляем…'
				: seconds > 0
					? `Повторить через ${seconds} с`
					: 'Отправить письмо для сброса'}
		</button>
		<div aria-live="polite">
			{#if resetIssue}
				<p class="feedback error-feedback">{resetIssue}</p>
			{:else if sent}
				<p class="settings-muted reset-feedback">
					Если адрес подходит для этого действия, мы отправили письмо. Проверьте почту и папку
					«Спам».
				</p>
			{/if}
		</div>
	</div>
</div>

<style>
	.settings-password-form {
		max-width: 400px;
		margin-top: 14px;
	}
	.reset-trigger {
		gap: 6px;
		margin-top: 4px;
	}
	.reset-trigger[aria-expanded='true'] :global(svg) {
		transform: rotate(180deg);
	}
	.reset-feedback {
		margin-top: 8px;
	}
</style>

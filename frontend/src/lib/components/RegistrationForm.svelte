<script lang="ts">
	import { DEMO_MODE } from '#lib/demo.js';
	import { onMount, tick } from 'svelte';
	import { authHref } from '#lib/auth/navigation.js';
	import { goto } from '$app/navigation';
	import { getSession } from '#lib/session.svelte.js';
	import { api, ApiError, errorMessage } from '#lib/api/client.js';
	import { emailError, nicknameError, passwordError } from '#lib/validation.js';
	import PasswordField from './PasswordField.svelte';
	let { next }: { next?: string } = $props();
	const session = getSession();
	let email = $state('');
	let nickname = $state('');
	let password = $state('');
	let errors = $state({ email: '', nickname: '', password: '' });
	let busy = $state(false);
	let hydrated = $state(false);
	onMount(() => {
		hydrated = true;
	});
	let message = $state('');
	async function submit(event: SubmitEvent) {
		event.preventDefault();
		const form = event.currentTarget as HTMLFormElement;
		if (busy) return;
		errors = {
			email: emailError(email),
			nickname: nicknameError(nickname),
			password: passwordError(password)
		};
		message = '';
		if (Object.values(errors).some(Boolean)) {
			message = 'Проверьте выделенные поля.';
			await tick();
			form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
			return;
		}
		busy = true;
		try {
			await api.register({ email: email.trim(), nickname, password, next });
			password = '';
			session.setVerification(email, true, 60, next);
			await goto(authHref('/auth/check-email', next));
		} catch (error) {
			message = errorMessage(error);
			if (error instanceof ApiError && error.code === 'email_exists') errors.email = message;
			if (error instanceof ApiError && error.code === 'nickname_exists') errors.nickname = message;
		} finally {
			busy = false;
		}
	}
</script>

<div id="registration">
	<noscript><p class="feedback">Для регистрации включите JavaScript в браузере.</p></noscript>
	<form method="POST" onsubmit={submit} novalidate aria-label="Создать аккаунт" aria-busy={busy}>
		<div class="field">
			<label for="email">Email</label>
			<input
				id="email"
				name="email"
				type="email"
				bind:value={email}
				autocomplete="email"
				placeholder={DEMO_MODE ? 'reader@example.test' : 'you@example.com'}
				required
				maxlength="254"
				disabled={busy || !hydrated}
				aria-invalid={!!errors.email}
				aria-describedby={errors.email ? 'email-error' : undefined}
			/>
			{#if errors.email}<p class="field-error" id="email-error">{errors.email}</p>{/if}
		</div>
		<div class="field">
			<label for="nickname">Никнейм</label>
			<input
				id="nickname"
				name="nickname"
				bind:value={nickname}
				autocomplete="username"
				autocapitalize="none"
				spellcheck="false"
				placeholder="your_name"
				required
				minlength="3"
				maxlength="30"
				disabled={busy || !hydrated}
				aria-invalid={!!errors.nickname}
				aria-describedby={errors.nickname ? 'nickname-error' : 'nickname-hint'}
			/>
			{#if errors.nickname}<p class="field-error" id="nickname-error">{errors.nickname}</p>
			{:else}<p class="field-hint" id="nickname-hint">
					3–30 символов: латиница, цифры, _ и -.
				</p>{/if}
		</div>
		<PasswordField bind:value={password} error={errors.password} disabled={busy || !hydrated} />
		<p class="feedback error-feedback" role="alert">{message}</p>
		<button class="button button-primary register-button" type="submit" disabled={busy || !hydrated}
			>{busy ? 'Создаём аккаунт…' : 'Создать аккаунт'}</button
		>
	</form>
</div>

<style>
	.register-button {
		width: 100%;
		margin-top: 8px;
	}
</style>

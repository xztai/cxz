<script lang="ts">
	import { DEMO_MODE } from '#lib/demo.js';
	import { onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { api, ApiError, errorMessage } from '#lib/api/client.js';
	import { authHref, continueAfterAuth } from '#lib/auth/navigation.js';
	import { readActionToken } from '#lib/auth/action-token.js';
	import { getNotice } from '#lib/moderation/feedback.js';
	import { blockedVerification } from '#lib/moderation/labels.js';
	import { currentPasswordError, emailError, passwordError } from '#lib/validation.js';
	import PasswordField from './PasswordField.svelte';
	import Icon from './Icon.svelte';
	import { getSession } from '#lib/session.svelte.js';
	const session = getSession();
	const notify = getNotice();
	let { mode, next }: { mode: 'login' | 'verify' | 'forgot' | 'reset'; next?: string } = $props();
	let email = $state('');
	let password = $state('');
	let token = $state('');
	let busy = $state(false);
	let hydrated = $state(false);
	let ready = $state(false);
	let message = $state('');
	let success = $state(false);
	let errors = $state({ email: '', password: '' });
	const titles = {
		login: 'С возвращением',
		verify: 'Подтвердите email',
		forgot: 'Восстановить пароль',
		reset: 'Новый пароль'
	};
	let title = $derived(success ? 'Проверьте почту' : titles[mode]);
	onMount(() => {
		hydrated = true;
		if (mode !== 'verify' && mode !== 'reset') return;
		token = readActionToken();
		if (!token) {
			message = 'В ссылке нет корректного кода. Запросите новое письмо.';
			return;
		}
		if (mode === 'reset') {
			ready = true;
			return;
		}
		void preview();
	});
	async function preview() {
		busy = true;
		message = '';
		try {
			email = (await api.preview(token)).email;
			ready = true;
		} catch (error) {
			message =
				mode === 'verify' && error instanceof ApiError && error.code === 'account_blocked'
					? blockedVerification
					: errorMessage(error);
		} finally {
			busy = false;
		}
	}
	async function submit(event: SubmitEvent) {
		event.preventDefault();
		const form = event.currentTarget as HTMLFormElement;
		if (busy) return;
		message = '';
		errors = {
			email: mode === 'verify' || mode === 'reset' ? '' : emailError(email),
			password:
				mode === 'reset'
					? passwordError(password)
					: mode === 'login'
						? currentPasswordError(password)
						: ''
		};
		if (Object.values(errors).some(Boolean)) {
			message = 'Проверьте выделенные поля.';
			await tick();
			form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
			return;
		}
		busy = true;
		try {
			if (mode === 'login' || mode === 'verify') {
				const { user } =
					mode === 'login'
						? await api.login({ email: email.trim(), password })
						: await api.verify(token);
				let destination = next;
				if (mode === 'verify' && !destination) {
					session.restoreVerification();
					if (session.verification?.email === user.email) destination = session.verification.next;
				}
				password = '';
				token = '';
				session.setUser(user);
				void session.refresh();
				// GuestPage redirects after login when the session becomes active.
				if (mode === 'verify') await continueAfterAuth(destination);
				return;
			} else if (mode === 'forgot') await api.forgot(email.trim());
			else {
				await api.reset(token, password);
				password = '';
				token = '';
				ready = false;
				session.clearAccount();
				await session.refresh();
				await goto(resolve('/login'), { replace: true, refreshAll: true });
				notify('Пароль изменён. Войдите заново');
				return;
			}
			success = true;
			notify('Запрос принят. Если адрес подходит для этого действия, мы отправили письмо.');
			password = '';
			token = '';
		} catch (error) {
			if (mode === 'reset' && error instanceof ApiError) {
				if (error.code === 'password_unchanged') {
					errors.password = errorMessage(error);
					return;
				}
				if (error.status === 400) {
					password = '';
					token = '';
					ready = false;
					message = 'Ссылка устарела или уже использована.';
					return;
				}
			}
			if (mode === 'login' && error instanceof ApiError && error.code === 'email_unverified') {
				password = '';
				session.setVerification(email, false, 60, next);
				await goto(authHref('/auth/check-email', next));
				return;
			}
			message =
				mode === 'verify' && error instanceof ApiError && error.code === 'account_blocked'
					? blockedVerification
					: errorMessage(error);
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	{#if mode !== 'login'}
		<title>{title} — etheyl</title>
		<meta name="robots" content="noindex" />
		<meta name="referrer" content="no-referrer" />
	{/if}
</svelte:head>
<div class="auth-panel">
	<noscript><p class="feedback">Для работы с аккаунтом включите JavaScript в браузере.</p></noscript
	>
	{#if success}<span class="auth-symbol"><Icon name="mail" size={30} /></span>{/if}
	<h1>{title}</h1>
	{#if success}
		<p class="auth-intro">
			{#if DEMO_MODE}Для смены пароля откройте ссылку из письма в учебном ящике Mailpit.{:else}Откройте
				ссылку из письма, чтобы сменить пароль. Если письма нет, проверьте папку «Спам».{/if}
		</p>
		<a class="button button-primary" href={authHref('/login', next)}>Перейти ко входу</a>
	{:else}
		{#if mode === 'login'}<p class="auth-intro">
				{DEMO_MODE
					? 'Для входа нужен учебный аккаунт с адресом @example.test.'
					: 'Войдите, чтобы продолжить.'}
			</p>
		{:else if mode === 'verify'}<p class="auth-intro">
				{busy && !ready
					? 'Проверяем ссылку…'
					: ready
						? `Подтвердите, что ${email} — ваш адрес.`
						: 'Для подтверждения откройте ссылку из письма.'}
			</p>
		{:else if mode === 'reset'}<p class="auth-intro">
				Придумайте новый пароль для своего аккаунта.
			</p>
		{:else}<p class="auth-intro">
				{#if DEMO_MODE}Укажите учебный адрес @example.test. Ссылка для смены пароля придёт в ящик
					владельца стенда.{:else}Укажите email аккаунта. Мы отправим ссылку для смены пароля.{/if}
			</p>{/if}
		<form method="POST" onsubmit={submit} novalidate aria-busy={busy}>
			{#if mode === 'login' || mode === 'forgot'}<div class="field">
					<label for="auth-email">Email</label><input
						id="auth-email"
						type="email"
						name="email"
						bind:value={email}
						autocomplete="email"
						required
						maxlength="254"
						disabled={busy || !hydrated}
						aria-invalid={!!errors.email}
						aria-describedby={errors.email ? 'auth-email-error' : undefined}
					/>{#if errors.email}<p class="field-error" id="auth-email-error">{errors.email}</p>{/if}
				</div>{/if}
			{#if mode === 'login' || (mode === 'reset' && ready)}<PasswordField
					bind:value={password}
					error={errors.password}
					autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
					hint={mode !== 'login'}
					disabled={busy || !hydrated}
				/>{/if}
			<p class="feedback error-feedback" role="alert">{message}</p>
			{#if (mode !== 'verify' && mode !== 'reset') || ready}<button
					class="button button-primary"
					type="submit"
					disabled={busy || !hydrated}
					>{busy
						? 'Подождите…'
						: mode === 'login'
							? 'Войти'
							: mode === 'verify'
								? 'Подтвердить email и войти'
								: mode === 'reset'
									? 'Сохранить пароль'
									: 'Отправить письмо'}</button
				>{/if}
		</form>
		<div class="auth-links">
			{#if mode === 'login'}<a href={resolve('/auth/forgot')}>Забыли пароль?</a>
				<p>Ещё нет аккаунта? <a href={authHref('/register', next)}>Зарегистрироваться</a></p>
			{:else if mode === 'verify'}{#if token && !ready && !busy}<button
						type="button"
						class="retry-link"
						onclick={preview}>Проверить ссылку ещё раз</button
					>{/if}<a href={authHref('/auth/check-email', next)}>Запросить новое письмо</a>
			{:else if mode === 'reset'}<a href={resolve('/auth/forgot')}
					>Запросить ссылку для смены пароля</a
				>
			{:else}<a href={resolve('/login')}>Вернуться ко входу</a>{/if}
		</div>
	{/if}
</div>

<style>
	form .button {
		width: 100%;
		margin-top: 8px;
	}
	.auth-symbol {
		display: inline-flex;
		color: var(--blue);
		margin-bottom: 24px;
	}
	.retry-link {
		color: var(--blue-hover);
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		text-decoration: underline;
		text-underline-offset: 4px;
		cursor: pointer;
	}
</style>

<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ApiError, api } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { getToasts } from '#lib/toast/store.svelte.js';
	import { onMount } from 'svelte';
	import { readActionToken } from './action-token.js';

	const session = getSession();
	const toasts = getToasts();
	const invalidLink = 'Ссылка устарела или уже использована';
	let token = $state('');
	let busy = $state(false);
	let success = $state(false);
	let message = $state('');
	let issue = $state<RequestIssue>();
	let waiting = $state(false);

	onMount(() => {
		token = readActionToken();
		if (!token) message = invalidLink;
	});

	async function confirm() {
		if (!token || busy || waiting) return;
		busy = true;
		message = '';
		issue = undefined;
		try {
			await api.confirmEmailChange(token);
		} catch (error) {
			if (error instanceof ApiError && error.status === 400) {
				token = '';
				message = invalidLink;
			} else if (
				error instanceof ApiError &&
				error.status === 409 &&
				error.code === 'email_taken'
			) {
				message = 'Этот адрес уже используется';
			} else issue = requestIssue(error);
			busy = false;
			return;
		}
		token = '';
		session.clearAccount();
		await Promise.allSettled([session.refresh(), refreshAll()]);
		success = true;
		toasts.show('success', 'Email изменён. Войдите с новым адресом');
		busy = false;
	}
</script>

<svelte:head>
	<title>Подтвердить новый адрес — etheyl</title>
	<meta name="robots" content="noindex" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

<main id="main" class="shell simple-page">
	<div class="confirm-panel">
		<Icon name={success ? 'check' : 'mail'} size={30} />
		<h1>Подтвердить новый адрес</h1>
		<div aria-live="polite" aria-busy={busy}>
			{#if success}
				<p class="intro">Используйте новый адрес для входа в аккаунт.</p>
				<a class="button button-primary" href={resolve('/login')}>Войти</a>
			{:else if message}
				<p class="feedback error-feedback">{message}</p>
				{#if !token}<p class="intro">
						Запросите смену email заново в <a class="back-to-settings" href={resolve('/settings')}
							>настройках</a
						>.
					</p>{/if}
			{:else}
				<p class="intro">После подтверждения войдите в аккаунт с новым email.</p>
			{/if}
		</div>
		{#if issue}<ReaderIssue {issue} bind:waiting polite />{/if}
		{#if !success && (!message || token || busy)}
			<button
				type="button"
				class="button button-primary"
				disabled={!token || busy || waiting}
				onclick={confirm}
			>
				{busy ? 'Подтверждаем…' : 'Подтвердить'}
			</button>
		{/if}
		<noscript><p class="feedback">Для подтверждения включите JavaScript в браузере.</p></noscript>
	</div>
</main>

<style>
	.confirm-panel {
		width: min(420px, 100%);
		margin-inline: auto;
		padding-block: 12px;
	}
	.confirm-panel :global(svg) {
		margin-bottom: 18px;
		color: var(--blue);
	}
	h1 {
		font-size: clamp(30px, 5vw, 36px);
		margin-bottom: 16px;
	}
	.intro {
		margin-bottom: 16px;
		color: var(--muted);
		font-size: 14px;
		line-height: 1.8;
	}
	.back-to-settings {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--blue-hover);
		font-weight: 750;
		text-decoration: underline;
	}
	.button {
		width: 100%;
	}
</style>

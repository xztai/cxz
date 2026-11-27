<script lang="ts">
	import './settings.css';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { ResolvedPathname } from '$app/types';
	import { page } from '$app/state';
	import { authHref, currentPath, goHome } from '#lib/auth/navigation.js';
	import Icon from '#lib/components/Icon.svelte';
	import { getNotice } from '#lib/moderation/feedback.js';
	import NotificationPreferences from '#lib/notifications/NotificationPreferences.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import { requestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import AccountSettings from '#lib/settings/AccountSettings.svelte';
	import DeleteAccountDialog from '#lib/settings/DeleteAccountDialog.svelte';
	import { settingsAccess } from '#lib/settings/details.js';
	import PasswordSettings from '#lib/settings/PasswordSettings.svelte';
	import SessionSettings from '#lib/settings/SessionSettings.svelte';
	import { onMount } from 'svelte';

	const session = getSession();
	const notify = getNotice();
	let sessions = $state<SessionSettings>();
	let deleteFor = $state<string>();
	let leaving = $state(false);
	onMount(() => {
		// Login responses omit private account details such as pendingEmail.
		if (session.user) void session.refresh();
	});

	function redirectGuest() {
		void goto(authHref('/login', currentPath(page.url)), { replace: true });
	}

	async function deleted() {
		leaving = true;
		deleteFor = undefined;
		session.clearAccount();
		await goHome();
		notify('Аккаунт удалён');
	}
</script>

<svelte:head>
	<title>Настройки — etheyl</title>
	<meta name="robots" content="noindex" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>

{#snippet destination(href: ResolvedPathname, label: string, description?: string)}
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- Each caller resolves its route. -->
	<a class="settings-destination" {href}>
		<span>
			<strong>{label}</strong>
			{#if description}<span class="settings-muted">{description}</span>{/if}
		</span>
		<Icon name="arrow" size={19} />
	</a>
{/snippet}

<div class="settings-workspace">
	<main id="main" class="shell settings-page">
		<h1>Настройки</h1>
		{#if session.refreshIssue && !leaving}
			<ReaderIssue
				issue={requestIssue(session.refreshIssue)}
				retry={() => void session.refresh()}
			/>
		{/if}
		{#if session.user && !leaving}
			{@const user = session.user}
			{@const access = settingsAccess(user, session.profile)}
			{#key user.id}
				<AccountSettings {user} />

				<section class="settings-card" aria-labelledby="security-title">
					<h2 id="security-title">Безопасность</h2>
					<PasswordSettings {user} onChanged={() => void sessions?.reload()} />
					<SessionSettings owner={user.id} bind:this={sessions} />
				</section>

				<section class="settings-card" aria-labelledby="author-title">
					<h2 id="author-title">Автор</h2>
					{#if access.author === 'loading'}
						{#if session.profileIssue}
							<ReaderIssue
								issue={requestIssue(undefined, 'Не удалось загрузить профиль автора.')}
								retry={() => void session.retryProfile()}
							/>
						{:else}
							<ReaderSkeleton label="Загружаем профиль автора…" rows={1} />
						{/if}
					{:else if access.author === 'profile'}
						{@render destination(
							resolve('/authors/[nickname]', { nickname: user.nickname }),
							'Открыть мой профиль'
						)}
						{@render destination(resolve('/studio/profile'), 'Редактировать профиль')}
						{@render destination(resolve('/studio'), 'Студия')}
					{:else}
						<p class="settings-muted">Вы пока не автор</p>
						<a class="button button-outline settings-small author-action" href={resolve('/studio')}
							>Стать автором</a
						>
					{/if}
				</section>

				<section class="settings-card" aria-labelledby="billing-title">
					<h2 id="billing-title">Подписки и платежи</h2>
					{@render destination(
						resolve('/(reader)/subscriptions'),
						'Мои подписки',
						'Уровни доступа и автопродление подписок'
					)}
					{@render destination(
						resolve('/(reader)/payments'),
						'Платежи',
						'История платежей и их статусы'
					)}
				</section>

				<NotificationPreferences owner={user.id} />

				{#if access.admin}
					<section class="settings-card" aria-labelledby="admin-title">
						<h2 id="admin-title">Администратор</h2>
						{@render destination(resolve('/admin'), 'Панель администратора')}
					</section>
				{/if}

				<section class="settings-card danger-zone" aria-labelledby="danger-title">
					<h2 id="danger-title">Опасная зона</h2>
					{#if access.canDelete}
						<p class="settings-muted">Удаление аккаунта необратимо.</p>
						<button
							class="button settings-destructive-outline"
							type="button"
							onclick={() => (deleteFor = user.id)}>Удалить аккаунт</button
						>
						{#if deleteFor === user.id}
							<DeleteAccountDialog
								{user}
								isAuthor={access.author === 'loading' ? undefined : access.author === 'profile'}
								onClose={() => (deleteFor = undefined)}
								onDeleted={deleted}
							/>
						{/if}
					{:else}
						<p>Администратор не может удалить аккаунт самостоятельно</p>
					{/if}
				</section>
			{/key}
		{:else if !leaving && !session.refreshIssue}
			<div {@attach session.verified && !session.loggingOut ? redirectGuest : undefined}>
				<ReaderSkeleton label="Проверяем вход…" rows={2} />
			</div>
		{/if}
	</main>
</div>

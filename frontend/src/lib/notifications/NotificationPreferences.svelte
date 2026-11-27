<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError, errorMessage, type NotificationPreference } from '#lib/api/client.js';
	import { getNotice } from '#lib/moderation/feedback.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import {
		handleUnauthorized,
		requestIssue,
		retryDelay,
		type RequestIssue
	} from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { categories } from './presentation.js';

	let { owner }: { owner: string } = $props();
	const session = getSession();
	const notify = getNotice();
	const controller = new AbortController();
	let categoriesList = $state.raw<NotificationPreference[]>([]);
	let loading = $state(true);
	let saving = $state(false);
	let waiting = $state(false);
	let issue = $state.raw<RequestIssue>();
	let announcement = $state('');
	let retryTimer: ReturnType<typeof setTimeout> | undefined;

	async function load() {
		if (issue && issue.retryAt > Date.now()) return;
		loading = true;
		issue = undefined;
		try {
			const result = await api.notificationPreferences(controller.signal);
			if (!controller.signal.aborted && session.user?.id === owner)
				categoriesList = result.categories;
		} catch (error) {
			if (!controller.signal.aborted && !handleUnauthorized(error, session, owner))
				issue = requestIssue(error);
		} finally {
			if (!controller.signal.aborted) loading = false;
		}
	}

	async function toggle(preference: NotificationPreference) {
		if (preference.locked || saving || waiting) return;
		const { category, enabled } = preference;
		const previous = categoriesList;
		saving = true;
		announcement = '';
		categoriesList = previous.map((item) =>
			item.category === category ? { ...item, enabled: !enabled } : item
		);
		try {
			const result = await api.updateNotificationPreferences(
				{ categories: [{ category, enabled: !enabled }] },
				controller.signal
			);
			if (controller.signal.aborted || session.user?.id !== owner) return;
			categoriesList = result.categories;
			announcement = 'Настройки уведомлений сохранены';
		} catch (error) {
			if (controller.signal.aborted || handleUnauthorized(error, session, owner)) return;
			categoriesList = previous;
			const delay = retryDelay(error);
			if (delay) {
				waiting = true;
				retryTimer = setTimeout(() => (waiting = false), delay);
			}
			notify(
				error instanceof ApiError && error.code === 'category_locked'
					? 'Эту категорию нельзя отключить.'
					: errorMessage(error)
			);
		} finally {
			if (!controller.signal.aborted) saving = false;
		}
	}

	onMount(() => {
		void load();
		return () => {
			controller.abort();
			clearTimeout(retryTimer);
		};
	});
</script>

<section
	id="notifications"
	class="settings-card"
	aria-labelledby="notification-settings-title"
	{@attach (node) => {
		if (location.hash === '#notifications') node.scrollIntoView();
	}}
>
	<h2 id="notification-settings-title">Уведомления</h2>
	<p class="settings-muted hint">
		Отключённые категории не создают новых уведомлений. Уже полученные остаются.
	</p>
	{#if loading}
		<ReaderSkeleton rows={3} label="Загружаем настройки уведомлений…" />
	{:else if issue}
		<ReaderIssue {issue} retry={() => void load()} />
	{:else}
		<ul role="list">
			{#each categoriesList as preference (preference.category)}
				{@const { label, description } = categories[preference.category]}
				<li class="settings-row">
					<div>
						<strong>{label}</strong>
						<p class="settings-muted" id={`notification-preference-${preference.category}`}>
							{description}
						</p>
					</div>
					<button
						type="button"
						class="switch"
						role="switch"
						aria-checked={preference.enabled}
						aria-label={label}
						aria-describedby={`notification-preference-${preference.category}${preference.locked ? ' notification-preferences-locked' : ''}`}
						aria-disabled={preference.locked || saving || waiting}
						disabled={preference.locked}
						onclick={() => void toggle(preference)}><span aria-hidden="true"></span></button
					>
				</li>
			{/each}
		</ul>
		<p class="settings-muted locked" id="notification-preferences-locked">
			Обязательное уведомление: безопасность, модерация и платежи нельзя отключить.
		</p>
	{/if}
	<p class="sr-only" aria-live="polite">{announcement}</p>
</section>

<style>
	section {
		scroll-margin-block-start: calc(var(--header-height) + 14px);
	}
	.hint {
		margin: 0 0 12px;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li p {
		margin: 2px 0 0;
	}
	.locked {
		margin: 0;
		padding-top: 12px;
		border-top: 1px solid var(--line);
		font-size: 0.8125rem;
	}
	.switch {
		display: grid;
		flex: none;
		place-items: center;
		inline-size: 52px;
		min-block-size: 44px;
		padding: 0;
		border: 0;
		border-radius: 8px;
		background: transparent;
		cursor: pointer;
	}
	.switch:hover:not([aria-disabled='true']) {
		background: var(--blue-soft);
	}
	.switch[aria-disabled='true'] {
		cursor: default;
	}
	.switch span {
		display: flex;
		align-items: center;
		width: 40px;
		height: 24px;
		padding: 3px;
		border: 1px solid var(--muted);
		border-radius: 12px;
		background: var(--white);
	}
	.switch span::after {
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--muted);
		content: '';
	}
	.switch[aria-checked='true'] span {
		justify-content: flex-end;
		border-color: var(--blue);
		background: var(--blue);
	}
	.switch[aria-checked='true'] span::after {
		background: var(--white);
	}
	.switch:disabled span {
		border-color: var(--muted);
		background: var(--muted);
	}
</style>

<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { currentPath } from '#lib/auth/navigation.js';
	import { ApiError, type ReportTarget } from '#lib/api/client.js';
	import { getSession } from '#lib/session.svelte.js';
	import { handleUnauthorized, readerLogin } from '#lib/reader/requests.js';
	import { getNotice } from './feedback.js';
	import { reportTitles, unavailableMaterial } from './labels.js';
	import ReportDialog from './ReportDialog.svelte';

	let {
		target,
		own = false,
		menu = false,
		preview = false,
		onMissing
	}: {
		target: ReportTarget;
		own?: boolean;
		menu?: boolean;
		preview?: boolean;
		onMissing: () => void;
	} = $props();
	const session = getSession();
	const notice = getNotice();
	let login = $derived(readerLogin(currentPath(page.url)));
	let ownerId = $state<string>();

	function handleError(error: unknown) {
		if (handleUnauthorized(error, session, ownerId)) {
			void goto(login, { replaceState: true });
			return true;
		}
		if (error instanceof ApiError && error.status === 404) {
			notice(unavailableMaterial);
			onMissing();
			return true;
		}
		return false;
	}
</script>

{#snippet action()}
	{#if preview || session.user}
		<button
			type="button"
			class="report-trigger"
			aria-disabled={preview || undefined}
			onclick={preview
				? undefined
				: () => {
						ownerId = session.user?.id;
					}}>Пожаловаться</button
		>
	{:else}
		<a class="report-trigger" href={login}>Войти, чтобы пожаловаться</a>
	{/if}
{/snippet}

{#if preview || (session.ready && !own)}
	{#if menu}
		<details class="report-menu">
			<summary aria-label={`Действия: ${reportTitles[target.type].toLowerCase()}`}>⋯</summary>
			<div class="report-popover">{@render action()}</div>
		</details>
	{:else}
		{@render action()}
	{/if}
	{#if !preview && session.user && session.user.id === ownerId}
		<ReportDialog
			{target}
			onClose={() => (ownerId = undefined)}
			onSent={() => notice('Жалоба отправлена')}
			onError={handleError}
		/>
	{/if}
{/if}

<style>
	.report-menu {
		position: relative;
		flex: none;
	}
	summary {
		display: grid;
		place-items: center;
		list-style: none;
		border-radius: 8px;
		width: 40px;
		height: 40px;
		font-size: 22px;
		line-height: 1;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary:hover,
	.report-trigger:hover {
		color: var(--blue-hover);
		background: var(--blue-soft);
	}
	.report-popover {
		position: absolute;
		z-index: 2;
		inset-block-start: 100%;
		inset-inline-end: 0;
		width: max-content;
		max-width: min(230px, 74vw);
		background: var(--white);
		border: 1px solid var(--line);
		border-radius: 9px;
		padding: 4px;
	}
	.report-trigger {
		display: inline-flex;
		padding: 7px 10px;
		align-items: center;
		min-height: 36px;
		border-radius: 7px;
		color: var(--muted);
		font-size: 13px;
		font-weight: 800;
		cursor: pointer;
		text-align: start;
	}
</style>

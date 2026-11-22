<script lang="ts">
	import './admin.css';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import ModerationNotice from '#lib/moderation/ModerationNotice.svelte';
	import { adminLogin } from '#lib/moderation/admin.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import { requestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	const session = getSession();
	const links = [
		{ path: '/admin', label: 'Обзор' },
		{ path: '/admin/reports', label: 'Жалобы' },
		{ path: '/admin/audit', label: 'Аудит' }
	] as const;
	let issue = $derived(session.refreshIssue);
	let owner = $derived(session.user?.isAdmin ? session.user.id : undefined);

	function redirectUnauthorized() {
		if (!session.verified) return;
		if (!session.user) void goto(adminLogin(), { replaceState: true });
		else if (!session.user.isAdmin) void goto(resolve('/403'), { replaceState: true });
	}
</script>

<svelte:head>
	<meta name="robots" content="noindex" />
	<meta name="referrer" content="no-referrer" />
</svelte:head>
<SiteHeader />
<div class="admin-workspace" data-sveltekit-preload-data="off" {@attach redirectUnauthorized}>
	<div class="shell admin-shell">
		{#if owner}
			<aside>
				<p class="admin-mode">Режим администратора</p>
				<nav aria-label="Администрирование">
					{#each links as { path, label } (path)}
						<a
							href={resolve(path)}
							aria-current={page.route.id === path
								? 'page'
								: path === '/admin/reports' && page.route.id?.startsWith(path + '/')
									? 'location'
									: undefined}>{label}</a
						>
					{/each}
				</nav>
			</aside>
		{/if}
		<main class="admin-main" id="main" tabindex="-1" aria-label="Администрирование">
			{#if owner}
				<p class="admin-privacy">Вы видите приватные материалы. Действия записываются в аудит.</p>
				{#key owner}<ModerationNotice>{@render children()}</ModerationNotice>{/key}
			{:else if issue && !session.verified}
				<h1>Администрирование</h1>
				<ReaderIssue issue={requestIssue(issue)} retry={() => void session.refresh()} />
			{:else}
				<ReaderSkeleton label="Проверяем доступ…" rows={2} />
			{/if}
		</main>
	</div>
</div>

<style>
	.admin-workspace {
		background: var(--surface);
		min-height: calc(100svh - 88px);
	}
	.admin-shell {
		display: grid;
		grid-template-columns: 188px minmax(0, 1fr);
		gap: 24px;
		padding-block: 24px 48px;
	}
	aside {
		align-self: start;
		padding: 14px;
		border: 1px solid var(--line);
		border-radius: 14px;
		background: var(--white);
	}
	.admin-mode {
		margin: 0 0 8px;
		padding-inline: 7px;
		font-size: 13px;
		font-weight: 800;
	}
	nav {
		display: grid;
		gap: 4px;
	}
	nav a {
		display: block;
		padding: 8px;
		border-radius: 7px;
		font-size: 14px;
		font-weight: 700;
	}
	nav a:hover,
	[aria-current] {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.admin-main:only-child {
		grid-column: 1 / -1;
	}
	.admin-privacy {
		margin: 0 0 22px;
		padding: 10px 14px;
		border: 1px solid #ead6ad;
		border-radius: 10px;
		background: #fff4df;
		color: #6d4811;
		font-size: 13px;
		font-weight: 700;
	}
	@media (max-width: 780px) {
		.admin-shell {
			grid-template-columns: minmax(0, 1fr);
			gap: 12px;
			padding-top: 12px;
		}
		nav {
			display: flex;
			flex-wrap: wrap;
		}
	}
</style>

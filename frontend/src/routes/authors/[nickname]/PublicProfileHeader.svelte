<script lang="ts">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import type { Profile } from '#lib/api/client.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import { formatMoney } from '#lib/reader/format.js';

	let {
		profile,
		isOwner,
		minimumPrice,
		preview = false,
		report
	}: {
		profile: Profile;
		isOwner: boolean;
		minimumPrice?: number;
		preview?: boolean;
		report?: Snippet;
	} = $props();

	const palettes = [
		['#dce8fb', '#a9bdea'],
		['#e9e0fa', '#b8c6f1'],
		['#dbf0ec', '#a5c9e5'],
		['#fae5df', '#c4b7e6'],
		['#e8edf6', '#98b7d8']
	];
	let palette = $derived(
		palettes[
			Array.from(profile.nickname.toLowerCase()).reduce(
				(hash, character) => (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0,
				0
			) % palettes.length
		]
	);
	let failedCover = $state<string>();
</script>

<div class="cover" style:--cover-start={palette[0]} style:--cover-end={palette[1]}>
	{#if profile.cover && profile.cover.url !== failedCover}
		{@const cover = profile.cover}
		<img
			src={cover.url}
			width={cover.width}
			height={cover.height}
			alt="Обложка страницы автора"
			fetchpriority="high"
			onerror={() => (failedCover = cover.url)}
		/>
	{/if}
</div>

<div class="identity-row">
	<div class="avatar-wrap" style:--avatar-background={palette[0]}>
		<Avatar image={profile.avatar} name={profile.displayName} size={112} />
	</div>
	<div class="identity">
		<h1 id="author-profile-heading" tabindex="-1">{profile.displayName}</h1>
		{#if profile.nickname}<p>@{profile.nickname}</p>{/if}
	</div>
	<div class="actions">
		{#if isOwner}
			<a class="button button-primary" href={resolve('/studio/profile')}>Редактировать профиль</a>
		{:else}
			{#if minimumPrice !== undefined}
				<a
					class="button button-primary"
					href={preview ? undefined : '#author-tiers-heading'}
					role={preview ? 'link' : undefined}
					tabindex={preview ? 0 : undefined}
					aria-disabled={preview || undefined}>Подписаться</a
				>
				<span class="from-price">от {formatMoney(minimumPrice)} / мес</span>
			{/if}
			{#if report}
				<div class="report">
					{@render report()}
				</div>
			{/if}
		{/if}
	</div>
</div>

<style>
	.cover {
		aspect-ratio: 4 / 1;
		border-radius: 16px;
		overflow: hidden;
		background: linear-gradient(110deg, var(--cover-start), var(--cover-end));
	}

	.cover img {
		inline-size: 100%;
		block-size: 100%;
		object-fit: cover;
	}

	.identity-row {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: start;
		gap: 8px 20px;
	}

	.avatar-wrap {
		--avatar-border: 4px;
		position: relative;
		margin: -32px 0 0 12px;
	}

	.identity {
		padding-top: 14px;
		overflow-wrap: anywhere;
	}

	.identity h1 {
		margin: 0;
		text-wrap: wrap;
	}

	.identity p {
		margin: 4px 0 0;
		color: var(--muted);
		font-size: 1rem;
		font-weight: 700;
	}

	.actions {
		position: relative;
		z-index: 2;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		padding-top: 16px;
	}

	.actions .button {
		min-height: 44px;
		padding: 9px 16px;
	}

	.from-price {
		color: var(--muted);
		font-size: 0.875rem;
		font-weight: 700;
	}

	.report {
		min-inline-size: 44px;
		min-block-size: 44px;
	}

	.report :global(.report-menu > summary) {
		inline-size: 44px;
		block-size: 44px;
		border: 1px solid var(--line);
	}

	.report :global(.report-trigger) {
		min-block-size: 44px;
	}

	@media (max-width: 800px) {
		.identity-row {
			grid-template-columns: auto minmax(0, 1fr);
			gap: 8px 14px;
		}

		.avatar-wrap {
			--avatar-size: 96px;
			margin: -24px 0 0 6px;
		}

		.identity {
			padding-top: 8px;
		}

		.actions {
			grid-column: 1 / -1;
			flex-wrap: nowrap;
			gap: 8px;
			padding-top: 0;
		}

		.from-price {
			min-width: 0;
			overflow-wrap: anywhere;
		}

		.report:only-child {
			margin-inline-start: auto;
		}
	}
</style>

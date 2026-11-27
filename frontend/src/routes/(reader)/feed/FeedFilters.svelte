<script lang="ts">
	import type { FeedAuthor } from '#lib/api/client.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import Icon from '#lib/components/Icon.svelte';

	let {
		authors,
		author,
		accessibleOnly,
		onAuthor,
		onAccess
	}: {
		authors: FeedAuthor[];
		author?: string;
		accessibleOnly: boolean;
		onAuthor: (nickname?: string) => void;
		onAccess: () => void;
	} = $props();

	function revealSelected(chip: HTMLElement) {
		const scroller = chip.parentElement;
		if (!scroller) return;
		const { left, right } = chip.getBoundingClientRect();
		const bounds = scroller.getBoundingClientRect();
		if (left < bounds.left) scroller.scrollLeft += left - bounds.left - 4;
		else if (right > bounds.right) scroller.scrollLeft += right - bounds.right + 4;
	}
</script>

<div class="filters" role="group" aria-label="Фильтры ленты">
	{#if authors.length > 1}
		<div class="authors" role="group" aria-label="Авторы">
			<button
				type="button"
				class="chip"
				aria-pressed={!author}
				{@attach !author ? revealSelected : undefined}
				onclick={() => onAuthor()}
			>
				Все авторы
			</button>
			{#each authors as item (item.nickname)}
				<button
					type="button"
					class="chip"
					title={item.displayName}
					aria-pressed={author === item.nickname}
					{@attach author === item.nickname ? revealSelected : undefined}
					onclick={() => onAuthor(item.nickname)}
				>
					<Avatar
						image={item.avatar}
						name={item.displayName}
						nickname={item.nickname}
						size={22}
						--avatar-radius="6px"
						--avatar-font-size="10px"
					/>
					<span class="author-name">{item.displayName}</span>
				</button>
			{/each}
		</div>
	{/if}
	<button type="button" class="chip" aria-pressed={accessibleOnly} onclick={onAccess}>
		<span class="check" aria-hidden="true">
			{#if accessibleOnly}<Icon name="check" size={13} />{/if}
		</span>
		Только доступные
	</button>
</div>

<style>
	.filters {
		display: flex;
		align-items: flex-start;
		gap: 8px 12px;
		margin-bottom: 16px;
	}
	.authors {
		display: flex;
		min-width: 0;
		gap: 6px;
		overflow-x: auto;
		padding: 4px;
		margin: -4px;
		scroll-padding-inline: 4px;
	}
	.chip {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 7px;
		min-height: 40px;
		max-width: 250px;
		padding: 4px 11px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--white);
		color: var(--ink);
		font-size: 13px;
		font-weight: 750;
		white-space: nowrap;
	}
	.chip:hover,
	.chip[aria-pressed='true'] {
		border-color: #b7c6fa;
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.chip:focus-visible {
		outline-offset: 1px;
	}
	.author-name {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.check {
		display: grid;
		width: 16px;
		height: 16px;
		place-items: center;
		border: 1px solid var(--muted);
		border-radius: 4px;
	}
	[aria-pressed='true'] .check {
		border-color: var(--blue);
		background: var(--blue);
		color: var(--white);
	}
	@media (max-width: 540px) {
		.filters {
			flex-direction: column;
		}
		.authors {
			max-width: calc(100% + 8px);
		}
	}
</style>

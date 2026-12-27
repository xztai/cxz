<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { tick } from 'svelte';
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

	const panelId = $props.id();
	let open = $state(false);
	let search = $state('');
	let picker: HTMLDivElement;
	let trigger: HTMLButtonElement;
	let input: HTMLInputElement;
	let options: HTMLUListElement;
	const selected = $derived(authors.find(({ nickname }) => nickname === author));
	const authorLabel = $derived(selected?.displayName ?? (author ? `@${author}` : 'Все авторы'));
	const query = $derived(search.trim().replace(/^@/, '').toLocaleLowerCase('ru'));
	const matching = $derived(
		authors.filter(
			({ displayName, nickname }) =>
				displayName.toLocaleLowerCase('ru').includes(query) || nickname.includes(query)
		)
	);

	function close() {
		open = false;
		search = '';
	}

	function closeOutside(event: FocusEvent | PointerEvent) {
		const target = event instanceof FocusEvent ? event.relatedTarget : event.target;
		if (open && target instanceof Node && !picker.contains(target)) close();
	}

	async function toggle(event: MouseEvent) {
		if (open) {
			close();
			return;
		}
		open = true;
		if (event.detail === 0) {
			await tick();
			if (open) input.focus();
		}
	}

	function choose(nickname?: string) {
		trigger.focus();
		close();
		onAuthor(nickname);
	}

	function handleKeys(event: KeyboardEvent) {
		if (
			!open ||
			event.isComposing ||
			!(event.target instanceof HTMLElement) ||
			!picker.contains(event.target)
		)
			return;
		if (event.key === 'Escape') {
			event.preventDefault();
			trigger.focus();
			close();
			return;
		}
		if (event.key === 'Enter' && event.target === input) {
			options.querySelector('button')?.click();
			return;
		}
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		if (event.target !== input && !options.contains(event.target)) return;
		const buttons = Array.from(options.querySelectorAll('button'));
		const current = buttons.findIndex((button) => button === event.target);
		const next = event.key === 'ArrowDown' ? current + 1 : current - 1;
		event.preventDefault();
		(buttons[next] ?? input).focus();
	}

	afterNavigate(close);
</script>

<svelte:document onpointerdown={closeOutside} onkeydown={handleKeys} />

{#snippet authorAvatar(item: FeedAuthor, size: number)}
	<Avatar
		image={item.avatar}
		name={item.displayName}
		nickname={item.nickname}
		{size}
		--avatar-radius="6px"
		--avatar-font-size="11px"
	/>
{/snippet}

<div class="filters" role="group" aria-label="Фильтры ленты">
	{#if authors.length > 1 || author}
		<div
			class="authors"
			{@attach (element) => {
				picker = element;
			}}
			onfocusout={closeOutside}
		>
			<button
				{@attach (element) => {
					trigger = element;
				}}
				type="button"
				class="author-trigger"
				title={authorLabel}
				aria-expanded={open}
				aria-controls={panelId}
				onclick={toggle}
			>
				{#if selected}
					{@render authorAvatar(selected, 22)}
				{:else}
					<span class="author-icon"><Icon name="users" size={18} /></span>
				{/if}
				<span class="author-label">{authorLabel}</span>
				<span class="chevron"><Icon name="chevron" size={16} /></span>
			</button>
			{#if author}
				<button
					type="button"
					class="clear"
					aria-label="Сбросить фильтр по автору"
					onclick={() => choose()}
				>
					<Icon name="close" size={17} />
				</button>
			{/if}
			<div class="author-panel" id={panelId} hidden={!open}>
				<input
					{@attach (element) => {
						input = element;
					}}
					bind:value={search}
					type="search"
					placeholder="Найти автора"
					aria-label="Найти автора"
				/>
				<ul
					{@attach (element) => {
						options = element;
					}}
					role="list"
					aria-label="Авторы"
				>
					{#if !query}
						<li>
							<button type="button" class="option" aria-pressed={!author} onclick={() => choose()}>
								<span class="author-icon"><Icon name="users" size={18} /></span>
								<span>Все авторы</span>
								{#if !author}<span class="selected-icon"><Icon name="check" size={16} /></span>{/if}
							</button>
						</li>
					{/if}
					{#each matching as item (item.nickname)}
						<li>
							<button
								type="button"
								class="option"
								aria-pressed={author === item.nickname}
								onclick={() => choose(item.nickname)}
							>
								{@render authorAvatar(item, 26)}
								<span>{item.displayName}</span>
								{#if author === item.nickname}<span class="selected-icon"
										><Icon name="check" size={16} /></span
									>{/if}
							</button>
						</li>
					{/each}
				</ul>
				<p class="no-authors" role="status">
					{query && !matching.length ? 'Авторы не найдены' : ''}
				</p>
			</div>
		</div>
	{/if}
	<button
		type="button"
		class="switch"
		role="switch"
		aria-checked={accessibleOnly}
		onclick={onAccess}
	>
		Только доступные
		<span class="track" aria-hidden="true"></span>
	</button>
</div>

<style>
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 12px;
		margin-bottom: 16px;
	}
	.authors {
		position: relative;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 4px;
		max-inline-size: min(100%, 320px);
		min-inline-size: 0;
	}
	.author-trigger,
	.clear,
	.switch {
		display: inline-flex;
		align-items: center;
		min-block-size: 44px;
		border-radius: 10px;
		cursor: pointer;
	}
	.author-trigger {
		gap: 10px;
		min-inline-size: 0;
		padding: 6px 12px;
		border: 1px solid #d9deea;
		background: var(--white);
		font-size: 14px;
		font-weight: 750;
	}
	.author-trigger:hover,
	.author-trigger[aria-expanded='true'] {
		border-color: var(--blue);
	}
	.author-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chevron,
	.author-icon {
		display: grid;
		flex: none;
		place-items: center;
		color: var(--muted);
	}
	[aria-expanded='true'] .chevron {
		transform: rotate(180deg);
	}
	.clear {
		justify-content: center;
		flex: none;
		inline-size: 44px;
		color: var(--muted);
	}
	.clear:hover {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.author-panel {
		position: absolute;
		inset-block-start: calc(100% + 6px);
		inset-inline-start: 0;
		inline-size: min(320px, calc(100vw - 32px));
		padding: 8px;
		border: 1px solid #d9deea;
		border-radius: 12px;
		background: var(--white);
		box-shadow: 0 12px 28px #171a2426;
	}
	.author-panel input {
		display: block;
		inline-size: 100%;
		min-block-size: 40px;
		margin-block-end: 4px;
		padding: 6px 12px;
		border: 1px solid #d9deea;
		border-radius: 8px;
		background: var(--surface);
		font-size: 14px;
	}
	.author-panel input::placeholder {
		color: var(--muted);
	}
	.author-panel input:focus-visible {
		outline: 2px solid var(--blue);
		outline-offset: -2px;
	}
	.author-panel ul {
		display: grid;
		gap: 4px;
		max-block-size: min(236px, 40dvh);
		margin: 0;
		padding: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		list-style: none;
	}
	.option {
		display: flex;
		align-items: center;
		gap: 10px;
		inline-size: 100%;
		min-block-size: 44px;
		padding: 5px 10px;
		border-radius: 8px;
		font-size: 14px;
		font-weight: 650;
		text-align: start;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.option:hover,
	.option[aria-pressed='true'] {
		background: var(--blue-soft);
	}
	.option:focus-visible {
		outline-offset: -2px;
	}
	.option .author-icon {
		inline-size: 26px;
	}
	.selected-icon {
		flex: none;
		margin-inline-start: auto;
		color: var(--blue-hover);
	}
	.no-authors {
		margin: 0;
		color: var(--muted);
		font-size: 14px;
	}
	.no-authors:not(:empty) {
		padding: 10px;
	}
	.switch {
		justify-content: flex-end;
		gap: 10px;
		margin-inline-start: auto;
		padding: 4px 2px;
		color: #41485a;
		font-size: 14px;
		font-weight: 650;
		white-space: nowrap;
	}
	.switch:hover {
		color: var(--blue-hover);
	}
	.track {
		display: flex;
		flex: none;
		align-items: center;
		inline-size: 36px;
		block-size: 20px;
		padding: 2px;
		border-radius: 10px;
		background: #afb6c4;
	}
	.track::after {
		inline-size: 16px;
		block-size: 16px;
		border-radius: 50%;
		background: var(--white);
		box-shadow: 0 1px 2px #171a2430;
		content: '';
	}
	[aria-checked='true'] .track {
		justify-content: flex-end;
		background: var(--blue);
	}
	@media (max-width: 480px) {
		.filters {
			column-gap: 8px;
		}
		.author-trigger {
			gap: 8px;
			padding-inline: 10px;
		}
		.author-panel {
			inline-size: calc(100vw - 32px);
		}
		.switch {
			gap: 8px;
			padding-inline: 0;
			font-size: 13px;
		}
		.author-panel input {
			font-size: 16px;
		}
	}
</style>

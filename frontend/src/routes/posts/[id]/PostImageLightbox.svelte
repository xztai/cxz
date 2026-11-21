<script lang="ts">
	import type { PostFile } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';

	let {
		image,
		thumbnail,
		multiple,
		onStep,
		onClose,
		onError,
		onDownload
	}: {
		image: PostFile;
		thumbnail: string | null;
		multiple: boolean;
		onStep: (direction: number) => void;
		onClose: () => void;
		onError: (image: PostFile) => Promise<boolean>;
		onDownload: (image: PostFile) => void;
	} = $props();

	let dialog: HTMLDialogElement;
	let loaded = $state(false);
	let failed = $state(false);

	function open(element: HTMLDialogElement) {
		dialog = element;
		element.showModal();
		return () => {
			if (element.open) element.close();
		};
	}

	function step(direction: number) {
		if (!multiple) return;
		loaded = false;
		failed = false;
		onStep(direction);
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			event.preventDefault();
			step(event.key === 'ArrowLeft' ? -1 : 1);
		}
		if (event.key !== 'Tab') return;
		const controls = dialog.querySelectorAll<HTMLElement>('button, a[href]');
		const first = controls[0];
		const last = controls[controls.length - 1];
		if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
			event.preventDefault();
			(event.shiftKey ? last : first).focus();
		}
	}

	async function originalError(file: PostFile) {
		const showFallback = await onError(file);
		if (image.id === file.id) failed = showFallback;
	}
</script>

<dialog
	{@attach open}
	aria-label="Просмотр изображения"
	onkeydown={onKeydown}
	onclose={onClose}
	onclick={(event) => {
		if (event.target === dialog) dialog.close();
	}}
>
	<div class="lightbox">
		<header>
			<p id="lightbox-filename" title={image.filename} aria-live="polite">{image.filename}</p>
			<!-- svelte-ignore a11y_autofocus (Move focus into the modal when it opens.) -->
			<button
				type="button"
				class="button button-outline icon-button"
				aria-label="Закрыть просмотр"
				onclick={() => dialog.close()}
				autofocus><Icon name="close" /></button
			>
		</header>
		<div class="image-stage" aria-busy={!loaded && !failed}>
			{#if thumbnail && !loaded}
				<img class="placeholder" src={thumbnail} alt="" aria-hidden="true" />
			{/if}
			{#if failed}
				<p class="image-error" role="status">Не удалось открыть изображение</p>
			{:else}
				{#key image.id}
					{@const file = image}
					<img
						class={['original', { loaded }]}
						src={file.url}
						alt={file.filename}
						onload={() => (loaded = true)}
						onerror={() => void originalError(file)}
					/>
				{/key}
			{/if}
		</div>
		<footer>
			{#if multiple}
				<div class="navigation">
					<button
						class="button button-outline icon-button previous"
						type="button"
						aria-label="Предыдущее изображение"
						onclick={() => step(-1)}><Icon name="arrow" /></button
					>
					<button
						class="button button-outline icon-button"
						type="button"
						aria-label="Следующее изображение"
						onclick={() => step(1)}><Icon name="arrow" /></button
					>
				</div>
			{/if}
			<a
				class="button button-outline download"
				href={image.url}
				download={image.filename}
				rel="external"
				onclick={() => onDownload(image)}><Icon name="download" size={18} /> Скачать</a
			>
		</footer>
	</div>
</dialog>

<style>
	dialog {
		inset: 0;
		width: min(960px, calc(100% - 32px));
		max-height: calc(100dvh - 32px);
		margin: auto;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--white);
		color: var(--ink);
	}
	dialog::backdrop {
		background: #171a24ba;
	}
	.lightbox {
		display: grid;
		gap: 12px;
		padding: 12px;
	}
	header,
	footer,
	.navigation {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	header {
		justify-content: space-between;
		padding-inline-start: 5px;
	}
	header p {
		overflow: hidden;
		font-size: 14px;
		font-weight: 800;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.download {
		margin-inline-start: auto;
	}
	.button {
		min-height: 44px;
		padding: 8px 13px;
		font-size: 14px;
	}
	.icon-button {
		flex: none;
		width: 44px;
		padding: 0;
	}
	.previous :global(svg) {
		transform: rotate(180deg);
	}
	.image-stage {
		display: grid;
		place-items: center;
		overflow: hidden;
		max-height: min(70dvh, calc(100dvh - 148px));
		min-height: min(160px, 36dvh);
		border-radius: var(--radius);
		background: var(--surface);
	}
	.image-stage img {
		grid-area: 1 / 1;
		width: 100%;
		max-height: inherit;
		object-fit: contain;
	}
	.placeholder {
		filter: blur(10px);
	}
	.original {
		opacity: 0;
	}
	.original.loaded {
		opacity: 1;
		transition: opacity 140ms ease-out;
	}
	.image-error {
		grid-area: 1 / 1;
		z-index: 1;
		padding: 8px 14px;
		border-radius: 8px;
		background: var(--white);
		font-size: 14px;
		text-align: center;
	}
	@media (prefers-reduced-motion: reduce) {
		.original.loaded,
		.button {
			transition: none;
		}
	}
</style>

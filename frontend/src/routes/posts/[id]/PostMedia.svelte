<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { api, type PostFile } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { attachmentIcon, groupMedia, mediaFailure, sizeLabel } from '#lib/media/post-media.js';
	import PostImageLightbox from './PostImageLightbox.svelte';

	let { files, onAccessLost }: { files: PostFile[]; onAccessLost: () => void } = $props();
	const controller = new AbortController();
	const hidden = new SvelteSet<string>();
	const failedThumbnails = new SvelteSet<string>();
	const failedPlayers = new SvelteSet<string>();
	const probes = new SvelteMap<string, Promise<ReturnType<typeof mediaFailure>>>();
	let group = $derived(groupMedia(files.filter((file) => !hidden.has(file.id))));
	let selectedId = $state<string>();
	let selectedImage = $derived(group.images.find((file) => file.id === selectedId));
	let trigger: HTMLButtonElement | undefined;
	let gallery: HTMLUListElement | undefined;

	onDestroy(() => controller.abort());

	function captureGallery(element: HTMLUListElement) {
		gallery = element;
		return () => (gallery = undefined);
	}

	function pauseOnRemoval(player: HTMLMediaElement) {
		return () => player.pause();
	}

	function pauseOtherPlayers(event: Event & { currentTarget: HTMLMediaElement }) {
		const { currentTarget } = event;
		const players = currentTarget
			.closest('.recordings')
			?.querySelectorAll<HTMLMediaElement>('audio, video');
		players?.forEach((player) => {
			if (player !== currentTarget) player.pause();
		});
	}

	async function closeLightbox() {
		if (!selectedId) return;
		selectedId = undefined;
		await tick();
		if (trigger?.isConnected) trigger.focus();
		else gallery?.querySelector('button')?.focus();
		trigger = undefined;
	}

	function openLightbox(file: PostFile, event: MouseEvent & { currentTarget: HTMLButtonElement }) {
		trigger = event.currentTarget;
		selectedId = file.id;
	}

	function step(direction: number) {
		const { images } = group;
		const index = images.findIndex((image) => image.id === selectedId);
		selectedId = images[(index + direction + images.length) % images.length]?.id;
	}

	function probe(url: string) {
		let pending = probes.get(url);
		if (!pending) {
			// Native media errors do not expose HTTP status. HEAD rechecks access without file bytes.
			pending = api
				.headPostMedia(url, controller.signal)
				.then(mediaFailure, () => mediaFailure(0))
				.finally(() => probes.delete(url));
			probes.set(url, pending);
		}
		return pending;
	}

	async function checkFile(file: PostFile, variant: 'thumbnail' | 'original') {
		const url = variant === 'thumbnail' ? file.thumbnailUrl : file.url;
		if (!url) return false;
		const result = await probe(url);
		if (controller.signal.aborted) return false;
		if (result === 'access-lost') onAccessLost();
		if (result === 'missing') {
			hidden.add(file.id);
			if (selectedId === file.id) void closeLightbox();
		}
		return result === 'unavailable';
	}

	async function thumbnailError(file: PostFile) {
		if (await checkFile(file, 'thumbnail')) failedThumbnails.add(file.id);
	}

	async function playbackError(file: PostFile) {
		if (await checkFile(file, 'original')) failedPlayers.add(file.id);
	}

	function download(file: PostFile) {
		// Preserve the browser's native download. Its response is not exposed to the page.
		void checkFile(file, 'original');
	}
</script>

{#if group.images.length || group.recordings.length || group.attachments.length}
	<section class="media" aria-label="Медиа поста">
		{#if group.images.length}
			<ul class="gallery" aria-label="Галерея изображений" {@attach captureGallery}>
				{#each group.images as image (image.id)}
					<li>
						<button
							type="button"
							title={image.filename}
							aria-label={`Открыть ${image.filename}`}
							onclick={(event) => openLightbox(image, event)}
						>
							{#if image.thumbnailUrl && !failedThumbnails.has(image.id)}
								<img
									src={image.thumbnailUrl}
									alt={image.filename}
									loading="lazy"
									decoding="async"
									onerror={() => void thumbnailError(image)}
								/>
							{:else}
								<Icon name="image" size={28} />
							{/if}
						</button>
					</li>
				{/each}
			</ul>
		{/if}

		{#if group.recordings.length}
			<div class="recordings">
				{#each group.recordings as file (file.id)}
					<figure>
						<figcaption id="post-media-{file.id}">
							<strong class="filename" title={file.filename}>{file.filename}</strong>
							<span class="file-size">{sizeLabel(file.sizeBytes, 'КБ')}</span>
						</figcaption>
						{#if failedPlayers.has(file.id)}
							<div class="playback-fallback">
								<p role="status">Не удалось воспроизвести в браузере</p>
								<a
									class="button button-outline"
									href={file.url}
									download={file.filename}
									rel="external"
									aria-label={`Скачать ${file.filename}`}
									onclick={() => download(file)}><Icon name="download" size={18} /> Скачать</a
								>
							</div>
						{:else if file.kind === 'audio'}
							<audio
								{@attach pauseOnRemoval}
								src={file.url}
								controls
								preload="metadata"
								aria-labelledby="post-media-{file.id}"
								onplay={pauseOtherPlayers}
								onerror={() => void playbackError(file)}
							></audio>
						{:else}
							<!-- svelte-ignore a11y_media_has_caption (The media API does not provide caption tracks.) -->
							<video
								{@attach pauseOnRemoval}
								src={file.url}
								controls
								preload="metadata"
								playsinline
								aria-labelledby="post-media-{file.id}"
								onplay={pauseOtherPlayers}
								onerror={() => void playbackError(file)}
							></video>
						{/if}
					</figure>
				{/each}
			</div>
		{/if}

		{#if group.attachments.length}
			<section class="attachments" aria-labelledby="attachment-heading">
				<h2 id="attachment-heading">Вложения</h2>
				<ul class="files">
					{#each group.attachments as file (file.id)}
						<li>
							<a
								class="file"
								href={file.url}
								download={file.filename}
								rel="external"
								aria-label={`Скачать ${file.filename}`}
								onclick={() => download(file)}
							>
								<span class="file-icon"><Icon name={attachmentIcon(file.filename)} /></span>
								<span class="file-details">
									<strong class="filename" title={file.filename}>{file.filename}</strong>
									<span class="file-size">{sizeLabel(file.sizeBytes)}</span>
								</span>
								<span class="file-download"><Icon name="download" /></span>
							</a>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	</section>
{/if}

{#if selectedImage}
	<PostImageLightbox
		image={selectedImage}
		thumbnail={failedThumbnails.has(selectedImage.id) ? null : selectedImage.thumbnailUrl}
		multiple={group.images.length > 1}
		onStep={step}
		onClose={() => void closeLightbox()}
		onError={(image) => checkFile(image, 'original')}
		onDownload={download}
	/>
{/if}

<style>
	.media {
		display: grid;
		gap: 26px;
		margin-block-start: 28px;
	}
	.gallery {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}
	.gallery li:only-child {
		grid-column: 1 / -1;
		max-width: 520px;
	}
	.gallery button {
		position: relative;
		display: grid;
		place-items: center;
		width: 100%;
		aspect-ratio: 4 / 3;
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--muted);
		cursor: zoom-in;
	}
	.gallery img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		border-radius: inherit;
		object-fit: cover;
	}
	.gallery button:hover {
		outline: 2px solid var(--blue);
		outline-offset: 2px;
	}
	.recordings {
		display: grid;
		gap: 20px;
		min-width: 0;
	}
	figcaption {
		display: flex;
		align-items: baseline;
		gap: 12px;
		margin-block-end: 8px;
		font-size: 14px;
	}
	.filename {
		display: block;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	audio,
	video {
		display: block;
		width: 100%;
	}
	video {
		aspect-ratio: 16 / 9;
		border-radius: var(--radius);
		/* The API does not supply video posters. Keep a neutral background before playback. */
		background: var(--ink);
	}
	.playback-fallback {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px;
		padding: 12px;
		border-radius: var(--radius);
		background: var(--surface);
		font-size: 14px;
	}
	.playback-fallback .button {
		min-height: 44px;
		padding: 8px 13px;
		font-size: 14px;
	}
	h2 {
		margin-bottom: 10px;
		font-size: 19px;
		font-weight: 800;
	}
	.files {
		border-top: 1px solid var(--line);
	}
	.file {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 10px;
		border-bottom: 1px solid var(--line);
		font-size: 14px;
	}
	.file:hover {
		background: var(--surface);
		color: var(--blue-hover);
	}
	.file-details {
		display: grid;
		flex: 1;
		gap: 2px;
		min-width: 0;
	}
	.file-size {
		flex: none;
		color: var(--muted);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}
	.file-icon,
	.file-download {
		display: grid;
		flex: none;
		place-items: center;
		width: 36px;
		height: 36px;
		color: var(--blue-hover);
	}
	.file-icon {
		border-radius: 8px;
		background: var(--blue-soft);
	}
</style>

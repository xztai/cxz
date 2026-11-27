<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { api, ApiError, errorMessage, type PostFile } from '#lib/api/client.js';
	import Icon from '#lib/components/Icon.svelte';
	import { attachmentIcon, mediaLabels, sizeLabel } from '#lib/media/post-media.js';
	import { UploadQueue, type UploadItem } from '#lib/media/upload-queue.js';
	import { getToasts } from '#lib/toast/store.svelte.js';
	import { studioEditorIsActive } from '#lib/session.svelte.js';

	let {
		postId,
		files,
		ownerId,
		published,
		disabled,
		busy = $bindable(false),
		onFilesChange
	}: {
		postId?: string;
		files: PostFile[];
		ownerId: string;
		published: boolean;
		disabled: boolean;
		busy?: boolean;
		onFilesChange: (files: PostFile[]) => void;
	} = $props();

	let forceAttachment = $state(false);
	let dragDepth = $state(0);
	let uploads = $state.raw<UploadItem[]>([]);
	let uploading = $state(false);
	let retryAt = $state(0);
	let confirmation = $state.raw<PostFile>();
	let detaching = $state(false);
	let refreshing = $state(false);
	let refreshFailed = $state(false);
	let detachError = $state('');
	let message = $state('');
	let announcement = $state('');
	let picker: HTMLInputElement;
	let dialog: HTMLDialogElement;
	let detachTrigger: HTMLButtonElement | undefined;
	const failedThumbnails = new SvelteSet<string>();
	const readyMedia = new SvelteSet<string>();
	const controller = new AbortController();
	const isActive = studioEditorIsActive(untrack(() => ownerId));
	const toasts = getToasts();
	let refreshChain = Promise.resolve();

	const locked = $derived(!postId || disabled || !!confirmation);
	const statuses = {
		queued: 'В очереди',
		uploading: 'Загружается',
		ready: 'Готово',
		failed: 'Ошибка',
		canceled: 'Отменено'
	} satisfies Record<UploadItem['status'], string>;

	const queue = new UploadQueue({
		async send(file, item, onProgress, signal) {
			if (!postId || !isActive()) throw new ApiError('unauthorized', 401);
			const { media } = await api.uploadPostMedia(
				ownerId,
				postId,
				{ kind: item.kind, filename: item.filename },
				file,
				onProgress,
				signal
			);
			return media;
		},
		update(items, active, nextRetryAt) {
			const previousStatuses = new Map(uploads.map(({ id, status }) => [id, status]));
			const changes = items.filter(({ id, status }) => previousStatuses.get(id) !== status);
			const label = (item: UploadItem) =>
				`${item.filename || item.originalName} — ${item.error ?? statuses[item.status]}`;
			if (changes.length) announcement = changes.map(label).join('. ');
			for (const item of changes) {
				if (item.status === 'failed' && isActive()) toasts.show('error', label(item));
			}
			uploads = items;
			uploading = active;
			retryAt = nextRetryAt;
			updateBusy();
		},
		refresh: reloadFiles
	});

	$effect(() => {
		queue.isPaused = locked || refreshing;
	});

	onDestroy(() => {
		controller.abort();
		queue.close();
	});

	function updateBusy() {
		busy = uploading || !!confirmation || refreshing;
	}

	function reloadFiles(): Promise<void> {
		const id = postId;
		if (!id) return Promise.resolve();
		refreshChain = refreshChain.then(async () => {
			if (controller.signal.aborted || !isActive()) return;
			refreshing = true;
			updateBusy();
			try {
				const { post } = await api.ownPost(ownerId, id, undefined, controller.signal);
				if (!isActive() || controller.signal.aborted) return;
				const files = post.media ?? [];
				const mediaIds = new Set(files.map((file) => file.id));
				for (const item of uploads) {
					if (item.mediaId && mediaIds.has(item.mediaId)) readyMedia.add(item.mediaId);
				}
				onFilesChange(files);
				queue.pruneReady(mediaIds);
				refreshFailed = false;
			} catch {
				if (isActive() && !controller.signal.aborted) refreshFailed = true;
			} finally {
				refreshing = false;
				if (!controller.signal.aborted) updateBusy();
			}
		});
		return refreshChain;
	}

	function addFiles(files: File[]) {
		if (locked || !isActive() || !files.length) return;
		queue.add(files, forceAttachment);
	}

	function selectFiles(event: Event & { currentTarget: HTMLInputElement }) {
		const selected = Array.from(event.currentTarget.files ?? []);
		event.currentTarget.value = '';
		addFiles(selected);
	}

	function capturePicker(element: HTMLInputElement) {
		picker = element;
	}

	function dragOver(event: DragEvent) {
		if (!event.dataTransfer?.types.includes('Files')) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = locked ? 'none' : 'copy';
	}

	function dropFiles(event: DragEvent) {
		event.preventDefault();
		dragDepth = 0;
		addFiles(Array.from(event.dataTransfer?.files ?? []));
	}

	function confirmDetach(file: PostFile, button: HTMLButtonElement) {
		if (locked || uploading || refreshing || !isActive()) return;
		detachError = '';
		message = '';
		detachTrigger = button;
		confirmation = file;
		updateBusy();
	}

	function openDialog(element: HTMLDialogElement) {
		dialog = element;
		element.showModal();
		return () => {
			if (element.open) element.close();
		};
	}

	async function closeDialog() {
		dialog.close();
		confirmation = undefined;
		updateBusy();
		const button = detachTrigger;
		detachTrigger = undefined;
		await tick();
		if (button?.isConnected) button.focus();
		else picker?.focus();
	}

	async function detach(event: SubmitEvent) {
		event.preventDefault();
		const file = confirmation;
		if (!file || !postId || detaching || !isActive()) return;
		detaching = true;
		detachError = '';
		try {
			try {
				await api.detachPostMedia(ownerId, postId, file.id, controller.signal);
			} catch (error) {
				if (!(error instanceof ApiError && error.status === 404)) throw error;
			}
			if (!isActive() || controller.signal.aborted) return;
			onFilesChange(files.filter((item) => item.id !== file.id));
			readyMedia.delete(file.id);
			await reloadFiles();
			if (!isActive() || controller.signal.aborted) return;
			message = 'Файл откреплён.';
			await closeDialog();
		} catch (error) {
			if (isActive() && !controller.signal.aborted) detachError = errorMessage(error);
		} finally {
			detaching = false;
		}
	}
</script>

<section class="attachments studio-panel" aria-labelledby="attachments-heading">
	<h2 id="attachments-heading">Файлы</h2>
	<p class="sr-only" aria-live="polite" aria-atomic="true">{announcement}</p>
	{#if !postId}
		<p id="attachments-locked" class="locked-hint">
			<Icon name="lock" size={16} />
			<span>Сохраните пост, чтобы прикрепить файлы.</span>
		</p>
	{/if}
	<fieldset disabled={locked} aria-describedby={!postId ? 'attachments-locked' : undefined}>
		<label
			class={['dropzone', { dragging: dragDepth > 0 && !locked, locked }]}
			role="group"
			aria-label="Зона перетаскивания файлов"
			ondragenter={(event) => {
				if (event.dataTransfer?.types.includes('Files')) dragDepth++;
			}}
			ondragleave={() => (dragDepth = Math.max(0, dragDepth - 1))}
			ondragover={dragOver}
			ondrop={dropFiles}
		>
			<input
				{@attach capturePicker}
				class="sr-only"
				type="file"
				multiple
				aria-label="Выбрать файлы"
				aria-describedby="file-drop-hint file-size-limit filename-limit"
				onchange={selectFiles}
			/>
			<Icon name="upload" size={23} />
			<span class="drop-action">Выбрать файлы</span>
			<span id="file-drop-hint" class="drop-hint">или перетащить сюда</span>
			<span id="file-size-limit" class="drop-limit">До 100 МБ на файл</span>
		</label>
		<label class="attachment-option">
			<input type="checkbox" bind:checked={forceAttachment} />
			Загружать аудио и видео как вложения
		</label>
		<p class="drop-limit" id="filename-limit">
			Имена длиннее 200 символов сокращаются с сохранением расширения.
		</p>
	</fieldset>

	{#if files.length}
		<ul class="file-list" aria-label="Прикреплённые файлы">
			{#each files as file (file.id)}
				<li class="file-row">
					<a
						class="thumbnail"
						href={file.url}
						download={file.kind === 'attachment' ? file.filename : undefined}
						target={file.kind === 'attachment' ? undefined : '_blank'}
						rel="external noopener"
						title={file.filename}
						aria-label={file.kind === 'attachment'
							? `Скачать ${file.filename}`
							: `Открыть ${file.filename} в новой вкладке`}
					>
						<Icon
							name={file.kind === 'attachment' ? attachmentIcon(file.filename) : file.kind}
							size={22}
						/>
						{#if file.kind === 'image' && file.thumbnailUrl && !failedThumbnails.has(file.id)}
							<img
								src={file.thumbnailUrl}
								alt={file.filename}
								loading="lazy"
								onerror={() => failedThumbnails.add(file.id)}
							/>
						{/if}
					</a>
					<div class="file-details">
						<p class="filename" title={file.filename}>{file.filename}</p>
						<p class="file-meta">{mediaLabels[file.kind]} · {sizeLabel(file.sizeBytes)}</p>
						{#if readyMedia.has(file.id)}
							<p class="transfer-label">Готово</p>
						{/if}
						<button
							type="button"
							class="file-action studio-link"
							aria-label={`Открепить ${file.filename}`}
							disabled={locked || uploading || refreshing}
							onclick={(event) => confirmDetach(file, event.currentTarget)}>Открепить</button
						>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
	{#if uploads.length}
		<ul class="file-list" aria-label="Очередь загрузки">
			{#each uploads as item (item.id)}
				<li class="file-row" tabindex="-1">
					<span class="thumbnail">
						<Icon
							name={item.kind === 'attachment' ? attachmentIcon(item.filename) : item.kind}
							size={22}
						/>
					</span>
					<div class="file-details">
						<p class="filename" title={item.originalName}>{item.filename || item.originalName}</p>
						<p class="file-meta">{mediaLabels[item.kind]} · {sizeLabel(item.sizeBytes)}</p>
						{#if item.status === 'uploading'}
							<div class="file-progress">
								<progress max="1" value={item.progress} aria-label={`Загрузка ${item.filename}`}
								></progress>
								<span aria-hidden="true">{Math.floor(item.progress * 100)}%</span>
							</div>
						{/if}
						<p class="transfer-label">
							{item.status === 'uploading' && item.progress >= 1
								? 'Обрабатывается'
								: statuses[item.status]}
							{#if item.error}<span class="field-error">{item.error}</span>{/if}
						</p>
						{#if item.status === 'queued' || item.status === 'uploading'}
							<button
								type="button"
								class="file-action studio-link"
								aria-label={`Отмена загрузки ${item.filename}`}
								onclick={(event) => {
									event.currentTarget.closest('li')?.focus();
									queue.cancel(item.id);
								}}>Отмена</button
							>
						{:else if item.status === 'failed' || item.status === 'canceled'}
							<div class="file-actions">
								{#if item.status === 'failed' && item.retryable}
									<button
										type="button"
										class="file-action studio-link"
										aria-label={`Повторить загрузку ${item.filename}`}
										disabled={locked || retryAt > 0}
										onclick={(event) => {
											event.currentTarget.closest('li')?.focus();
											queue.retry(item.id);
										}}>Повторить</button
									>
								{/if}
								<button
									type="button"
									class="file-action studio-link"
									aria-label={`Убрать ${item.filename || item.originalName} из очереди`}
									onclick={() => {
										picker?.focus();
										queue.dismiss(item.id);
									}}>Убрать</button
								>
							</div>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{/if}
	{#if retryAt}
		<p class="feedback" role="status">
			Очередь приостановлена. Повторить можно после {new Date(retryAt).toLocaleTimeString('ru-RU')}.
		</p>
	{/if}
	{#if refreshFailed}
		<p class="feedback error-feedback" role="status">Не удалось обновить список файлов.</p>
		<button
			class="file-action studio-link"
			type="button"
			disabled={locked || refreshing}
			onclick={() => void reloadFiles()}>Обновить список</button
		>
	{/if}
	<p class="feedback" role="status">{message}</p>
</section>

{#if confirmation}
	<dialog
		{@attach openDialog}
		aria-labelledby="detach-title"
		aria-describedby="detach-detail"
		oncancel={(event) => {
			event.preventDefault();
			if (!detaching) void closeDialog();
		}}
	>
		<form aria-busy={detaching} onsubmit={detach}>
			<h2 id="detach-title">Открепить файл?</h2>
			<p id="detach-detail">
				<strong>{confirmation.filename}</strong> будет удалён из поста.
				{#if published}Читатели сразу потеряют доступ к файлу.{/if}
			</p>
			{#if detachError}<p class="feedback error-feedback" role="alert">{detachError}</p>{/if}
			<div class="dialog-actions">
				<!-- svelte-ignore a11y_autofocus (Focus the safe action when confirmation opens.) -->
				<button
					type="button"
					class="button button-outline"
					disabled={detaching}
					onclick={closeDialog}
					autofocus>Отмена</button
				>
				<button type="submit" class="button button-primary" disabled={detaching}
					>{detaching ? 'Открепляем…' : 'Открепить'}</button
				>
			</div>
		</form>
	</dialog>
{/if}

<style>
	.attachments,
	fieldset {
		min-width: 0;
	}
	h2 {
		margin-block-end: 16px;
		font-size: 19px;
		font-weight: 800;
		line-height: 1.4;
	}
	.locked-hint {
		display: flex;
		align-items: start;
		gap: 8px;
		margin-block-end: 16px;
		color: var(--muted);
		font-size: 13px;
		line-height: 1.55;
	}
	.locked-hint :global(svg) {
		flex-shrink: 0;
		margin-top: 2px;
	}
	.dropzone {
		display: grid;
		justify-items: center;
		gap: 3px;
		padding: 20px 12px;
		border: 1px dashed #aeb6ca;
		border-radius: 10px;
		background: var(--surface);
		color: var(--blue-hover);
		text-align: center;
		cursor: pointer;
	}
	.dropzone:focus-within {
		outline: 3px solid var(--blue);
		outline-offset: 3px;
	}
	.dropzone:not(.locked):hover,
	.dropzone.dragging {
		border-color: var(--blue);
		background: var(--blue-soft);
	}
	.dropzone.locked {
		color: var(--muted);
		cursor: not-allowed;
	}
	.drop-action {
		margin-block-start: 4px;
		font-size: 14px;
		font-weight: 800;
	}
	.drop-hint,
	.attachment-option {
		font-size: 13px;
	}
	.drop-hint,
	.drop-limit {
		color: var(--muted);
	}
	.drop-limit {
		margin-block-start: 5px;
		font-size: 12px;
	}
	.attachment-option {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-block-start: 8px;
		min-height: 36px;
	}
	.attachment-option input {
		width: 16px;
		height: 16px;
		flex: none;
		accent-color: var(--blue);
	}
	fieldset:disabled .attachment-option {
		color: var(--muted);
	}
	.file-list {
		margin-block-start: 16px;
	}
	.file-row {
		display: grid;
		grid-template-columns: 44px minmax(0, 1fr);
		align-items: start;
		gap: 10px;
		padding-block: 12px 4px;
		border-block-start: 1px solid var(--line);
	}
	.thumbnail {
		position: relative;
		display: grid;
		place-items: center;
		aspect-ratio: 1;
		border-radius: 8px;
		background: var(--surface);
		color: var(--muted);
	}
	a.thumbnail:hover {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.thumbnail img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		border-radius: inherit;
		object-fit: cover;
	}
	.filename {
		overflow: hidden;
		font-size: 13px;
		font-weight: 800;
		line-height: 1.5;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.file-meta,
	.transfer-label {
		margin-block-start: 2px;
		color: var(--muted);
		font-size: 12px;
		font-variant-numeric: tabular-nums;
	}
	.transfer-label .field-error {
		display: block;
	}
	.file-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0 14px;
	}
	.file-action {
		min-height: 44px;
		font-size: 13px;
		cursor: pointer;
	}
	progress {
		display: block;
		width: 100%;
		height: 6px;
		accent-color: var(--blue);
	}
	.file-progress {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		margin-block-start: 6px;
		font-size: 12px;
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
	.feedback {
		margin-block-end: 0;
	}
	dialog {
		inset: 0;
		width: min(480px, calc(100% - 32px));
		max-height: calc(100% - 32px);
		margin: auto;
		padding: 24px;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--white);
		color: var(--ink);
		font-size: 15px;
		line-height: 1.6;
		overflow-wrap: anywhere;
	}
	dialog::backdrop {
		background: #171a246e;
	}
	.dialog-actions {
		display: flex;
		justify-content: end;
		flex-wrap: wrap;
		gap: 8px;
		margin-block-start: 20px;
	}
	.dialog-actions .button {
		min-height: 44px;
		padding: 8px 16px;
	}
	@media (max-width: 520px) {
		.attachments.studio-panel {
			padding: 16px;
		}
	}
</style>

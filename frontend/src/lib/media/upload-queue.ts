import type { PostFile } from '#lib/api/client.js';
import { maxFileBytes, mediaFilename, mediaKind, uploadFailure } from './post-media.js';

type UploadStatus = 'queued' | 'uploading' | 'ready' | 'failed' | 'canceled';

export type UploadItem = {
	id: number;
	filename: string;
	originalName: string;
	sizeBytes: number;
	kind: PostFile['kind'];
	status: UploadStatus;
	progress: number;
	error?: string;
	mediaId?: string;
	retryable: boolean;
};

type UploadOptions = {
	send: (
		file: File,
		item: UploadItem,
		progress: (fraction: number) => void,
		signal: AbortSignal
	) => Promise<PostFile>;
	update: (items: UploadItem[], active: boolean, retryAt: number) => void;
	refresh: () => Promise<void>;
};

export class UploadQueue {
	private items: UploadItem[] = [];
	private files = new Map<number, File>();
	private active = new Map<number, AbortController>();
	private nextId = 0;
	private retryAt = 0;
	private timer?: ReturnType<typeof setTimeout>;
	private paused = false;
	private closed = false;

	constructor(private options: UploadOptions) {}

	add(files: File[], forceAttachment: boolean) {
		for (const file of files) {
			const filename = mediaFilename(file.name);
			let error: string | undefined;
			if (!file.size) error = 'Файл пуст.';
			else if (file.size > maxFileBytes) error = 'Файл больше 100 МБ';
			else if (!filename || /[/\\\p{Cc}]/u.test(filename)) error = 'Недопустимое имя файла.';
			const item: UploadItem = {
				id: ++this.nextId,
				filename,
				originalName: file.name,
				sizeBytes: file.size,
				kind: mediaKind(file.type, forceAttachment),
				status: error ? 'failed' : 'queued',
				progress: 0,
				error,
				retryable: !error
			};
			this.items.push(item);
			if (!error) this.files.set(item.id, file);
		}
		this.pump();
	}

	cancel(id: number) {
		const item = this.items.find((item) => item.id === id);
		if (!item || (item.status !== 'queued' && item.status !== 'uploading')) return;
		item.status = 'canceled';
		this.files.delete(id);
		this.active.get(id)?.abort();
		this.pump();
	}

	retry(id: number) {
		const item = this.items.find((item) => item.id === id);
		if (this.paused || this.retryAt || item?.status !== 'failed' || !item.retryable) return;
		item.status = 'queued';
		item.error = undefined;
		item.progress = 0;
		this.pump();
	}

	dismiss(id: number) {
		this.items = this.items.filter((item) => item.id !== id);
		this.files.delete(id);
		this.emit();
	}

	pruneReady(mediaIds: Set<string>) {
		this.items = this.items.filter((item) => !item.mediaId || !mediaIds.has(item.mediaId));
		this.emit();
	}

	set isPaused(paused: boolean) {
		if (this.paused === paused) return;
		this.paused = paused;
		queueMicrotask(() => this.pump());
	}

	close() {
		this.closed = true;
		clearTimeout(this.timer);
		for (const controller of this.active.values()) controller.abort();
		this.files.clear();
	}

	private emit() {
		if (!this.closed) {
			this.options.update(
				this.items.map((item) => ({ ...item })),
				this.active.size > 0,
				this.retryAt
			);
		}
	}

	private pump() {
		if (this.closed) return;
		while (!this.paused && !this.retryAt && this.active.size < 2) {
			const item = this.items.find((item) => item.status === 'queued');
			if (!item) break;
			void this.start(item, this.files.get(item.id)!);
		}
		this.emit();
	}

	private wait(seconds: number) {
		const retryAt = Date.now() + seconds * 1000;
		if (retryAt <= this.retryAt) return;
		this.retryAt = retryAt;
		clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			this.retryAt = 0;
			this.pump();
		}, seconds * 1000);
	}

	private async start(item: UploadItem, file: File) {
		const controller = new AbortController();
		this.active.set(item.id, controller);
		item.status = 'uploading';
		try {
			const media = await this.options.send(
				file,
				item,
				(fraction) => {
					if (controller.signal.aborted) return;
					item.progress = fraction;
					this.emit();
				},
				controller.signal
			);
			controller.signal.throwIfAborted();
			item.mediaId = media.id;
			item.status = 'ready';
			this.files.delete(item.id);
			this.emit();
		} catch (error) {
			if (!controller.signal.aborted) {
				const failure = uploadFailure(error);
				item.status = 'failed';
				item.error = failure.message;
				if (failure.retryAfter > 0) this.wait(failure.retryAfter);
			}
		} finally {
			if (!this.closed && (item.status === 'ready' || controller.signal.aborted)) {
				// A cancel may race with a completed server commit.
				await this.options.refresh();
			}
			this.active.delete(item.id);
			this.pump();
		}
	}
}

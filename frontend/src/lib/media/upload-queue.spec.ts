import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type PostFile } from '#lib/api/client.js';
import { maxFileBytes } from './post-media.js';
import { UploadQueue, type UploadItem } from './upload-queue.js';

function createQueue() {
	let items: UploadItem[] = [];
	const sends: {
		file: File;
		progress: (fraction: number) => void;
		signal: AbortSignal;
		resolve: (media: PostFile) => void;
		reject: (error: unknown) => void;
	}[] = [];
	const refresh = vi.fn(async () => {});
	const queue = new UploadQueue({
		send: (file, _item, progress, signal) => {
			const { promise, resolve, reject } = Promise.withResolvers<PostFile>();
			signal.addEventListener('abort', () => reject(signal.reason), { once: true });
			sends.push({ file, progress, signal, resolve, reject });
			return promise;
		},
		update: (updated) => (items = updated),
		refresh
	});
	return { queue, sends, refresh, items: () => items };
}

const files = (...names: string[]) => names.map((name) => new File(['x'], name));

afterEach(() => vi.useRealTimers());

describe('upload queue', () => {
	it('runs two uploads, advances in queue order, and can cancel queued or active files', async () => {
		const { queue, sends, items, refresh } = createQueue();
		queue.add(files('first', 'second', 'third', 'fourth'), false);
		expect(sends.map(({ file }) => file.name)).toEqual(['first', 'second']);
		expect(items().map(({ status }) => status)).toEqual([
			'uploading',
			'uploading',
			'queued',
			'queued'
		]);
		sends[0].progress(0.25);
		expect(items()[0].progress).toBe(0.25);
		queue.cancel(items()[2].id);
		queue.cancel(items()[0].id);
		expect(sends[0].signal.aborted).toBe(true);
		await vi.waitFor(() =>
			expect(sends.map(({ file }) => file.name)).toEqual(['first', 'second', 'fourth'])
		);
		expect(items().map(({ status }) => status)).toEqual([
			'canceled',
			'uploading',
			'canceled',
			'uploading'
		]);

		sends[1].resolve({
			id: '12',
			kind: 'attachment',
			filename: 'second',
			contentType: 'application/octet-stream',
			sizeBytes: 1,
			url: '/api/v1/media/12/original',
			thumbnailUrl: null
		});
		await vi.waitFor(() => expect(items()[1]).toMatchObject({ status: 'ready', mediaId: '12' }));
		expect(refresh).toHaveBeenCalledTimes(2);
		queue.close();
		expect(sends[2].signal.aborted).toBe(true);
	});

	it('pauses the whole queue for Retry-After and retries a failed file on request', async () => {
		vi.useFakeTimers();
		const { queue, sends, items } = createQueue();
		queue.add(files('limited', 'active', 'waiting'), false);
		sends[0].reject(new ApiError('rate_limit', 429, 2));
		sends[1].reject(new ApiError('network'));
		await vi.advanceTimersByTimeAsync(0);
		expect(items()[0]).toMatchObject({ status: 'failed', error: 'Слишком много запросов' });
		expect(items()[1]).toMatchObject({ status: 'failed', error: 'Не удалось загрузить' });
		queue.retry(items()[0].id);
		await vi.advanceTimersByTimeAsync(1999);
		expect(sends).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(sends[2].file.name).toBe('waiting');
		queue.retry(items()[0].id);
		expect(sends[3].file.name).toBe('limited');
		queue.close();
	});

	it('rejects empty and oversized files before sending bytes', () => {
		const { queue, sends, items } = createQueue();
		const oversized = new File(['x'], 'big.png', { type: 'image/png' });
		Object.defineProperty(oversized, 'size', { value: maxFileBytes + 1 });
		queue.add([new File([], 'empty'), oversized], false);
		expect(sends).toHaveLength(0);
		expect(items().map(({ error, retryable }) => [error, retryable])).toEqual([
			['Файл пуст.', false],
			['Файл больше 100 МБ', false]
		]);
		queue.close();
	});
});

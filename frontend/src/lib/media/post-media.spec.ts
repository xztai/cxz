import { describe, expect, it } from 'vitest';
import { ApiError, type PostFile } from '#lib/api/client.js';
import { groupMedia, mediaFailure, mediaFilename, mediaKind, uploadFailure } from './post-media.js';

describe('post media', () => {
	it.each([
		['image/png', 'image'],
		['image/jpeg', 'image'],
		['image/gif', 'image'],
		['image/webp', 'image'],
		['audio/mpeg', 'audio'],
		['video/webm', 'video'],
		['image/svg+xml', 'attachment'],
		['text/html', 'attachment'],
		['', 'attachment']
	])('assigns %s to %s', (type, kind) => {
		expect(mediaKind(type)).toBe(kind);
	});

	it('can attach audio and video as downloads and still serves image thumbnails', () => {
		expect(mediaKind('audio/mpeg', true)).toBe('attachment');
		expect(mediaKind('video/webm', true)).toBe('attachment');
		expect(mediaKind('image/png', true)).toBe('image');
	});

	it('keeps the order from the API inside each group', () => {
		const file = (id: string, kind: PostFile['kind']): PostFile => ({
			id,
			kind,
			filename: id,
			contentType: 'example/fixture',
			sizeBytes: 1,
			url: '',
			thumbnailUrl: null
		});
		const files = [
			file('9', 'image'),
			file('8', 'video'),
			file('7', 'attachment'),
			file('6', 'audio'),
			file('3', 'attachment'),
			file('2', 'image'),
			file('1', 'video')
		];
		expect(groupMedia(files)).toEqual({
			images: [files[0], files[5]],
			recordings: [files[1], files[3], files[6]],
			attachments: [files[2], files[4]]
		});
		expect(groupMedia([])).toEqual({ images: [], recordings: [], attachments: [] });
	});

	it('shortens the filename by Unicode characters and keeps its extension', () => {
		expect(mediaFilename(' 🐈.png ')).toBe('🐈.png');
		expect(mediaFilename(`${'🐈'.repeat(200)}.webp`)).toBe(`${'🐈'.repeat(195)}.webp`);
		expect(Array.from(mediaFilename('a'.repeat(201)))).toHaveLength(200);
	});

	it('uses the server explanation for 422 and handles limits and transport failures', () => {
		const message = 'Изображения: JPEG, PNG, GIF, WebP, до 8192 пикселей по стороне и 16 Мп.';
		expect(uploadFailure(new ApiError('invalid_file', 422, 0, message)).message).toBe(message);
		expect(uploadFailure(new ApiError('file_too_large', 413)).message).toBe('Файл больше 100 МБ');
		expect(uploadFailure(new ApiError('unsupported_media', 415)).message).toBe(
			'Неподдерживаемый формат'
		);
		expect(uploadFailure(new ApiError('rate_limit', 429, 15))).toEqual({
			message: 'Слишком много запросов',
			retryAfter: 15
		});
		expect(uploadFailure(new TypeError('network')).message).toBe('Не удалось загрузить');
		expect(uploadFailure(new ApiError('storage_unavailable', 503)).message).toBe(
			'Не удалось загрузить'
		);
	});

	it('distinguishes lost access, removed media and range or precondition responses', () => {
		expect(mediaFailure(403)).toBe('access-lost');
		expect(mediaFailure(404)).toBe('missing');
		expect(mediaFailure(412)).toBe('ignore');
		expect(mediaFailure(416)).toBe('ignore');
		expect(mediaFailure(200)).toBe('unavailable');
	});
});

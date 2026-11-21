import { ApiError, errorMessage, type PostFile } from '#lib/api/client.js';

export const maxFileBytes = 100 * 1024 ** 2;
const maxFilenameLength = 200;
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export const mediaLabels = {
	image: 'Изображение',
	audio: 'Аудио',
	video: 'Видео',
	attachment: 'Вложение'
} satisfies Record<PostFile['kind'], string>;

export function mediaKind(type: string, forceAttachment = false): PostFile['kind'] {
	if (imageTypes.has(type)) return 'image';
	if (!forceAttachment && type.startsWith('audio/')) return 'audio';
	if (!forceAttachment && type.startsWith('video/')) return 'video';
	return 'attachment';
}

export function groupMedia(files: PostFile[]) {
	const images: PostFile[] = [];
	const recordings: PostFile[] = [];
	const attachments: PostFile[] = [];
	// Keep the server order within each group, including interleaved audio and video.
	for (const file of files) {
		if (file.kind === 'image') images.push(file);
		else if (file.kind === 'attachment') attachments.push(file);
		else recordings.push(file);
	}
	return { images, recordings, attachments };
}

export function mediaFilename(name: string) {
	const filename = name.trim();
	const characters = Array.from(filename);
	if (characters.length <= maxFilenameLength) return filename;
	const dot = filename.lastIndexOf('.');
	const extension = dot > 0 ? filename.slice(dot) : '';
	const extensionLength = Array.from(extension).length;
	if (extensionLength > 0 && extensionLength < maxFilenameLength) {
		return characters.slice(0, maxFilenameLength - extensionLength).join('') + extension;
	}
	return characters.slice(0, maxFilenameLength).join('');
}

export function fileExtension(filename: string) {
	const dot = filename.lastIndexOf('.');
	return dot > 0 ? filename.slice(dot + 1).toLowerCase() : '';
}

export function attachmentIcon(filename: string) {
	const extension = fileExtension(filename);
	if (/^(zip|rar|7z|tar|gz|bz2|xz)$/.test(extension)) return 'archive';
	if (/^(pdf|txt|md|docx?|rtf|odt|xlsx?|csv|pptx?)$/.test(extension)) return 'post';
	if (/^(png|jpe?g|gif|webp|svg|bmp|tiff?|avif|heic)$/.test(extension)) return 'image';
	if (/^(mp3|wav|ogg|flac|m4a|aac|aiff)$/.test(extension)) return 'audio';
	if (/^(mp4|webm|mov|mkv|avi|ogv)$/.test(extension)) return 'video';
	return 'file';
}

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });

export function sizeLabel(bytes: number, minimum: 'Б' | 'КБ' = 'Б') {
	if (bytes < 1024 && minimum === 'Б') return `${number.format(bytes)} Б`;
	if (bytes < 1024 ** 2) return bytes < 103 ? '< 0,1 КБ' : `${number.format(bytes / 1024)} КБ`;
	return `${number.format(bytes / 1024 ** 2)} МБ`;
}

export function mediaFailure(status: number) {
	if (status === 403) return 'access-lost';
	if (status === 404) return 'missing';
	if (status === 412 || status === 416) return 'ignore';
	return 'unavailable';
}

export function uploadFailure(error: unknown): { message: string; retryAfter: number } {
	if (error instanceof ApiError) {
		switch (error.status) {
			case 413:
				return { message: 'Файл больше 100 МБ', retryAfter: 0 };
			case 415:
				return { message: 'Неподдерживаемый формат', retryAfter: 0 };
			case 422:
				// The server uses invalid_file for both empty files and inspection failures.
				return {
					message: error.serverMessage ?? errorMessage(error),
					retryAfter: 0
				};
			case 429:
				return { message: 'Слишком много запросов', retryAfter: error.retryAfter };
			case 401:
				return { message: 'Сессия истекла. Войдите в аккаунт.', retryAfter: 0 };
			case 403:
				return { message: errorMessage(error), retryAfter: 0 };
		}
		if (error.code === 'validation') return { message: errorMessage(error), retryAfter: 0 };
	}
	return { message: 'Не удалось загрузить', retryAfter: 0 };
}

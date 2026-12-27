import type { Post, PostInput } from '#lib/api/client.js';

export function postFields(post: Post | null): PostInput {
	return {
		title: post?.title ?? '',
		teaser: post?.teaser ?? '',
		bodyMarkdown: post?.bodyMarkdown ?? '',
		minimumTierId: post?.minimumTierId ?? null
	};
}

export function sameFields(a: PostInput, b: PostInput) {
	return (
		a.title === b.title &&
		a.teaser === b.teaser &&
		a.bodyMarkdown === b.bodyMarkdown &&
		a.minimumTierId === b.minimumTierId
	);
}

type Draft = { base: PostInput; fields: PostInput; savedAt: string };

function isFields(value: unknown): value is PostInput {
	return (
		typeof value === 'object' &&
		value !== null &&
		'title' in value &&
		typeof value.title === 'string' &&
		'teaser' in value &&
		typeof value.teaser === 'string' &&
		'bodyMarkdown' in value &&
		typeof value.bodyMarkdown === 'string' &&
		'minimumTierId' in value &&
		(value.minimumTierId === null ||
			(typeof value.minimumTierId === 'string' && /^[1-9]\d*$/.test(value.minimumTierId)))
	);
}

export class PostDraftStore {
	readonly key: string;
	#previous: string | null = null;

	constructor(ownerId: string, postId?: string) {
		this.key = `etheyl.post-draft.v1.${ownerId}.${postId ?? 'new'}`;
	}

	read(): Draft | null {
		try {
			this.#previous = localStorage.getItem(this.key);
			if (!this.#previous) return null;
			const draft = JSON.parse(this.#previous) as Partial<Draft> | null;
			if (
				draft &&
				isFields(draft.base) &&
				isFields(draft.fields) &&
				typeof draft.savedAt === 'string' &&
				Number.isFinite(Date.parse(draft.savedAt))
			) {
				return { base: draft.base, fields: draft.fields, savedAt: draft.savedAt };
			}
		} catch {
			// A damaged or inaccessible copy must not prevent opening the editor.
		}
		return null;
	}

	// Only replace the copy this editor last read or wrote. Another tab may own the latest edits.
	write(draft: Draft | null): 'ok' | 'conflict' | 'unavailable' {
		try {
			if (localStorage.getItem(this.key) !== this.#previous) return 'conflict';
			if (!draft) return this.remove();
			const next = JSON.stringify(draft);
			localStorage.setItem(this.key, next);
			this.#previous = next;
			return 'ok';
		} catch {
			return 'unavailable';
		}
	}

	remove(): 'ok' | 'unavailable' {
		try {
			localStorage.removeItem(this.key);
			this.#previous = null;
			return 'ok';
		} catch {
			return 'unavailable';
		}
	}
}

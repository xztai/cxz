import { SvelteMap } from 'svelte/reactivity';
import { api, type FeedAuthor, type FeedPost, type Profile } from '#lib/api/client.js';
import type { RequestIssue } from './requests.js';

const feedLifetime = 5 * 60_000;
const authorRequestLimit = 3;

export type TierNames = ReadonlyMap<string, string>;
export type SavedFeed = {
	filterKey: string;
	authors: FeedAuthor[];
	posts: FeedPost[];
	nextCursor: string | null;
	loadedAt: number;
	scrollY: number;
	itemHeights: Readonly<Partial<Record<string, number>>>;
	issue: RequestIssue | null;
	anchor?: { id: string; top: number };
};

export class FeedCache {
	#ownerId?: string;
	#saved?: SavedFeed;
	#revision = 0;
	#tierNames = new SvelteMap<string, TierNames>();
	#avatarMetadata = new Map<string, Profile['avatar']>();
	#avatars = new SvelteMap<string, Profile['avatar']>();
	#loadingAuthors = new Set<string>();
	#authorQueue = new Map<string, (() => boolean) | undefined>();
	#authorRequests = new AbortController();
	#activeAuthorRequests = 0;

	get revision() {
		return this.#revision;
	}

	setOwner(ownerId: string | undefined) {
		if (this.#ownerId === ownerId) return;
		this.#ownerId = ownerId;
		this.clear();
		this.stopAuthorLoads();
		this.#tierNames.clear();
	}

	stopAuthorLoads() {
		this.#authorQueue.clear();
		this.#loadingAuthors.clear();
		this.#authorRequests.abort();
		this.#authorRequests = new AbortController();
		this.#avatarMetadata.clear();
		for (const avatar of this.#avatars.values()) {
			if (avatar) URL.revokeObjectURL(avatar.url);
		}
		this.#avatars.clear();
	}

	clear() {
		this.#saved = undefined;
		this.#revision++;
	}

	restore(filterKey: string) {
		if (this.#saved && Date.now() - this.#saved.loadedAt >= feedLifetime) this.clear();
		return this.#saved?.filterKey === filterKey ? this.#saved : undefined;
	}

	save(revision: number, feed: SavedFeed) {
		if (this.#ownerId && revision === this.#revision && Date.now() - feed.loadedAt < feedLifetime) {
			this.#saved = feed;
		}
	}

	tierNames(nickname: string) {
		return this.#tierNames.get(nickname);
	}

	avatar(nickname: string) {
		return this.#avatars.get(nickname) ?? null;
	}

	loadAuthor(nickname: string, isVisible?: () => boolean) {
		if (!this.#ownerId || this.#loadingAuthors.has(nickname)) return;
		if (this.#avatars.has(nickname)) return;
		if (!isVisible && (this.#tierNames.has(nickname) || this.#avatarMetadata.has(nickname))) return;
		this.#authorQueue.set(nickname, isVisible);
		this.#loadQueuedAuthors();
	}

	#loadQueuedAuthors() {
		for (const [nickname, isVisible] of this.#authorQueue) {
			if (this.#activeAuthorRequests >= authorRequestLimit) return;
			this.#authorQueue.delete(nickname);
			if (isVisible && !isVisible()) continue;
			this.#loadingAuthors.add(nickname);
			this.#activeAuthorRequests++;
			const { signal } = this.#authorRequests;
			void this.#loadAuthor(nickname, signal, isVisible).finally(() => {
				if (!signal.aborted) this.#loadingAuthors.delete(nickname);
				this.#activeAuthorRequests--;
				this.#loadQueuedAuthors();
			});
		}
	}

	async #loadAuthor(nickname: string, signal: AbortSignal, isVisible?: () => boolean) {
		if (!this.#avatarMetadata.has(nickname)) {
			try {
				const { profile, tiers } = await api.author(nickname, signal);
				if (signal.aborted) return;
				this.#tierNames.set(nickname, new Map(tiers.map(({ id, name }) => [id, name])));
				this.#avatarMetadata.set(nickname, profile.avatar);
			} catch {
				if (!signal.aborted) this.#avatarMetadata.set(nickname, null);
			}
		}

		if (signal.aborted || !isVisible?.()) return;
		const avatar = this.#avatarMetadata.get(nickname);
		if (!avatar) {
			this.#avatars.set(nickname, null);
			return;
		}

		try {
			const response = await fetch(avatar.url, {
				credentials: 'same-origin',
				cache: 'no-store',
				signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
			});
			if (signal.aborted) return;
			if (!response.ok) {
				this.#avatars.set(nickname, null);
				return;
			}
			const blob = await response.blob();
			if (!signal.aborted) {
				this.#avatars.set(nickname, { ...avatar, url: URL.createObjectURL(blob) });
			}
		} catch {
			if (!signal.aborted) this.#avatars.set(nickname, null);
		}
	}
}

import { SvelteMap } from 'svelte/reactivity';
import { api, type FeedPost } from '#lib/api/client.js';
import type { RequestIssue } from './requests.js';

const feedLifetime = 5 * 60_000;
const tierRequestLimit = 3;

export type TierNames = ReadonlyMap<string, string>;
export type SavedFeed = {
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
	#requestedAuthors = new Set<string>();
	#authorQueue: string[] = [];
	#authorRequests = new AbortController();
	#activeAuthorRequests = 0;

	get revision() {
		return this.#revision;
	}

	setOwner(ownerId: string | undefined) {
		if (this.#ownerId === ownerId) return;
		this.#ownerId = ownerId;
		this.clear();
		this.#authorQueue = [];
		this.#requestedAuthors.clear();
		this.#tierNames.clear();
		this.#authorRequests.abort();
		this.#authorRequests = new AbortController();
	}

	clear() {
		this.#saved = undefined;
		this.#revision++;
	}

	restore() {
		if (this.#saved && Date.now() - this.#saved.loadedAt >= feedLifetime) this.clear();
		return this.#saved;
	}

	save(revision: number, feed: SavedFeed) {
		if (this.#ownerId && revision === this.#revision && Date.now() - feed.loadedAt < feedLifetime) {
			this.#saved = feed;
		}
	}

	tierNames(nickname: string) {
		return this.#tierNames.get(nickname);
	}

	loadTierNames(nickname: string) {
		if (!this.#ownerId || this.#requestedAuthors.has(nickname)) return;
		this.#requestedAuthors.add(nickname);
		this.#authorQueue.push(nickname);
		this.#loadQueuedAuthors();
	}

	#loadQueuedAuthors() {
		while (this.#activeAuthorRequests < tierRequestLimit) {
			const nickname = this.#authorQueue.shift();
			if (nickname === undefined) return;
			this.#activeAuthorRequests++;
			const { signal } = this.#authorRequests;
			void api
				.author(nickname, signal)
				.then(
					({ tiers }) => {
						if (!signal.aborted) {
							this.#tierNames.set(nickname, new Map(tiers.map(({ id, name }) => [id, name])));
						}
					},
					() => {
						// Access remains readable with the fallback label for this session.
					}
				)
				.finally(() => {
					this.#activeAuthorRequests--;
					this.#loadQueuedAuthors();
				});
		}
	}
}

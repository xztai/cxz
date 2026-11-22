import { afterEach, expect, it, vi } from 'vitest';
import { api, type FeedPost } from '#lib/api/client.js';
import { FeedCache } from './feed-cache.js';

const post: FeedPost = {
	id: '4',
	authorNickname: 'garden',
	authorName: 'Тихий сад',
	title: 'Весенние эскизы',
	teaser: '',
	publishedAt: '2026-11-20T12:00:00Z',
	minimumTierId: null,
	canRead: true
};

function setup(loadedAt = Date.now()) {
	const cache = new FeedCache();
	cache.setOwner('1');
	const saved = {
		posts: [post],
		nextCursor: 'next',
		loadedAt,
		scrollY: 710,
		itemHeights: { [post.id]: 132 },
		issue: null,
		anchor: { id: post.id, top: -10 }
	};
	cache.save(cache.revision, saved);
	return { cache, saved };
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

it('restores the posts, cursor and scroll position for the same reader', () => {
	const { cache, saved } = setup();
	cache.setOwner('1');
	expect(cache.restore()).toEqual(saved);
});

it('discards the previous feed on account change, logout and invalidation', () => {
	const { cache, saved } = setup();
	const previousRevision = cache.revision;
	cache.setOwner('2');
	cache.save(previousRevision, saved);
	expect(cache.restore()).toBeUndefined();
	cache.save(cache.revision, saved);
	cache.clear();
	expect(cache.restore()).toBeUndefined();
	cache.save(cache.revision, saved);
	cache.setOwner(undefined);
	cache.save(cache.revision, saved);
	expect(cache.restore()).toBeUndefined();
});

it('expires five minutes after the first page loaded', () => {
	vi.useFakeTimers();
	const { cache, saved } = setup();
	vi.setSystemTime(saved.loadedAt + 5 * 60_000 - 1);
	expect(cache.restore()).toEqual(saved);
	vi.setSystemTime(saved.loadedAt + 5 * 60_000);
	expect(cache.restore()).toBeUndefined();
	cache.save(cache.revision, saved);
	expect(cache.restore()).toBeUndefined();
});

it('deduplicates tier requests, with a limit of three in flight, and drops old account results', async () => {
	type AuthorResponse = Awaited<ReturnType<typeof api.author>>;
	const pending = new Map<string, (result: AuthorResponse) => void>();
	const request = vi
		.spyOn(api, 'author')
		.mockImplementation((nickname) => new Promise((resolve) => pending.set(nickname, resolve)));
	const { cache } = setup();
	for (const nickname of ['garden', 'garden', 'flora', 'dunes', 'lake']) {
		cache.loadTierNames(nickname);
	}
	expect(request.mock.calls.map(([nickname]) => nickname)).toEqual(['garden', 'flora', 'dunes']);

	const result: AuthorResponse = {
		profile: {
			id: '2',
			nickname: 'garden',
			displayName: 'Тихий сад',
			description: '',
			avatar: null,
			cover: null
		},
		tiers: [
			{
				id: '3',
				name: 'Мастерская',
				description: '',
				priceKopecks: 100,
				used: true,
				archived: false,
				position: 1
			}
		]
	};
	pending.get('garden')?.(result);
	await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(4));
	expect(cache.tierNames('garden')?.get('3')).toBe('Мастерская');
	cache.setOwner('4');
	pending.get('flora')?.(result);
	pending.get('dunes')?.(result);
	pending.get('lake')?.(result);
	await Promise.resolve();
	expect(cache.tierNames('garden')).toBeUndefined();
	expect(cache.tierNames('flora')).toBeUndefined();
});

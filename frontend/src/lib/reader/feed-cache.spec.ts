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
	canRead: true,
	previewThumbnailUrl: null,
	mediaSummary: { images: 0, audio: 0, video: 0, attachments: 0 }
};

type AuthorResponse = Awaited<ReturnType<typeof api.author>>;

const author: AuthorResponse = {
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

const withAvatar: AuthorResponse = {
	...author,
	profile: {
		...author.profile,
		avatar: {
			url: '/api/v1/authors/garden/images/avatar',
			contentType: 'image/png',
			sizeBytes: 3,
			width: 1,
			height: 1
		}
	}
};

function setup(loadedAt = Date.now()) {
	const cache = new FeedCache();
	cache.setOwner('1');
	const saved = {
		filterKey: 'garden',
		authors: [],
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
	expect(cache.restore('garden')).toEqual(saved);
	expect(cache.restore('lake')).toBeUndefined();
});

it('discards the previous feed on account change, logout and invalidation', () => {
	const { cache, saved } = setup();
	const previousRevision = cache.revision;
	cache.setOwner('2');
	cache.save(previousRevision, saved);
	expect(cache.restore('garden')).toBeUndefined();
	cache.save(cache.revision, saved);
	cache.clear();
	expect(cache.restore('garden')).toBeUndefined();
	cache.save(cache.revision, saved);
	cache.setOwner(undefined);
	cache.save(cache.revision, saved);
	expect(cache.restore('garden')).toBeUndefined();
});

it('expires five minutes after the first page loaded', () => {
	vi.useFakeTimers();
	const { cache, saved } = setup();
	vi.setSystemTime(saved.loadedAt + 5 * 60_000 - 1);
	expect(cache.restore('garden')).toEqual(saved);
	vi.setSystemTime(saved.loadedAt + 5 * 60_000);
	expect(cache.restore('garden')).toBeUndefined();
	cache.save(cache.revision, saved);
	expect(cache.restore('garden')).toBeUndefined();
});

it('deduplicates tier requests, with a limit of three in flight, and drops old account results', async () => {
	const pending = new Map<string, (result: AuthorResponse) => void>();
	const request = vi
		.spyOn(api, 'author')
		.mockImplementation((nickname) => new Promise((resolve) => pending.set(nickname, resolve)));
	const { cache } = setup();
	for (const nickname of ['garden', 'garden', 'flora', 'dunes', 'lake']) {
		cache.loadAuthor(nickname);
	}
	expect(request.mock.calls.map(([nickname]) => nickname)).toEqual(['garden', 'flora', 'dunes']);

	pending.get('garden')?.(author);
	await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(4));
	expect(cache.tierNames('garden')?.get('3')).toBe('Мастерская');
	cache.setOwner('4');
	pending.get('flora')?.(author);
	pending.get('dunes')?.(author);
	pending.get('lake')?.(author);
	await Promise.resolve();
	expect(cache.tierNames('garden')).toBeUndefined();
	expect(cache.tierNames('flora')).toBeUndefined();
});

it('shares the limit with avatar downloads and skips queued authors that leave the viewport', async () => {
	const { cache } = setup();
	const request = vi.spyOn(api, 'author').mockResolvedValue(withAvatar);
	const downloads = Array.from({ length: 3 }, () => Promise.withResolvers<Response>());
	const fetchAvatar = vi.spyOn(globalThis, 'fetch');
	for (const { promise } of downloads) fetchAvatar.mockReturnValueOnce(promise);
	const notFound = () => new Response(null, { status: 404 });
	fetchAvatar.mockImplementation(async () => notFound());
	for (const nickname of ['garden', 'flora', 'dunes']) {
		cache.loadAuthor(nickname, () => true);
	}
	let visible = true;
	cache.loadAuthor('lake', () => visible);
	await vi.waitFor(() => expect(fetchAvatar).toHaveBeenCalledTimes(3));
	expect(request.mock.calls.map(([nickname]) => nickname)).toEqual(['garden', 'flora', 'dunes']);
	visible = false;
	cache.loadAuthor('field', () => true);
	downloads[0].resolve(notFound());
	await vi.waitFor(() => expect(fetchAvatar).toHaveBeenCalledTimes(4));
	expect(request.mock.calls.map(([nickname]) => nickname)).toEqual([
		'garden',
		'flora',
		'dunes',
		'field'
	]);
	for (const { resolve } of downloads.slice(1)) resolve(notFound());
});

it('revokes existing avatars and discards pending downloads when the reader changes', async () => {
	const { cache } = setup();
	vi.spyOn(api, 'author').mockResolvedValue(withAvatar);
	const download = Promise.withResolvers<Response>();
	const fetchAvatar = vi
		.spyOn(globalThis, 'fetch')
		.mockResolvedValueOnce(new Response('png'))
		.mockReturnValueOnce(download.promise);
	const createUrl = vi.spyOn(URL, 'createObjectURL');
	const revokeUrl = vi.spyOn(URL, 'revokeObjectURL');
	cache.loadAuthor('garden', () => true);
	cache.loadAuthor('flora', () => true);
	await vi.waitFor(() => expect(cache.avatar('garden')?.url).toMatch(/^blob:/));
	const source = cache.avatar('garden')?.url;
	const signal = fetchAvatar.mock.calls[1][1]?.signal;
	cache.setOwner('2');
	expect(revokeUrl).toHaveBeenCalledWith(source);
	expect(cache.avatar('garden')).toBeNull();
	expect(signal?.aborted).toBe(true);
	download.resolve(new Response('old'));
	await download.promise;
	expect(cache.avatar('flora')).toBeNull();
	expect(createUrl).toHaveBeenCalledTimes(1);
});

import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { ApiError, api, type FeedPost, type Profile } from '#lib/api/client.js';
import { FeedCache } from '#lib/reader/feed-cache.js';
import Feed from './+page.svelte';
import '../../layout.css';

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('#lib/session.svelte.js', () => ({ getSession }));
vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	beforeNavigate: () => {},
	afterNavigate: () => {}
}));
vi.mock('$app/state', () => ({
	navigating: { type: null },
	page: { url: new URL('https://example.com/feed') }
}));

const first: FeedPost = {
	id: '1',
	authorNickname: 'garden',
	authorName: 'Тихий сад',
	publishedAt: null,
	title: 'Первая публикация',
	teaser: '',
	canRead: true,
	previewThumbnailUrl: null,
	mediaSummary: { images: 0, audio: 0, video: 0, attachments: 0 },
	minimumTierId: null
};
const next = { ...first, id: '2', title: 'Следующая публикация' };

function setup(observe = false) {
	if (!observe) vi.stubGlobal('IntersectionObserver', undefined);
	const readerFeed = new FeedCache();
	readerFeed.setOwner('1');
	getSession.mockReturnValue({ user: { id: '1' }, readerFeed });
	vi.spyOn(api, 'feedAuthors').mockResolvedValue({ authors: [] });
	const feed = vi.spyOn(api, 'feed');
	return feed;
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const avatarMetadata: NonNullable<Profile['avatar']> = {
	url: '/api/v1/authors/garden/images/avatar?v=test',
	contentType: 'image/png',
	sizeBytes: 68,
	width: 1,
	height: 1
};

function mockAuthor(avatar: Profile['avatar']) {
	return vi.spyOn(api, 'author').mockImplementation(async (nickname) => ({
		profile: {
			id: '2',
			nickname,
			displayName: first.authorName,
			description: '',
			avatar: nickname === first.authorNickname ? avatar : null,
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
	}));
}

function cardAvatar(container: HTMLElement, post: FeedPost) {
	return container.querySelector<HTMLElement>(`[data-post-id="${post.id}"] .avatar`);
}

it('loads one image for the visible author and shares the profile with tier labels', async () => {
	await page.viewport(900, 600);
	const offscreen = { ...first, id: '99', authorNickname: 'lake', authorName: 'Лесное озеро' };
	const posts = [
		first,
		{ ...next, minimumTierId: '3' },
		...Array.from({ length: 16 }, (_, index) => ({ ...first, id: String(index + 3) })),
		offscreen
	];
	setup(true).mockResolvedValue({ posts, nextCursor: null });
	const author = mockAuthor(avatarMetadata);
	const download = Promise.withResolvers<Response>();
	const fetchAvatar = vi.spyOn(window, 'fetch').mockReturnValue(download.promise);
	const { container, unmount } = render(Feed);
	await expect.element(page.getByText('Мастерская', { exact: true })).toBeVisible();
	const firstAvatar = cardAvatar(container, first)!;
	const secondAvatar = cardAvatar(container, next)!;
	expect(firstAvatar.textContent.trim()).toBe('ТС');
	const size = firstAvatar.getBoundingClientRect().width;
	const png = Uint8Array.from(
		atob(
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRVEAAAAASUVORK5CYII='
		),
		(char) => char.charCodeAt(0)
	);
	download.resolve(new Response(png, { headers: { 'Content-Type': 'image/png' } }));
	await vi.waitFor(() => {
		const source = firstAvatar.querySelector('img.loaded')?.getAttribute('src');
		expect(source).toMatch(/^blob:/);
		expect(secondAvatar.querySelector('img.loaded')?.getAttribute('src')).toBe(source);
	});
	const source = firstAvatar.querySelector('img')?.getAttribute('src');
	expect(firstAvatar.getBoundingClientRect().width).toBe(size);
	expect(author.mock.calls.map(([nickname]) => nickname)).toEqual(['garden']);
	expect(fetchAvatar.mock.calls.map(([url]) => url)).toEqual([avatarMetadata.url]);

	container.querySelector('[data-post-id="99"]')?.scrollIntoView();
	await vi.waitFor(() =>
		expect(author.mock.calls.map(([nickname]) => nickname)).toEqual(['garden', 'lake'])
	);
	expect(cardAvatar(container, offscreen)?.textContent.trim()).toBe('ЛО');
	expect(fetchAvatar).toHaveBeenCalledTimes(1);
	const revoke = vi.spyOn(URL, 'revokeObjectURL');
	await unmount();
	expect(revoke).toHaveBeenCalledWith(source);
});

it.each([404, 503, 200])(
	'keeps initials for all cards when the avatar fails (%i)',
	async (status) => {
		await page.viewport(900, 600);
		setup(true).mockResolvedValue({ posts: [first, next], nextCursor: null });
		const author = mockAuthor(avatarMetadata);
		const download = Promise.withResolvers<Response>();
		const fetchAvatar = vi.spyOn(window, 'fetch').mockReturnValue(download.promise);
		const { container } = render(Feed);
		await vi.waitFor(() => expect(fetchAvatar).toHaveBeenCalledTimes(1));
		const decodeError =
			status === 200
				? new Promise<Event>((resolve) =>
						container.addEventListener('error', resolve, { capture: true, once: true })
					)
				: undefined;
		download.resolve(
			new Response('invalid image', { status, headers: { 'Content-Type': 'image/png' } })
		);
		await decodeError;
		await vi.waitFor(() => expect(container.querySelector('.avatar img')).toBeNull());
		expect(cardAvatar(container, first)?.textContent.trim()).toBe('ТС');
		expect(cardAvatar(container, next)?.textContent.trim()).toBe('ТС');
		expect(author).toHaveBeenCalledTimes(1);
		expect(fetchAvatar).toHaveBeenCalledTimes(1);
	}
);

it('deduplicates pages and focuses the first new post after the button is pressed', async () => {
	const feed = setup();
	feed
		.mockResolvedValueOnce({ posts: [first], nextCursor: 'next' })
		.mockResolvedValueOnce({ posts: [first, next, next], nextCursor: null });
	const { container } = render(Feed);
	await page.getByRole('button', { name: 'Показать ещё' }).click();
	await expect.element(page.getByRole('link', { name: next.title })).toHaveFocus();
	await expect.element(page.getByRole('list', { name: 'Публикации' })).toBeVisible();
	expect(container.querySelectorAll('li')).toHaveLength(2);
	expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(
		'Загружено ещё 1 публикация'
	);
	await expect.element(page.getByText('Вы дошли до конца')).toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'Найти авторов' }))
		.toHaveAttribute('href', '/authors');
	expect(container.querySelector('button.more')?.hasAttribute('hidden')).toBe(true);
	expect(feed.mock.calls.map(([query]) => query.cursor)).toEqual([undefined, 'next']);
});

it('shows four skeletons and ignores another request while a page is pending', async () => {
	const feed = setup();
	type FeedPage = Awaited<ReturnType<typeof api.feed>>;
	const initial = Promise.withResolvers<FeedPage>();
	const more = Promise.withResolvers<FeedPage>();
	feed.mockReturnValueOnce(initial.promise).mockReturnValueOnce(more.promise);
	const { container } = render(Feed);
	const loading = page.getByRole('status');
	await expect.element(loading).toHaveTextContent('Загружаем ленту…');
	expect(loading.element().querySelectorAll('[aria-hidden="true"]')).toHaveLength(4);
	initial.resolve({ posts: [first], nextCursor: 'next' });
	const button = page.getByRole('button', { name: 'Показать ещё' });
	await button.click();
	await expect.element(button).toHaveAttribute('aria-disabled', 'true');
	container.querySelector<HTMLButtonElement>('button.more')?.click();
	expect(feed).toHaveBeenCalledTimes(2);
	more.resolve({ posts: [next], nextCursor: null });
	await expect.element(page.getByText('Вы дошли до конца')).toBeVisible();
});

it('keeps posts on a 503 and retries the same cursor', async () => {
	const feed = setup();
	feed
		.mockResolvedValueOnce({ posts: [first], nextCursor: 'next' })
		.mockRejectedValueOnce(new ApiError('unavailable', 503))
		.mockResolvedValueOnce({ posts: [next], nextCursor: null });
	render(Feed);
	await page.getByRole('button', { name: 'Показать ещё' }).click();
	await expect.element(page.getByRole('alert')).toHaveTextContent('Лента временно недоступна.');
	await expect.element(page.getByRole('link', { name: first.title })).toBeVisible();
	await page.getByRole('button', { name: 'Повторить' }).click();
	await expect.element(page.getByRole('link', { name: next.title })).toHaveFocus();
	expect(feed.mock.calls.map(([query]) => query.cursor)).toEqual([undefined, 'next', 'next']);
});

it('waits for Retry-After before enabling retry', async () => {
	const feed = setup();
	feed.mockRejectedValueOnce(new ApiError('rate_limited', 429, 1));
	render(Feed);
	const retry = page.getByRole('button', { name: 'Повторить' });
	await expect.element(retry).toBeDisabled();
	expect(feed).toHaveBeenCalledTimes(1);
	await expect.element(retry).toBeEnabled();
});

it('shows the empty state and its two destinations', async () => {
	const feed = setup();
	feed.mockResolvedValueOnce({ posts: [], nextCursor: null });
	render(Feed);
	const empty = page.getByRole('region', { name: 'Здесь появятся публикации ваших авторов' });
	await expect
		.element(empty.getByRole('link', { name: 'Найти авторов' }))
		.toHaveAttribute('href', '/authors');
	await expect
		.element(empty.getByRole('link', { name: 'Мои подписки' }))
		.toHaveAttribute('href', '/subscriptions');
	await expect.element(page.getByText('Вы дошли до конца')).not.toBeInTheDocument();
});

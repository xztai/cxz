import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { ApiError, api, type FeedPost } from '#lib/api/client.js';
import { FeedCache } from '#lib/reader/feed-cache.js';
import Feed from './+page.svelte';
import '../../layout.css';

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('#lib/session.svelte.js', () => ({ getSession }));
vi.mock('$app/navigation', () => ({ beforeNavigate: () => {}, afterNavigate: () => {} }));
vi.mock('$app/state', () => ({ navigating: { type: null } }));

const first: FeedPost = {
	id: '1',
	authorNickname: 'garden',
	authorName: 'Тихий сад',
	publishedAt: null,
	title: 'Первая публикация',
	teaser: '',
	canRead: true,
	minimumTierId: null
};
const next = { ...first, id: '2', title: 'Следующая публикация' };

function setup() {
	vi.stubGlobal('IntersectionObserver', undefined);
	const readerFeed = new FeedCache();
	readerFeed.setOwner('1');
	getSession.mockReturnValue({ user: { id: '1' }, readerFeed });
	const feed = vi.spyOn(api, 'feed');
	return feed;
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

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
	expect(feed.mock.calls.map(([cursor]) => cursor)).toEqual([null, 'next']);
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
	expect(feed.mock.calls.map(([cursor]) => cursor)).toEqual([null, 'next', 'next']);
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
		.toHaveAttribute('href', '/');
	await expect
		.element(empty.getByRole('link', { name: 'Мои подписки' }))
		.toHaveAttribute('href', '/subscriptions');
	await expect.element(page.getByText('Вы дошли до конца')).not.toBeInTheDocument();
});

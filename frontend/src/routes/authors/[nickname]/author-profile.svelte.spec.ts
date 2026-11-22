import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { api, type PostSummary, type Profile, type Tier } from '#lib/api/client.js';
import { minimumPriceNote } from '#lib/reader/billing.js';
import { subscribeHref } from '#lib/reader/requests.js';
import AuthorPostCard from './AuthorPostCard.svelte';
import AuthorPosts from './AuthorPosts.svelte';
import AuthorSubscriptions from './AuthorSubscriptions.svelte';
import AuthorTierCard from './AuthorTierCard.svelte';
import ExpandableDescription from './ExpandableDescription.svelte';

vi.mock('#lib/session.svelte.js', () => ({ getSession: () => ({ ready: true, user: null }) }));

const profile: Profile = {
	id: '4',
	nickname: 'quiet-garden',
	displayName: 'Тихий сад',
	description: '',
	avatar: null,
	cover: null
};
const lines = Array.from({ length: 12 }, (_, index) => `Абзац ${index + 1}`).join('\n\n');
const tier: Tier = {
	id: '2',
	name: 'Оранжерея',
	priceKopecks: 15050,
	position: 1,
	used: false,
	archived: false,
	description: lines
};
const post: PostSummary = {
	id: '5',
	authorNickname: profile.nickname,
	title: 'Зимние эскизы',
	teaser: '<img src="untrusted"> Анонс',
	minimumTierId: null,
	publishedAt: '2026-11-15T10:00:00Z'
};

afterEach(() => vi.restoreAllMocks());

describe('author descriptions', () => {
	it('clamps long plain text and preserves line breaks when expanded', async () => {
		const text = `Первый абзац\n\n<b>Второй абзац</b>\n\n${lines}`;
		const view = await render(ExpandableDescription, {
			text,
			lines: 4,
			moreLabel: 'Показать полностью'
		});
		const more = page.getByRole('button', { name: 'Показать полностью' });
		await expect.element(more).toHaveAttribute('aria-expanded', 'false');
		const paragraph = view.container.querySelector('p')!;
		const collapsedHeight = paragraph.offsetHeight;
		const lineHeight = Number.parseFloat(getComputedStyle(paragraph).lineHeight);
		expect(collapsedHeight).toBeLessThanOrEqual(Math.ceil(lineHeight * 4));
		expect(more.element().getAttribute('aria-controls')).toBe(paragraph.id);
		await more.click();
		const less = page.getByRole('button', { name: 'Свернуть' });
		await expect.element(less).toHaveAttribute('aria-expanded', 'true');
		expect(paragraph.offsetHeight).toBeGreaterThan(collapsedHeight);
		expect(paragraph.textContent).toBe(text);
		expect(paragraph.querySelector('b')).toBeNull();
		expect(getComputedStyle(paragraph).whiteSpace).toBe('pre-wrap');
		await less.click();
		expect(paragraph.offsetHeight).toBe(collapsedHeight);
	});

	it('omits the disclosure for a short bio', async () => {
		await render(ExpandableDescription, {
			text: 'Короткое описание',
			lines: 4,
			moreLabel: 'Подробнее'
		});
		await expect.element(page.getByText('Короткое описание')).toBeVisible();
		await expect.element(page.getByRole('button')).not.toBeInTheDocument();
	});
});

describe('tier card', () => {
	it('keeps the checkout action above a clamped description', async () => {
		const onSubscribe = vi.fn();
		const view = await render(AuthorTierCard, { tier, onSubscribe });
		const more = page.getByRole('button', { name: 'Подробнее' });
		await expect.element(more).toHaveAttribute('aria-expanded', 'false');
		await expect.element(page.getByText(/150,50\s*₽/)).toBeVisible();
		const checkout = page.getByRole('button', { name: /Подписаться на уровень/ });
		const description = view.container.querySelector<HTMLParagraphElement>('p.collapsed')!;
		const collapsedHeight = description.offsetHeight;
		expect(collapsedHeight).toBeLessThanOrEqual(
			Math.ceil(5 * parseFloat(getComputedStyle(description).lineHeight))
		);
		expect(checkout.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
			description.getBoundingClientRect().top
		);
		await more.click();
		expect(description.offsetHeight).toBeGreaterThan(collapsedHeight);
		await checkout.click();
		expect(onSubscribe).toHaveBeenCalledOnce();
	});

	it.each([0, 50])(
		'disables checkout for %i kopecks and explains the minimum',
		async (priceKopecks) => {
			await render(AuthorTierCard, {
				tier: { ...tier, priceKopecks, description: '' },
				subscribeLink: subscribeHref(profile.nickname, tier.id),
				onSubscribe: vi.fn()
			});
			const button = page.getByRole('button', { name: /Недоступно оформление уровня/ });
			await expect.element(button).toBeDisabled();
			await expect.element(button).toHaveAccessibleDescription(minimumPriceNote);
			if (priceKopecks === 0) await expect.element(page.getByText('0 ₽')).toBeVisible();
		}
	);

	it('offers management for the current tier', async () => {
		await render(AuthorTierCard, { tier, isCurrent: true, onSubscribe: vi.fn() });
		await expect.element(page.getByText('Ваш уровень')).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: 'Управлять подпиской' }))
			.toHaveAttribute('href', '/subscriptions');
		await expect.element(page.getByRole('button', { name: /Подписаться/ })).not.toBeInTheDocument();
	});
});

describe('post card and empty sections', () => {
	it.each([
		{ minimumTierId: null, tierName: undefined, label: 'Публично' },
		{ minimumTierId: '2', tierName: 'Оранжерея', label: 'Оранжерея' },
		{ minimumTierId: '3', tierName: undefined, label: 'Закрытый уровень' }
	])('uses the access label $label and one link', async ({ minimumTierId, tierName, label }) => {
		const view = await render(AuthorPostCard, { post: { ...post, minimumTierId }, tierName });
		const link = page.getByRole('link', { name: /Зимние эскизы/ });
		await expect.element(link).toHaveAttribute('href', '/posts/5');
		await expect.element(page.getByText(label, { exact: !minimumTierId })).toBeVisible();
		expect(view.container.querySelectorAll('a').length).toBe(1);
		expect(view.container.querySelector('img')).toBeNull();
		expect(view.container.querySelector('time')?.dateTime).toBe(post.publishedAt);
	});

	it('shows the empty tier section', async () => {
		await render(AuthorSubscriptions, { profile, tiers: [], isOwner: false });
		await expect.element(page.getByText('Автор пока не открыл подписку')).toBeVisible();
	});

	it('shows the empty publication section after loading', async () => {
		vi.spyOn(api, 'authorPosts').mockResolvedValueOnce({ posts: [], hasMore: false });
		await render(AuthorPosts, { nickname: profile.nickname, tiers: [], onMissing: vi.fn() });
		await expect.element(page.getByText('Пока нет публикаций')).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: 'Показать ещё' }))
			.not.toBeInTheDocument();
	});
});

import { expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { FeedPost } from '#lib/api/client.js';
import FeedCard from './FeedCard.svelte';
import '../../layout.css';

const post: FeedPost = {
	id: '4',
	authorNickname: 'garden',
	authorName: 'Тихий сад',
	title: 'Весенние эскизы',
	teaser: 'Заметки из мастерской',
	publishedAt: '2026-11-20T12:00:00Z',
	minimumTierId: '5',
	canRead: false,
	previewThumbnailUrl: null,
	mediaSummary: { images: 0, audio: 0, video: 0, attachments: 0 }
};

it('keeps the original ISO date and the full date and time on the time element', () => {
	const { container } = render(FeedCard, { post });
	const time = container.querySelector('time');
	expect(time?.getAttribute('datetime')).toBe(post.publishedAt);
	expect(time?.title).toBe(
		new Intl.DateTimeFormat('ru', { dateStyle: 'long', timeStyle: 'short' }).format(
			new Date(post.publishedAt!)
		)
	);
});

it('clamps the full title to two lines and the plain text teaser to three', async () => {
	const title = 'С'.repeat(200);
	const teaser = '<b>Тизер</b>\n\n' + 'Т'.repeat(1986);
	const { container } = render(FeedCard, { post: { ...post, title, teaser } });
	const heading = page.getByRole('heading', { level: 2 });
	await expect.element(heading).toHaveTextContent(title);
	const link = heading.getByRole('link');
	await expect.element(link).toHaveAttribute('title', title);
	const text = container.querySelector('article p')!;
	expect(text.textContent).toBe(teaser.replace(/\n+/g, ' '));
	expect(text.children).toHaveLength(0);
	expect(getComputedStyle(link.element()).webkitLineClamp).toBe('2');
	expect(getComputedStyle(text).webkitLineClamp).toBe('3');
});

it('omits an empty teaser and keeps the real teaser and lock for a restricted post', async () => {
	const { container, rerender } = render(FeedCard, {
		post: { ...post, teaser: ' \n ' },
		tiers: new Map([['5', 'Оранжерея']])
	});
	expect(container.querySelector('article p')).toBeNull();
	const label = page.getByText('Оранжерея', { exact: true });
	await expect.element(label).toBeVisible();
	expect(label.element().parentElement?.querySelector('svg')).toBeTruthy();
	await expect
		.element(page.getByRole('link', { name: post.title }))
		.toHaveAccessibleDescription('Нужен уровень Оранжерея');
	await rerender({ post, tiers: undefined });
	await expect.element(page.getByText(post.teaser)).toBeVisible();
	await expect.element(page.getByText('Закрытый пост')).toBeVisible();
});

it('supports keyboard focus and opens the author separately from the rest of the card', async () => {
	const { container } = render(FeedCard, { post });
	const card = page.getByRole('article');
	const author = card.getByRole('link', { name: post.authorName });
	const title = card.getByRole('link', { name: post.title });
	expect(container.querySelector('a a')).toBeNull();
	expect(container.querySelectorAll('a')).toHaveLength(3);
	const destinations: (string | null)[] = [];
	container.addEventListener('click', (event) => {
		event.preventDefault();
		destinations.push((event.target as Element).closest('a')?.getAttribute('href') ?? null);
	});
	(author.element() as HTMLAnchorElement).focus();
	await expect.element(author).toHaveFocus();
	expect(author.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await userEvent.tab();
	await expect.element(title).toHaveFocus();
	expect(getComputedStyle(card.element()).outlineStyle).toBe('solid');
	const upgrade = card.getByRole('link', { name: 'Повысить уровень' });
	await userEvent.tab();
	await expect.element(upgrade).toHaveFocus();
	await author.click();
	await card.click({ position: { x: 6, y: 58 } });
	await upgrade.click();
	expect(destinations).toEqual([
		'/authors/garden',
		'/posts/4',
		'/authors/garden#author-tiers-heading'
	]);
});

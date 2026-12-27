import { test } from '../../../tests/mocked-session.js';
import { expect, type Page } from '@playwright/test';
import type {
	FeedPost,
	Payment,
	PaymentHistory,
	Profile,
	Subscription,
	Tier,
	User
} from '#lib/api/client.js';

const viewer: User = {
	id: '1',
	nickname: 'reader',
	email: 'reader@example.com',
	emailVerified: true,
	isAdmin: false
};
const profile: Profile = {
	id: '2',
	nickname: 'garden',
	displayName: 'Сад',
	description: '',
	avatar: null,
	cover: null
};
const tier: Tier = {
	id: '7',
	name: 'Оранжерея',
	priceKopecks: 15050,
	description: 'Заметки о растениях',
	used: true,
	archived: false
};
const publishedAt = '2026-11-21T08:00:00Z';
const paidUntil = '2026-12-20T09:00:00Z';
const subscription: Subscription = {
	id: '3',
	authorId: profile.id,
	nickname: profile.nickname,
	displayName: profile.displayName,
	tierId: tier.id,
	tierName: tier.name,
	priceKopecks: tier.priceKopecks,
	paidUntil,
	autoRenew: true,
	active: true,
	stoppedReason: '',
	nextTierId: null,
	nextPriceKopecks: null,
	nextTierName: ''
};
const payment: Payment = {
	id: 'test-payment-id',
	agreementId: subscription.id,
	nickname: profile.nickname,
	displayName: profile.displayName,
	tierId: tier.id,
	tierName: tier.name,
	amountKopecks: tier.priceKopecks,
	confirmationUrl: '',
	avatar: null,
	status: 'queued',
	failureCode: '',
	createdAt: publishedAt,
	periodStart: null,
	periodEnd: null,
	renewal: false,
	test: true
};
const authorPath = `/authors/${profile.nickname}`;
const checkoutPath = `${authorPath}/subscribe?tier=${tier.id}`;
const paymentPath = `/payments/${payment.id}`;

async function mockSession(page: Page, user: User | null = viewer) {
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user } }));
	await page.route('**/api/v1/me/feed/authors', (route) =>
		route.fulfill({ json: { authors: [] } })
	);
	await page.route('**/api/v1/auth/csrf', (route) =>
		route.fulfill({ json: { token: 'test-csrf' } })
	);
}

function post(id: string, title: string, minimumTierId: string | null): FeedPost {
	return {
		id,
		authorName: profile.displayName,
		authorNickname: profile.nickname,
		publishedAt,
		title,
		teaser: `Анонс: ${title}`,
		canRead: minimumTierId === null,
		previewThumbnailUrl: null,
		mediaSummary: { images: 0, audio: 0, video: 0, attachments: 0 },
		minimumTierId
	};
}

test('all reader entry points preserve the requested destination for guests', async ({ page }) => {
	await mockSession(page, null);
	let privateRequests = 0;
	await page.route(/\/api\/v1\/me\/(feed|payments|subscriptions)/, async (route) => {
		privateRequests++;
		await route.abort();
	});
	for (const path of ['/feed', '/subscriptions', '/payments', paymentPath, checkoutPath]) {
		await page.goto(path);
		await expect(page).toHaveURL(
			(url) => url.pathname === '/login' && url.searchParams.get('next') === path
		);
	}
	expect(privateRequests).toBe(0);
});

for (const observer of ['available', 'unavailable']) {
	test(`feed shows locked posts and deduplicates cursor pages with IntersectionObserver ${observer}`, async ({
		page
	}) => {
		if (observer === 'unavailable')
			await page.addInitScript(() => {
				Object.defineProperty(window, 'IntersectionObserver', { value: undefined });
			});
		await mockSession(page);
		let authors = 0;
		await page.route(`**/api/v1${authorPath}`, (route) => {
			authors++;
			return route.fulfill({ json: { profile, tiers: [tier] } });
		});
		const locked = post('1', 'Закрытый дневник', tier.id);
		const archived = post('2', 'Из архива', '101');
		const open = post('3', 'Открытая заметка', null);
		const cursors: (string | null)[] = [];
		await page.route(/\/api\/v1\/me\/feed(?:\?|$)/, (route) => {
			const cursor = new URL(route.request().url()).searchParams.get('cursor');
			cursors.push(cursor);
			return route.fulfill({
				json:
					cursor === null
						? { posts: [locked, archived], nextCursor: 'next+cursor' }
						: { posts: [locked, open], nextCursor: null }
			});
		});
		await page.goto('/feed');
		await expect(page.getByText('Оранжерея', { exact: true })).toBeVisible();
		await expect(page.getByRole('link', { name: locked.title })).toHaveAccessibleDescription(
			'Нужен уровень Оранжерея'
		);
		await expect(page.getByText('Закрытый уровень')).toBeVisible();
		await expect(page.getByText('Анонс: Закрытый дневник')).toBeVisible();
		if (observer === 'unavailable')
			await page.getByRole('button', { name: 'Показать ещё' }).click();
		const openLink = page.getByRole('link', { name: 'Открытая заметка' });
		await expect(openLink).toHaveAttribute('href', '/posts/3');
		if (observer === 'available') await expect(openLink).not.toBeFocused();
		await expect(page.getByRole('link', { name: 'Закрытый дневник' })).toHaveCount(1);
		await expect(page.getByText('Вы дошли до конца')).toBeVisible();
		expect(cursors).toEqual([null, 'next+cursor']);
		expect(authors).toBe(1);
	});
}

test('Back restores the loaded feed and its scroll position after opening a post', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.setViewportSize({ width: 768, height: 700 });
	await mockSession(page);
	const posts = Array.from({ length: 24 }, (_, index) => ({
		...post(String(index + 1), `Публикация ${index + 1}`, null),
		teaser: index % 2 ? 'Длинный анонс для переменной высоты карточек. '.repeat(8) : ''
	}));
	const target = posts[17];
	const cursors: (string | null)[] = [];
	await page.route(/\/api\/v1\/me\/feed(?:\?|$)/, (route) => {
		const cursor = new URL(route.request().url()).searchParams.get('cursor');
		cursors.push(cursor);
		return route.fulfill({
			json:
				cursor === null
					? { posts: posts.slice(0, 12), nextCursor: 'second' }
					: { posts: posts.slice(12), nextCursor: null }
		});
	});
	await page.route(`**/api/v1/posts/${target.id}`, (route) =>
		route.fulfill({
			json: {
				post: { ...target, minimumTierName: null, bodyHtml: '<p>Текст поста</p>', media: [] }
			}
		})
	);
	await page.route(`**/api/v1${authorPath}`, (route) =>
		route.fulfill({ json: { profile, tiers: [] } })
	);
	await page.route(`**/api/v1/posts/${target.id}/discussion**`, (route) =>
		route.fulfill({
			json: {
				summary: { liked: false, likeCount: 0, commentCount: 0 },
				comments: [],
				nextCursor: null
			}
		})
	);

	await page.goto('/feed');
	const more = page.getByRole('button', { name: 'Показать ещё' });
	await more.evaluate((node) => node.scrollIntoView({ behavior: 'instant' }));
	const link = page.getByRole('link', { name: target.title });
	await expect(link).toBeAttached();
	await link.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
	const offset = await link.evaluate((node) => node.getBoundingClientRect().top);
	const scroll = await page.evaluate(() => window.scrollY);
	await link.click();
	await expect(page.getByRole('heading', { name: target.title, level: 1 })).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL('/feed');
	await expect(page.getByRole('list', { name: 'Публикации' }).locator('li')).toHaveCount(24);
	await expect
		.poll(() => link.evaluate((node) => node.getBoundingClientRect().top))
		.toBeCloseTo(offset, 0);
	expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(scroll, 0);
	expect(cursors).toEqual([null, 'second']);
	expect(
		await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
	).not.toContain(target.title);
});

test('filters reset the cursor and Back restores the filtered feed on mobile', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await page.addInitScript(() => {
		const observe = IntersectionObserver.prototype.observe;
		IntersectionObserver.prototype.observe = function (target) {
			if (!target.matches('button.more')) observe.call(this, target);
		};
	});
	await mockSession(page);
	const authors = [
		{ nickname: profile.nickname, displayName: profile.displayName, avatar: null },
		...['lake', 'field', 'forest', 'coast'].map((nickname) => ({
			nickname,
			displayName: `Мастерская ${nickname}`,
			avatar: null
		}))
	];
	await page.route('**/api/v1/me/feed/authors', (route) => route.fulfill({ json: { authors } }));
	const previewUrl = '/api/v1/media/10/thumbnail';
	const locked = {
		...post('1', 'Закрытая запись', tier.id),
		minimumTierName: tier.name,
		mediaSummary: { images: 4, audio: 0, video: 1, attachments: 2 }
	};
	const open = {
		...post('2', 'Доступная запись', null),
		previewThumbnailUrl: previewUrl
	};
	const next = post('3', 'Следующая доступная запись', null);
	const queries: Array<Record<string, string>> = [];
	await page.route(/\/api\/v1\/me\/feed(?:\?|$)/, (route) => {
		const query = Object.fromEntries(new URL(route.request().url()).searchParams);
		queries.push(query);
		let result: { posts: FeedPost[]; nextCursor: string | null } = {
			posts: [locked, open],
			nextCursor: 'unfiltered'
		};
		if (query.author === 'coast') result = { posts: [], nextCursor: null };
		else if (query.accessibleOnly === 'true') {
			result = query.cursor
				? { posts: [next], nextCursor: null }
				: { posts: [open], nextCursor: 'next+filtered' };
		}
		return route.fulfill({ json: result });
	});
	await page.route(`**${previewUrl}`, (route) =>
		route.fulfill({
			contentType: 'image/png',
			body: Buffer.from(
				'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRVEAAAAASUVORK5CYII=',
				'base64'
			)
		})
	);
	await page.route(`**/api/v1${authorPath}`, (route) =>
		route.fulfill({ json: { profile, tiers: [tier] } })
	);
	await page.route(`**/api/v1/posts/${next.id}`, (route) =>
		route.fulfill({
			json: { post: { ...next, minimumTierName: null, bodyHtml: '<p>Текст</p>', media: [] } }
		})
	);

	await page.goto('/feed');
	const filters = page.getByRole('group', { name: 'Фильтры ленты', exact: true });
	const allAuthors = filters.getByRole('button', {
		name: 'Все авторы',
		exact: true,
		expanded: false
	});
	const authorsList = filters.getByRole('list', { name: 'Авторы', exact: true });
	const search = filters.getByRole('searchbox', { name: 'Найти автора' });
	await allAuthors.press('Enter');
	await expect(search).toBeFocused();
	await expect(authorsList.getByRole('button', { name: 'Все авторы' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await search.fill('несуществующий автор');
	await expect(filters.getByText('Авторы не найдены')).toBeVisible();
	await search.press('Escape');
	await expect(authorsList).toBeHidden();
	await expect(allAuthors).toBeFocused();
	const lockedCard = page.getByRole('article').filter({ hasText: locked.title });
	await expect(lockedCard).toHaveCSS('background-color', 'rgb(255, 255, 255)');
	await expect(lockedCard.getByRole('list', { name: 'Вложения' }).getByRole('listitem')).toHaveText(
		['4 фото', '1 видео', '2 файла']
	);
	await expect(lockedCard.locator('.preview')).toHaveCount(0);
	const preview = page.locator(`img[src="${previewUrl}"]`);
	await expect(preview).toHaveAttribute('loading', 'lazy');
	await preview.scrollIntoViewIfNeeded();
	await expect
		.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
		.toBe(1);
	await lockedCard.getByRole('link', { name: 'Повысить уровень' }).click();
	await expect(page).toHaveURL(`${authorPath}#author-tiers-heading`);
	await expect(
		page.getByRole('heading', { name: 'Уровни подписки', exact: true })
	).toBeInViewport();
	await page.goBack();

	const garden = filters.getByRole('button', {
		name: profile.displayName,
		exact: true,
		expanded: false
	});
	const accessible = page.getByRole('switch', { name: 'Только доступные' });
	await allAuthors.press('Enter');
	await search.fill('СаД');
	const gardenOption = authorsList.getByRole('button', { name: profile.displayName, exact: true });
	await expect(authorsList.getByRole('button')).toHaveCount(1);
	await search.press('ArrowDown');
	await expect(gardenOption).toBeFocused();
	await gardenOption.press('Enter');
	await expect(page).toHaveURL('/feed?author=garden');
	await expect(garden).toBeFocused();
	await accessible.click();
	await expect(page).toHaveURL('/feed?author=garden&accessible=1');
	await expect(lockedCard).toHaveCount(0);
	await page.getByRole('button', { name: 'Показать ещё' }).click();
	await page.getByRole('link', { name: next.title, exact: true }).click();
	await expect(page.getByRole('heading', { name: next.title, level: 1 })).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL('/feed?author=garden&accessible=1');
	await expect(garden).toBeVisible();
	await expect(accessible).toBeChecked();
	await expect(page.getByRole('link', { name: next.title, exact: true })).toBeVisible();
	expect(queries).toEqual([
		{},
		{ author: 'garden' },
		{ author: 'garden', accessibleOnly: 'true' },
		{ author: 'garden', accessibleOnly: 'true', cursor: 'next+filtered' }
	]);

	await filters.getByRole('button', { name: 'Сбросить фильтр по автору' }).click();
	await expect(page).toHaveURL('/feed?accessible=1');
	await expect(accessible).toBeChecked();
	await allAuthors.click();
	await search.fill('@COAST');
	await authorsList.getByRole('button', { name: 'Мастерская coast' }).click();
	await expect(page.getByRole('heading', { name: 'Постов пока нет' })).toBeVisible();
	await expect(page.getByText('Попробуйте изменить фильтры')).toBeVisible();
	await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
	await expect(page).toHaveURL('/feed');
	await expect(lockedCard).toBeVisible();
	expect(queries.slice(-2)).toEqual([{ author: 'coast', accessibleOnly: 'true' }, {}]);
});

test('subscription cancellation reloads the list and clears the saved feed', async ({ page }) => {
	await mockSession(page);
	let canceled = false;
	let feedRequests = 0;
	const publication = post('1', 'Эскизы в саду', null);
	await page.route('**/api/v1/me/feed', (route) => {
		feedRequests++;
		return route.fulfill({ json: { posts: [publication], nextCursor: null } });
	});
	await page.route('**/api/v1/me/subscriptions?offset=0', (route) =>
		route.fulfill({
			json: {
				subscriptions: [
					{ ...subscription, autoRenew: !canceled, stoppedReason: canceled ? 'canceled' : '' }
				],
				hasMore: false,
				paymentsEnabled: true
			}
		})
	);
	await page.route('**/api/v1/me/subscriptions/3/cancel', (route) => {
		expect(route.request().method()).toBe('POST');
		expect(route.request().headers()['x-csrf-token']).toBe('test-csrf');
		canceled = true;
		return route.fulfill({
			json: { message: 'Автопродление отключено. Оплаченный доступ сохранён.' }
		});
	});

	await page.goto('/feed');
	await expect(page.getByRole('link', { name: publication.title })).toBeVisible();
	await page
		.getByRole('navigation', { name: 'Раздел читателя' })
		.getByRole('link', { name: 'Мои подписки' })
		.click();
	await page.getByRole('button', { name: /Отключить автопродление.*Сад/ }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText(/Доступ сохранится до/)).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Не отменять' })).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await expect(dialog.getByRole('button', { name: 'Отключить автопродление' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	const trigger = page.getByRole('button', { name: /Отключить автопродление.*Сад/ });
	await expect(trigger).toBeFocused();
	await trigger.click();
	await dialog.getByRole('button', { name: 'Отключить автопродление' }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByText('Вы отменили автопродление.')).toBeVisible();
	await expect(page.getByRole('article', { name: profile.displayName })).toBeFocused();
	await expect(
		page.getByText('Автопродление отключено. Оплаченный доступ сохранён.')
	).toBeVisible();
	await page.goBack();
	await expect(page.getByRole('link', { name: publication.title })).toBeVisible();
	expect(feedRequests).toBe(2);
});

test('changing tiers loads the new price and waits for a second confirmation', async ({ page }) => {
	await mockSession(page);
	let attempts = 0;
	let scheduled = false;
	const nextTier = { ...tier, id: '8', name: 'Питомник' };
	await page.route('**/api/v1/me/subscriptions?offset=0', (route) =>
		route.fulfill({
			json: {
				subscriptions: [
					{
						...subscription,
						...(scheduled
							? { nextTierId: nextTier.id, nextTierName: nextTier.name, nextPriceKopecks: 19099 }
							: {})
					}
				],
				hasMore: false,
				paymentsEnabled: true
			}
		})
	);
	await page.route(`**/api/v1${authorPath}`, (route) =>
		route.fulfill({
			json: { profile, tiers: [{ ...nextTier, priceKopecks: attempts ? 19099 : 17950 }, tier] }
		})
	);
	await page.route('**/api/v1/me/subscriptions/3/tier', (route) => {
		expect(route.request().method()).toBe('PUT');
		expect(route.request().headers()['x-csrf-token']).toBe('test-csrf');
		expect(route.request().postDataJSON()).toEqual({
			tierId: nextTier.id,
			priceKopecks: attempts ? 19099 : 17950
		});
		if (attempts++ === 0)
			return route.fulfill({ status: 409, json: { error: { code: 'price_changed' } } });
		scheduled = true;
		return route.fulfill({
			json: { message: 'Уровень изменится со следующего оплаченного периода.' }
		});
	});
	await page.goto('/subscriptions');
	await page.getByRole('button', { name: /Сменить уровень.*Сад/ }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('radio', { name: /Питомник/ }).check();
	await dialog.getByRole('button', { name: 'Подтвердить' }).click();
	await expect(dialog.getByRole('alert')).toHaveText(/Цена изменилась, теперь 190,99\s*₽/);
	expect(attempts).toBe(1);
	await dialog.getByRole('button', { name: 'Подтвердить' }).click();
	await expect(page.getByText(/Со следующего периода: Питомник/)).toBeVisible();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole('button', { name: /Сменить уровень.*Сад/ })).toBeFocused();
});

test('subscription pagination honors Retry-After, preserves the order and focuses the new card', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await mockSession(page);
	const older: Subscription = {
		...subscription,
		id: '2',
		displayName: 'Лесная студия',
		autoRenew: false,
		active: false
	};
	const offsets: string[] = [];
	let authorRequests = 0;
	await page.route(`**/api/v1${authorPath}`, (route) => {
		authorRequests++;
		return route.fulfill({ json: { profile, tiers: [tier] } });
	});
	await page.route('**/api/v1/me/subscriptions?offset=*', (route) => {
		const offset = new URL(route.request().url()).searchParams.get('offset') ?? '';
		offsets.push(offset);
		if (offsets.length === 1)
			return route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} });
		if (offsets.length === 3)
			return route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } });
		return route.fulfill({
			json: {
				subscriptions: offset === '0' ? [subscription] : [subscription, older],
				hasMore: offset === '0',
				paymentsEnabled: true
			}
		});
	});
	await page.goto('/subscriptions');
	await expect(page).toHaveTitle('Мои подписки — etheyl');
	const retry = page.getByRole('button', { name: 'Повторить' });
	await expect(retry).toBeDisabled();
	await expect(retry).toBeEnabled();
	await retry.click();
	await expect(page.getByText('Тестовый магазин: списания не настоящие')).toHaveCount(0);
	await page.getByRole('button', { name: 'Показать ещё' }).click();
	await expect(page.getByRole('alert')).toContainText('временно недоступен');
	await expect(page.getByRole('article', { name: profile.displayName })).toBeVisible();
	await retry.click();
	await expect(page.getByRole('article', { name: older.displayName })).toBeFocused();
	await expect(page.getByRole('article')).toHaveCount(2);
	await expect(page.getByRole('article').first()).toHaveAccessibleName(profile.displayName);
	expect(offsets).toEqual(['0', '0', '1', '1']);
	expect(authorRequests).toBe(1);
});

test('reader tabs share the surface and keep the section active in the header', async ({
	page
}) => {
	await mockSession(page);
	await page.route('**/api/v1/me/feed', (route) =>
		route.fulfill({ json: { posts: [], nextCursor: null } })
	);
	await page.route('**/api/v1/me/subscriptions?offset=0', (route) =>
		route.fulfill({ json: { subscriptions: [], hasMore: false, paymentsEnabled: true } })
	);
	await page.route('**/api/v1/me/payments?offset=0', (route) =>
		route.fulfill({
			json: { payments: [{ ...payment, tierName: tier.name }], hasMore: false }
		})
	);
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) =>
		route.fulfill({ json: { payment: { ...payment, status: 'succeeded' } } })
	);
	const header = page.locator('main header');
	const nav = header.getByRole('navigation', { name: 'Раздел читателя' });
	const primaryFeed = page.locator('.desktop-navigation a[href="/feed"]');
	for (const width of [360, 768, 1280]) {
		await page.setViewportSize({ width, height: 800 });
		await page.goto('/feed');
		const surface = page.locator('.reader-surface');
		const original = await surface.evaluateHandle((element) => element);
		for (const [path, active] of [
			['/feed', 'Лента'],
			['/subscriptions', 'Мои подписки'],
			['/payments', 'Платежи']
		]) {
			if (path !== '/feed') await nav.getByRole('link', { name: active, exact: true }).click();
			await expect(page).toHaveURL(path);
			await expect(header.getByRole('heading', { level: 1, name: active })).toHaveClass(/sr-only/);
			await expect(nav.getByRole('link', { name: active, exact: true })).toHaveAttribute(
				'aria-current',
				'page'
			);
			await expect(primaryFeed).toHaveAttribute(
				'aria-current',
				path === '/feed' ? 'page' : 'location'
			);
			await expect(surface).toHaveCSS('background-color', 'rgb(247, 248, 252)');
			expect(await surface.evaluate((element, previous) => element === previous, original)).toBe(
				true
			);
			await expect(page.getByText('Тестовый магазин: списания не настоящие')).toHaveCount(0);
		}
		const card = page.locator('.history-card');
		await expect(card.getByRole('table', { name: 'История платежей' })).toBeVisible();
		await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)');
		await expect(card).toHaveCSS('border-top-width', '1px');
		await page.getByRole('link', { name: /Платёж от/ }).click();
		await expect(page).toHaveURL(paymentPath);
		await expect(header.getByRole('heading', { level: 1, name: 'Статус платежа' })).toBeVisible();
		await expect(nav.getByRole('link', { name: 'Платежи', exact: true })).toHaveAttribute(
			'aria-current',
			'page'
		);
	}
});

test('a queued checkout stays on the payment page when the dialog unmounts', async ({ page }) => {
	await mockSession(page);
	await page.route(`**/api/v1${authorPath}`, (route) =>
		route.fulfill({ json: { profile, tiers: [tier] } })
	);
	await page.route('**/api/v1/billing/checkout', (route) =>
		route.fulfill({ status: 202, json: { payment } })
	);
	const confirmationUrl = 'https://yoomoney.ru/checkout';
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) =>
		route.fulfill({ json: { payment: { ...payment, status: 'pending', confirmationUrl } } })
	);
	await page.goto(checkoutPath);
	await page.getByRole('button', { name: 'Перейти к оплате' }).click();
	await expect(page.getByRole('link', { name: 'Продолжить оплату' })).toHaveAttribute(
		'href',
		confirmationUrl
	);
	await expect(page).toHaveURL(paymentPath);
});

test('checkout handles a disabled selection and an existing invoice without redirecting', async ({
	page
}) => {
	await mockSession(page);
	const free = { ...tier, id: '9', name: 'Бесплатные заметки', priceKopecks: 0 };
	const alternate = { ...tier, id: '8', name: 'Саженцы', priceKopecks: 10000 };
	await page.route(`**/api/v1${authorPath}`, (route) =>
		route.fulfill({ json: { profile, tiers: [tier, alternate, free] } })
	);
	let requests = 0;
	await page.route('**/api/v1/billing/checkout', (route) => {
		if (requests++ === 0)
			return route.fulfill({ status: 422, json: { error: { code: 'invalid_price' } } });
		return route.fulfill({
			status: 202,
			json: {
				payment: {
					...payment,
					nickname: 'potter',
					displayName: 'Пётр Гончаров',
					tierId: '10',
					tierName: 'Керамика',
					status: 'pending',
					confirmationUrl: 'https://yoomoney.ru/checkout'
				}
			}
		});
	});
	await page.goto(`${authorPath}/subscribe?tier=9`);
	const submit = page.getByRole('button', { name: 'Перейти к оплате' });
	await expect(page.getByRole('radio', { name: /Бесплатные заметки/ })).toBeDisabled();
	await expect(page.getByText('Тестовый магазин: списания не настоящие')).toHaveCount(0);
	await expect(submit).toBeDisabled();
	await page.getByRole('radio', { name: /Оранжерея/ }).check();
	await submit.click();
	await expect(page.getByRole('alert')).toHaveText('Этот уровень нельзя оформить');
	await expect(page.getByRole('radio', { name: /Оранжерея/ })).not.toBeChecked();
	await expect(submit).toBeDisabled();
	await page.getByRole('radio', { name: /Саженцы/ }).check();
	await submit.click();
	await expect(page.getByText(/У вас уже есть неоплаченный счёт на 150,50\s*₽/)).toBeVisible();
	await expect(page.getByText('Автор счёта: Пётр Гончаров')).toBeVisible();
	await expect(page.getByText('Счёт на уровень Керамика')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Продолжить оплату' })).toBeEnabled();
	await expect(page.getByRole('link', { name: 'К платежам' })).toHaveAttribute('href', '/payments');
	await expect(page).toHaveURL(`${authorPath}/subscribe?tier=9`);
});

test('checkout uses the protected payment detail on provider return and the form resets on Back', async ({
	page
}) => {
	await mockSession(page);
	await page.route(`**/api/v1${authorPath}`, (route) =>
		route.fulfill({ json: { profile, tiers: [tier] } })
	);
	const confirmationUrl = 'https://yoomoney.ru/checkout';
	await page.route(confirmationUrl, (route) =>
		route.fulfill({ body: 'Тестовый шлюз', contentType: 'text/plain' })
	);
	let polls = 0;
	let historyRequests = 0;
	let paid = false;
	const locked = { ...post('1', 'Садовый дневник', tier.id), minimumTierName: tier.name };
	await page.route(`**/api/v1${authorPath}/posts?*`, (route) =>
		route.fulfill({ json: { posts: [locked], hasMore: false } })
	);
	await page.route('**/api/v1/posts/1', (route) =>
		route.fulfill({
			json: {
				post: {
					...locked,
					canRead: paid,
					...(paid ? { bodyHtml: '<p>Запись из закрытого дневника</p>', media: [] } : {})
				}
			}
		})
	);
	await page.route('**/api/v1/posts/1/discussion**', (route) =>
		route.fulfill({
			json: {
				summary: { liked: false, likeCount: 0, commentCount: 0 },
				comments: [],
				nextCursor: null
			}
		})
	);
	await page.route('**/api/v1/me/subscriptions?*', (route) =>
		route.fulfill({
			json: { subscriptions: paid ? [subscription] : [], hasMore: false, paymentsEnabled: true }
		})
	);
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) => {
		paid = ++polls >= 2;
		return route.fulfill({
			json: { payment: { ...payment, status: paid ? 'succeeded' : 'pending' } }
		});
	});
	await page.route(/\/api\/v1\/me\/payments(?:\?|$)/, (route) => {
		historyRequests++;
		return route.abort();
	});
	await page.route('**/api/v1/billing/checkout', (route) => {
		expect(route.request().postDataJSON()).toEqual({
			tierId: tier.id,
			priceKopecks: tier.priceKopecks,
			autoRenew: true
		});
		return route.fulfill({
			status: 202,
			json: { payment: { ...payment, status: 'pending', confirmationUrl } }
		});
	});

	await page.goto('/posts/1');
	await expect(page.getByRole('heading', { name: `Нужен уровень «${tier.name}»` })).toBeVisible();
	await expect(page.getByText('Запись из закрытого дневника')).toHaveCount(0);

	await page.goto(checkoutPath);
	const checkbox = page.getByRole('checkbox', { name: /Автопродление/ });
	await expect(checkbox).not.toBeChecked();
	await checkbox.check();
	await page.getByRole('button', { name: 'Перейти к оплате' }).click();
	await expect(page).toHaveURL(confirmationUrl);
	await page.goBack();
	await expect(checkbox).not.toBeChecked();
	await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toBeEnabled();
	await page.goto(`/account/payments/${payment.id}`);
	await expect(page).toHaveURL(paymentPath);
	await expect(page.getByRole('heading', { name: 'Проверяем платёж' })).toBeVisible();
	await expect(page).toHaveTitle('Проверяем платёж — etheyl');
	await expect(page.getByRole('heading', { name: 'Оплачено' })).toBeVisible();
	await expect(page).toHaveTitle('Оплачено — etheyl');
	await expect(page.getByText(tier.name, { exact: true })).toBeVisible();
	expect(historyRequests).toBe(0);
	await expect(page.getByRole('link', { name: 'Открыть ленту' })).toHaveAttribute('href', '/feed');
	await page.getByRole('link', { name: 'Перейти к автору' }).click();
	await expect(page).toHaveURL(authorPath);
	await page.getByRole('link', { name: locked.title }).click();
	await expect(page.getByText('Запись из закрытого дневника')).toBeVisible();
	await page.goto('/subscriptions');
	await expect(page.getByRole('article', { name: profile.displayName })).toBeVisible();
});

test('direct payment and reload use its avatar and tier, then retry selects its exact tier ID', async ({
	page
}) => {
	await mockSession(page);
	const requests: string[] = [];
	const apiPath = `/api/v1/me/payments/${payment.id}`;
	const image = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRVEAAAAASUVORK5CYII=',
		'base64'
	);
	const avatar: NonNullable<Payment['avatar']> = {
		url: `/api/v1${authorPath}/images/avatar?v=test`,
		contentType: 'image/png',
		sizeBytes: image.length,
		width: 1,
		height: 1
	};
	await page.route(
		(url) => url.pathname + url.search === avatar.url,
		(route) => route.fulfill({ contentType: avatar.contentType, body: image })
	);
	await page.route(/\/api\/v1\/me\/payments(?:\?|\/|$)/, (route) => {
		const { pathname, search } = new URL(route.request().url());
		requests.push(pathname + search);
		if (pathname === apiPath)
			return route.fulfill({
				json: { payment: { ...payment, avatar, status: 'canceled', tierName: 'Старое название' } }
			});
		return route.abort();
	});
	let authorRequests = 0;
	await page.route(`**/api/v1${authorPath}`, (route) => {
		authorRequests++;
		return route.fulfill({
			json: { profile, tiers: [{ ...tier, id: '8', priceKopecks: 20000 }, tier] }
		});
	});

	const retry = page.getByRole('link', { name: 'Повторить оплату' });
	const authorImage = page.getByRole('link', { name: profile.displayName }).locator('img');
	await page.goto(paymentPath);
	await expect(retry).toHaveAttribute('href', checkoutPath);
	await expect(page.getByText('Старое название', { exact: true })).toBeVisible();
	await expect(authorImage).toHaveAttribute('src', avatar.url);
	await expect(authorImage).toHaveCSS('opacity', '1');
	expect(requests).toEqual([apiPath]);
	await page.reload();
	await expect(retry).toHaveAttribute('href', checkoutPath);
	await expect(authorImage).toHaveCSS('opacity', '1');
	expect(requests).toEqual([apiPath, apiPath]);
	expect(authorRequests).toBe(0);

	await retry.click();
	await expect(page).toHaveURL(checkoutPath);
	await expect(
		page.getByRole('radio').and(page.locator(`input[value="${tier.id}"]`))
	).toBeChecked();
	await expect(page.getByRole('radio').and(page.locator('input[value="8"]'))).not.toBeChecked();
});

for (const archived of [true, false]) {
	test(`retry leaves checkout unselected for ${archived ? 'an archived' : 'a missing'} tier`, async ({
		page
	}) => {
		await mockSession(page);
		const unavailable = { ...tier, id: '8', name: 'Архивный уровень', archived: true };
		await page.route(`**/api/v1${authorPath}`, (route) =>
			route.fulfill({ json: { profile, tiers: archived ? [tier, unavailable] : [tier] } })
		);
		await page.route(`**/api/v1/me/payments/${payment.id}`, (route) =>
			route.fulfill({
				json: {
					payment: {
						...payment,
						status: 'canceled',
						tierId: unavailable.id,
						tierName: unavailable.name
					}
				}
			})
		);
		await page.goto(paymentPath);
		await page.getByRole('link', { name: 'Повторить оплату' }).click();
		await expect(page).toHaveURL(`${authorPath}/subscribe?tier=${unavailable.id}`);
		const dialog = page.getByRole('dialog', { name: 'Оформить подписку' });
		await expect(dialog.getByRole('radio', { name: /Оранжерея/ })).toBeVisible();
		await expect(dialog.locator('input[type="radio"]:checked')).toHaveCount(0);
		await expect(dialog.getByRole('button', { name: 'Перейти к оплате' })).toBeDisabled();
		await expect(dialog.getByRole('alert')).toHaveCount(0);
	});
}

test('a successful payment invalidates the saved access labels in the feed', async ({ page }) => {
	await mockSession(page);
	const locked = post('1', 'Садовый дневник', tier.id);
	let feedRequests = 0;
	await page.route('**/api/v1/me/feed', (route) => {
		feedRequests++;
		return route.fulfill({
			json: { posts: [{ ...locked, canRead: feedRequests > 1 }], nextCursor: null }
		});
	});
	await page.route(`**/api/v1${authorPath}`, (route) =>
		route.fulfill({ json: { profile, tiers: [tier] } })
	);
	const history: PaymentHistory = {
		...payment,
		nickname: profile.nickname,
		displayName: profile.displayName,
		tierName: tier.name
	};
	await page.route('**/api/v1/me/payments?offset=0', (route) =>
		route.fulfill({ json: { payments: [history], hasMore: false } })
	);
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) =>
		route.fulfill({ json: { payment: { ...payment, status: 'succeeded' } } })
	);

	await page.goto('/feed');
	await expect(page.getByRole('link', { name: locked.title })).toHaveAccessibleDescription(
		'Нужен уровень Оранжерея'
	);
	await page
		.getByRole('navigation', { name: 'Раздел читателя' })
		.getByRole('link', { name: 'Платежи' })
		.click();
	await page.getByRole('link', { name: /Платёж от/ }).click();
	await expect(page.getByRole('heading', { name: 'Оплачено' })).toBeVisible();
	await page.goBack();
	await expect(page.getByRole('heading', { name: 'Платежи' })).toBeVisible();
	await page.goBack();
	await expect(page.locator('article').getByText(tier.name, { exact: true })).toBeVisible();
	expect(feedRequests).toBe(2);
});

test('payment history honors Retry-After, deduplicates offsets and opens a row on mobile', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await mockSession(page);
	await page.route(`**/api/v1${authorPath}`, (route) =>
		route.fulfill({ json: { profile, tiers: [tier] } })
	);
	const record: PaymentHistory = {
		...payment,
		nickname: profile.nickname,
		displayName: profile.displayName,
		tierName: tier.name
	};
	const offsets: string[] = [];
	await page.route('**/api/v1/me/payments?*', (route) => {
		const offset = new URL(route.request().url()).searchParams.get('offset') ?? '';
		offsets.push(offset);
		if (offsets.length === 1)
			return route.fulfill({ status: 429, headers: { 'Retry-After': '2' }, json: {} });
		return route.fulfill({
			json: {
				payments: offset === '0' ? [record] : [record, { ...record, id: 'old-payment' }],
				hasMore: offset === '0'
			}
		});
	});
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) =>
		route.fulfill({
			json: { payment: { ...payment, status: 'review' } }
		})
	);
	await page.goto('/payments');
	const retry = page.getByRole('button', { name: 'Повторить' });
	await expect(retry).toBeDisabled();
	await expect(retry).toBeEnabled();
	await retry.click();
	await page.getByRole('button', { name: 'Показать ещё' }).click();
	await expect(page.getByRole('link', { name: /Платёж от/ })).toHaveCount(2);
	await expect(page.locator('a[href="/payments/old-payment"]')).toBeFocused();
	await expect(page.getByText('Загружено ещё 1 платёж')).toBeAttached();
	const cell = page
		.getByRole('row')
		.filter({ has: page.locator(`a[href="${paymentPath}"]`) })
		.getByRole('cell', { name: '150,50 ₽', exact: true });
	await cell.scrollIntoViewIfNeeded();
	const box = (await cell.boundingBox())!;
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await expect(page).toHaveURL(paymentPath);
	await expect(page.getByRole('heading', { name: 'Платёж на проверке' })).toBeVisible();
	await expect(page.getByText('Тестовый магазин: списания не настоящие')).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Перейти к автору' })).toBeVisible();
	expect(offsets).toEqual(['0', '0', '1']);
});

test('malformed, missing and foreign payment IDs use the shared 404', async ({ page }) => {
	await mockSession(page);
	let requests = 0;
	await page.route('**/api/v1/me/payments/*', (route) => {
		requests++;
		return route.fulfill({ status: 404, json: { error: { code: 'not_found' } } });
	});

	const malformed = await page.goto('/payments/not.a.payment');
	expect(malformed?.status()).toBe(404);
	await expect(page.getByRole('heading', { name: /404 Страница не найдена/ })).toBeVisible();
	expect(requests).toBe(0);

	for (const id of ['missing-payment', 'foreign-payment']) {
		await page.goto(`/payments/${id}`);
		await expect(page).toHaveURL('/404');
		await expect(page.getByRole('heading', { name: /404 Страница не найдена/ })).toBeVisible();
		await expect(page).toHaveTitle('404 — Страница не найдена — etheyl');
	}
	expect(requests).toBe(2);
});

test('a pending payment slows down, stops checking, and allows a manual check', async ({
	page
}) => {
	await page.clock.install();
	await mockSession(page);
	await page.route('**/api/v1/me/payments?*', (route) =>
		route.fulfill({ json: { payments: [], hasMore: false } })
	);
	let checks = 0;
	let confirmed = false;
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) => {
		checks++;
		return route.fulfill({
			json: { payment: { ...payment, status: confirmed ? 'succeeded' : 'pending' } }
		});
	});
	await page.goto(paymentPath);
	const status = page.getByRole('status').filter({
		has: page.getByRole('heading', { name: 'Проверяем платёж', level: 2 })
	});
	await expect(status).toContainText('Страница обновится сама.');
	await page.clock.fastForward(60_000);
	await expect(status).toContainText('Проверяем дольше обычного.');
	await page.clock.fastForward(540_000);
	const retry = page.getByRole('button', { name: 'Проверить ещё раз' });
	await expect(retry).toBeEnabled();
	const stopped = checks;
	await page.clock.fastForward(30_000);
	expect(checks).toBe(stopped);
	confirmed = true;
	await retry.click();
	await expect(page).toHaveTitle('Оплачено — etheyl');
	expect(checks).toBe(stopped + 1);
});

test('a payment request with an expired session returns to login', async ({ page }) => {
	let signedIn = true;
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: signedIn ? viewer : null } })
	);
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) => {
		signedIn = false;
		return route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } });
	});
	await page.goto(paymentPath);
	await expect(page).toHaveURL(
		(url) => url.pathname === '/login' && url.searchParams.get('next') === paymentPath
	);
});

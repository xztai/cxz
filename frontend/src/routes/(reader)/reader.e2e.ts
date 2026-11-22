import { expect, test, type Page } from '@playwright/test';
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
	archived: false,
	position: 1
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
	amountKopecks: tier.priceKopecks,
	confirmationUrl: '',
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
		await expect(page.getByText('Нужен уровень Оранжерея')).toBeVisible();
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
	const nextTier = { ...tier, id: '8', name: 'Питомник', position: 2 };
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
			json: { profile, tiers: [tier, { ...nextTier, priceKopecks: attempts ? 19099 : 17950 }] }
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

test('reader navigation follows the heading and history omits the test store banner', async ({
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
		route.fulfill({ json: { payments: [], hasMore: false } })
	);
	await page.setViewportSize({ width: 768, height: 800 });
	await page.goto('/feed');
	const header = page.locator('main header');
	const nav = header.getByRole('navigation', { name: 'Раздел читателя' });
	for (const [name, title] of [
		['Лента', 'Лента'],
		['Мои подписки', 'Мои подписки'],
		['Платежи', 'Платежи']
	]) {
		const link = nav.getByRole('link', { name, exact: true });
		await link.click();
		await expect(header.getByRole('heading', { level: 1, name: title })).toBeVisible();
		await expect(link).toHaveAttribute('aria-current', 'page');
	}
	await expect(page).toHaveTitle('Платежи — etheyl');
	await expect(page.getByText('Тестовый магазин: списания не настоящие')).toHaveCount(0);
});

test('checkout handles a disabled selection and an existing invoice without redirecting', async ({
	page
}) => {
	await mockSession(page);
	const free = { ...tier, id: '9', name: 'Бесплатные заметки', priceKopecks: 0, position: 2 };
	const alternate = { ...tier, id: '8', name: 'Саженцы' };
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
					status: 'pending',
					amountKopecks: 20600,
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
	await expect(page.getByText(/У вас уже есть неоплаченный счёт на 206,00\s*₽/)).toBeVisible();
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
	const history: PaymentHistory = {
		...payment,
		nickname: profile.nickname,
		displayName: profile.displayName,
		tierName: tier.name
	};
	let polls = 0;
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) =>
		route.fulfill({
			json: { payment: { ...payment, status: polls++ ? 'succeeded' : 'pending' } }
		})
	);
	await page.route('**/api/v1/me/payments?offset=0', (route) =>
		route.fulfill({
			json: { payments: [history], hasMore: false }
		})
	);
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
	await expect(page.getByRole('heading', { name: 'Проверяем' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Оплачено' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Перейти к автору' })).toHaveAttribute(
		'href',
		authorPath
	);
	await expect(page.getByRole('link', { name: 'Открыть ленту' })).toHaveAttribute('href', '/feed');
});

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
	await expect(page.getByText('Нужен уровень Оранжерея', { exact: true })).toBeVisible();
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
	// The amount cell hits the stretched payment link.
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await expect(page).toHaveURL(paymentPath);
	await expect(page.getByRole('heading', { name: 'На проверке' })).toBeVisible();
	await expect(page.getByText('Тестовый магазин: списания не настоящие')).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Перейти к автору' })).toBeVisible();
	expect(offsets).toEqual(['0', '0', '1']);
});

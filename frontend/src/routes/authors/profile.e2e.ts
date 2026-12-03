import { test } from '../../../tests/mocked-session.js';
import { expect, type Page } from '@playwright/test';
import type { Payment, PostListItem, Profile, Subscription, Tier, User } from '#lib/api/client.js';

const profile: Profile = {
	id: '42',
	nickname: 'quiet-garden',
	displayName: 'Тихий сад',
	description: 'Ботанические иллюстрации и заметки из мастерской.',
	cover: null,
	avatar: null
};
const routePath = `/authors/${profile.nickname}`;
const viewer: User = {
	id: '13',
	nickname: 'reader',
	email: 'reader@example.com',
	emailVerified: true,
	isAdmin: false
};
const tiers: Tier[] = [
	{ id: '3', name: 'Гербарий', priceKopecks: 70000 },
	{ id: '2', name: 'Оранжерея', priceKopecks: 45050 },
	{ id: '1', name: 'Семена', priceKopecks: 20000 }
].map((tier) => ({ ...tier, description: 'Заметки и новые эскизы', used: true, archived: false }));

function post(id: string, title: string, minimumTierName: string | null): PostListItem {
	return {
		id,
		authorNickname: profile.nickname,
		title,
		teaser: `Анонс «${title}»`,
		publishedAt: '2026-11-15T10:00:00Z',
		minimumTierId: minimumTierName ? '20' : null,
		minimumTierName
	};
}

async function mockProfile(page: Page, user: User | null) {
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user } }));
	await page.route(`**/api/v1${routePath}`, (route) => route.fulfill({ json: { profile, tiers } }));
	await page.route(`**/api/v1${routePath}/posts?*`, (route) =>
		route.fulfill({ json: { posts: [], hasMore: false } })
	);
}

test('author profile shows tiers by descending price and appends public and locked posts', async ({
	page
}) => {
	await mockProfile(page, viewer);
	const subscription: Subscription = {
		id: '10',
		authorId: profile.id,
		nickname: profile.nickname,
		displayName: profile.displayName,
		tierId: '3',
		tierName: 'Гербарий',
		priceKopecks: 70000,
		autoRenew: false,
		paidUntil: '2026-12-01T00:00:00Z',
		nextTierId: null,
		nextPriceKopecks: null,
		nextTierName: '',
		stoppedReason: '',
		active: true
	};
	await page.route('**/api/v1/me/subscriptions?*', (route) => {
		const first = new URL(route.request().url()).searchParams.get('offset') === '0';
		return route.fulfill({
			json: {
				subscriptions: first
					? [{ ...subscription, nickname: 'another-author' }]
					: [{ ...subscription, nickname: profile.nickname.toUpperCase() }],
				hasMore: first,
				paymentsEnabled: true
			}
		});
	});
	let nextAttempts = 0;
	await page.route(`**/api/v1${routePath}/posts?*`, (route) => {
		const offset = new URL(route.request().url()).searchParams.get('offset');
		if (offset === '0') {
			return route.fulfill({
				json: { posts: [post('5', 'Зимние эскизы', 'Архивный клуб')], hasMore: true }
			});
		}
		expect(offset).toBe('1');
		if (nextAttempts++ === 0) return route.fulfill({ status: 503, json: {} });
		const newPost = post('4', 'Начало сезона', null);
		return route.fulfill({
			json: {
				posts: [post('5', 'Зимние эскизы', 'Архивный клуб'), newPost, newPost],
				hasMore: false
			}
		});
	});

	await page.goto(routePath);
	const plans = page.getByRole('region', { name: 'Уровни подписки' });
	await expect(plans.getByRole('heading', { level: 3 })).toHaveText([
		'Гербарий',
		'Оранжерея',
		'Семена'
	]);
	const current = plans.getByRole('listitem').filter({ hasText: 'Гербарий' });
	await expect(current.getByText('Ваш уровень')).toBeVisible();
	await expect(current.getByRole('link', { name: 'Управлять подпиской' })).toHaveAttribute(
		'href',
		'/subscriptions'
	);
	await expect(
		plans.getByRole('button', { name: /Подписаться на уровень «Семена»/ })
	).toBeDisabled();
	const posts = page.getByRole('region', { name: 'Публикации' });
	await expect(posts.getByText('Закрытый уровень', { exact: false })).toBeVisible();
	await posts.getByRole('button', { name: 'Показать ещё' }).click();
	await expect(posts.getByRole('alert')).toBeVisible();
	await posts.getByRole('button', { name: 'Повторить' }).press('Enter');
	await expect(posts.getByRole('heading', { level: 3 })).toHaveText([
		'Зимние эскизы',
		'Начало сезона'
	]);
	await expect(posts.getByText('Публично')).toBeVisible();
	await expect(posts.getByRole('link', { name: /Начало сезона/ })).toBeFocused();
	await expect(posts.getByRole('button')).toHaveCount(0);
});

test('checkout confirms the chosen tier price and renewal consent before showing payment status', async ({
	page
}) => {
	await mockProfile(page, viewer);
	await page.route('**/api/v1/me/subscriptions?*', (route) =>
		route.fulfill({ json: { subscriptions: [], hasMore: false, paymentsEnabled: true } })
	);
	await page.route('**/api/v1/auth/csrf', (route) =>
		route.fulfill({ json: { token: 'test-csrf' } })
	);
	const payment: Payment = {
		id: 'queued-payment',
		agreementId: '103',
		nickname: profile.nickname,
		displayName: profile.displayName,
		tierId: '2',
		tierName: 'Оранжерея',
		status: 'queued',
		amountKopecks: 45050,
		confirmationUrl: '',
		avatar: null,
		renewal: false,
		test: true,
		createdAt: '2026-11-15T10:00:00Z',
		periodStart: null,
		periodEnd: null,
		failureCode: ''
	};
	let currentPayment = payment;
	const checkoutRequests: unknown[] = [];
	await page.route('**/api/v1/billing/checkout', async (route) => {
		expect(route.request().headers()['x-csrf-token']).toBe('test-csrf');
		checkoutRequests.push(route.request().postDataJSON());
		if (checkoutRequests.length === 1) {
			await page.route(`**/api/v1${routePath}`, (profileRoute) =>
				profileRoute.fulfill({
					json: {
						profile,
						tiers: tiers.map((tier) => (tier.id === '1' ? { ...tier, priceKopecks: 25550 } : tier))
					}
				})
			);
			return route.fulfill({ status: 409, json: { error: { code: 'price_changed' } } });
		}
		return route.fulfill({ status: 202, json: { payment } });
	});
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) =>
		route.fulfill({ json: { payment: currentPayment } })
	);

	await page.goto(routePath);
	const open = page.getByRole('button', { name: /Подписаться на уровень «Семена»/ });
	await open.click();
	const dialog = page.getByRole('dialog', { name: 'Оформить подписку' });
	await expect(dialog.getByRole('radio', { name: /Семена/ })).toBeChecked();
	await expect(dialog.getByText('Тестовый магазин: списания не настоящие')).toBeVisible();
	await expect(dialog.getByRole('checkbox')).not.toBeChecked();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(open).toBeFocused();
	await open.click();
	await dialog.getByRole('button', { name: 'Перейти к оплате' }).click();
	await expect(dialog.getByRole('alert')).toContainText('Цена изменилась');
	await expect(dialog.getByRole('alert')).toContainText(/255,50\s*₽/);
	await dialog.getByRole('radio', { name: /Оранжерея/ }).check();
	await expect(dialog.locator('output')).toHaveText(/450,50\s*₽/);
	await dialog.getByRole('checkbox').check();
	await dialog.getByRole('button', { name: 'Перейти к оплате' }).click();
	await expect(page).toHaveURL(`/payments/${payment.id}`);
	await expect(page.getByRole('heading', { name: 'Проверяем платёж' })).toBeVisible();
	currentPayment = {
		...payment,
		status: 'pending',
		confirmationUrl: 'https://yoomoney.ru/checkout'
	};
	await expect(page.getByRole('link', { name: 'Продолжить оплату' })).toHaveAttribute(
		'href',
		currentPayment.confirmationUrl
	);
	currentPayment = { ...payment, status: 'succeeded' };
	await expect(page.getByRole('heading', { name: 'Оплачено' })).toBeVisible();
	expect(checkoutRequests).toEqual([
		{ tierId: '1', priceKopecks: 20000, autoRenew: false },
		{ tierId: '2', priceKopecks: 45050, autoRenew: true }
	]);
});

test('a guest returns to checkout with the chosen tier after signing in', async ({ page }) => {
	await mockProfile(page, null);
	let signedIn = false;
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: signedIn ? viewer : null } })
	);
	await page.route('**/api/v1/auth/csrf', (route) =>
		route.fulfill({ json: { token: 'test-csrf' } })
	);
	await page.route('**/api/v1/auth/login', (route) => {
		signedIn = true;
		return route.fulfill({ json: { user: viewer } });
	});
	await page.route('**/api/v1/me/subscriptions?*', (route) =>
		route.fulfill({ json: { subscriptions: [], hasMore: false, paymentsEnabled: true } })
	);

	await page.goto(routePath);
	await page.getByRole('link', { name: /Подписаться на уровень «Семена»/ }).click();
	await expect(page).toHaveURL(/login\?next=/);
	await page.getByLabel('Email').fill(viewer.email);
	await page.getByLabel('Пароль', { exact: true }).fill('test-password');
	await page.getByRole('button', { name: 'Войти', exact: true }).click();
	await expect(page).toHaveURL(`${routePath}/subscribe?tier=1`);
	await expect(page.getByRole('radio', { name: /Семена/ })).toBeChecked();
});

test('the mobile CTA and sticky links reach their sections with keyboard focus', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await mockProfile(page, null);
	await page.route(`**/api/v1${routePath}`, (route) =>
		route.fulfill({
			json: { profile: { ...profile, description: profile.description.repeat(60) }, tiers }
		})
	);
	await page.goto(routePath);

	const cta = page.getByRole('link', { name: 'Подписаться', exact: true });
	const report = page.getByLabel(/Действия: /);
	await expect(cta).toBeInViewport();
	await expect(report).toBeInViewport();
	const ctaBounds = (await cta.boundingBox())!;
	const reportBounds = (await report.boundingBox())!;
	expect(reportBounds.height).toBeGreaterThanOrEqual(44);
	expect(reportBounds.width).toBeGreaterThanOrEqual(44);
	expect(reportBounds.y).toBeLessThan(ctaBounds.y + ctaBounds.height);
	await cta.press('Enter');
	const levels = page.getByRole('heading', { name: 'Уровни подписки' });
	await expect(levels).toBeFocused();
	await expect(levels).toBeInViewport();

	const navigation = page.getByRole('navigation', { name: 'Разделы страницы автора' });
	await navigation.getByRole('link', { name: 'Публикации' }).press('Enter');
	const posts = page.getByRole('heading', { name: 'Публикации' });
	await expect(posts).toBeInViewport();
	await expect(posts).toBeFocused();
	await expect(navigation).toBeInViewport();
	await page.reload();
	await expect(posts).toBeFocused();
	await expect(posts).toBeInViewport();
});

test('the owner sees the edit action for a case-insensitive nickname', async ({ page }) => {
	await mockProfile(page, { ...viewer, nickname: profile.nickname.toUpperCase() });
	await page.goto(routePath);
	await expect(page.getByRole('link', { name: 'Редактировать профиль' })).toHaveAttribute(
		'href',
		'/studio/profile'
	);
	await expect(page.getByRole('link', { name: /Подписаться/ })).toHaveCount(0);
});

test('profile requests respect the retry window and a blocked author uses the common 404', async ({
	page
}) => {
	await mockProfile(page, null);
	let attempts = 0;
	await page.route(`**/api/v1${routePath}`, (route) =>
		attempts++ === 0
			? route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, json: {} })
			: route.fulfill({ status: 404, json: {} })
	);
	await page.goto(routePath);
	const retry = page.getByRole('button', { name: 'Повторить' });
	await expect(retry).toBeDisabled();
	await expect(retry).toBeEnabled();
	await retry.click();
	await expect(page.getByRole('heading', { name: /404 Страница не найдена/ })).toBeVisible();
});

test('subscription discovery stops after five pages and leaves checkout available', async ({
	page
}) => {
	await mockProfile(page, viewer);
	const offsets: (string | null)[] = [];
	await page.route('**/api/v1/me/subscriptions?*', (route) => {
		offsets.push(new URL(route.request().url()).searchParams.get('offset'));
		return route.fulfill({
			json: {
				subscriptions: [{ nickname: 'another-author', active: true }],
				hasMore: true,
				paymentsEnabled: true
			}
		});
	});
	await page.goto(routePath);
	await expect.poll(() => offsets).toEqual(['0', '1', '2', '3', '4']);
	await expect(page.getByText('Ваш уровень')).toHaveCount(0);
	await expect(page.getByRole('button', { name: /Подписаться на уровень «Семена»/ })).toBeEnabled();
});

test('a profile that becomes unavailable while loading posts uses the common 404', async ({
	page
}) => {
	await mockProfile(page, null);
	await page.route(`**/api/v1${routePath}/posts?*`, (route) =>
		route.fulfill({ status: 404, json: {} })
	);
	await page.goto(routePath);
	await expect(page.getByRole('heading', { name: /404 Страница не найдена/ })).toBeVisible();
});

test('a failed post request leaves plans visible and subscription lookup errors stay silent', async ({
	page
}) => {
	await mockProfile(page, viewer);
	await page.route('**/api/v1/me/subscriptions?*', (route) =>
		route.fulfill({ status: 503, json: {} })
	);
	await page.route(`**/api/v1${routePath}/posts?*`, (route) =>
		route.fulfill({ status: 503, json: {} })
	);
	await page.goto(routePath);
	const posts = page.getByRole('region', { name: 'Публикации' });
	await expect(posts.getByRole('alert')).toHaveText(/Сервис временно недоступен/);
	await expect(posts.getByRole('button', { name: 'Повторить' })).toBeEnabled();
	const plans = page.getByRole('region', { name: 'Уровни подписки' });
	await expect(plans.getByRole('heading', { name: 'Оранжерея' })).toBeVisible();
	await expect(plans.getByRole('alert')).toHaveCount(0);
	await expect(plans.getByText('Ваш уровень')).toHaveCount(0);
});

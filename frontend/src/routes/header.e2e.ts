import { test } from '../../tests/mocked-session.js';
import { expect, type Page } from '@playwright/test';
import type { Profile, User } from '#lib/api/client.js';

const user: User = {
	id: '15',
	nickname: 'seed-admin',
	email: 'private@example.test',
	emailVerified: true,
	isAdmin: true
};
const csrf = 'a'.repeat(43);

async function mockCsrf(page: Page) {
	await page.route('**/api/v1/auth/csrf', (route) =>
		route.fulfill({
			json: { token: csrf },
			headers: { 'Set-Cookie': `csrf=${csrf}; HttpOnly; Path=/; SameSite=Lax` }
		})
	);
}

test('SSR and hydration keep the neutral header until me responds, then show initials immediately', async ({
	page
}) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => {
		if (/hydration_mismatch/.test(message.text())) errors.push(message.text());
	});
	await mockCsrf(page);
	const me = Promise.withResolvers<void>();
	const profileResponse = Promise.withResolvers<void>();
	let profiles = 0;
	await page.route('**/api/v1/me', async (route) => {
		await me.promise;
		await route.fulfill({ json: { user } });
	});
	await page.route('**/api/v1/me/profile', async (route) => {
		profiles++;
		await profileResponse.promise;
		await route.fulfill({ json: { ownerId: user.id, profile: null } });
	});
	const request = await page.request.get('/');
	const html = (await request.text()).match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0];
	expect(html).toContain('Проверяем сеанс');
	expect(html).not.toMatch(/Как это работает|Регистрация|Войти|Аккаунт/);

	await page.goto('/');
	const header = page.getByRole('banner');
	await expect(header.getByRole('status', { name: 'Проверяем сеанс' })).toBeVisible();
	await expect(header.getByRole('link', { name: 'Войти' })).toHaveCount(0);
	me.resolve();

	const trigger = header.getByRole('button', { name: 'Аккаунт @seed-admin' });
	await expect(trigger).toContainText('SA');
	await expect(header.getByRole('status')).toHaveCount(0);
	await expect(header.getByRole('link', { name: 'Как это работает' })).toHaveCount(0);
	await expect(
		header.getByRole('navigation', { name: 'Основная' }).getByRole('link', { name: 'Админка' })
	).toHaveCount(0);
	profileResponse.resolve();
	await expect(header.getByRole('link', { name: 'Стать автором' })).toBeVisible();
	const refresh = page.waitForResponse('**/api/v1/me');
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await refresh;
	await expect(header.getByRole('link', { name: 'Стать автором' })).toBeVisible();
	expect(profiles).toBe(1);
	expect(errors).toEqual([]);
});

test('mobile drawer wraps focus, releases scroll, closes on navigation and restores focus', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 760 });
	await mockCsrf(page);
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user } }));
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile: null } })
	);
	await page.goto('/feed');
	const header = page.getByRole('banner');
	const trigger = header.getByRole('button', { name: 'Открыть навигацию' });
	const drawer = page.getByRole('dialog', { name: 'Навигация' });
	await trigger.click();
	const close = drawer.getByRole('button', { name: 'Закрыть навигацию' });
	await expect(close).toBeFocused();
	await expect(drawer.getByRole('link', { name: 'Лента' })).toHaveAttribute('aria-current', 'page');
	await expect(drawer.getByRole('link', { name: 'Стать автором' })).toBeVisible();
	await expect(drawer.getByRole('link', { name: 'Мой профиль' })).toHaveCount(0);
	await expect(drawer.getByRole('link', { name: 'Админка' })).toBeVisible();
	await expect(drawer.getByText(user.email)).toHaveCount(0);
	expect(await page.locator('html').evaluate((html) => getComputedStyle(html).overflowY)).toBe(
		'hidden'
	);
	await page.keyboard.press('Shift+Tab');
	await expect(drawer.getByRole('button', { name: 'Выйти' })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(close).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(drawer).toHaveCount(0);
	await expect(trigger).toBeFocused();
	expect(await page.locator('html').evaluate((html) => getComputedStyle(html).overflowY)).not.toBe(
		'hidden'
	);

	await trigger.click();
	await drawer.getByRole('link', { name: 'Найти авторов' }).click();
	await expect(page).toHaveURL('/authors');
	await expect(drawer).toHaveCount(0);
	await expect(trigger).toBeFocused();
	expect(await header.evaluate((element) => element.scrollWidth <= innerWidth)).toBe(true);
});

test('uses initials for a broken image and closes the account disclosure on navigation', async ({
	page
}) => {
	await mockCsrf(page);
	const profile: Profile = {
		id: user.id,
		nickname: user.nickname,
		displayName: 'Тестовый Автор',
		description: '',
		cover: null,
		avatar: {
			url: '/missing-avatar.png',
			width: 300,
			height: 300,
			contentType: 'image/png',
			sizeBytes: 45
		}
	};
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user } }));
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	await page.route('**/api/v1/authors?**', (route) =>
		route.fulfill({ json: { authors: [], total: 0, hasMore: false } })
	);
	await page.route('**/missing-avatar.png', (route) => route.fulfill({ status: 404 }));
	const failed = page.waitForResponse('**/missing-avatar.png');
	await page.goto('/authors');
	await failed;
	const header = page.getByRole('banner');
	const trigger = header.getByRole('button', { name: 'Аккаунт @seed-admin' });
	await expect(trigger).toContainText('ТА');
	await expect(trigger.locator('img')).toHaveCount(0);
	await trigger.click();
	await expect(header.getByRole('strong')).toHaveText('Тестовый Автор');
	await expect(header.getByRole('link', { name: 'Мой профиль' })).toHaveAttribute(
		'href',
		'/authors/seed-admin'
	);
	await header.getByRole('link', { name: 'Мои подписки' }).click();
	await expect(page).toHaveURL('/subscriptions');
	await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('mobile guest links reach the information page anchor and restore burger focus', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 760 });
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await mockCsrf(page);
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user: null } }));
	await page.goto('/');
	const trigger = page.getByRole('button', { name: 'Открыть навигацию' });
	const drawer = page.getByRole('dialog', { name: 'Навигация' });
	await trigger.click();
	await expect(drawer.getByRole('link', { name: 'Войти' })).toBeVisible();
	await expect(drawer.getByRole('link', { name: 'Регистрация' })).toHaveAttribute(
		'href',
		'/register'
	);
	await drawer.getByRole('link', { name: 'Как это работает' }).click();
	await expect(page).toHaveURL('/about#how-it-works');
	await expect(drawer).toHaveCount(0);
	await expect(trigger).toBeFocused();
	await expect
		.poll(() =>
			page.locator('#how-it-works').evaluate((target) => {
				const header = document.querySelector('header')!;
				const offset = target.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
				return offset >= 0 && offset <= 32;
			})
		)
		.toBe(true);
});

test('successful logout drops admin data and goes home, even from a private route', async ({
	page
}) => {
	await mockCsrf(page);
	let signedIn = true;
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: signedIn ? user : null } })
	);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile: null } })
	);
	await page.route('**/api/v1/admin/status', (route) => route.fulfill({ json: { status: 'ok' } }));
	await page.route('**/api/v1/admin/reports?*', (route) =>
		route.fulfill({ json: { reports: [], hasMore: false } })
	);
	await page.route('**/api/v1/auth/logout', (route) => {
		expect(route.request().method()).toBe('POST');
		expect(route.request().headers()['x-csrf-token']).toBe(csrf);
		expect(route.request().headers().origin).toBe(new URL(page.url()).origin);
		expect(route.request().headers().cookie).toContain(`csrf=${csrf}`);
		signedIn = false;
		return route.fulfill({ json: { message: 'ok' } });
	});

	await page.goto('/admin');
	await expect(page.getByText('API доступен')).toBeVisible();
	await page.getByRole('button', { name: 'Аккаунт @seed-admin' }).click();
	await page.getByRole('button', { name: 'Выйти', exact: true }).click();
	await expect(page).toHaveURL('/');
	await expect(page.getByRole('banner').getByRole('link', { name: 'Войти' })).toBeVisible();
	await expect(page.getByText('API доступен')).toHaveCount(0);
	await page.goto('/admin');
	await expect(page).toHaveURL(/\/login\?next=/);
	await expect(page.getByText('API доступен')).toHaveCount(0);
});

import { test } from '../../../tests/mocked-session.js';
import { expect, type Page } from '@playwright/test';
import type { Notification, Payment, User } from '#lib/api/client.js';
import { notification, noticePayment, updatedAt } from '../../lib/notifications/fixtures.ts';

const viewer: User = {
	id: '1',
	nickname: 'reader',
	email: 'reader@example.test',
	emailVerified: true,
	isAdmin: false
};

async function mockSession(page: Page, user: User | null = viewer) {
	await page.route('**/api/v1/auth/csrf', (route) =>
		route.fulfill({ json: { token: 'test-csrf' } })
	);
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user } }));
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: viewer.id, profile: null } })
	);
}

test('guests return to notifications after login without private data requests', async ({
	page
}) => {
	let loggedIn = false;
	await mockSession(page, null);
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: loggedIn ? viewer : null } })
	);
	await page.route('**/api/v1/auth/login', (route) => {
		loggedIn = true;
		return route.fulfill({ json: { user: viewer } });
	});
	let privateRequests = 0;
	await page.route('**/api/v1/me/notifications**', (route) => {
		privateRequests++;
		return route.fulfill({
			json: route.request().url().endsWith('/summary')
				? { unreadCount: 0 }
				: { notifications: [], nextCursor: null }
		});
	});

	await page.goto('/notifications?unread=1');
	await expect(page).toHaveURL(
		(url) => url.pathname === '/login' && url.searchParams.get('next') === '/notifications?unread=1'
	);
	expect(privateRequests).toBe(0);
	await page.getByLabel('Email').fill(viewer.email);
	await page.getByLabel('Пароль', { exact: true }).fill('example password');
	await page.getByRole('button', { name: 'Войти', exact: true }).click();
	await expect(page).toHaveURL('/notifications?unread=1');
	await expect(page.getByText('Непрочитанных нет')).toBeVisible();
});

test('opens the mobile inbox and keeps tab and category filters in the URL', async ({ page }) => {
	await page.setViewportSize({ width: 768, height: 950 });
	await mockSession(page);
	await page.route('**/api/v1/me/notifications/summary', (route) =>
		route.fulfill({ json: { unreadCount: 1 } })
	);
	await page.route(/\/api\/v1\/me\/notifications(?:\?|$)/, (route) => {
		const query = new URL(route.request().url()).searchParams;
		const matches = !query.has('category') || query.get('category') === 'security';
		return route.fulfill({
			json: { notifications: matches ? [notification()] : [], nextCursor: null }
		});
	});
	await page.goto('/feed');
	await page.getByRole('link', { name: /^Уведомления/ }).click();
	await expect(page).toHaveURL(/\/notifications$/);
	await expect(page.getByRole('heading', { name: 'Уведомления', exact: true })).toBeVisible();

	await page.getByRole('link', { name: 'Непрочитанные' }).click();
	await expect(page).toHaveURL(/\/notifications\?unread=1$/);
	await page.getByRole('combobox', { name: 'Категория' }).selectOption('content');
	await expect(page).toHaveURL(/\/notifications\?unread=1&category=content$/);
	await expect(page.getByText('В этой категории ничего нет')).toBeVisible();
	await page.goBack();
	await expect(page.getByRole('combobox', { name: 'Категория' })).toHaveValue('');
	await expect(page.getByText('Пароль был изменён')).toBeVisible();
});

const payment: Payment = {
	id: noticePayment.id,
	agreementId: '3',
	tierId: '7',
	nickname: 'garden',
	displayName: 'Сад',
	tierName: 'Оранжерея',
	amountKopecks: noticePayment.amountKopecks,
	confirmationUrl: '',
	avatar: null,
	status: 'pending',
	failureCode: '',
	createdAt: updatedAt,
	periodStart: null,
	periodEnd: null,
	renewal: false,
	test: true
};

test('detects a completed payment, opens its notification and reconciles the unread badge', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await mockSession(page);
	let notice: Notification | undefined;
	let reads = 0;
	let paymentRequests = 0;
	await page.route(`**/api/v1/me/payments/${payment.id}`, (route) => {
		if (++paymentRequests === 1) return route.fulfill({ json: { payment } });
		notice ??= notification({
			id: '16',
			type: 'payment_succeeded',
			category: 'billing',
			payment: noticePayment
		});
		return route.fulfill({ json: { payment: { ...payment, status: 'succeeded' } } });
	});
	await page.route('**/api/v1/me/notifications/summary', (route) =>
		route.fulfill({ json: { unreadCount: notice && !notice.read ? 1 : 0 } })
	);
	await page.route('**/api/v1/me/notifications?limit=8', (route) =>
		route.fulfill({ json: { notifications: notice ? [notice] : [], nextCursor: null } })
	);
	await page.route('**/api/v1/me/notifications/16/read', (route) => {
		expect(route.request().method()).toBe('POST');
		expect(route.request().headers()['x-csrf-token']).toBe('test-csrf');
		reads++;
		notice = { ...notice!, read: true };
		return route.fulfill({ json: { unreadCount: 0 } });
	});

	await page.goto(`/payments/${payment.id}`);
	const bell = page.getByRole('button', { name: /^Уведомления/ });
	await expect(bell).toHaveAccessibleName('Уведомления, непрочитанных: 1');
	await page.goto('/notifications');
	await expect(bell).toHaveAccessibleName('Уведомления, непрочитанных: 1');
	await bell.click();
	const panel = page.getByRole('region', { name: 'Последние уведомления' });
	const link = panel.getByRole('link', { name: /Платёж 150\s₽ прошёл/ });
	await expect(link).toBeVisible();
	expect(reads).toBe(0);
	await link.click();
	await expect(page).toHaveURL(new RegExp(`/payments/${payment.id}$`));
	await expect(bell).toHaveAccessibleName('Уведомления');
	expect(reads).toBe(1);
});

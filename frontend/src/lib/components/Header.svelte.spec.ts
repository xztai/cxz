import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { ApiError, api, type User } from '#lib/api/client.js';
import { notification } from '#lib/notifications/fixtures.js';
import { Session } from '#lib/session.svelte.js';
import HeaderFixture from './HeaderFixture.svelte';

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ afterNavigate: vi.fn(), goto }));
vi.mock('$app/state', () => ({
	page: { route: { id: '/' }, url: new URL('https://etheyl.test/') }
}));

const user: User = {
	id: '1',
	email: 'private@example.test',
	nickname: 'seed-admin',
	emailVerified: true,
	isAdmin: true
};

function show(signedIn = false) {
	const session = new Session(
		async () => {},
		() => undefined
	);
	vi.spyOn(api, 'ownProfile').mockResolvedValue({ ownerId: user.id, profile: null });
	if (signedIn) session.setUser(user);
	render(HeaderFixture, { session });
	return session;
}

beforeEach(() => page.viewport(1280, 800));

afterEach(() => {
	goto.mockReset();
	vi.restoreAllMocks();
});

it('shows a neutral skeleton until the session resolves', async () => {
	const session = show();
	const banner = page.getByRole('banner');
	await expect.element(banner.getByRole('status', { name: 'Проверяем сеанс' })).toBeVisible();
	await expect.element(banner.getByRole('link', { name: 'Войти' })).not.toBeInTheDocument();
	await expect.element(banner.getByRole('link', { name: 'Регистрация' })).not.toBeInTheDocument();
	await expect.element(banner.getByRole('button', { name: /^Аккаунт/ })).not.toBeInTheDocument();
	session.setUser(null);
	await expect.element(banner.getByRole('link', { name: 'Войти' })).toBeVisible();
	await expect.element(banner.getByRole('link', { name: 'Регистрация' })).toBeVisible();
	await expect.element(banner.getByRole('status')).not.toBeInTheDocument();
});

it('supports keyboard disclosure, Tab exit, Escape focus return and outside click', async () => {
	show(true);
	const trigger = page.getByRole('button', { name: 'Аккаунт @seed-admin' });
	await trigger.click();
	await expect.element(trigger).toHaveAttribute('aria-expanded', 'true');
	await userEvent.keyboard('{Tab}');
	await expect.element(page.getByRole('link', { name: 'Мои подписки' })).toHaveFocus();
	await userEvent.keyboard('{Escape}');
	await expect.element(trigger).toHaveFocus();
	await expect.element(trigger).toHaveAttribute('aria-expanded', 'false');
	await userEvent.keyboard('{Enter}');
	await expect.element(page.getByRole('link', { name: 'Админка' })).toBeVisible();
	await expect.element(page.getByRole('banner').getByText(user.email)).not.toBeInTheDocument();
	await userEvent.keyboard('{Tab}{Tab}{Tab}{Tab}{Tab}{Tab}');
	const outside = page.getByRole('button', { name: 'Содержание' });
	await expect.element(outside).toHaveFocus();
	await expect.element(trigger).toHaveAttribute('aria-expanded', 'false');
	await trigger.click();
	await outside.click();
	await expect.element(trigger).toHaveAttribute('aria-expanded', 'false');
});

it('guards a pending logout, shows a failure toast and redirects home after a retry', async () => {
	const session = show(true);
	const pending = Promise.withResolvers<{ message: string }>();
	const request = vi
		.spyOn(api, 'logout')
		.mockReturnValueOnce(pending.promise)
		.mockResolvedValueOnce({
			message: 'ok'
		});
	const trigger = page.getByRole('button', { name: 'Аккаунт @seed-admin' });
	await trigger.click();
	await page.getByRole('button', { name: 'Выйти' }).click();
	const waiting = page.getByRole('button', { name: 'Выходим…' });
	await expect.element(waiting).toHaveAttribute('aria-disabled', 'true');
	waiting.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
	expect(request).toHaveBeenCalledOnce();
	pending.reject(new ApiError('unavailable', 503));
	await expect.element(page.getByText(/Сервис временно недоступен/)).toBeVisible();
	expect(session.user).toEqual(user);
	expect(goto).not.toHaveBeenCalled();
	await page.getByRole('button', { name: 'Выйти' }).click();
	await expect.element(page.getByRole('link', { name: 'Войти' })).toBeVisible();
	expect(session.user).toBeNull();
	expect(goto).toHaveBeenCalledWith('/', { replace: true, refreshAll: true });
});

it.each([
	[0, ''],
	[1, '1'],
	[99, '99'],
	[100, '99+']
])('renders the notification badge for count %d', async (unreadCount, badge) => {
	const summary = vi.spyOn(api, 'notificationSummary').mockResolvedValue({ unreadCount });
	const session = show(true);
	session.notifications.setOwner(user.id);
	session.notifications.setVisible(true);
	try {
		await expect.poll(() => summary.mock.calls.length).toBe(1);
		const bell = page.getByRole('button', {
			name: badge ? `Уведомления, непрочитанных: ${badge}` : 'Уведомления',
			exact: true
		});
		await expect.element(bell).toHaveTextContent(badge);
		expect(bell.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
	} finally {
		session.notifications.setOwner(undefined);
	}
});

it('opens notifications by keyboard, returns focus on Escape, and reads only on activation', async () => {
	const summary = vi.spyOn(api, 'notificationSummary').mockResolvedValue({ unreadCount: 3 });
	const list = vi
		.spyOn(api, 'notifications')
		.mockResolvedValue({ notifications: [notification()], nextCursor: null });
	const read = vi.spyOn(api, 'readNotification').mockResolvedValue({ unreadCount: 2 });
	const session = show(true);
	session.notifications.setOwner(user.id);
	session.notifications.setVisible(true);
	try {
		await expect.poll(() => summary.mock.calls.length).toBe(1);
		const bell = page.getByRole('button', { name: /^Уведомления/ });
		(bell.element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		const link = page.getByRole('link', { name: 'Пароль был изменён' });
		await expect.element(link).toBeVisible();
		expect(list).toHaveBeenCalledWith({ limit: 8 }, expect.any(AbortSignal));
		expect(read).not.toHaveBeenCalled();
		await userEvent.keyboard('{Tab}{Tab}');
		await expect.element(link).toHaveFocus();
		await userEvent.keyboard('{Escape}');
		await expect.element(bell).toHaveFocus();
		await expect.element(bell).toHaveAttribute('aria-expanded', 'false');

		await userEvent.keyboard('{Enter}');
		await expect.element(link).toBeVisible();
		link.element().addEventListener('click', (event) => event.preventDefault());
		await link.click();
		await expect.element(bell).toHaveAttribute('aria-expanded', 'false');
		await expect.poll(() => read.mock.calls.length).toBe(1);
		await expect.element(bell).toHaveAccessibleName('Уведомления, непрочитанных: 2');
	} finally {
		session.notifications.setOwner(undefined);
	}
});

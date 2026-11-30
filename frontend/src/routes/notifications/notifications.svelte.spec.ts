import ToastProvider from '#lib/toast/ToastProvider.svelte';
import '../layout.css';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { ApiError, api, type User } from '#lib/api/client.js';
import { notification, updatedAt } from '#lib/notifications/fixtures.js';
import { Session } from '#lib/session.svelte.js';
import Notifications from './+page.svelte';

const { goTo, getSession, route } = vi.hoisted(() => ({
	goTo: vi.fn(),
	getSession: vi.fn(),
	route: { url: new URL('https://etheyl.test/notifications') }
}));
vi.mock('$app/navigation', () => ({ goto: goTo }));
vi.mock('$app/state', () => ({ page: route }));
vi.mock('#lib/session.svelte.js', async (original) => ({
	...(await original<typeof import('#lib/session.svelte.js')>()),
	getSession
}));

const reader: User = {
	id: '1',
	nickname: 'reader',
	email: 'reader@example.test',
	emailVerified: true,
	isAdmin: false
};
let session: Session;

beforeEach(() => {
	session = new Session(
		async () => {},
		() => undefined
	);
	getSession.mockReturnValue(session);
	vi.spyOn(api, 'ownProfile').mockResolvedValue({ ownerId: reader.id, profile: null });
	session.setUser(reader);
	session.notifications.setOwner(reader.id);
	route.url = new URL('https://etheyl.test/notifications');
});
afterEach(() => {
	session.notifications.setOwner(undefined);
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

it('uses URL filters, preserves them with tabs, and sends the category and newest update to read-all', async () => {
	route.url.search = '?unread=1&category=security';
	const list = vi.spyOn(api, 'notifications').mockResolvedValue({
		notifications: [notification()],
		nextCursor: null
	});
	const readAll = vi
		.spyOn(api, 'readAllNotifications')
		.mockResolvedValue({ unreadCount: 7, marked: 1 });
	render(Notifications, {}, { wrapper: ToastProvider });

	await expect.element(page.getByText('Пароль был изменён')).toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'Все', exact: true }))
		.toHaveAttribute('href', '/notifications?category=security');
	await expect
		.element(page.getByRole('link', { name: 'Непрочитанные' }))
		.toHaveAttribute('aria-current', 'page');
	const select = page.getByRole('combobox', { name: 'Категория' });
	await expect.element(select).toHaveValue('security');
	expect(list).toHaveBeenCalledWith(
		{ unread: true, category: 'security', cursor: undefined },
		expect.any(AbortSignal)
	);

	await page.getByRole('button', { name: 'Отметить все прочитанными' }).click();
	await expect.element(page.getByText('В этой категории ничего нет')).toBeVisible();
	expect(readAll).toHaveBeenCalledWith(
		{ category: 'security', until: updatedAt },
		expect.any(AbortSignal)
	);
	expect(session.notifications.unreadCount).toBe(7);
});

it('deduplicates cursor pages, focuses the first new row and removes missing rows', async () => {
	const first = notification();
	const second = notification({ id: '2', type: 'email_changed' });
	const list = vi
		.spyOn(api, 'notifications')
		.mockResolvedValueOnce({ notifications: [first], nextCursor: 'next_page' })
		.mockResolvedValueOnce({ notifications: [first, second], nextCursor: null });
	const remove = vi
		.spyOn(api, 'deleteNotification')
		.mockRejectedValue(new ApiError('not_found', 404));
	render(Notifications, {}, { wrapper: ToastProvider });
	await page.getByRole('button', { name: 'Показать ещё' }).click();
	await expect.element(page.getByText('Загружено ещё 1')).toBeInTheDocument();
	expect(list).toHaveBeenLastCalledWith(
		expect.objectContaining({ cursor: 'next_page' }),
		expect.any(AbortSignal)
	);
	expect(page.getByText('Пароль был изменён').elements()).toHaveLength(1);
	await expect.poll(() => document.activeElement?.getAttribute('data-notification-id')).toBe('2');
	await page.getByRole('button', { name: 'Удалить', exact: true }).nth(1).click();
	await expect.element(page.getByText('Email изменён')).not.toBeInTheDocument();
	expect(remove).toHaveBeenCalledWith('2', expect.any(AbortSignal));
});

it('offers a refresh when the count grows without changing the visible list', async () => {
	const summary = vi.spyOn(api, 'notificationSummary').mockResolvedValue({ unreadCount: 1 });
	const first = notification();
	const second = notification({ id: '2', type: 'email_changed' });
	vi.spyOn(api, 'notifications')
		.mockResolvedValueOnce({ notifications: [first], nextCursor: null })
		.mockResolvedValueOnce({ notifications: [second, first], nextCursor: null });
	session.notifications.setVisible(true);
	render(Notifications, {}, { wrapper: ToastProvider });
	await expect.element(page.getByText('Пароль был изменён')).toBeVisible();
	await expect.poll(() => session.notifications.unreadCount).toBe(1);
	summary.mockResolvedValue({ unreadCount: 2 });
	session.notifications.refresh();
	const show = page.getByRole('button', { name: 'Есть новые уведомления, показать' });
	await expect.element(show).toBeVisible();
	await expect.element(page.getByText('Email изменён')).not.toBeInTheDocument();
	await show.click();
	await expect.element(page.getByText('Email изменён')).toBeVisible();
	await expect.element(show).not.toBeInTheDocument();
});

it.each([
	['', 'Уведомлений пока нет'],
	['?unread=1', 'Непрочитанных нет'],
	['?category=content', 'В этой категории ничего нет']
])('renders the empty state for %s', async (query, message) => {
	route.url.search = query;
	vi.spyOn(api, 'notifications').mockResolvedValue({ notifications: [], nextCursor: null });
	render(Notifications, {}, { wrapper: ToastProvider });
	await expect.element(page.getByText(message)).toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'Настроить уведомления' }))
		.toHaveAttribute('href', '/settings#notifications');
});

it('uses the count from deletion and keeps the stretched link from opening', async () => {
	vi.spyOn(api, 'notifications').mockResolvedValue({
		notifications: [notification()],
		nextCursor: null
	});
	const remove = vi.spyOn(api, 'deleteNotification').mockResolvedValue({ unreadCount: 8 });
	const read = vi.spyOn(api, 'readNotification');
	render(Notifications, {}, { wrapper: ToastProvider });

	await page.getByRole('button', { name: 'Удалить', exact: true }).click();
	await expect.element(page.getByText('Уведомление удалено')).toBeInTheDocument();
	await expect.element(page.getByText('Уведомлений пока нет')).toBeVisible();
	expect(remove).toHaveBeenCalledWith('1', expect.any(AbortSignal));
	expect(read).not.toHaveBeenCalled();
	expect(session.notifications.unreadCount).toBe(8);
});

it('keeps Retry-After on the list error and retries when it expires', async () => {
	vi.spyOn(api, 'notifications')
		.mockRejectedValueOnce(new ApiError('rate_limit', 429, 1))
		.mockResolvedValueOnce({ notifications: [notification()], nextCursor: null });
	render(Notifications, {}, { wrapper: ToastProvider });

	const retry = page.getByRole('button', { name: 'Повторить' });
	await expect.element(retry).toBeDisabled();
	await expect.element(retry).toBeEnabled();
	await retry.click();
	await expect.element(page.getByText('Пароль был изменён')).toBeVisible();
});

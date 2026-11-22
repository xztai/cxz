import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { ApiError, api, type User } from '#lib/api/client.js';
import { Session } from '#lib/session.svelte.js';
import HeaderFixture from './HeaderFixture.svelte';

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ afterNavigate: vi.fn(), goto }));
vi.mock('$app/state', () => ({ page: { route: { id: '/' } } }));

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

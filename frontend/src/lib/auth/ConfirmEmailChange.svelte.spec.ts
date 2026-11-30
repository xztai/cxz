import ToastProvider from '#lib/toast/ToastProvider.svelte';
import '../../routes/layout.css';
import { api, ApiError, type User } from '#lib/api/client.js';
import { Session } from '#lib/session.svelte.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import ConfirmEmailChange from './ConfirmEmailChange.svelte';

const { getSession, refreshAll } = vi.hoisted(() => ({ getSession: vi.fn(), refreshAll: vi.fn() }));
vi.mock('$app/navigation', () => ({ refreshAll, goto: vi.fn() }));
vi.mock('#lib/session.svelte.js', async (original) => ({
	...(await original<typeof import('#lib/session.svelte.js')>()),
	getSession
}));

const token = 'a'.repeat(43);
const user: User = {
	id: '1',
	email: 'old@example.test',
	nickname: 'person',
	emailVerified: true,
	isAdmin: false
};
let session: Session;
let originalPath: string;

beforeEach(() => {
	originalPath = location.pathname + location.search;
	window.history.replaceState(window.history.state, '', originalPath + '#token=' + token);
	session = new Session(
		async () => {},
		() => undefined
	);
	getSession.mockReturnValue(session);
	refreshAll.mockResolvedValue(undefined);
	vi.spyOn(api, 'csrf').mockResolvedValue({ token: 'csrf' });
	vi.spyOn(api, 'me').mockResolvedValue({ user: null });
	vi.spyOn(api, 'ownProfile').mockResolvedValue({ ownerId: user.id, profile: null });
});
afterEach(() => {
	window.history.replaceState(window.history.state, '', originalPath);
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

it.each([false, true])(
	'confirms on click and refreshes guest state (initially signed in %s)',
	async (signedIn) => {
		if (signedIn) {
			session.setUser(user);
			session.readerPaymentsEnabled = true;
		}
		const confirm = vi.spyOn(api, 'confirmEmailChange').mockResolvedValue({ message: 'ok' });
		render(ConfirmEmailChange, {}, { wrapper: ToastProvider });
		const submit = page.getByRole('button', { name: 'Подтвердить' });
		await expect.element(submit).toBeEnabled();
		expect(confirm).not.toHaveBeenCalled();
		expect(location.hash).toBe('');
		await submit.click();
		await expect.element(page.getByText('Email изменён. Войдите с новым адресом')).toBeVisible();
		await expect
			.element(page.getByRole('main').getByText('Email изменён. Войдите с новым адресом'))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole('link', { name: 'Войти' }))
			.toHaveAttribute('href', '/login');
		expect(confirm).toHaveBeenCalledWith(token);
		expect(session.user).toBeNull();
		expect(session.readerPaymentsEnabled).toBeUndefined();
		expect(api.me).toHaveBeenCalledOnce();
		expect(refreshAll).toHaveBeenCalledOnce();
	}
);

it('points to settings after an expired or consumed token', async () => {
	vi.spyOn(api, 'confirmEmailChange').mockRejectedValue(new ApiError('invalid_token', 400));
	render(ConfirmEmailChange, {}, { wrapper: ToastProvider });
	await page.getByRole('button', { name: 'Подтвердить' }).click();
	await expect.element(page.getByText('Ссылка устарела или уже использована')).toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'настройках' }))
		.toHaveAttribute('href', '/settings');
	await expect.element(page.getByRole('button', { name: 'Подтвердить' })).not.toBeInTheDocument();
});

it('shows the address conflict and leaves an active session intact', async () => {
	session.setUser(user);
	vi.spyOn(api, 'confirmEmailChange').mockRejectedValue(new ApiError('email_taken', 409));
	render(ConfirmEmailChange, {}, { wrapper: ToastProvider });
	await page.getByRole('button', { name: 'Подтвердить' }).click();
	await expect.element(page.getByText('Этот адрес уже используется')).toBeVisible();
	expect(session.user).toEqual(user);
	expect(api.me).not.toHaveBeenCalled();
});

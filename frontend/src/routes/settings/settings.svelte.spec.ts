import ToastProvider from '#lib/toast/ToastProvider.svelte';
import '../layout.css';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { api, ApiError, type AccountSession, type User } from '#lib/api/client.js';
import { preferences } from '#lib/notifications/fixtures.js';
import { Session } from '#lib/session.svelte.js';
import Settings from './+page.svelte';

const { goTo, getSession, notify } = vi.hoisted(() => ({
	goTo: vi.fn(),
	getSession: vi.fn(),
	notify: vi.fn()
}));
vi.mock('$app/navigation', () => ({ goto: goTo }));
vi.mock('$app/state', () => ({ page: { url: new URL('https://etheyl.test/settings') } }));
vi.mock('#lib/session.svelte.js', async (original) => ({
	...(await original<typeof import('#lib/session.svelte.js')>()),
	getSession
}));
vi.mock('#lib/moderation/feedback.js', () => ({ getNotice: () => notify }));

const user: User = {
	id: '1',
	nickname: 'potter',
	email: 'potter@example.test',
	pendingEmail: null,
	emailVerified: true,
	isAdmin: false
};
const current: AccountSession = {
	id: '0',
	device: 'Chrome · Linux',
	createdAt: '2026-11-20T12:00:00Z',
	lastUsedAt: '2026-11-22T10:00:00Z',
	current: true
};
const other = { ...current, id: '1', device: 'Safari · iOS', current: false };
const unknown = { ...other, id: '2', device: '' };
const success = { message: 'ok' };
const nextAddress = 'new@example.test';
const dialog = () => page.getByRole('dialog');
let session: Session;

function setup(initial: User = user, sessions: AccountSession[] = [current]) {
	session.setUser(initial);
	vi.mocked(api.me).mockResolvedValue({ user: initial });
	vi.mocked(api.listSessions).mockResolvedValue({ sessions });
	render(Settings, {}, { wrapper: ToastProvider });
}

beforeEach(async () => {
	await page.viewport(768, 900);
	vi.spyOn(api, 'csrf').mockResolvedValue({ token: 'csrf' });
	vi.spyOn(api, 'me');
	vi.spyOn(api, 'ownProfile').mockResolvedValue({ ownerId: user.id, profile: null });
	vi.spyOn(api, 'listSessions');
	vi.spyOn(api, 'notificationPreferences').mockResolvedValue({ categories: preferences });
	session = new Session(
		async () => {},
		() => undefined
	);
	getSession.mockReturnValue(session);
	goTo.mockResolvedValue(undefined);
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

it('checks the email locally, sends the same confirmation and reloads pending email', async () => {
	setup();
	const send = vi.spyOn(api, 'requestEmailChange').mockResolvedValue(success);
	const change = page.getByRole('button', { name: 'Изменить', exact: true });
	await change.click();
	await expect.element(dialog().getByLabelText('Новый email')).toHaveFocus();
	await dialog().getByLabelText('Новый email').fill('POTTER@example.test');
	await dialog().getByLabelText('Текущий пароль', { exact: true }).fill('example password');
	await dialog().getByRole('button', { name: 'Отправить письмо' }).click();
	await expect.element(dialog().getByText(/отличается от текущего/)).toBeVisible();
	expect(send).not.toHaveBeenCalled();
	await dialog().getByLabelText('Новый email').fill(nextAddress);
	vi.mocked(api.me).mockResolvedValue({ user: { ...user, pendingEmail: nextAddress } });
	await dialog().getByRole('button', { name: 'Отправить письмо' }).click();
	await expect.element(dialog()).not.toBeInTheDocument();
	await expect.element(change).toHaveFocus();
	await expect
		.element(
			page.getByText('Мы отправили письмо на new@example.test. Адрес изменится после подтверждения')
		)
		.toBeVisible();
	await expect
		.element(page.getByText(/Ожидает подтверждения.*Проверьте почту/))
		.toHaveTextContent(nextAddress);
	expect(send).toHaveBeenCalledWith({ newEmail: nextAddress, currentPassword: 'example password' });
});

it('shows email field errors and respects Retry-After', async () => {
	setup();
	vi.spyOn(api, 'requestEmailChange')
		.mockRejectedValueOnce(new ApiError('current_password_invalid', 422))
		.mockRejectedValueOnce(new ApiError('email_unchanged', 422))
		.mockRejectedValueOnce(new ApiError('rate_limit', 429, 120));
	await page.getByRole('button', { name: 'Изменить', exact: true }).click();
	const email = dialog().getByLabelText('Новый email');
	const password = dialog().getByLabelText('Текущий пароль', { exact: true });
	const submit = dialog().getByRole('button', { name: 'Отправить письмо' });
	await email.fill(nextAddress);
	await password.fill('example password');
	await submit.click();
	await expect.element(password).toHaveAttribute('aria-invalid', 'true');
	await expect.element(dialog().getByText('Неверный текущий пароль.')).toBeVisible();
	await submit.click();
	await expect.element(email).toHaveAttribute('aria-invalid', 'true');
	await submit.click();
	await expect.element(dialog().getByText(/примерно через 2 мин/)).toBeVisible();
	await expect.element(submit).toBeDisabled();
	await userEvent.keyboard('{Escape}');
	await page.getByRole('button', { name: 'Изменить', exact: true }).click();
	await expect.element(submit).toBeDisabled();
});

it('prefills a pending email, clears the dialog password on Escape and cancels the change', async () => {
	setup({ ...user, pendingEmail: nextAddress });
	const cancel = vi.spyOn(api, 'cancelEmailChange').mockResolvedValue(success);
	const resend = page.getByRole('button', { name: 'Отправить письмо ещё раз' });
	await resend.click();
	await expect.element(dialog().getByLabelText('Новый email')).toHaveValue(nextAddress);
	await dialog().getByLabelText('Текущий пароль', { exact: true }).fill('example password');
	await userEvent.keyboard('{Escape}');
	await expect.element(resend).toHaveFocus();
	await resend.click();
	await expect.element(dialog().getByLabelText('Текущий пароль', { exact: true })).toHaveValue('');
	await userEvent.keyboard('{Escape}');
	vi.mocked(api.me).mockResolvedValue({ user });
	await page.getByRole('button', { name: 'Отменить смену' }).click();
	await expect
		.element(page.getByText(/Ожидает подтверждения.*Проверьте почту/))
		.not.toBeInTheDocument();
	expect(cancel).toHaveBeenCalledOnce();
});

async function fillPassword() {
	await page.getByLabelText('Текущий пароль', { exact: true }).fill('example password');
	await page.getByLabelText('Новый пароль', { exact: true }).fill('a different password');
	await page.getByLabelText('Повторите новый пароль', { exact: true }).fill('a different password');
	return page.getByRole('button', { name: 'Сменить пароль' });
}

it('prevents duplicate password submissions, clears inputs and reloads sessions after success', async () => {
	setup(user, [current, other]);
	const result = Promise.withResolvers<typeof success>();
	const change = vi.spyOn(api, 'changePassword').mockReturnValue(result.promise);
	const submit = await fillPassword();
	await submit.click();
	const form = page.getByRole('button', { name: 'Сохраняем…' }).element().closest('form');
	form?.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
	expect(change).toHaveBeenCalledOnce();
	vi.mocked(api.listSessions).mockResolvedValue({ sessions: [current] });
	result.resolve(success);
	await expect.element(page.getByText('Других активных устройств нет')).toBeVisible();
	await expect.element(page.getByLabelText('Текущий пароль', { exact: true })).toHaveValue('');
	await expect.element(page.getByLabelText('Новый пароль', { exact: true })).toHaveValue('');
	expect(session.user).toEqual(user);
	expect(notify).toHaveBeenCalledWith('Пароль изменён. На других устройствах вы вышли');
	expect(api.listSessions).toHaveBeenCalledTimes(2);
});

it('shows password errors on the matching fields and disables a rate-limited action', async () => {
	setup();
	vi.spyOn(api, 'changePassword')
		.mockRejectedValueOnce(new ApiError('current_password_invalid', 422))
		.mockRejectedValueOnce(new ApiError('password_unchanged', 422))
		.mockRejectedValueOnce(new ApiError('rate_limit', 429, 60));
	const submit = await fillPassword();
	await submit.click();
	await expect
		.element(page.getByLabelText('Текущий пароль', { exact: true }))
		.toHaveAttribute('aria-invalid', 'true');
	await submit.click();
	await expect
		.element(page.getByLabelText('Новый пароль', { exact: true }))
		.toHaveAttribute('aria-invalid', 'true');
	await submit.click();
	await expect.element(submit).toBeDisabled();
	await expect.element(page.getByText(/примерно через 1 мин/)).toBeVisible();
});

it('sends a reset link to the current address with a local cooldown', async () => {
	setup();
	const forgot = vi.spyOn(api, 'forgot').mockResolvedValue(success);
	await page.getByRole('button', { name: 'Не помните текущий пароль?' }).click();
	await page.getByRole('button', { name: 'Отправить письмо для сброса' }).click();
	await expect.element(page.getByRole('button', { name: /Повторить через/ })).toBeDisabled();
	await expect.element(page.getByText(/Если адрес подходит/)).toBeVisible();
	expect(forgot).toHaveBeenCalledWith(user.email);
});

it('revokes an individual session, refreshes on 404 and can revoke all other devices', async () => {
	const third = { ...other, id: '3', device: '<b>Устройство</b>' };
	setup(user, [current, other, unknown, third]);
	const revokeOne = vi
		.spyOn(api, 'revokeSession')
		.mockResolvedValueOnce(success)
		.mockRejectedValueOnce(new ApiError('not_found', 404));
	const revokeOthers = vi.spyOn(api, 'revokeOtherSessions').mockResolvedValue({ revokedCount: 1 });
	await expect.element(page.getByText('Это устройство')).toBeVisible();
	await expect.element(page.getByRole('button', { name: /Выйти: Chrome/ })).not.toBeInTheDocument();
	await expect.element(page.getByText(third.device)).toBeVisible();
	await page.getByRole('button', { name: /Выйти: Safari/ }).click();
	await dialog().getByRole('button', { name: 'Выйти' }).click();
	await expect.element(page.getByText(other.device)).not.toBeInTheDocument();
	expect(revokeOne).toHaveBeenCalledWith(other.id);
	vi.mocked(api.listSessions).mockResolvedValue({ sessions: [current, third] });
	await page.getByRole('button', { name: /Выйти: Неизвестное устройство/ }).click();
	await dialog().getByRole('button', { name: 'Выйти' }).click();
	await expect.element(page.getByText('Неизвестное устройство')).not.toBeInTheDocument();
	expect(api.listSessions).toHaveBeenCalledTimes(2);
	const all = page.getByRole('button', { name: 'Выйти на всех других устройствах', exact: true });
	await all.click();
	await dialog().getByRole('button', { name: 'Выйти' }).click();
	await expect.element(all).toBeDisabled();
	await expect.element(page.getByText('Других активных устройств нет')).toBeVisible();
	expect(revokeOthers).toHaveBeenCalledOnce();
	expect(notify).toHaveBeenCalledWith('Завершено сессий: 1');
});

it('updates guest state and sends the user to login after a revoked session returns 401', async () => {
	setup(user, [current, other]);
	const revoke = vi
		.spyOn(api, 'revokeSession')
		.mockRejectedValue(new ApiError('unauthorized', 401));
	await page.getByRole('button', { name: /Выйти: Safari/ }).click();
	vi.mocked(api.me).mockResolvedValue({ user: null });
	await dialog().getByRole('button', { name: 'Выйти' }).click();
	await expect.poll(() => session.user).toBeNull();
	await expect.poll(() => goTo.mock.calls[0]?.[0]).toBe('/login?next=%2Fsettings');
	expect(revoke).toHaveBeenCalledWith(other.id);
});

it('keeps other sections available when the list fails and supports a retry', async () => {
	vi.mocked(api.listSessions).mockRejectedValueOnce(new ApiError('unavailable', 503));
	setup();
	await expect.element(page.getByText('Не удалось загрузить активные сессии.')).toBeVisible();
	await expect.element(page.getByRole('link', { name: /Мои подписки/ })).toBeVisible();
	await page.getByRole('button', { name: 'Повторить' }).click();
	await expect.element(page.getByText('Это устройство')).toBeVisible();
});

it('validates deletion, reports blocked payments and mismatch, then clears private state', async () => {
	setup();
	session.readerPaymentsEnabled = true;
	const remove = vi
		.spyOn(api, 'deleteAccount')
		.mockRejectedValueOnce(new ApiError('pending_payments', 409))
		.mockRejectedValueOnce(new ApiError('confirmation_mismatch', 422))
		.mockResolvedValue(success);
	await page.getByRole('button', { name: 'Удалить аккаунт' }).click();
	await expect.element(dialog().getByRole('button', { name: 'Отмена' })).toHaveFocus();
	const permanent = dialog().getByRole('button', { name: 'Удалить навсегда' });
	const nickname = dialog().getByLabelText('Введите ваш ник для подтверждения');
	await expect.element(permanent).toBeDisabled();
	await dialog().getByLabelText('Пароль', { exact: true }).fill('example password');
	await nickname.fill('different');
	await expect.element(permanent).toBeDisabled();
	await nickname.fill('POTTER');
	await permanent.click();
	await expect.element(dialog().getByText(/Есть незавершённые платежи/)).toBeVisible();
	await permanent.click();
	await expect.element(nickname).toHaveAttribute('aria-invalid', 'true');
	await permanent.click();
	await expect.poll(() => goTo.mock.calls[0]?.[0]).toBe('/');
	expect(remove).toHaveBeenLastCalledWith({ password: 'example password', nickname: 'POTTER' });
	expect(session.user).toBeNull();
	expect(session.profile).toBeUndefined();
	expect(session.readerPaymentsEnabled).toBeUndefined();
	expect(notify).toHaveBeenCalledWith('Аккаунт удалён');
});

it('shows admin access and prevents an administrator from opening the deletion dialog', async () => {
	setup({ ...user, isAdmin: true });
	await expect.element(page.getByRole('link', { name: 'Панель администратора' })).toBeVisible();
	await expect
		.element(page.getByText('Администратор не может удалить аккаунт самостоятельно'))
		.toBeVisible();
	await expect
		.element(page.getByRole('button', { name: 'Удалить аккаунт' }))
		.not.toBeInTheDocument();
});

it('locks mandatory notification categories and rolls back a rejected optimistic update', async () => {
	const pending = Promise.withResolvers<{ categories: typeof preferences }>();
	const save = vi.spyOn(api, 'updateNotificationPreferences').mockReturnValueOnce(pending.promise);
	setup();
	const notifications = page.getByRole('region', { name: 'Уведомления' });
	for (const name of ['Платежи и подписки', 'Модерация', 'Безопасность']) {
		const locked = notifications.getByRole('switch', { name });
		await expect.element(locked).toBeDisabled();
		await expect.element(locked).toHaveAttribute('aria-checked', 'true');
	}
	const content = notifications.getByRole('switch', { name: 'Публикации' });
	await content.click();
	await expect.element(content).toHaveAttribute('aria-checked', 'false');
	expect(save).toHaveBeenCalledWith(
		{ categories: [{ category: 'content', enabled: false }] },
		expect.any(AbortSignal)
	);
	pending.reject(new ApiError('category_locked', 422));
	await expect.element(content).toHaveAttribute('aria-checked', 'true');
	expect(notify).toHaveBeenCalledWith('Эту категорию нельзя отключить.');
});

it('holds preferences after a rate limit, then allows a clean retry', async () => {
	const changed = preferences.map((item) =>
		item.category === 'interactions' ? { ...item, enabled: false } : item
	);
	const save = vi
		.spyOn(api, 'updateNotificationPreferences')
		.mockRejectedValueOnce(new ApiError('rate_limit', 429, 1))
		.mockResolvedValueOnce({ categories: changed });
	setup();
	const interactions = page.getByRole('switch', { name: 'Активность' });
	await interactions.click();
	await expect.element(interactions).toHaveAttribute('aria-checked', 'true');
	await expect.element(interactions).toHaveAttribute('aria-disabled', 'true');
	expect(notify).toHaveBeenCalledWith(expect.stringContaining('Слишком много попыток'));
	await expect.element(interactions).toHaveAttribute('aria-disabled', 'false');
	await interactions.click();
	await expect.element(interactions).toHaveAttribute('aria-checked', 'false');
	await expect.element(page.getByText('Настройки уведомлений сохранены')).toBeInTheDocument();
	expect(save).toHaveBeenCalledTimes(2);
});

import ToastProvider from '#lib/toast/ToastProvider.svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { api, ApiError, type Profile, type Subscription, type Tier } from '#lib/api/client.js';
import { Session } from '#lib/session.svelte.js';
import Subscriptions from './+page.svelte';
import SubscriptionDialog from './SubscriptionDialog.svelte';
import '../../layout.css';
import '../reader.css';

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('#lib/session.svelte.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/session.svelte.js')>()),
	getSession
}));

const profile: Profile = {
	id: '2',
	nickname: 'garden',
	displayName: 'Тихий сад',
	description: '',
	avatar: null,
	cover: null
};
const subscription: Subscription = {
	id: '3',
	authorId: profile.id,
	nickname: profile.nickname,
	displayName: profile.displayName,
	tierId: '4',
	tierName: 'Мастерская',
	priceKopecks: 29900,
	autoRenew: true,
	paidUntil: '2026-12-22T12:24:00Z',
	nextTierId: null,
	nextPriceKopecks: null,
	nextTierName: '',
	stoppedReason: '',
	active: true
};
const current: Tier = {
	id: subscription.tierId,
	name: subscription.tierName,
	description: 'Заметки из мастерской',
	priceKopecks: subscription.priceKopecks,
	used: true,
	archived: false,
	position: 2
};
const nextTier = { ...current, id: '5', name: 'Оранжерея', priceKopecks: 49900, position: 3 };
const lowTier = { ...current, id: '6', name: 'Садовые заметки', priceKopecks: 50, position: 1 };
const dialog = () => page.getByRole('dialog');

function setup() {
	const session = new Session(
		async () => {},
		() => undefined
	);
	session.user = {
		id: '1',
		nickname: 'reader',
		email: 'reader@example.test',
		emailVerified: true,
		isAdmin: false
	};
	getSession.mockReturnValue(session);
}

afterEach(() => vi.restoreAllMocks());

it('starts with three skeletons, then links from the empty list to discovery', async () => {
	setup();
	const pending = Promise.withResolvers<Awaited<ReturnType<typeof api.subscriptions>>>();
	vi.spyOn(api, 'subscriptions').mockReturnValue(pending.promise);
	const { container } = render(Subscriptions, {}, { wrapper: ToastProvider });
	expect(container.querySelectorAll('.skeleton')).toHaveLength(3);
	pending.resolve({ subscriptions: [], hasMore: false, paymentsEnabled: true });
	await expect
		.element(page.getByRole('heading', { name: 'У вас пока нет подписок' }))
		.toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'Найти авторов' }))
		.toHaveAttribute('href', '/');
	await expect.element(page.getByText(/Тестовый магазин/)).not.toBeInTheDocument();
});

it('shows the payments-unavailable banner and disables both billing actions', async () => {
	setup();
	vi.spyOn(api, 'subscriptions').mockResolvedValue({
		subscriptions: [subscription],
		hasMore: false,
		paymentsEnabled: false
	});
	vi.spyOn(api, 'author').mockResolvedValue({ profile, tiers: [current] });
	render(Subscriptions, {}, { wrapper: ToastProvider });
	await expect
		.element(page.getByRole('status').filter({ hasText: 'Оплата временно недоступна' }))
		.toBeVisible();
	await expect.element(page.getByRole('button', { name: /Сменить уровень/ })).toBeDisabled();
	await expect
		.element(page.getByRole('button', { name: /Отключить автопродление/ }))
		.toBeDisabled();
});

it('sorts tiers, disables the current and low-price tiers, and waits for revised price approval', async () => {
	setup();
	const loadAuthor = vi
		.fn<(nickname: string, refresh?: boolean) => ReturnType<typeof api.author>>()
		.mockResolvedValueOnce({ profile, tiers: [lowTier, current, nextTier] })
		.mockResolvedValueOnce({ profile, tiers: [current, { ...nextTier, priceKopecks: 54950 }] });
	const change = vi
		.spyOn(api, 'changeSubscriptionTier')
		.mockRejectedValueOnce(new ApiError('price_changed', 409))
		.mockResolvedValueOnce({ message: 'Уровень изменится со следующего оплаченного периода.' });
	const onSuccess = vi.fn().mockResolvedValue(undefined);
	const { container } = render(SubscriptionDialog, {
		subscription,
		mode: 'tier',
		loadAuthor,
		onSuccess,
		onClose: vi.fn()
	});
	await expect.element(dialog()).toHaveAccessibleName(/Тихий сад/);
	const option = dialog().getByRole('radio', { name: /Оранжерея/ });
	await expect.element(option).toBeEnabled();
	expect(Array.from(container.querySelectorAll('input')).map((input) => input.value)).toEqual([
		'5',
		'4',
		'6'
	]);
	await expect.element(dialog().getByRole('radio', { name: /Мастерская.*Текущий/ })).toBeDisabled();
	await expect.element(dialog().getByRole('radio', { name: /Садовые заметки/ })).toBeDisabled();
	await expect.element(dialog().getByText(/Минимальный платёж 1 ₽/)).toBeVisible();
	await option.click();
	const confirm = dialog().getByRole('button', { name: 'Подтвердить' });
	await confirm.click();
	await expect
		.element(dialog().getByRole('alert'))
		.toHaveTextContent(/Цена изменилась, теперь 549,50\s*₽\. Продолжить\?/);
	expect(change).toHaveBeenCalledTimes(1);
	expect(change.mock.calls[0][1]).toEqual({ tierId: nextTier.id, priceKopecks: 49900 });
	expect(loadAuthor.mock.calls[1]).toEqual([profile.nickname, true]);
	await confirm.click();
	await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
	expect(change.mock.calls[1][1]).toEqual({ tierId: nextTier.id, priceKopecks: 54950 });
});

it('confirms cancellation once and reports a retryable error live', async () => {
	setup();
	const pending = Promise.withResolvers<Awaited<ReturnType<typeof api.cancelSubscription>>>();
	const cancel = vi
		.spyOn(api, 'cancelSubscription')
		.mockReturnValueOnce(pending.promise)
		.mockResolvedValueOnce({ message: 'Автопродление отключено. Оплаченный доступ сохранён.' });
	const onSuccess = vi.fn().mockResolvedValue(undefined);
	const { container } = render(SubscriptionDialog, {
		subscription,
		mode: 'cancel',
		loadAuthor: vi.fn(),
		onSuccess,
		onClose: vi.fn()
	});
	await expect.element(dialog().getByText(/Доступ сохранится до 22 декабря 2026/)).toBeVisible();
	await expect.element(dialog().getByText('Автоматические продления остановятся.')).toBeVisible();
	await expect.element(dialog().getByRole('button', { name: 'Не отменять' })).toHaveFocus();
	const confirm = dialog().getByRole('button', { name: 'Отключить автопродление' });
	await confirm.click();
	container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
	expect(cancel).toHaveBeenCalledOnce();
	pending.reject(new ApiError('unavailable', 503));
	await expect.element(dialog().getByRole('alert')).toHaveTextContent(/временно недоступен/);
	await confirm.click();
	await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
	expect(cancel).toHaveBeenCalledTimes(2);
});

it('explains cancellation with no date and never calls the API when dismissed', async () => {
	setup();
	const cancel = vi.spyOn(api, 'cancelSubscription');
	const onClose = vi.fn();
	render(SubscriptionDialog, {
		subscription: { ...subscription, paidUntil: null },
		mode: 'cancel',
		loadAuthor: vi.fn(),
		onSuccess: vi.fn(),
		onClose
	});
	await expect.element(dialog().getByText('Оплаченный доступ сохранится.')).toBeVisible();
	await dialog().getByRole('button', { name: 'Не отменять' }).click();
	await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
	expect(cancel).not.toHaveBeenCalled();
});

import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { api, type Payment, type Profile, type Tier } from '#lib/api/client.js';
import { Session } from '#lib/session.svelte.js';
import SubscribeDialog from './SubscribeDialog.svelte';

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('#lib/session.svelte.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/session.svelte.js')>()),
	getSession
}));

const profile: Profile = {
	id: '2',
	nickname: 'alina',
	displayName: 'Алина Вербова',
	description: '',
	avatar: null,
	cover: null
};
const tier: Tier = {
	id: '7',
	name: 'Мастерская',
	description: '',
	priceKopecks: 15050,
	position: 1,
	archived: false,
	used: true
};
const invoice: Payment = {
	id: 'open-invoice',
	agreementId: 'hidden-agreement',
	nickname: 'garden',
	displayName: '<strong>Другой автор</strong>',
	tierId: '8',
	tierName: '<em>Оранжерея</em>',
	status: 'pending',
	amountKopecks: tier.priceKopecks,
	confirmationUrl: 'https://yoomoney.ru/checkout',
	avatar: null,
	createdAt: '2026-11-22T12:00:00Z',
	periodStart: null,
	periodEnd: null,
	renewal: false,
	test: true,
	failureCode: ''
};

afterEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

it.each([
	invoice,
	{
		...invoice,
		nickname: profile.nickname,
		displayName: profile.displayName,
		status: 'queued',
		amountKopecks: 20600,
		confirmationUrl: ''
	}
] as const)('shows the checkout invoice details for $nickname', async (payment) => {
	const session = new Session(
		async () => {},
		() => undefined
	);
	vi.spyOn(api, 'ownProfile').mockResolvedValue({ ownerId: '1', profile: null });
	session.setUser({
		id: '1',
		nickname: 'reader',
		email: 'reader@example.test',
		emailVerified: true,
		isAdmin: false
	});
	getSession.mockReturnValue(session);
	const checkout = vi.spyOn(api, 'checkout').mockResolvedValue({ payment });
	render(SubscribeDialog, {
		nickname: profile.nickname,
		initialTierId: tier.id,
		initialAuthor: { profile, tiers: [tier] },
		showTestStore: false,
		onClose: vi.fn()
	});
	const dialog = page.getByRole('dialog', { name: 'Оформить подписку' });
	await expect.element(dialog.getByRole('radio', { name: /Мастерская/ })).toBeChecked();
	await dialog.getByRole('button', { name: 'Перейти к оплате' }).click();
	const status = dialog.getByRole('status');
	await expect
		.element(status)
		.toHaveTextContent(
			payment.status === 'pending'
				? 'У вас уже есть неоплаченный счёт на 150,50 ₽'
				: 'У вас уже есть неоплаченный счёт на 206,00 ₽'
		);
	await expect
		.element(status.getByText(`Автор счёта: ${payment.displayName}`, { exact: true }))
		.toBeVisible();
	await expect
		.element(status.getByText(`Счёт на уровень ${payment.tierName}`, { exact: true }))
		.toBeVisible();
	await expect.element(dialog.getByRole('radio', { name: /Мастерская/ })).not.toBeInTheDocument();
	if (payment.confirmationUrl) {
		await expect.element(dialog.getByRole('button', { name: 'Продолжить оплату' })).toBeEnabled();
	} else {
		await expect
			.element(dialog.getByRole('link', { name: 'Продолжить оплату' }))
			.toHaveAttribute('href', '/payments/open-invoice');
	}
	expect(checkout).toHaveBeenCalledExactlyOnceWith(
		{ tierId: tier.id, priceKopecks: tier.priceKopecks, autoRenew: false },
		expect.any(AbortSignal)
	);
});

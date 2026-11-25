import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { api, ApiError, type Payment } from '#lib/api/client.js';
import { Session } from '#lib/session.svelte.js';
import { historyPayment } from '../history.fixture.js';
import PaymentDetail from './PaymentDetail.svelte';
import '../../../layout.css';
import '../../reader.css';

const { getSession, refreshAll, goto } = vi.hoisted(() => ({
	getSession: vi.fn(),
	refreshAll: vi.fn(),
	goto: vi.fn()
}));
vi.mock('$app/navigation', () => ({ refreshAll, goto }));
vi.mock('#lib/session.svelte.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/session.svelte.js')>()),
	getSession
}));

const { nickname, displayName, tierName } = historyPayment;
const payment: Payment = { ...historyPayment, amountKopecks: 15050, confirmationUrl: '' };
const authorPath = `/authors/${nickname}`;
const payHref = 'https://yookassa.ru/checkout';
const now = Date.now();
const profile = { id: '2', nickname, displayName, description: '', avatar: null, cover: null };

function setup(status: Payment['status'], overrides: Partial<Payment> = {}) {
	vi.spyOn(api, 'ownProfile').mockResolvedValue({ ownerId: '1', profile: null });
	const session = new Session(
		async () => {},
		() => undefined
	);
	session.setUser({
		id: '1',
		email: 'reader@example.test',
		nickname: 'reader',
		emailVerified: true,
		isAdmin: false
	});
	getSession.mockReturnValue(session);
	const requests = vi.spyOn(api, 'payment').mockResolvedValue({
		payment: { ...payment, status, ...overrides }
	});
	const history = vi.spyOn(api, 'payments').mockResolvedValue({
		payments: [historyPayment],
		hasMore: false
	});
	const author = vi.spyOn(api, 'author').mockResolvedValue({
		profile,
		tiers: [
			{
				id: '7',
				name: tierName,
				description: '',
				priceKopecks: 15050,
				archived: false,
				used: true,
				position: 1
			}
		]
	});
	return { session, requests, history, author };
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

it.each([
	['queued', 'Проверяем платёж', ['Перейти к автору', 'К платежам']],
	[
		'pending',
		'Проверяем платёж',
		['Продолжить оплату', 'Перейти к автору', 'Открыть ленту', 'К платежам']
	],
	['succeeded', 'Оплачено', ['Перейти к автору', 'Открыть ленту', 'К платежам']],
	['canceled', 'Платёж отклонён', ['Повторить оплату', 'Перейти к автору', 'К платежам']],
	['review', 'Платёж на проверке', ['Перейти к автору', 'К платежам']]
] as const)(
	'renders the %s status with a single primary action',
	async (status, heading, actions) => {
		const { session, history, author } = setup(status, {
			confirmationUrl: payHref,
			failureCode: 'raw_code'
		});
		session.readerPaymentsEnabled = false;
		const { container } = render(PaymentDetail, { id: payment.id });
		await expect
			.element(page.getByRole('heading', { name: 'Статус платежа', level: 1 }))
			.toBeVisible();
		await expect.element(page.getByRole('heading', { name: heading, level: 2 })).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: historyPayment.displayName }))
			.toHaveAttribute('href', authorPath);
		await vi.waitFor(() => expect(author).toHaveBeenCalledOnce());
		expect(history).toHaveBeenCalledOnce();
		expect(session.readerPaymentHistory.get(payment.id)?.tierName).toBe(historyPayment.tierName);
		const statusRegion = container.querySelector('[role="status"]')!;
		expect(statusRegion).toHaveAttribute('aria-live', 'polite');
		expect(statusRegion.querySelector(`.status-icon .${status} svg`)).toHaveAttribute(
			'aria-hidden',
			'true'
		);
		expect(statusRegion.querySelector('.amount')).toHaveTextContent('150,50 ₽');
		expect(container.querySelector('dl')).not.toHaveTextContent('Сумма');
		expect(container).not.toHaveTextContent(/raw_code|hidden-agreement|Тестовый магазин/);
		expect(
			Array.from(container.querySelectorAll('.actions a'), (a) => a.textContent?.trim())
		).toEqual(actions);
		expect(container.querySelectorAll('.actions .button-primary')).toHaveLength(1);
		expect(container.querySelector('.actions .button-primary')).toHaveTextContent(actions[0]);
		expect(container.querySelector('.history')).not.toHaveClass('button');
		if (status === 'pending')
			await expect
				.element(page.getByRole('link', { name: actions[0] }))
				.toHaveAttribute('href', payHref);
		if (status === 'canceled')
			await expect
				.element(page.getByRole('link', { name: actions[0] }))
				.toHaveAttribute('href', `${authorPath}/subscribe?tier=7`);
	}
);

it('uses cached history and keeps a usable retry link if the original tier is missing', async () => {
	const { session, history, author } = setup('canceled');
	session.readerPaymentHistory.set(payment.id, historyPayment);
	author.mockResolvedValue({ profile, tiers: [] });
	render(PaymentDetail, { id: payment.id });
	await expect
		.element(page.getByRole('link', { name: 'Повторить оплату' }))
		.toHaveAttribute('href', `${authorPath}/subscribe`);
	await vi.waitFor(() => expect(author).toHaveBeenCalledOnce());
	expect(history).not.toHaveBeenCalled();
});

it('updates the live status without replacing the focused history link and invalidates reader data', async () => {
	const { requests, session } = setup('pending', { confirmationUrl: payHref });
	const reset = vi.spyOn(session, 'resetReaderCache');
	requests.mockResolvedValueOnce({ payment: { ...payment, status: 'pending' } }).mockResolvedValue({
		payment: {
			...payment,
			status: 'succeeded',
			periodStart: new Date(now - 86_400_000).toISOString(),
			periodEnd: new Date(now + 86_400_000).toISOString()
		}
	});
	const { container } = render(PaymentDetail, { id: payment.id });
	await expect.element(page.getByRole('status')).toHaveTextContent('Проверяем платёж');
	const historyLink = page.getByRole('link', { name: 'К платежам' }).element() as HTMLElement;
	historyLink.focus();
	await expect.element(page.getByRole('status')).toHaveTextContent('Оплачено');
	expect(historyLink).toHaveFocus();
	expect(container.querySelector('.payment')).toHaveClass('confirmed');
	expect(container.querySelector('dd time[datetime]')).toBeTruthy();
	expect(reset).toHaveBeenCalledOnce();
	expect(refreshAll).toHaveBeenCalledOnce();
});

it('limits a direct lookup to five pages and keeps the feed action when metadata is missing', async () => {
	const { history, author } = setup('succeeded', { periodStart: null, periodEnd: null });
	history.mockResolvedValue({
		payments: [{ ...historyPayment, id: 'another-payment' }],
		hasMore: true
	});
	const { container } = render(PaymentDetail, { id: payment.id });
	await expect
		.element(page.getByRole('link', { name: 'Открыть ленту' }))
		.toHaveClass('button-primary');
	await vi.waitFor(() =>
		expect(history.mock.calls.map(([offset]) => offset)).toEqual([0, 1, 2, 3, 4])
	);
	expect(container).toHaveTextContent('Платёж получен');
	expect(container).not.toHaveTextContent(/Период доступа|Уровень|Перейти к автору/);
	expect(author).not.toHaveBeenCalled();
});

it('shows only the server label for a deleted author and hides unsafe confirmation links', async () => {
	const { history, author } = setup('pending', {
		confirmationUrl: 'https://yookassa.ru.example.test/'
	});
	history.mockResolvedValue({
		payments: [
			{
				...historyPayment,
				nickname: 'deleted',
				displayName: 'Удалённый автор',
				tierId: null,
				tierName: 'Удалённый уровень'
			}
		],
		hasMore: false
	});
	render(PaymentDetail, { id: payment.id });
	await expect.element(page.getByText('Удалённый автор')).toBeVisible();
	await expect.element(page.getByRole('link', { name: 'Удалённый автор' })).not.toBeInTheDocument();
	await expect
		.element(page.getByRole('link', { name: 'Продолжить оплату' }))
		.not.toBeInTheDocument();
	expect(author).not.toHaveBeenCalled();
});

it('opens the shared 404 without looking up payment history', async () => {
	const { requests, history } = setup('review');
	requests.mockRejectedValue(new ApiError('not_found', 404));
	render(PaymentDetail, { id: payment.id });
	await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/404', { replaceState: true }));
	expect(history).not.toHaveBeenCalled();
});

it('shows a skeleton, a 503 retry, and the card after retrying', async () => {
	const { requests } = setup('succeeded', { periodStart: null, periodEnd: null });
	const initial = Promise.withResolvers<{ payment: Payment }>();
	requests.mockReturnValueOnce(initial.promise);
	render(PaymentDetail, { id: payment.id });
	await expect.element(page.getByRole('status')).toHaveTextContent('Загружаем статус платежа');
	initial.reject(new ApiError('unavailable', 503));
	await expect.element(page.getByRole('alert')).toHaveTextContent('Сервис временно недоступен');
	await page.getByRole('button', { name: 'Повторить' }).click();
	await expect.element(page.getByRole('heading', { level: 2, name: 'Оплачено' })).toBeVisible();
	expect(requests).toHaveBeenCalledTimes(2);
});

it('enforces Retry-After on the initial request', async () => {
	const { requests } = setup('review');
	requests.mockRejectedValueOnce(new ApiError('rate_limit', 429, 1));
	render(PaymentDetail, { id: payment.id });
	const button = page.getByRole('button', { name: 'Повторить' });
	await expect.element(button).toBeDisabled();
	await expect.element(button).toBeEnabled();
	expect(requests).toHaveBeenCalledOnce();
	await button.click();
	await expect
		.element(page.getByRole('heading', { level: 2, name: 'Платёж на проверке' }))
		.toBeVisible();
});

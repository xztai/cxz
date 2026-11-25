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
const payment: Payment = {
	...historyPayment,
	tierId: '7',
	amountKopecks: 15050,
	confirmationUrl: '',
	avatar: null
};
const avatar: NonNullable<Payment['avatar']> = {
	url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRVEAAAAASUVORK5CYII=',
	contentType: 'image/png',
	sizeBytes: 68,
	width: 1,
	height: 1
};
const authorPath = `/authors/${nickname}`;
const payHref = 'https://yookassa.ru/checkout';
const now = Date.now();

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
	const author = vi.spyOn(api, 'author').mockRejectedValue(new ApiError('not_found', 404));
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
	'renders the %s status with payment details and a single primary action on direct entry',
	async (status, heading, actions) => {
		const { requests, history, author } = setup(status, {
			confirmationUrl: payHref,
			failureCode: 'raw_code',
			avatar: status === 'succeeded' ? avatar : null
		});
		const { container } = render(PaymentDetail, { id: payment.id });
		await expect
			.element(page.getByRole('heading', { name: 'Статус платежа', level: 1 }))
			.toBeVisible();
		await expect.element(page.getByRole('heading', { name: heading, level: 2 })).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: displayName }))
			.toHaveAttribute('href', authorPath);
		if (status === 'succeeded') {
			await vi.waitFor(() =>
				expect(container.querySelector('.author .avatar img.loaded')).toHaveAttribute(
					'src',
					avatar.url
				)
			);
		} else {
			expect(container.querySelector('.author .avatar')).toHaveTextContent('АВ');
		}
		await expect.element(page.getByText(tierName, { exact: true })).toBeVisible();
		expect(requests).toHaveBeenCalledExactlyOnceWith(payment.id, expect.any(AbortSignal));
		expect(history).not.toHaveBeenCalled();
		expect(author).not.toHaveBeenCalled();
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

it.each([
	{
		nickname: 'deleted',
		tierId: null,
		displayName: 'Удалённый автор',
		tierName: 'Удалённый уровень'
	},
	{
		nickname: null,
		tierId: '7',
		displayName: '<strong>Недоступный автор</strong>',
		tierName: '<em>Мастерская</em>'
	}
])('renders an unavailable author without a link or image ($nickname)', async (party) => {
	const { history, author } = setup('canceled', {
		...party,
		// Null is accepted defensively even though PaymentParty specifies a string.
		nickname: party.nickname as Payment['nickname']
	});
	const { container } = render(PaymentDetail, { id: payment.id });
	await expect.element(page.getByText(party.displayName, { exact: true })).toBeVisible();
	await expect.element(page.getByText(party.tierName, { exact: true })).toBeVisible();
	for (const name of [party.displayName, 'Перейти к автору', 'Повторить оплату'])
		await expect.element(page.getByRole('link', { name })).not.toBeInTheDocument();
	expect(container.querySelector('dl img')).toBeNull();
	expect(history).not.toHaveBeenCalled();
	expect(author).not.toHaveBeenCalled();
});

it('keeps the author link when only the tier ID is unavailable', async () => {
	setup('canceled', { tierId: null });
	render(PaymentDetail, { id: payment.id });
	await expect.element(page.getByRole('link', { name: 'Перейти к автору' })).toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'Повторить оплату' }))
		.not.toBeInTheDocument();
});

it('hides an unsafe confirmation URL', async () => {
	setup('pending', { confirmationUrl: 'https://yookassa.ru.example.test/' });
	render(PaymentDetail, { id: payment.id });
	await expect.element(page.getByRole('heading', { name: 'Проверяем платёж' })).toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'Продолжить оплату' }))
		.not.toBeInTheDocument();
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

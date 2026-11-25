import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { api, ApiError, type PaymentHistory } from '#lib/api/client.js';
import { Session } from '#lib/session.svelte.js';
import Payments from './+page.svelte';
import { historyPayment, localDate } from './history.fixture.js';
import '../../layout.css';
import '../reader.css';

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('#lib/session.svelte.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/session.svelte.js')>()),
	getSession
}));

function setup() {
	vi.spyOn(api, 'ownProfile').mockResolvedValue({ ownerId: '1', profile: null });
	const session = new Session(
		async () => {},
		() => undefined
	);
	session.setUser({
		id: '1',
		nickname: 'reader',
		email: 'reader@example.test',
		emailVerified: true,
		isAdmin: false
	});
	getSession.mockReturnValue(session);
	return vi.spyOn(api, 'author').mockResolvedValue({
		profile: {
			id: '2',
			nickname: historyPayment.nickname,
			displayName: historyPayment.displayName,
			description: '',
			avatar: null,
			cover: null
		},
		tiers: []
	});
}

afterEach(() => vi.restoreAllMocks());

it.each([360, 768, 1280])(
	'renders every status and separate row and author targets at %i px',
	async (width) => {
		await page.viewport(width, 900);
		const author = setup();
		const records = [
			{ status: 'queued', label: 'В очереди' },
			{ status: 'pending', label: 'Ожидает оплаты' },
			{ status: 'succeeded', label: 'Оплачено', detail: 'Доступ: 22 нояб. – 22 дек.' },
			{
				status: 'canceled',
				label: 'Отклонён',
				failureCode: 'new_provider_code',
				detail: 'Платёж отклонён'
			},
			{
				status: 'review',
				label: 'На проверке',
				failureCode: 'moderation_payment_captured',
				detail: 'Платёж получен, но доступ пока не выдан. Он на проверке'
			}
		] as const;
		vi.spyOn(api, 'payments').mockResolvedValue({
			payments: records.map((record, index) => ({
				...historyPayment,
				id: record.status,
				status: record.status,
				amountKopecks: index ? 29900 : 15050,
				renewal: index === 2,
				failureCode: 'failureCode' in record ? record.failureCode : ''
			})),
			hasMore: false
		});
		const { container } = render(Payments);
		await expect.element(page.getByRole('table', { name: 'История платежей' })).toBeVisible();
		await vi.waitFor(() => expect(author).toHaveBeenCalledOnce());
		expect(container.querySelectorAll('a a')).toHaveLength(0);
		expect(container).not.toHaveTextContent(
			/new_provider_code|moderation_payment_captured|hidden-agreement|Тестовый магазин/
		);

		const activated: (string | null)[] = [];
		container.addEventListener('click', (event) => {
			event.preventDefault();
			activated.push((event.target as Element).closest('a')?.getAttribute('href') ?? null);
		});
		const links = page.getByRole('link', { name: /^Платёж от/ });
		await expect
			.element(links.first())
			.toHaveAccessibleName(/22 ноября.*150,50\s*₽, в очереди, Алина Вербова/);
		for (const [index, record] of records.entries()) {
			const link = links.nth(index).element();
			const row = link.closest('tr')!;
			const badge = row.querySelector(`.status .${record.status}`)!;
			expect(badge).toHaveTextContent(record.label);
			expect(badge.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
			expect(row.querySelector('.status-detail')?.textContent).toBe(
				'detail' in record ? record.detail : undefined
			);
			expect(row.querySelector('time')).toHaveAttribute('datetime', historyPayment.createdAt);
			expect(row.querySelector('time')).toHaveAttribute('title', expect.stringContaining('12:24'));
			expect(row.querySelector('.avatar')).toHaveTextContent('АВ');
			expect(getComputedStyle(row).display).toBe(width === 360 ? 'grid' : 'table-row');
		}
		await expect.element(page.getByText('Продление')).toBeVisible();
		const row = links.first().element().closest('tr')!;
		const amount = row.querySelector('.amount')!;
		const authorLink = row.querySelector<HTMLAnchorElement>('.author-link')!;
		const { x, y, width: cellWidth, height } = amount.getBoundingClientRect();
		const rowTarget = document.elementFromPoint(x + cellWidth / 2, y + height / 2);
		expect(rowTarget?.closest('a')).toBe(links.first().element());
		(rowTarget as HTMLElement).click();
		await page.getByRole('link', { name: 'Алина Вербова', exact: true }).first().click();
		expect(activated).toEqual(['/payments/queued', '/authors/alina']);
		expect(authorLink.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
		(links.first().element() as HTMLElement).focus();
		expect(getComputedStyle(row).outlineWidth).toBe('3px');
		await userEvent.keyboard('{Tab}');
		expect(authorLink).toHaveFocus();
		expect(document.documentElement.scrollWidth).toBe(window.innerWidth);
	}
);

it('preserves the list on 503, retries the same offset, and focuses the first added payment', async () => {
	await page.viewport(768, 900);
	setup();
	const next = Promise.withResolvers<Awaited<ReturnType<typeof api.payments>>>();
	const old = { ...historyPayment, id: 'old', createdAt: localDate(2026, 9, 19) };
	const more = { ...old, id: 'more', createdAt: localDate(2026, 9, 17) };
	const request = vi
		.spyOn(api, 'payments')
		.mockResolvedValueOnce({ payments: [historyPayment], hasMore: true })
		.mockReturnValueOnce(next.promise)
		.mockResolvedValueOnce({ payments: [historyPayment, old], hasMore: true })
		.mockResolvedValueOnce({ payments: [more], hasMore: false });
	const { container } = render(Payments);
	const button = page.getByRole('button', { name: 'Показать ещё' });
	await button.click();
	await expect
		.element(page.getByRole('button', { name: 'Загружаем платежи…' }))
		.toHaveAttribute('aria-disabled', 'true');
	await expect.element(page.getByRole('link', { name: /^Платёж от/ })).toBeVisible();
	next.reject(new ApiError('unavailable', 503));
	await expect.element(page.getByRole('alert')).toHaveTextContent(/временно недоступен/);
	const retry = page.getByRole('button', { name: 'Повторить' });
	await expect.element(retry).toHaveFocus();
	await retry.click();
	await expect.element(page.getByRole('link', { name: /^Платёж от/ }).nth(1)).toHaveFocus();
	expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent(
		'Загружено ещё 1 платёж'
	);
	await button.click();
	await expect.element(page.getByRole('link', { name: /^Платёж от/ }).nth(2)).toHaveFocus();
	await expect.element(button).not.toBeInTheDocument();
	expect(container.querySelectorAll('tbody')).toHaveLength(2);
	expect(request.mock.calls.map(([offset]) => offset)).toEqual([0, 1, 1, 3]);
});

it('shows five skeleton rows, then the empty history and both destinations', async () => {
	setup();
	const first = Promise.withResolvers<Awaited<ReturnType<typeof api.payments>>>();
	vi.spyOn(api, 'payments').mockReturnValue(first.promise);
	const { container } = render(Payments);
	expect(container.querySelectorAll('tr.skeleton')).toHaveLength(5);
	await expect.element(page.getByRole('status')).toHaveTextContent('Загружаем платежи…');
	first.resolve({ payments: [], hasMore: false });
	await expect.element(page.getByRole('heading', { name: 'Платежей пока нет' })).toBeVisible();
	const empty = page.getByRole('region', { name: 'Платежей пока нет' });
	await expect.element(empty.getByText('Здесь появятся оплаты подписок')).toBeVisible();
	await expect
		.element(empty.getByRole('link', { name: 'Найти авторов' }))
		.toHaveAttribute('href', '/');
	await expect
		.element(empty.getByRole('link', { name: 'Мои подписки' }))
		.toHaveAttribute('href', '/subscriptions');
	await expect.element(page.getByRole('button', { name: 'Показать ещё' })).not.toBeInTheDocument();
});

it.each(['deleted', null])(
	'displays an unavailable author in the history (%s)',
	async (nickname) => {
		const author = setup();
		const removed: PaymentHistory = {
			...historyPayment,
			// Null is accepted defensively even though PaymentParty specifies a string.
			nickname: nickname as PaymentHistory['nickname'],
			displayName: 'Удалённый автор',
			tierId: null,
			tierName: 'Удалённый уровень'
		};
		const custom = '[b]<strong>Мастерская</strong>[/b]';
		vi.spyOn(api, 'payments').mockResolvedValue({
			payments: [removed, { ...historyPayment, id: 'active', tierId: '19', tierName: custom }],
			hasMore: false
		});
		const { container } = render(Payments);
		await expect.element(page.getByText(removed.displayName, { exact: true })).toBeVisible();
		await expect.element(page.getByText(removed.tierName, { exact: true })).toBeVisible();
		await expect.element(page.getByText(custom, { exact: true })).toBeVisible();
		const row = container.querySelector('a[data-payment-id="test-payment"]')?.closest('tr');
		expect(row?.querySelector('a[href^="/authors/"]')).toBeNull();
		expect(row?.querySelector('img')).toBeNull();
		await vi.waitFor(() => expect(author).toHaveBeenCalledOnce());
		expect(author.mock.calls[0][0]).toBe('alina');
	}
);

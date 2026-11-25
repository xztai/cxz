import { describe, expect, it } from 'vitest';
import { formatSubscriptionPrice } from '#lib/reader/format.js';
import { appendUnique } from '#lib/reader/requests.js';
import { groupPayments, paymentDate, paymentStatusDetail } from './history.js';
import { historyPayment, localDate } from './history.fixture.js';

describe('payment history formatting', () => {
	it.each([
		[29900, '299\u00a0₽'],
		[15050, '150,50\u00a0₽'],
		[100000000, '1\u00a0000\u00a0000\u00a0₽']
	])('formats %i kopecks without an unnecessary decimal part', (amount, expected) => {
		expect(formatSubscriptionPrice(amount)).toBe(expected);
	});

	it('formats the time, the full date and a short date relative to the local year', () => {
		const timestamp = localDate(2026, 10, 22);
		expect(paymentDate(timestamp, 2026)).toEqual({
			day: '22 ноября',
			time: '12:24',
			full: expect.stringMatching(/22 нояб\. 2026 г\., 12:24/u)
		});
		expect(paymentDate(timestamp, 2027).day).toBe('22 ноября 2026');
	});

	it('shows access dates only when a succeeded payment provides both dates', () => {
		const paid = { ...historyPayment, status: 'succeeded' as const };
		expect(paymentStatusDetail(paid)).toBe('Доступ: 22 нояб. – 22 дек.');
		expect(paymentStatusDetail({ ...paid, periodStart: null })).toBeUndefined();
		expect(paymentStatusDetail({ ...paid, periodEnd: null })).toBeUndefined();
		expect(paymentStatusDetail({ ...paid, periodEnd: localDate(2027, 0, 22) })).toBe(
			'Доступ: 22 нояб. 2026 – 22 янв. 2027'
		);
	});

	it.each(['queued', 'pending', 'review'] as const)('omits extra text for %s', (status) => {
		expect(paymentStatusDetail({ ...historyPayment, status })).toBeUndefined();
	});

	it.each([
		['canceled', 'payment_canceled', 'Оплата не прошла.'],
		['canceled', 'author_blocked', 'Платёж не был выполнен. Оформление сейчас недоступно'],
		['canceled', 'author_deleted', 'Продление не выполнено'],
		['canceled', 'new_provider_code', 'Платёж отклонён'],
		['canceled', '', 'Платёж отклонён'],
		['pending', 'provider_unavailable', undefined],
		['review', 'moderation_unknown_result', 'Результат платежа уточняется'],
		[
			'review',
			'moderation_payment_captured',
			'Платёж получен, но доступ пока не выдан. Он на проверке'
		],
		['review', 'new_provider_code', 'Результат платежа уточняется']
	] as const)('shows a safe description for %s with code %s', (status, failureCode, text) => {
		expect(paymentStatusDetail({ ...historyPayment, status, failureCode })).toBe(text);
	});

	it('continues the boundary month across pages in server order', () => {
		const a = { ...historyPayment, id: 'a' };
		const b = { ...a, id: 'b', createdAt: localDate(2026, 9, 18) };
		const c = { ...a, id: 'c', createdAt: b.createdAt };
		const d = { ...a, id: 'd', createdAt: localDate(2025, 9, 19) };
		const groups = groupPayments(appendUnique([a, b], [b, c, d]));
		expect(groups.map(({ label, payments }) => [label, payments.map(({ id }) => id)])).toEqual([
			['Ноябрь 2026', ['a']],
			['Октябрь 2026', ['b', 'c']],
			['Октябрь 2025', ['d']]
		]);
	});
});

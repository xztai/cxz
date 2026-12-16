import { describe, expect, it } from 'vitest';
import { formatSubscriptionPrice } from '#lib/reader/format.js';
import { paymentDescription, paymentLinks, paymentPeriod } from './detail.js';

const date = (month: number, day: number, hour = 12) => new Date(2026, month - 1, day, hour);
const period = {
	periodStart: date(11, 21).toISOString(),
	periodEnd: date(12, 21).toISOString()
};
const paid = { status: 'succeeded', failureCode: '' } as const;

describe('payment period', () => {
	it.each([
		[date(11, 22), 'Оплаченный период действует до 21 декабря', 'осталось 29 дней'],
		[date(12, 24), 'Оплаченный период закончился 21 декабря', 'закончился 3 дня назад'],
		[date(11, 19), 'Оплаченный период начнётся 21 ноября', 'начнётся через 2 дня'],
		[date(12, 21, 11), 'Оплаченный период действует до 21 декабря', 'заканчивается сегодня'],
		[date(12, 21), 'Оплаченный период закончился 21 декабря', 'закончился сегодня']
	])('describes the purchased period on %s', (now, description, relative) => {
		const result = paymentPeriod(period, now);
		expect(paymentDescription(paid, 'checking', result)).toBe(description);
		expect(result?.relative).toBe(relative);
	});

	it.each([
		{ ...period, periodEnd: null },
		{ ...period, periodStart: null },
		{ periodStart: null, periodEnd: null }
	])('omits an incomplete period', (dates) => {
		const result = paymentPeriod(dates, date(11, 22));
		expect(result).toBeUndefined();
		expect(paymentDescription(paid, 'checking', result)).toBe('Платёж получен');
	});

	it('formats compact ranges across months and years', () => {
		expect(paymentPeriod(period, date(11, 22))).toMatchObject({
			start: '21 ноября',
			separator: ' – ',
			end: '21 декабря',
			suffix: ' 2026'
		});
		expect(
			paymentPeriod({ ...period, periodEnd: new Date(2027, 0, 2, 12).toISOString() }, date(11, 22))
		).toMatchObject({
			start: '21 ноября 2026',
			separator: ' – ',
			end: '2 января 2027',
			suffix: ''
		});
	});

	it('counts changes of local date even when less than 24 hours remain', () => {
		expect(
			paymentPeriod({ ...period, periodEnd: date(12, 21, 0).toISOString() }, date(12, 20, 23))
				?.relative
		).toBe('остался 1 день');
	});
});

describe('payment presentation', () => {
	it.each([
		[15_000, '150\u00a0₽'],
		[15_050, '150,50\u00a0₽'],
		[1, '0,01\u00a0₽']
	])('formats %i kopecks as rubles', (kopecks, formatted) => {
		expect(formatSubscriptionPrice(kopecks)).toBe(formatted);
	});

	it.each([
		[
			'alina',
			'9007199254740993',
			'/authors/alina',
			'/authors/alina/subscribe?tier=9007199254740993'
		],
		[null, '7', null, null],
		['alina', null, '/authors/alina', null],
		['deleted', null, null, null],
		['deleted', '7', '/authors/deleted', '/authors/deleted/subscribe?tier=7']
	])(
		'links a canceled payment with nickname %s and tier %s',
		(nickname, tierId, authorHref, retryHref) => {
			expect(paymentLinks({ status: 'canceled', nickname, tierId })).toMatchObject({
				authorHref,
				retryHref
			});
		}
	);

	it('keeps decline messages human-readable and provides a fallback', () => {
		expect(
			paymentDescription(
				{ status: 'canceled', failureCode: 'author_deleted' },
				'checking',
				undefined
			)
		).toBe('Продление не выполнено');
		expect(
			paymentDescription(
				{ status: 'canceled', failureCode: 'unknown_raw_code' },
				'checking',
				undefined
			)
		).toBe('Оплата не прошла.');
	});

	it.each(['queued', 'pending'] as const)(
		'explains a shop configuration error on a %s payment',
		(status) => {
			expect(
				paymentDescription({ status, failureCode: 'provider_configuration' }, 'checking', undefined)
			).toContain('из-за настроек магазина');
		}
	);

	it.each([
		['moderation_unknown_result', 'Результат платежа уточняется'],
		['moderation_payment_captured', 'Платёж получен, но доступ пока не выдан. Он на проверке'],
		['raw_code', 'Результат уточняется. Пока не создавайте новый платёж.']
	])('describes review with code %s', (failureCode, text) => {
		expect(paymentDescription({ status: 'review', failureCode }, 'checking', undefined)).toBe(text);
	});
});

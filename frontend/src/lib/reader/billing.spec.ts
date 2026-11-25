import { describe, expect, it } from 'vitest';
import { ApiError, type Payment, type Tier } from '#lib/api/client.js';
import {
	checkoutResult,
	confirmationLink,
	failureLabel,
	priceChanged,
	priceError,
	selectableTier
} from './billing.js';

const tier: Tier = {
	id: '1',
	name: 'Семена',
	description: '',
	position: 1,
	priceKopecks: 15050,
	used: false,
	archived: false
};

const payment: Payment = {
	id: 'local-payment',
	agreementId: '1',
	nickname: 'alina',
	displayName: 'Алина Вербова',
	tierId: tier.id,
	tierName: tier.name,
	createdAt: '2026-11-20T12:00:00Z',
	periodStart: null,
	periodEnd: null,
	status: 'queued',
	test: true,
	renewal: false,
	failureCode: '',
	amountKopecks: 15050,
	confirmationUrl: '',
	avatar: null
};

describe('checkout', () => {
	it('requires confirmation for a new price and clears unavailable choices', () => {
		expect(priceError(new ApiError('price_changed', 409))).toBe('changed');
		expect(priceChanged(tier)).toBe('Цена изменилась, теперь 150,50 ₽. Продолжить?');
		expect(priceChanged(undefined)).toContain('Этот уровень нельзя оформить');
		expect(priceError(new ApiError('invalid_price', 422))).toBe('invalid');
		expect(selectableTier({ ...tier, priceKopecks: 99 })).toBeUndefined();
		expect(selectableTier({ ...tier, archived: true })).toBeUndefined();
		expect(priceError(new ApiError('invalid_price', 503))).toBeNull();
	});

	it('offers the existing invoice explicitly when the returned amount differs', () => {
		const confirmationUrl = 'https://yoomoney.ru/checkout';
		const pending = { ...payment, status: 'pending', confirmationUrl } as const;
		const cheaper = { ...tier, priceKopecks: 100 };
		expect(checkoutResult(pending, cheaper)).toEqual({ kind: 'open', link: confirmationUrl });
		expect(checkoutResult(payment, cheaper)).toEqual({ kind: 'open', link: null });
		expect(checkoutResult(pending, tier)).toEqual({ kind: 'redirect', link: confirmationUrl });
		expect(checkoutResult(payment, tier)).toEqual({ kind: 'status' });
		expect(checkoutResult({ ...pending, confirmationUrl: '' }, tier)).toEqual({
			kind: 'invalid-url'
		});
	});

	it('recognizes an invoice for a different tier at the same price', () => {
		const confirmationUrl = 'https://yoomoney.ru/checkout';
		const pending = { ...payment, status: 'pending', confirmationUrl } as const;
		expect(checkoutResult(pending, { ...tier, id: '2' })).toEqual({
			kind: 'open',
			link: confirmationUrl
		});
	});

	it.each([
		'//yookassa.ru/checkout',
		'http://yookassa.ru/checkout',
		'https://yookassa.ru.evil.test/',
		'https://alice@yookassa.ru/',
		'https://yookassa.ru:444/'
	])('rejects a confirmation URL outside the backend policy', (url) => {
		expect(confirmationLink(url)).toBeNull();
	});
});

it.each([
	['payment_canceled', 'Оплата не прошла.'],
	['provider_rejected', 'Оплата не прошла.'],
	['renewal_stopped', 'Автопродление отключено.'],
	['provider_unavailable', 'Не удалось проверить оплату.'],
	['provider_mismatch', 'Не удалось проверить оплату.'],
	['unexpected_status', 'Не удалось проверить оплату.'],
	['unknown_result', 'Не удалось проверить оплату.'],
	['author_blocked', 'Платёж не был выполнен. Оформление сейчас недоступно'],
	['account_blocked', 'Платёж не был выполнен. Оформление сейчас недоступно'],
	['author_deleted', 'Продление не выполнено'],
	['account_deleted', 'Продление не выполнено'],
	['moderation_unknown_result', 'Результат платежа уточняется'],
	['moderation_payment_captured', 'Платёж получен, но доступ пока не выдан. Он на проверке'],
	['new_provider_code', 'Оплата не прошла.'],
	['', 'Оплата не прошла.']
])('provides a user-facing payment failure label for %s', (code, text) => {
	expect(failureLabel(code)).toBe(text);
});

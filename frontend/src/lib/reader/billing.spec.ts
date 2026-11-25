import { describe, expect, it } from 'vitest';
import { ApiError, type Payment, type Tier } from '#lib/api/client.js';
import {
	checkoutResult,
	confirmationLink,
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
	confirmationUrl: ''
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
		expect(checkoutResult(pending, 100)).toEqual({ kind: 'open', link: confirmationUrl });
		expect(checkoutResult(payment, 100)).toEqual({ kind: 'open', link: null });
		expect(checkoutResult(pending, 15050)).toEqual({ kind: 'redirect', link: confirmationUrl });
		expect(checkoutResult(payment, 15050)).toEqual({ kind: 'status' });
		expect(checkoutResult({ ...pending, confirmationUrl: '' }, 15050)).toEqual({
			kind: 'invalid-url'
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

import { describe, expect, it } from 'vitest';
import { failureLabel, stoppedLabel } from './billing.js';
import { formatDate, formatMoney, statusLabel } from './format.js';
import { safeReturnPath } from '#lib/auth/navigation.js';

describe('reader formatting', () => {
	it.each([
		[15050, '150,50 ₽'],
		[100, '1,00 ₽'],
		[1, '0,01 ₽'],
		[123450, '1 234,50 ₽'],
		[Number.MAX_SAFE_INTEGER, '90 071 992 547 409,91 ₽'],
		[0, 'Бесплатно']
	])('formats %d kopecks', (kopecks, expected) => {
		expect(formatMoney(kopecks)).toBe(expected.replace(/ ₽$/, ' ₽'));
	});

	it('renders local dates and missing dates', () => {
		const date = '2026-11-20T23:59:00Z';
		expect(formatDate(date, true)).toBe(
			new Intl.DateTimeFormat('ru-RU', {
				dateStyle: 'medium',
				timeStyle: 'short'
			}).format(new Date(date))
		);
		expect(formatDate(null)).toBe('—');
	});

	it('uses the status labels in the payment history', () => {
		expect(statusLabel('queued')).toBe('В очереди');
		expect(statusLabel('pending')).toBe('Ожидает оплаты');
		expect(statusLabel('succeeded')).toBe('Оплачено');
		expect(statusLabel('canceled')).toBe('Отклонён');
		expect(statusLabel('review')).toBe('На проверке');
	});

	it('maps billing reasons and suppresses unknown codes', () => {
		expect(failureLabel('renewal_stopped')).toBe('Автопродление отключено.');
		expect(failureLabel('provider_unavailable')).toBe('Не удалось проверить оплату.');
		expect(failureLabel('provider_rejected')).toBe('Оплата не прошла.');
		expect(failureLabel('secret_backend_code')).toBe('Оплата не прошла.');
		expect(stoppedLabel('canceled')).toBe('Вы отменили автопродление.');
		expect(stoppedLabel('tier_archived')).toBe('Уровень подписки архивирован.');
		expect(stoppedLabel('account_blocked')).toBe('Продления остановлены');
		expect(stoppedLabel('payment_canceled')).toBe('Оплата не прошла. Автопродление отключено.');
		expect(stoppedLabel('secret_backend_code')).toBe('Автопродление отключено.');
		expect(stoppedLabel('')).toBe('');
	});

	it('accepts only local reader return paths after login', () => {
		expect(safeReturnPath('/authors/quiet-garden/subscribe?tier=42')).toBe(
			'/authors/quiet-garden/subscribe?tier=42'
		);
		expect(safeReturnPath('/payments/123_abc')).toBe('/payments/123_abc');
		expect(safeReturnPath('//outside.example/payments/1')).toBeUndefined();
		expect(safeReturnPath('/payments/%2e%2e')).toBeUndefined();
		expect(safeReturnPath('/feed\\evil')).toBeUndefined();
	});
});

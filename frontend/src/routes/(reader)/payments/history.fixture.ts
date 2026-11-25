import type { PaymentHistory } from '#lib/api/client.js';

export function localDate(year: number, month: number, day: number) {
	return new Date(year, month, day, 12, 24).toISOString();
}

export const historyPayment: PaymentHistory = {
	id: 'test-payment',
	agreementId: 'hidden-agreement',
	status: 'queued',
	amountKopecks: 29900,
	renewal: false,
	test: true,
	createdAt: localDate(2026, 10, 22),
	periodStart: localDate(2026, 10, 22),
	periodEnd: localDate(2026, 11, 22),
	failureCode: '',
	nickname: 'alina',
	displayName: 'Алина Вербова',
	tierId: '1',
	tierName: 'Мастерская'
};

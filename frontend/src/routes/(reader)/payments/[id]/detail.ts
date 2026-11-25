import type { Payment, PaymentHistory } from '#lib/api/client.js';
import { statusLabel } from '#lib/reader/format.js';
import { paymentFailureDetail } from '../history.js';

export type PaymentMetadata = Pick<PaymentHistory, 'nickname' | 'displayName' | 'tierName'>;
export type CheckPhase = 'checking' | 'slow' | 'stopped';

const dayMonth = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });
const range = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' });
const days = new Intl.NumberFormat('ru', { style: 'unit', unit: 'day', unitDisplay: 'long' });
const plurals = new Intl.PluralRules('ru');

export function paymentHeading(status: Payment['status']) {
	switch (status) {
		case 'queued':
		case 'pending':
			return 'Проверяем платёж';
		case 'canceled':
			return 'Платёж отклонён';
		case 'review':
			return 'Платёж на проверке';
		default:
			return statusLabel(status);
	}
}

function calendarDay(date: Date) {
	// Compare civil dates in the user's timezone, including on 23- or 25-hour days.
	return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

function withoutYearMarker(value: string) {
	return value.replace(/\s+г\./gu, '');
}

export function paymentPeriod(payment: Pick<Payment, 'periodStart' | 'periodEnd'>, now: Date) {
	if (!payment.periodStart || !payment.periodEnd) return;

	const start = new Date(payment.periodStart);
	const end = new Date(payment.periodEnd);
	const parts = range.formatRangeToParts(start, end);
	const lastStart = parts.findLastIndex(({ source }) => source === 'startRange');
	const firstEnd = parts.findIndex(({ source }) => source === 'endRange');
	const lastEnd = parts.findLastIndex(({ source }) => source === 'endRange');
	const join = (from: number, to?: number) =>
		withoutYearMarker(
			parts
				.slice(from, to)
				.map(({ value }) => value)
				.join('')
		);
	const currentDay = calendarDay(now);
	const startIn = calendarDay(start) - currentDay;
	const endIn = calendarDay(end) - currentDay;

	const labels =
		start > now
			? {
					description: `Оплаченный период начнётся ${dayMonth.format(start)}`,
					relative: startIn ? `начнётся через ${days.format(startIn)}` : 'начнётся сегодня'
				}
			: end <= now
				? {
						description: `Оплаченный период закончился ${dayMonth.format(end)}`,
						relative: endIn ? `закончился ${days.format(-endIn)} назад` : 'закончился сегодня'
					}
				: {
						description: `Оплаченный период действует до ${dayMonth.format(end)}`,
						relative: endIn
							? `${plurals.select(endIn) === 'one' ? 'остался' : 'осталось'} ${days.format(endIn)}`
							: 'заканчивается сегодня'
					};

	return {
		start: lastStart < 0 ? join(0) : join(0, lastStart + 1),
		separator: firstEnd < 0 ? '' : join(lastStart + 1, firstEnd),
		end: firstEnd < 0 ? '' : join(firstEnd, lastEnd + 1),
		suffix: lastEnd < 0 ? '' : join(lastEnd + 1),
		...labels
	};
}

export function paymentDescription(
	payment: Pick<Payment, 'status' | 'failureCode'>,
	phase: CheckPhase,
	period: ReturnType<typeof paymentPeriod>
) {
	switch (payment.status) {
		case 'succeeded':
			return period?.description ?? 'Платёж получен';
		case 'canceled':
			return paymentFailureDetail(payment.failureCode);
		case 'review':
			return 'Результат уточняется. Пока не создавайте новый платёж.';
		default:
			if (phase === 'stopped')
				return 'Автоматическая проверка остановлена. Статус сохранится в истории платежей.';
			if (phase === 'slow')
				return 'Проверяем дольше обычного. Можно закрыть страницу, статус сохранится в истории платежей.';
			return 'Страница обновится сама. Это обычно занимает несколько секунд.';
	}
}

// The public author endpoint already excludes archived tiers.
export function retryTierId(tierName: string, tiers: ReadonlyMap<string, string> | undefined) {
	if (!tierName || !tiers) return;
	const matches = [...tiers].filter(([, name]) => name === tierName);
	if (matches.length === 1) return matches[0][0];
}

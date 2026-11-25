import type { PaymentHistory } from '#lib/api/client.js';
import { failureLabel, stoppedLabel } from '#lib/reader/billing.js';
import { formatDate } from '#lib/reader/format.js';

const dayMonth = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const shortDayMonth = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'long' });
const timeOfDay = new Intl.DateTimeFormat('ru-RU', { timeStyle: 'short' });
const plurals = new Intl.PluralRules('ru');
const paymentNoun: Partial<Record<Intl.LDMLPluralRule, string>> = {
	one: 'платёж',
	few: 'платежа'
};

export function paymentDate(value: string, currentYear: number) {
	const date = new Date(value);
	const day = dayMonth.format(date);
	return {
		day: date.getFullYear() === currentYear ? day : `${day} ${date.getFullYear()}`,
		time: timeOfDay.format(date),
		full: formatDate(value, true)
	};
}

export function paymentFailureDetail(failureCode: string, fallback?: string) {
	if (failureCode === 'author_blocked' || failureCode === 'account_blocked')
		return stoppedLabel(failureCode);
	if (failureCode === 'author_deleted' || failureCode === 'account_deleted')
		return failureLabel('renewal_stopped');
	return failureLabel(failureCode, fallback);
}

export function paymentStatusDetail(payment: PaymentHistory) {
	if (payment.status === 'canceled')
		return paymentFailureDetail(payment.failureCode, 'Платёж отклонён');
	if (payment.status !== 'succeeded' || !payment.periodStart || !payment.periodEnd) return;

	const start = new Date(payment.periodStart);
	const end = new Date(payment.periodEnd);
	const withYear = start.getFullYear() !== end.getFullYear();
	const label = (date: Date) =>
		withYear ? `${shortDayMonth.format(date)} ${date.getFullYear()}` : shortDayMonth.format(date);
	return `Доступ: ${label(start)} – ${label(end)}`;
}

export function groupPayments(items: PaymentHistory[]) {
	const groups: { id: string; label: string; payments: PaymentHistory[] }[] = [];
	for (const payment of items) {
		const date = new Date(payment.createdAt);
		const year = date.getFullYear();
		const id = `${year}-${date.getMonth()}`;
		let group = groups.at(-1);
		if (group?.id !== id) {
			const month = monthName.format(date);
			group = {
				id,
				label: `${month.charAt(0).toLocaleUpperCase('ru-RU')}${month.slice(1)} ${year}`,
				payments: []
			};
			groups.push(group);
		}
		group.payments.push(payment);
	}
	return groups;
}

export function paymentAuthor(payment: Pick<PaymentHistory, 'nickname' | 'displayName'>) {
	const { nickname, displayName } = payment;
	// The history endpoint masks deleted authors with this pair of values.
	return nickname === 'deleted' && displayName === 'Удалённый автор' ? '' : nickname;
}

export function addedPayments(count: number) {
	return `Загружено ещё ${count} ${paymentNoun[plurals.select(count)] ?? 'платежей'}`;
}

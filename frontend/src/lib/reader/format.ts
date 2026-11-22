import type { Payment } from '#lib/api/client.js';

const rubles = new Intl.NumberFormat('ru-RU', {
	style: 'currency',
	currency: 'RUB',
	minimumFractionDigits: 2
});
const digits = new Intl.NumberFormat('ru-RU', { minimumIntegerDigits: 2, useGrouping: false });
const localDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium' });
const localDateTime = new Intl.DateTimeFormat('ru-RU', {
	dateStyle: 'medium',
	timeStyle: 'short'
});

export function formatMoney(kopecks: number) {
	if (kopecks === 0) return 'Бесплатно';
	const amount = BigInt(kopecks);
	const whole = amount / 100n;
	const remainder = amount < 0n ? -amount % 100n : amount % 100n;
	return rubles
		.formatToParts(amount < 0n && whole === 0n ? -0 : whole)
		.map(({ type, value }) => (type === 'fraction' ? digits.format(remainder) : value))
		.join('');
}

export function formatSubscriptionPrice(kopecks: number) {
	return kopecks === 0 ? '0\u00a0₽' : formatMoney(kopecks).replace(/,00(?=\s₽$)/u, '');
}

const utcDateTime = new Intl.DateTimeFormat('ru-RU', {
	dateStyle: 'medium',
	timeStyle: 'short',
	timeZone: 'UTC'
});

export function formatDate(value: string | null, withTime = false, timeZone?: 'UTC') {
	if (value === null) return '—';
	return (timeZone === 'UTC' ? utcDateTime : withTime ? localDateTime : localDate).format(
		new Date(value)
	);
}

const statuses: Record<Payment['status'], string> = {
	queued: 'В очереди',
	pending: 'Ожидает оплаты',
	succeeded: 'Оплачено',
	canceled: 'Отклонён',
	review: 'На проверке'
};

export function statusLabel(status: Payment['status']) {
	return statuses[status];
}

export function paymentType(renewal: boolean) {
	return renewal ? 'Продление' : 'Первый платёж';
}

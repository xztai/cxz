import type { Subscription } from '#lib/api/client.js';

export const cancelLabel = 'Отключить автопродление';

export function subscriptionState(
	{
		active,
		autoRenew,
		paidUntil,
		stoppedReason
	}: Pick<Subscription, 'active' | 'autoRenew' | 'paidUntil' | 'stoppedReason'>,
	now = Date.now()
) {
	if (
		(stoppedReason === 'author_blocked' || stoppedReason === 'account_blocked') &&
		(active || paidUntil === null || Date.parse(paidUntil) > now)
	) {
		return 'stopped';
	}
	if (!active) return 'expired';
	if (stoppedReason === 'canceled') return 'canceled';
	return autoRenew ? 'renewing' : 'manual';
}

const relativeDay = new Intl.RelativeTimeFormat('ru-RU', { numeric: 'auto' });

export function subscriptionDate(value: string | null, now = new Date(), timeZone?: string) {
	if (!value) return null;

	const date = new Date(value);
	const calendar = new Intl.DateTimeFormat('ru-RU', {
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		timeZone
	});
	const withTime = new Intl.DateTimeFormat('ru-RU', {
		dateStyle: 'long',
		timeStyle: 'short',
		timeZone
	});
	const localDay = new Intl.DateTimeFormat('sv-SE', {
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		timeZone
	});
	// Compare local calendar dates on a UTC calendar so DST doesn't affect the distance.
	const days = (Date.parse(localDay.format(date)) - Date.parse(localDay.format(now))) / 86_400_000;

	return {
		label: calendar.format(date).replace(/\sг\.$/u, ''),
		title: withTime.format(date),
		relative: relativeDay.format(days, 'day')
	};
}

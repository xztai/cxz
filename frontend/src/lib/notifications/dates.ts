import type { Notification } from '#lib/api/client.js';
import { subscriptionDate } from '#lib/reader/subscription.js';

const relative = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });
const fullDate = new Intl.DateTimeFormat('ru', { dateStyle: 'long', timeStyle: 'short' });

export function groupNotifications(items: Notification[], now: Date, timeZone?: string) {
	const groups: { id: string; label: string; items: Notification[] }[] = [];
	const day = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone });
	let previousDay: string | undefined;
	for (const item of items) {
		const key = day.format(new Date(item.updatedAt));
		const previous = groups.at(-1);
		if (previous && previousDay === key) {
			previous.items.push(item);
			continue;
		}
		const date = subscriptionDate(item.updatedAt, now, timeZone)!;
		const label =
			date.relative === 'сегодня' || date.relative === 'вчера'
				? date.relative[0].toUpperCase() + date.relative.slice(1)
				: date.label;
		groups.push({ id: item.id, label, items: [item] });
		previousDay = key;
	}
	return groups;
}

export function notificationTime(value: string, now: Date) {
	const date = new Date(value);
	const minutes = Math.trunc((date.getTime() - now.getTime()) / 60_000);
	const text =
		Math.abs(minutes) < 60
			? relative.format(minutes, 'minute')
			: Math.abs(minutes) < 1440
				? relative.format(Math.trunc(minutes / 60), 'hour')
				: subscriptionDate(value, now)!.relative;
	return { text, title: fullDate.format(date) };
}

export function atOrBefore(value: string, cutoff: string) {
	const difference = Date.parse(value) - Date.parse(cutoff);
	if (difference !== 0) return difference < 0;
	// RFC 3339 timestamps may carry sub-millisecond precision.
	const fractional = (stamp: string) => (stamp.match(/\.(\d+)/)?.[1] ?? '').padEnd(9, '0');
	return fractional(value) <= fractional(cutoff);
}

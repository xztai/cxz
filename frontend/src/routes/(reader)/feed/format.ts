import type { FeedPost } from '#lib/api/client.js';
import type { TierNames } from '#lib/reader/feed-cache.js';

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const relative = new Intl.RelativeTimeFormat('ru', { numeric: 'always' });
const monthDay = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });
const yearMonthDay = new Intl.DateTimeFormat('ru', {
	day: 'numeric',
	month: 'long',
	year: 'numeric'
});
const dateTime = new Intl.DateTimeFormat('ru', { dateStyle: 'long', timeStyle: 'short' });

export function formatFeedDate(value: FeedPost['publishedAt'], now = new Date()) {
	if (value === null) return;
	const date = new Date(value);
	const elapsed = now.getTime() - date.getTime();
	let text: string;
	if (elapsed < 0 || elapsed >= 7 * day) {
		text = (date.getFullYear() === now.getFullYear() ? monthDay : yearMonthDay).format(date);
	} else if (elapsed < minute) {
		text = 'Только что';
	} else if (elapsed < hour) {
		text = relative.format(-Math.floor(elapsed / minute), 'minute');
	} else if (elapsed < day) {
		text = relative.format(-Math.floor(elapsed / hour), 'hour');
	} else {
		text = relative.format(-Math.floor(elapsed / day), 'day');
	}
	return { text, title: dateTime.format(date) };
}

export function accessLabel(
	{ minimumTierId, canRead }: Pick<FeedPost, 'minimumTierId' | 'canRead'>,
	tiers?: TierNames
) {
	if (minimumTierId === null) return { text: 'Публично', kind: 'public' } as const;
	const tier = tiers?.get(minimumTierId);
	const text = tier
		? canRead
			? tier
			: `Нужен уровень ${tier}`
		: tiers
			? 'Закрытый уровень'
			: canRead
				? 'Доступ открыт'
				: 'Закрытый пост';
	return { text, kind: canRead ? 'accessible' : 'locked' } as const;
}

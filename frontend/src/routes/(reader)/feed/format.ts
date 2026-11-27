import type { FeedPost } from '#lib/api/client.js';
import type { TierNames } from '#lib/reader/feed-cache.js';

const day = 86_400_000;
const relative = new Intl.RelativeTimeFormat('ru', { numeric: 'always' });
const todayOrYesterday = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });
const monthDay = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });
const yearMonthDay = new Intl.DateTimeFormat('ru', {
	day: 'numeric',
	month: 'long',
	year: 'numeric'
});
const dateTime = new Intl.DateTimeFormat('ru', { dateStyle: 'long', timeStyle: 'short' });
const plurals = new Intl.PluralRules('ru');

export function formatFeedMedia(media: FeedPost['mediaSummary'] | undefined) {
	if (!media) return [];
	const { images, audio, video, attachments } = media;
	const plural = plurals.select(attachments);
	const file = plural === 'one' ? 'файл' : plural === 'few' ? 'файла' : 'файлов';
	const counts = [
		{ icon: 'image', count: images, noun: 'фото' },
		{ icon: 'audio', count: audio, noun: 'аудио' },
		{ icon: 'video', count: video, noun: 'видео' },
		{ icon: 'file', count: attachments, noun: file }
	] as const;
	return counts.filter(({ count }) => count > 0);
}

export function feedTier(
	post: Pick<FeedPost, 'minimumTierId' | 'minimumTierName'>,
	tiers?: TierNames
) {
	return (
		post.minimumTierName ||
		(post.minimumTierId === null ? undefined : tiers?.get(post.minimumTierId))
	);
}

function calendarDay(date: Date) {
	return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / day;
}

export function formatFeedDate(value: FeedPost['publishedAt'], now = new Date()) {
	if (value === null) return;
	const date = new Date(value);
	const daysAgo = calendarDay(now) - calendarDay(date);
	let text: string;
	if (daysAgo < 0 || daysAgo >= 7) {
		text = (date.getFullYear() === now.getFullYear() ? monthDay : yearMonthDay).format(date);
	} else {
		text = (daysAgo <= 1 ? todayOrYesterday : relative).format(-daysAgo, 'day');
	}
	return { text, title: dateTime.format(date) };
}

export function accessLabel(
	post: Pick<FeedPost, 'minimumTierId' | 'minimumTierName' | 'canRead'>,
	tiers?: TierNames
) {
	const { minimumTierId, canRead } = post;
	if (canRead && minimumTierId === null) return { text: 'Публично', kind: 'public' } as const;
	const tier = feedTier(post, tiers);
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

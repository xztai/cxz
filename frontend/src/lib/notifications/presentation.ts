import { resolve } from '$app/paths';
import type { Notification, NotificationCategory } from '#lib/api/client.js';
import { failureLabel, isPaymentId } from '#lib/reader/billing.js';
import { formatSubscriptionPrice } from '#lib/reader/format.js';
import { subscriptionDate } from '#lib/reader/subscription.js';

export const categories = {
	content: {
		label: 'Публикации',
		description: 'Новые публикации авторов, на которых вы подписаны.',
		icon: 'post'
	},
	interactions: {
		label: 'Активность',
		description: 'Комментарии и лайки к вашим публикациям.',
		icon: 'comment'
	},
	audience: {
		label: 'Подписки',
		description: 'Новые подписчики на ваши уровни.',
		icon: 'users'
	},
	billing: {
		label: 'Платежи и подписки',
		description: 'Статусы платежей и изменения ваших подписок.',
		icon: 'wallet'
	},
	moderation: {
		label: 'Модерация',
		description: 'Решения модераторов по вашим материалам и аккаунту.',
		icon: 'warning'
	},
	security: {
		label: 'Безопасность',
		description: 'Изменения пароля и email.',
		icon: 'lock'
	}
} as const satisfies Record<
	NotificationCategory,
	{ label: string; description: string; icon: string }
>;

export const categoryOrder = Object.keys(categories) as NotificationCategory[];

export function notificationCategory(value: string | null): NotificationCategory | undefined {
	if (value && Object.hasOwn(categories, value)) return value as NotificationCategory;
}

const types = {
	new_posts: true,
	post_comments: true,
	post_likes: true,
	new_subscription: true,
	subscription_expiring: true,
	subscription_stopped: true,
	payment_succeeded: true,
	payment_failed: true,
	payment_review: true,
	content_hidden: true,
	content_restored: true,
	account_unblocked: true,
	password_changed: true,
	email_change_requested: true,
	email_changed: true
} satisfies Record<Notification['type'], true>;

const codes = {
	canceled: true,
	tier_archived: true,
	author_blocked: true,
	account_blocked: true,
	author_deleted: true,
	account_deleted: true,
	payment_canceled: true,
	provider_rejected: true,
	provider_unavailable: true,
	renewal_stopped: true,
	unknown_result: true
} satisfies Record<NonNullable<Notification['code']>, true>;

const plural = new Intl.PluralRules('ru');
const likes = { one: 'новый лайк', few: 'новых лайка', many: 'новых лайков' };

type Description = {
	icon: (typeof categories)[NotificationCategory]['icon'] | 'bell';
	text: string;
	secondary?: string;
	href?: string;
};

function paymentHref(id: string) {
	if (!isPaymentId(id)) return;
	return resolve('/(reader)/payments/[id]', { id: encodeURIComponent(id) });
}

export function describe(notification: Notification): Description {
	const { type, category, available, author, post, tier, subscription, payment, code, count } =
		notification;
	const icon = notificationCategory(category) ? categories[category].icon : 'bell';
	const fallback: Description = { icon, text: 'Новое уведомление' };
	if (!Object.hasOwn(types, type) || (code != null && !Object.hasOwn(codes, code))) {
		if (import.meta.env.DEV) console.warn('Получен неизвестный тип или код уведомления.');
		return fallback;
	}
	if (!available) {
		const authorUnavailable = type === 'subscription_expiring' || type === 'subscription_stopped';
		return { icon, text: authorUnavailable ? 'Автор недоступен' : 'Материал недоступен' };
	}

	const postHref =
		post && /^[1-9]\d{0,18}$/.test(post.id) ? resolve('/posts/[id]', { id: post.id }) : undefined;
	const subscriptions = () => resolve('/(reader)/subscriptions');

	switch (type) {
		case 'new_posts': {
			if (!author) return fallback;
			if (count === 1 && post)
				return {
					icon,
					text: `${author.displayName}: новая публикация «${post.title}»`,
					href: postHref
				};
			const href = /^[a-z0-9_-]{3,30}$/i.test(author.nickname)
				? resolve('/authors/[nickname]', { nickname: author.nickname })
				: undefined;
			return { icon, text: `${author.displayName}: новых публикаций — ${count}`, href };
		}
		case 'post_comments':
			if (!post) return fallback;
			return {
				icon,
				text:
					count === 1
						? `Новый комментарий к публикации «${post.title}»`
						: `К публикации «${post.title}» новых комментариев: ${count}`,
				href: postHref && `${postHref}#comments`
			};
		case 'post_likes': {
			if (!post) return fallback;
			const word = likes[plural.select(count) as keyof typeof likes] ?? likes.many;
			return { icon, text: `Публикация «${post.title}» получила ${count} ${word}`, href: postHref };
		}
		case 'new_subscription':
			if (!tier) return fallback;
			return {
				icon,
				text: `Новых подписчиков на уровень «${tier.name}»: ${count}`,
				href: resolve('/studio/analytics')
			};
		case 'subscription_expiring': {
			const date = subscriptionDate(subscription?.paidUntil ?? null)?.label;
			if (!author || !date) return fallback;
			return {
				icon,
				text: `Подписка на ${author.displayName} заканчивается ${date}`,
				href: subscriptions()
			};
		}
		case 'subscription_stopped':
			return {
				icon,
				text:
					author && (code === 'author_blocked' || code === 'author_deleted')
						? `Автор ${author.displayName} недоступен. Продления остановлены`
						: 'Продление подписки остановлено',
				href: subscriptions()
			};
		case 'payment_succeeded':
		case 'payment_failed':
		case 'payment_review': {
			if (!payment) return fallback;
			const amount = formatSubscriptionPrice(payment.amountKopecks);
			const href = paymentHref(payment.id);
			if (type === 'payment_succeeded') return { icon, text: `Платёж ${amount} прошёл`, href };
			if (type === 'payment_failed')
				return {
					icon,
					text: `Платёж ${amount} не выполнен`,
					secondary: failureLabel(code ?? '', 'Платёж отклонён'),
					href
				};
			return {
				icon,
				text: `Платёж ${amount} на проверке`,
				secondary: failureLabel(code ?? '', 'Результат платежа уточняется'),
				href
			};
		}
		case 'content_hidden':
			return { icon, text: 'Ваш материал скрыт модератором' };
		case 'content_restored':
			return { icon, text: 'Материал снова доступен' };
		case 'account_unblocked':
			return {
				icon,
				text: 'Аккаунт разблокирован. Автопродления не возобновились, оформите подписки заново',
				href: subscriptions()
			};
		case 'password_changed':
			return { icon, text: 'Пароль был изменён', href: resolve('/settings') };
		case 'email_change_requested':
			return {
				icon,
				text: 'Запрошена смена email. Подтвердите её по ссылке из письма',
				href: resolve('/settings')
			};
		case 'email_changed':
			return { icon, text: 'Email изменён', href: resolve('/settings') };
	}
}

export function unreadBadge(count: number) {
	return count >= 100 ? '99+' : count > 0 ? String(count) : '';
}

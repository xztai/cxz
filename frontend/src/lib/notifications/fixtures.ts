import type { Notification, NotificationPreference } from '#lib/api/client.js';

export const updatedAt = '2026-11-27T12:00:00Z';

export function notification(overrides: Partial<Notification> = {}): Notification {
	return {
		id: '1',
		type: 'password_changed',
		category: 'security',
		count: 1,
		createdAt: updatedAt,
		updatedAt,
		read: false,
		available: true,
		author: null,
		post: null,
		tier: null,
		subscription: null,
		payment: null,
		code: null,
		...overrides
	};
}

export const noticePost = { id: '10', title: 'Утро в саду' };
export const noticeAuthor = { nickname: 'garden', displayName: 'Зоя Лесова' };
export const noticePayment = {
	id: 'demo-payment',
	amountKopecks: 15000,
	status: 'succeeded'
} as const;

export const preferences: NotificationPreference[] = [
	{ category: 'content', enabled: true, locked: false },
	{ category: 'interactions', enabled: true, locked: false },
	{ category: 'audience', enabled: true, locked: false },
	{ category: 'billing', enabled: true, locked: true },
	{ category: 'moderation', enabled: true, locked: true },
	{ category: 'security', enabled: true, locked: true }
];

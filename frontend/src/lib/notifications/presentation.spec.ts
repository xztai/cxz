import { expect, it, vi } from 'vitest';
import type { Notification } from '#lib/api/client.js';
import { failureLabel } from '#lib/reader/billing.js';
import { notification, noticeAuthor, noticePayment, noticePost } from './fixtures.js';
import { describe } from './presentation.js';

it.each([
	['new_posts', 'Зоя Лесова: новая публикация «Утро в саду»', '/posts/10'],
	['post_comments', 'Новый комментарий к публикации «Утро в саду»', '/posts/10#comments'],
	['post_likes', 'Публикация «Утро в саду» получила 1 новый лайк', '/posts/10'],
	['new_subscription', 'Новых подписчиков на уровень «Оранжерея»: 1', '/studio/analytics'],
	[
		'subscription_expiring',
		'Подписка на Зоя Лесова заканчивается 28 ноября 2026',
		'/subscriptions'
	],
	['subscription_stopped', 'Продление подписки остановлено', '/subscriptions'],
	['payment_succeeded', 'Платёж 150\u00a0₽ прошёл', '/payments/demo-payment'],
	['payment_failed', 'Платёж 150\u00a0₽ не выполнен', '/payments/demo-payment'],
	['payment_review', 'Платёж 150\u00a0₽ на проверке', '/payments/demo-payment'],
	['content_hidden', 'Ваш материал скрыт модератором', undefined],
	['content_restored', 'Материал снова доступен', undefined],
	[
		'account_unblocked',
		'Аккаунт разблокирован. Автопродления не возобновились, оформите подписки заново',
		'/subscriptions'
	],
	['password_changed', 'Пароль был изменён', '/settings'],
	[
		'email_change_requested',
		'Запрошена смена email. Подтвердите её по ссылке из письма',
		'/settings'
	],
	['email_changed', 'Email изменён', '/settings']
] as const)('describes %s and keeps unavailable targets private', (type, text, href) => {
	const item = notification({
		type,
		author: noticeAuthor,
		post: noticePost,
		tier: { id: '2', name: 'Оранжерея' },
		subscription: { id: '3', paidUntil: '2026-11-28T12:00:00Z' },
		payment: noticePayment
	});
	expect(describe(item)).toMatchObject({ text });
	expect(describe(item).href).toBe(href);
	const unavailable = describe({ ...item, available: false });
	expect(unavailable.text).toMatch(/^(Материал|Автор) недоступен$/);
	expect(unavailable.href).toBeUndefined();
	expect(unavailable.secondary).toBeUndefined();
});

it('handles grouped events and exact Russian plural forms', () => {
	expect(
		describe(notification({ type: 'new_posts', count: 21, author: noticeAuthor, post: noticePost }))
	).toMatchObject({ text: 'Зоя Лесова: новых публикаций — 21', href: '/authors/garden' });
	expect(describe(notification({ type: 'post_comments', count: 3, post: noticePost })).text).toBe(
		'К публикации «Утро в саду» новых комментариев: 3'
	);
	for (const [count, ending] of [
		[2, '2 новых лайка'],
		[11, '11 новых лайков'],
		[21, '21 новый лайк']
	] as const) {
		expect(describe(notification({ type: 'post_likes', count, post: noticePost })).text).toContain(
			ending
		);
	}
});

it('uses the shared payment reasons and keeps nonzero kopecks', () => {
	for (const type of ['payment_failed', 'payment_review'] as const) {
		const code = 'unknown_result';
		const result = describe(
			notification({ type, code, payment: { ...noticePayment, amountKopecks: 15025 } })
		);
		expect(result.secondary).toBe(failureLabel(code));
		expect(result.text).toContain('150,25\u00a0₽');
	}
	expect(
		describe(
			notification({ type: 'subscription_stopped', code: 'author_deleted', author: noticeAuthor })
		).text
	).toBe('Автор Зоя Лесова недоступен. Продления остановлены');
});

it('falls back for unknown types and codes without leaking their values', () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		for (const patch of [
			{ type: 'toString' },
			{ type: 'payment_failed', code: 'future_payment_code', payment: noticePayment }
		]) {
			const result = describe(notification(patch as Partial<Notification>));
			expect(result).toEqual({ icon: 'lock', text: 'Новое уведомление' });
		}
		if (import.meta.env.DEV) expect(warn).toHaveBeenCalledTimes(2);
	} finally {
		warn.mockRestore();
	}
});

it('uses the IDs accepted by the payment route and rejects invalid segments', () => {
	const item = (id: string) =>
		notification({ type: 'payment_succeeded', payment: { ...noticePayment, id } });
	expect(describe(item('custom-payment_1')).href).toBe('/payments/custom-payment_1');
	expect(describe(item('other/section?query#hash')).href).toBeUndefined();
	expect(describe(item('..')).href).toBeUndefined();
});

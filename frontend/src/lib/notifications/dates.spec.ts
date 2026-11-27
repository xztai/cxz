import { expect, it } from 'vitest';
import { atOrBefore, groupNotifications, notificationTime } from './dates.js';
import { notification } from './fixtures.js';

it('groups consecutive rows by local calendar days without reordering them', () => {
	const now = new Date('2026-11-27T19:15:00Z');
	const items = [
		notification({ id: '1', updatedAt: '2026-11-27T19:09:00Z' }),
		notification({ id: '2', updatedAt: '2026-11-27T18:59:00Z' }),
		notification({ id: '3', updatedAt: '2026-11-27T18:58:00Z' }),
		notification({ id: '4', updatedAt: '2026-11-26T18:59:00Z' })
	];
	expect(groupNotifications(items, now, 'Asia/Yekaterinburg')).toEqual([
		{ id: '1', label: 'Сегодня', items: [items[0]] },
		{ id: '2', label: 'Вчера', items: [items[1], items[2]] },
		{ id: '4', label: '26 ноября 2026', items: [items[3]] }
	]);
	expect(groupNotifications(items, now, 'UTC')[0].items).toEqual(items.slice(0, 3));
	expect(notificationTime(items[0].updatedAt, now).text).toBe('6 минут назад');
});

it('matches the inclusive server cutoff at sub-millisecond precision', () => {
	const cutoff = '2026-11-27T19:09:00.132456Z';
	expect(atOrBefore(cutoff, cutoff)).toBe(true);
	expect(atOrBefore('2026-11-27T19:09:00.132457Z', cutoff)).toBe(false);
	expect(atOrBefore('2026-11-27T20:09:00.132+01:00', cutoff)).toBe(true);
});

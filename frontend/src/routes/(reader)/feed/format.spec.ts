import { describe, expect, it } from 'vitest';
import { accessLabel, formatFeedDate } from './format.js';

describe('feed dates', () => {
	const now = new Date(2026, 10, 28, 12);
	const at = (year: number, day: number) => new Date(year, 10, day, 10, 30).toISOString();

	it('formats a recent date and supplies the full date and time', () => {
		expect(formatFeedDate(at(2026, 26), now)).toEqual({
			text: '2 дня назад',
			title: expect.stringMatching(/26 ноября 2026.*10:30/)
		});
	});

	it('omits the current year and includes a previous year', () => {
		expect(formatFeedDate(at(2026, 20), now)?.text).toBe('20 ноября');
		expect(formatFeedDate(at(2025, 20), now)?.text).toMatch(/^20 ноября 2025/);
		expect(formatFeedDate(null, now)).toBeUndefined();
	});
});

describe('feed access labels', () => {
	const tiers = new Map([['3', 'Мастерская']]);
	const locked = { minimumTierId: '3', canRead: false };

	it('shows the public label without a tier lookup', () => {
		expect(accessLabel({ minimumTierId: null, canRead: true })).toEqual({
			kind: 'public',
			text: 'Публично'
		});
	});

	it('indicates when the tier is required and omits that requirement with access', () => {
		expect(accessLabel(locked, tiers)).toEqual({
			kind: 'locked',
			text: 'Нужен уровень Мастерская'
		});
		expect(accessLabel({ ...locked, canRead: true }, tiers)).toEqual({
			kind: 'accessible',
			text: 'Мастерская'
		});
	});

	it('identifies an archived tier when the author response has no match', () => {
		expect(accessLabel({ ...locked, minimumTierId: '5' }, tiers)).toEqual({
			kind: 'locked',
			text: 'Закрытый уровень'
		});
	});

	it('uses generic labels when the author request fails', () => {
		expect(accessLabel(locked)).toEqual({ kind: 'locked', text: 'Закрытый пост' });
		expect(accessLabel({ ...locked, canRead: true })).toEqual({
			kind: 'accessible',
			text: 'Доступ открыт'
		});
	});
});

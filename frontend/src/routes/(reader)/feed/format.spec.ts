import { afterEach, describe, expect, it, vi } from 'vitest';
import { accessLabel, formatFeedDate } from './format.js';

describe('feed dates', () => {
	const now = new Date(2026, 10, 28, 12);
	const at = (year: number, day: number) => new Date(year, 10, day, 10, 30).toISOString();

	afterEach(() => vi.unstubAllEnvs());

	it('formats a recent date and supplies the full date and time', () => {
		expect(formatFeedDate(at(2026, 26), now)).toEqual({
			text: '2 дня назад',
			title: expect.stringMatching(/26 ноября 2026.*10:30/)
		});
	});

	it('uses the local date immediately before and after midnight', () => {
		const before = new Date(2026, 10, 27, 23, 59, 59, 999);
		const after = new Date(2026, 10, 28, 0, 0, 0, 1);
		expect(formatFeedDate(before.toISOString(), before)?.text).toBe('сегодня');
		expect(formatFeedDate(before.toISOString(), after)?.text).toBe('вчера');
		expect(formatFeedDate(new Date(2026, 10, 26, 23, 59).toISOString(), after)?.text).toBe(
			'2 дня назад'
		);
	});

	it.each([
		{ season: 'spring', month: 2, date: 8, hours: 23 },
		{ season: 'autumn', month: 10, date: 1, hours: 25 }
	])('counts two calendar days across the $season clock change', ({ month, date, hours }) => {
		vi.stubEnv('TZ', 'America/New_York');
		const published = new Date(2026, month, date - 1, 23, 30);
		const changedDayEnd = new Date(2026, month, date, 23, 30);
		const now = new Date(2026, month, date + 1, 0, 0);
		expect(changedDayEnd.getTime() - published.getTime()).toBe(hours * 3_600_000);
		expect(formatFeedDate(published.toISOString(), now)?.text).toBe('2 дня назад');
	});

	it('switches to an absolute date at exactly seven calendar days', () => {
		const now = new Date(2026, 10, 27, 0, 1);
		const late = (day: number) => new Date(2026, 10, day, 23, 59).toISOString();
		expect(formatFeedDate(late(21), now)?.text).toBe('6 дней назад');
		expect(formatFeedDate(late(20), now)?.text).toBe('20 ноября');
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
		expect(accessLabel({ ...locked, minimumTierId: '5', minimumTierName: 'Архив' }, tiers)).toEqual(
			{
				kind: 'locked',
				text: 'Нужен уровень Архив'
			}
		);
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

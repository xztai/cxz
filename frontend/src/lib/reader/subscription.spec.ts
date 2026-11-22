import { describe, expect, it } from 'vitest';
import { formatSubscriptionPrice } from './format.js';
import { subscriptionDate, subscriptionState } from './subscription.js';

const now = new Date('2026-11-22T12:00:00Z');
const paidUntil = '2026-12-22T12:24:00Z';
const active = { active: true, autoRenew: true, paidUntil, stoppedReason: '' } as const;

describe('subscription card state', () => {
	const cases = [
		['renewing', active],
		['manual', { ...active, autoRenew: false }],
		['canceled', { ...active, autoRenew: false, stoppedReason: 'canceled' }],
		['manual', { ...active, autoRenew: false, stoppedReason: 'tier_archived' }],
		['manual', { ...active, autoRenew: false, stoppedReason: 'provider_rejected' }],
		['stopped', { ...active, active: false, autoRenew: false, stoppedReason: 'author_blocked' }],
		['stopped', { ...active, autoRenew: false, stoppedReason: 'account_blocked' }],
		['expired', { ...active, active: false, autoRenew: false, stoppedReason: 'canceled' }],
		[
			'expired',
			{ ...active, active: false, paidUntil: now.toISOString(), stoppedReason: 'author_blocked' }
		],
		['expired', { ...active, active: false, autoRenew: false, paidUntil: null }]
	] as const;

	it.each(cases)('uses %s for %o', (expected, subscription) => {
		expect(subscriptionState(subscription, now.getTime())).toBe(expected);
	});
});

describe('subscription formatting', () => {
	it('uses a long local date and local time in the title', () => {
		expect(subscriptionDate(paidUntil, now, 'Asia/Yekaterinburg')).toEqual({
			label: '22 декабря 2026',
			title: expect.stringMatching(/22 декабря 2026.*17:24/u),
			relative: 'через 30 дней'
		});
		expect(subscriptionDate(null, now)).toBeNull();
	});

	it('counts midnight boundaries in the user time zone', () => {
		const now = new Date('2026-11-22T18:59:59Z');
		const end = '2026-11-22T19:00:01Z';
		expect(subscriptionDate(end, now, 'Asia/Yekaterinburg')).toMatchObject({
			label: '23 ноября 2026',
			relative: 'завтра'
		});
		expect(subscriptionDate(end, now, 'UTC')?.relative).toBe('сегодня');
	});

	it('counts days across both length changes from daylight saving time', () => {
		const zone = 'Europe/Berlin';
		expect(
			subscriptionDate('2026-03-29T22:30:00Z', new Date('2026-03-28T23:30:00Z'), zone)?.relative
		).toBe('завтра');
		expect(
			subscriptionDate('2026-10-24T22:30:00Z', new Date('2026-10-25T23:30:00Z'), zone)?.relative
		).toBe('вчера');
	});

	it.each([
		[29900, '299 ₽'],
		[15050, '150,50 ₽'],
		[120000, '1 200 ₽'],
		[1, '0,01 ₽'],
		[0, '0 ₽']
	])('formats %d kopecks with the required precision', (kopecks, expected) => {
		expect(formatSubscriptionPrice(kopecks)).toBe(expected);
	});
});

import { describe, expect, it } from 'vitest';
import type { Profile, User } from '#lib/api/client.js';
import { accountNavigation, primaryNavigation } from './header-navigation.js';

const user: User = {
	id: '1',
	email: 'author@example.test',
	nickname: 'potter',
	emailVerified: true,
	isAdmin: false
};
const profile: Profile = {
	id: user.id,
	nickname: user.nickname,
	displayName: 'Пётр Гончар',
	description: '',
	avatar: null,
	cover: null
};

describe('header navigation', () => {
	it('shows discovery and the introduction for a guest', () => {
		expect(primaryNavigation(null, undefined, '/').map((link) => link.label)).toEqual([
			'Как это работает',
			'Найти авторов'
		]);
	});

	it('shows the author onboarding label for a reader with no profile', () => {
		expect(primaryNavigation(user, null, '/(reader)/feed').map((link) => link.label)).toEqual([
			'Лента',
			'Найти авторов',
			'Стать автором'
		]);
		expect(accountNavigation(user, null).map((link) => link.label)).toEqual([
			'Мои подписки',
			'Платежи',
			'Настройки'
		]);
	});

	it('shows Studio and a public profile link for a creator', () => {
		expect(primaryNavigation(user, profile, '/studio').at(-1)).toMatchObject({
			path: '/studio',
			label: 'Студия',
			current: true
		});
		expect(accountNavigation(user, profile).map((link) => link.path)).toEqual([
			'/authors/[nickname]',
			'/(reader)/subscriptions',
			'/(reader)/payments',
			'/settings'
		]);
	});

	it('keeps admin access in the account menu even without a profile', () => {
		const admin = { ...user, isAdmin: true };
		expect(accountNavigation(admin, null).map((link) => link.label)).toEqual([
			'Мои подписки',
			'Платежи',
			'Настройки',
			'Админка'
		]);
		expect(primaryNavigation(admin, null, '/admin').some((link) => link.current)).toBe(false);
		expect(primaryNavigation(admin, null, '/settings').some((link) => link.current)).toBe(false);
	});

	it('marks the information page for guests', () => {
		expect(primaryNavigation(null, undefined, '/about').find((link) => link.current)?.path).toBe(
			'/about#how-it-works'
		);
	});

	it.each([
		['/authors', '/authors'],
		['/authors/[nickname]', '/authors'],
		['/(reader)/authors/[nickname]/subscribe', '/authors'],
		['/(reader)/feed', '/(reader)/feed'],
		['/studio/profile', '/studio']
	])('marks the section at %s', (route, current) => {
		expect(
			primaryNavigation(user, profile, route)
				.filter((link) => link.current)
				.map((link) => link.path)
		).toEqual([current]);
	});
});

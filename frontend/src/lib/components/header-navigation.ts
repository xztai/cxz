import type { Profile, User } from '#lib/api/client.js';

export function primaryNavigation(
	user: User | null,
	profile: Profile | null | undefined,
	route: string | null
) {
	const discovery = {
		path: '/authors',
		label: 'Найти авторов',
		current:
			route === '/' ||
			route === '/authors' ||
			!!route?.startsWith('/authors/') ||
			!!route?.startsWith('/(reader)/authors/')
	} as const;

	if (!user) {
		return [
			{ path: '/#how-it-works', label: 'Как это работает', current: false },
			discovery
		] as const;
	}

	return [
		{ path: '/(reader)/feed', label: 'Лента', current: route === '/(reader)/feed' },
		discovery,
		{
			path: '/studio',
			label: profile === null ? 'Стать автором' : 'Студия',
			current: route === '/studio' || !!route?.startsWith('/studio/')
		}
	] as const;
}

export function accountNavigation(user: User, profile: Profile | null | undefined) {
	return [
		...(profile
			? [{ path: '/authors/[nickname]', label: 'Мой профиль', icon: 'profile' } as const]
			: []),
		{ path: '/(reader)/subscriptions', label: 'Мои подписки', icon: 'users' },
		{ path: '/(reader)/payments', label: 'Платежи', icon: 'wallet' },
		{ path: '/settings', label: 'Настройки', icon: 'settings' },
		...(user.isAdmin ? [{ path: '/admin', label: 'Админка', icon: 'lock' } as const] : [])
	] as const;
}

import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import type { ResolvedPathname } from '$app/types';

export function goHome() {
	return goto(resolve('/'), { replace: true, refreshAll: true });
}

export function isEmailChangeRoute(route: string | null) {
	return route === '/confirm-email-change' || route === '/auth/confirm-email-change';
}

export function isActionLinkRoute(route: string | null) {
	return (
		isEmailChangeRoute(route) ||
		route === '/auth/reset' ||
		route === '/reset-password' ||
		route === '/auth/verify' ||
		route === '/verify-email'
	);
}

const returnRoutes = [
	/^\/(?:about|feed|subscriptions|settings|notifications|payments(?:\/[A-Za-z0-9_-]+)?)$/,
	/^\/authors(?:\/[A-Za-z0-9_-]{3,30}(?:\/subscribe)?)?$/,
	/^\/posts\/[1-9]\d{0,18}$/,
	/^\/studio(?:\/(?:profile|tiers|analytics|posts(?:\/(?:new|[1-9]\d{0,18}\/edit))?))?$/,
	/^\/admin(?:\/(?:reports|audit)|\/(?:reports|posts|comments|accounts)\/[1-9]\d{0,18})?$/
];

export function safeReturnPath(next: string | null | undefined): ResolvedPathname | undefined {
	if (
		!next ||
		next.length > 2048 ||
		!next.startsWith('/') ||
		next.startsWith('//') ||
		/[\\\s\p{Cc}]/u.test(next)
	)
		return;
	const url = new URL(next, 'https://etheyl.invalid');
	const pathname = next.split(/[?#]/, 1)[0];
	if (
		returnRoutes.some((route) => route.test(pathname)) &&
		url.pathname + url.search + url.hash === next
	)
		return next as ResolvedPathname;
}

export function authNext(url: { searchParams: Pick<URLSearchParams, 'get'> }) {
	return safeReturnPath(url.searchParams.get('next') ?? url.searchParams.get('returnUrl'));
}

export function authHref(route: '/login' | '/register' | '/auth/check-email', next?: string) {
	const destination = safeReturnPath(next);
	return destination
		? resolve(`${route}?${new URLSearchParams({ next: destination })}`)
		: resolve(route);
}

export function currentPath(url: Pick<URL, 'pathname' | 'search' | 'hash'>) {
	return url.pathname + url.search + url.hash;
}

export function continueAfterAuth(next?: string) {
	const destination = safeReturnPath(next) ?? resolve('/(reader)/feed');
	// eslint-disable-next-line svelte/no-navigation-without-resolve -- safeReturnPath validates the application path.
	return goto(destination, { replace: true });
}

import { goto } from '$app/navigation';
import { resolve } from '$app/paths';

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

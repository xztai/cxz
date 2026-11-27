import { resolve } from '$app/paths';
import type { ResolvedPathname } from '$app/types';
import { ApiError, errorMessage } from '#lib/api/client.js';
import type { Session } from '#lib/session.svelte.js';

export const maxOffset = 100_000;

export function appendUnique<T extends { id: string }>(items: T[], page: T[]) {
	const byId = new Map(items.map((item) => [item.id, item]));
	for (const item of page) byId.set(item.id, item);
	return [...byId.values()];
}

export function readerLogin(path: string) {
	return resolve(`/login?${new URLSearchParams({ next: path })}`);
}

export function readerReturn(next: string | null): ResolvedPathname | undefined {
	// Accept only canonical application paths on this origin.
	if (!next) return;
	if (
		!/^\/(?:feed|subscriptions|settings|notifications|payments(?:\/[A-Za-z0-9_-]+)?|authors\/[a-z0-9_-]{3,30}(?:\/subscribe)?|posts\/[1-9]\d{0,18}|admin(?:\/(?:reports|audit)|\/(?:reports|posts|comments|accounts)\/[1-9]\d{0,18})?)(?:\?[^#]*)?$/.test(
			next
		)
	)
		return;
	const url = new URL(next, 'https://etheyl.invalid');
	if (url.pathname + url.search === next) return next as ResolvedPathname;
}

export function subscribeHref(nickname: string, tier?: string) {
	return tier === undefined
		? resolve('/(reader)/authors/[nickname]/subscribe', { nickname })
		: resolve(`/(reader)/authors/[nickname]/subscribe?${new URLSearchParams({ tier })}`, {
				nickname
			});
}

export function handleUnauthorized(error: unknown, session: Session, owner: string | undefined) {
	if (!(error instanceof ApiError) || error.status !== 401) return false;
	if (session.user?.id === owner) {
		session.setUser(null);
		void session.refresh();
	}
	return true;
}

export function retryDelay(error: unknown) {
	return error instanceof ApiError && error.status === 429 ? (error.retryAfter || 900) * 1000 : 0;
}

export function requestIssue(error: unknown, text = errorMessage(error)) {
	const delay = retryDelay(error);
	return { text, retryAt: delay ? Date.now() + delay : 0 };
}

export type RequestIssue = ReturnType<typeof requestIssue>;

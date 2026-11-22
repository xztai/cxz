import { api, ApiError, type Profile } from '#lib/api/client.js';

export function subscriptionAuthors() {
	const controller = new AbortController();
	const { signal } = controller;
	const authors = new Map<string, ReturnType<typeof api.author>>();
	const avatars = new Map<string, Promise<Profile['avatar']>>();
	const imageUrls = new Set<string>();

	function loadAuthor(nickname: string, refresh = false) {
		const existing = authors.get(nickname);
		if (existing && !refresh) return existing;
		const request = api.author(nickname, signal);
		authors.set(nickname, request);
		void request.catch((error: unknown) => {
			if (
				authors.get(nickname) === request &&
				!(error instanceof ApiError && error.status === 404)
			) {
				authors.delete(nickname);
			}
		});
		return request;
	}

	async function fetchAvatar(avatar: NonNullable<Profile['avatar']>) {
		try {
			const response = await fetch(avatar.url, {
				credentials: 'same-origin',
				cache: 'no-store',
				signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
			});
			if (!response.ok) return null;
			const image = await response.blob();
			if (signal.aborted) return null;
			const url = URL.createObjectURL(image);
			imageUrls.add(url);
			return { ...avatar, url };
		} catch {
			return null;
		}
	}

	function loadAvatar(avatar: NonNullable<Profile['avatar']>) {
		const existing = avatars.get(avatar.url);
		if (existing) return existing;
		const request = fetchAvatar(avatar);
		avatars.set(avatar.url, request);
		return request;
	}

	return {
		loadAuthor,
		async loadCard(nickname: string, visible: () => boolean) {
			const { profile } = await loadAuthor(nickname);
			return profile.avatar && visible() ? loadAvatar(profile.avatar) : null;
		},
		dispose() {
			controller.abort();
			for (const url of imageUrls) URL.revokeObjectURL(url);
		}
	};
}

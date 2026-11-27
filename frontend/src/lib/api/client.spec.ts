import { expect, it, vi } from 'vitest';
import { api } from './client.js';

it('shares the first CSRF request between verification preview and session bootstrap', async () => {
	const csrf = Promise.withResolvers<Response>();
	const email = 'artist@example.test';
	const fetcher = vi.fn((url: string, options: RequestInit) => {
		if (url === '/api/v1/auth/csrf') return csrf.promise;
		expect(url).toBe('/api/v1/auth/verify-email/preview');
		expect(new Headers(options.headers).get('X-CSRF-Token')).toBe('csrf-token');
		return Promise.resolve(Response.json({ email }));
	});
	vi.stubGlobal('fetch', fetcher);
	try {
		const preview = api.preview('verification-token');
		const bootstrap = api.csrf();
		const requestsBeforeCookie = fetcher.mock.calls.length;
		csrf.resolve(Response.json({ token: 'csrf-token' }));
		await expect(preview).resolves.toEqual({ email });
		await expect(bootstrap).resolves.toEqual({ token: 'csrf-token' });
		expect(requestsBeforeCookie).toBe(1);
	} finally {
		vi.unstubAllGlobals();
	}
});

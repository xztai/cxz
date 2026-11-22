import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, api, type Profile, type User } from '#lib/api/client.js';
import { Session } from './session.svelte.js';

const user: User = {
	id: '1',
	email: 'person@example.test',
	nickname: 'person',
	emailVerified: true,
	isAdmin: false
};
const profile: Profile = {
	id: user.id,
	nickname: 'potter',
	displayName: 'Пётр Гончар',
	description: '',
	avatar: null,
	cover: null
};
const avatar = {
	url: '/avatar.png',
	contentType: 'image/png',
	sizeBytes: 312,
	width: 256,
	height: 256
};

function makeSession(expired = vi.fn()) {
	return new Session(vi.fn().mockResolvedValue(undefined), () => undefined, expired);
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it('bootstraps CSRF and loads ownProfile once across repeated successful me reads', async () => {
	const order: string[] = [];
	vi.spyOn(api, 'csrf').mockImplementation(async () => {
		order.push('csrf');
		return { token: 'token' };
	});
	vi.spyOn(api, 'me').mockImplementation(async () => {
		order.push('me');
		return { user };
	});
	vi.spyOn(api, 'ownProfile').mockImplementation(async () => {
		order.push('profile');
		return { ownerId: user.id, profile };
	});
	const session = makeSession();
	await session.refresh();
	await session.refresh();
	expect(order).toEqual(['csrf', 'me', 'profile', 'me']);
	expect(session.profile).toEqual(profile);
});

it('updates profile and account nickname from the save response and ignores stale reads', async () => {
	const pending = Promise.withResolvers<{ ownerId: string; profile: null }>();
	vi.spyOn(api, 'ownProfile').mockReturnValue(pending.promise);
	vi.spyOn(api, 'csrf').mockResolvedValue({ token: 'token' });
	const staleUser = Promise.withResolvers<{ user: User }>();
	const me = vi.spyOn(api, 'me').mockReturnValue(staleUser.promise);
	const save = vi.spyOn(api, 'saveProfile').mockResolvedValue({ ownerId: user.id, profile });
	const session = makeSession();
	session.setUser(user);
	const refresh = session.refresh();
	await expect.poll(() => me.mock.calls.length).toBe(1);
	const { nickname, displayName, description } = profile;
	const input = { nickname, displayName, description };
	await session.saveProfile(user.id, input);
	pending.resolve({ ownerId: user.id, profile: null });
	staleUser.resolve({ user });
	await refresh;
	expect(save).toHaveBeenCalledWith(user.id, input);
	expect(session.user?.nickname).toBe(nickname);
	expect(session.profile).toEqual(profile);
});

it('updates the avatar from upload and removal responses', async () => {
	vi.spyOn(api, 'ownProfile').mockResolvedValue({ ownerId: user.id, profile });
	const upload = vi
		.spyOn(api, 'uploadProfileImage')
		.mockResolvedValue({ ownerId: user.id, profile: { ...profile, avatar } });
	const remove = vi
		.spyOn(api, 'removeProfileImage')
		.mockResolvedValue({ ownerId: user.id, profile });
	const session = makeSession();
	session.setUser({ ...user, nickname: profile.nickname });
	const file = new Blob([], { type: 'image/png' });
	await session.changeProfileImage(user.id, 'avatar', file);
	expect(upload).toHaveBeenCalledWith(user.id, 'avatar', file);
	expect(session.profile?.avatar).toEqual(avatar);
	await session.changeProfileImage(user.id, 'avatar');
	expect(remove).toHaveBeenCalledWith(user.id, 'avatar');
	expect(session.profile?.avatar).toBeNull();
});

it('clears account data on logout and rejects results from a previous login as the same account', async () => {
	const pending = Promise.withResolvers<{ ownerId: string; profile: Profile }>();
	vi.spyOn(api, 'ownProfile')
		.mockReturnValueOnce(pending.promise)
		.mockResolvedValue({ ownerId: user.id, profile: null });
	const upload = Promise.withResolvers<{ ownerId: string; profile: Profile }>();
	vi.spyOn(api, 'uploadProfileImage').mockReturnValue(upload.promise);
	vi.spyOn(api, 'logout').mockResolvedValue({ message: 'ok' });
	const session = makeSession();
	session.setUser(user);
	session.readerPaymentHistory.set('1', {
		nickname: 'potter',
		displayName: 'Пётр',
		tierName: 'Золото'
	});
	session.readerPaymentsEnabled = true;
	const mutation = session.changeProfileImage(user.id, 'avatar', new Blob());
	const home = vi.fn(async () => {
		expect(session.user).toBeNull();
		expect(session.profile).toBeUndefined();
		expect(session.readerPaymentHistory.size).toBe(0);
		expect(session.readerPaymentsEnabled).toBeUndefined();
	});
	await session.logout(home);
	expect(home).toHaveBeenCalledOnce();

	session.setUser(user);
	pending.resolve({ ownerId: user.id, profile });
	upload.resolve({ ownerId: user.id, profile: { ...profile, avatar } });
	await mutation;
	expect(session.profile).toBeNull();
	expect(session.user?.nickname).toBe(user.nickname);
});

it('expires a live session on a 401 while a failed optional profile request stays silent', async () => {
	vi.spyOn(api, 'csrf').mockResolvedValue({ token: 'token' });
	vi.spyOn(api, 'me')
		.mockResolvedValueOnce({ user })
		.mockRejectedValue(new ApiError('unauthorized', 401));
	vi.spyOn(api, 'ownProfile').mockRejectedValue(new ApiError('unavailable', 503));
	const expired = vi.fn();
	const session = makeSession(expired);
	await session.refresh();
	expect(session.user).toEqual(user);
	expect(session.profile).toBeUndefined();
	expect(session.refreshIssue).toBeUndefined();
	await session.refresh();
	expect(session.user).toBeNull();
	expect(expired).toHaveBeenCalledOnce();
});

it('shares the first CSRF request when a write starts during bootstrap', async () => {
	const response = Promise.withResolvers<Response>();
	const fetcher = vi
		.fn()
		.mockReturnValueOnce(response.promise)
		.mockResolvedValueOnce(Response.json({ message: 'ok' }));
	vi.stubGlobal('fetch', fetcher);

	const bootstrap = api.csrf();
	const logout = api.logout();
	expect(fetcher).toHaveBeenCalledOnce();
	expect(fetcher.mock.calls[0][0]).toBe('/api/v1/auth/csrf');
	response.resolve(Response.json({ token: 'test-token' }));
	await Promise.all([bootstrap, logout]);

	const [path, request] = fetcher.mock.calls[1];
	expect(path).toBe('/api/v1/auth/logout');
	expect(request.method).toBe('POST');
	expect(request.headers.get('X-CSRF-Token')).toBe('test-token');
});

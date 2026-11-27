import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '#lib/api/client.js';
import { Session } from '#lib/session.svelte.js';
import { notification } from './fixtures.js';
import { NotificationStore } from './store.svelte.js';

function setup(count = 3) {
	const unauthorized = vi.fn();
	const notificationSummary = vi
		.fn<typeof api.notificationSummary>()
		.mockResolvedValue({ unreadCount: count });
	const notifications = vi
		.fn<typeof api.notifications>()
		.mockResolvedValue({ notifications: [], nextCursor: null });
	const readNotification = vi
		.fn<typeof api.readNotification>()
		.mockResolvedValue({ unreadCount: count - 1 });
	const readAllNotifications = vi
		.fn<typeof api.readAllNotifications>()
		.mockResolvedValue({ unreadCount: 0, marked: count });
	const store = new NotificationStore(unauthorized, {
		notificationSummary,
		notifications,
		readNotification,
		readAllNotifications
	});
	store.setOwner('1');
	return {
		store,
		notificationSummary,
		notifications,
		readNotification,
		readAllNotifications,
		unauthorized
	};
}

const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

it('runs at 60 seconds plus jitter and only while visible', async () => {
	const { store, notificationSummary } = setup();
	await advance(120_000);
	expect(notificationSummary).not.toHaveBeenCalled();

	store.setVisible(true);
	await advance();
	await advance(64_999);
	expect(notificationSummary).toHaveBeenCalledTimes(1);
	await advance(1);
	expect(notificationSummary).toHaveBeenCalledTimes(2);

	store.setVisible(false);
	await advance(90_000);
	expect(notificationSummary).toHaveBeenCalledTimes(2);
	store.setVisible(true);
	await advance();
	expect(notificationSummary).toHaveBeenCalledTimes(3);
});

it('checks on focus only when the previous request started more than 15 seconds ago', async () => {
	const { store, notificationSummary } = setup();
	store.setVisible(true);
	await advance();
	await advance(15_000);
	store.wake();
	await advance();
	expect(notificationSummary).toHaveBeenCalledTimes(1);

	await advance(1);
	notificationSummary.mockResolvedValue({ unreadCount: 4 });
	store.wake();
	await advance();
	expect(notificationSummary).toHaveBeenCalledTimes(2);
	expect(store.unreadCount).toBe(4);
	expect(store.increases).toBe(1);
});

it('backs off from network and server errors to five minutes then resets after success', async () => {
	const { store, notificationSummary } = setup();
	notificationSummary
		.mockRejectedValueOnce(new ApiError('network'))
		.mockRejectedValueOnce(new ApiError('unavailable', 503))
		.mockRejectedValueOnce(new ApiError('unavailable', 500));
	store.setVisible(true);
	await advance();
	store.refresh();
	await advance(119_999);
	expect(notificationSummary).toHaveBeenCalledTimes(1);
	await advance(1);
	await advance(239_999);
	expect(notificationSummary).toHaveBeenCalledTimes(2);
	await advance(1);
	await advance(299_999);
	expect(notificationSummary).toHaveBeenCalledTimes(3);
	await advance(1);
	await advance(65_000);
	expect(notificationSummary).toHaveBeenCalledTimes(5);
});

it('honors Retry-After over focus or an event refresh and prevents overlapping polls', async () => {
	const { store, notificationSummary } = setup();
	const pending = Promise.withResolvers<{ unreadCount: number }>();
	notificationSummary
		.mockRejectedValueOnce(new ApiError('rate_limit', 429, 25))
		.mockReturnValueOnce(pending.promise);
	store.setVisible(true);
	await advance();
	await advance(16_000);
	store.wake();
	await advance(8999);
	expect(notificationSummary).toHaveBeenCalledTimes(1);
	await advance(1);
	await advance(90_000);
	store.wake();
	await advance();
	expect(notificationSummary).toHaveBeenCalledTimes(2);
	pending.resolve({ unreadCount: 5 });
	await pending.promise;
	expect(store.unreadCount).toBe(5);
});

it('clears and aborts in-flight data on account change, then clears again on a 401', async () => {
	const { store, notificationSummary, unauthorized } = setup();
	store.setVisible(true);
	await advance();
	expect(store.unreadCount).toBe(3);
	const previous = Promise.withResolvers<{ unreadCount: number }>();
	notificationSummary
		.mockReturnValueOnce(previous.promise)
		.mockRejectedValueOnce(new ApiError('unauthorized', 401));
	store.refresh();
	await advance();
	const signal = notificationSummary.mock.calls[1][0];
	store.setOwner('2');
	expect(signal.aborted).toBe(true);
	expect(store.unreadCount).toBe(0);
	previous.resolve({ unreadCount: 100 });
	await advance();
	expect(unauthorized).toHaveBeenCalledWith('2');
	expect(store.unreadCount).toBe(0);
	await advance(300_000);
	expect(notificationSummary).toHaveBeenCalledTimes(3);
});

it('starts only after me confirms the user and stops after logout', async () => {
	const user = {
		id: '1',
		nickname: 'reader',
		email: 'reader@example.test',
		emailVerified: true,
		isAdmin: false
	};
	const summary = vi.spyOn(api, 'notificationSummary').mockResolvedValue({ unreadCount: 3 });
	vi.spyOn(api, 'notifications').mockResolvedValue({
		notifications: [notification()],
		nextCursor: null
	});
	vi.spyOn(api, 'ownProfile').mockResolvedValue({ ownerId: user.id, profile: null });
	vi.spyOn(api, 'csrf').mockResolvedValue({ token: 'token' });
	vi.spyOn(api, 'me').mockResolvedValue({ user });
	vi.spyOn(api, 'logout').mockResolvedValue({ message: 'ok' });
	const session = new Session(
		async () => {},
		() => undefined
	);
	session.notifications.setVisible(true);
	session.setUser(user);
	await advance(65_000);
	expect(summary).not.toHaveBeenCalled();
	await session.refresh();
	await advance();
	expect(session.notifications.unreadCount).toBe(3);
	session.notifications.openPanel(user.id);
	await advance();
	expect(session.notifications.panelItems).toHaveLength(1);
	await session.logout(async () => {});
	expect(session.notifications.unreadCount).toBe(0);
	expect(session.notifications.panelItems).toBeUndefined();
	await advance(120_000);
	expect(summary).toHaveBeenCalledOnce();
});

it('rolls back an optimistic read, retries quietly once and uses the returned count', async () => {
	const { store, readNotification } = setup();
	const pending = Promise.withResolvers<{ unreadCount: number }>();
	readNotification.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ unreadCount: 1 });
	const update = vi.fn();
	store.setVisible(true);
	await advance();
	const operation = store.read('1', notification(), update);
	expect(store.unreadCount).toBe(2);
	pending.reject(new ApiError('network'));
	await advance();
	expect(store.unreadCount).toBe(3);
	expect(update.mock.calls).toEqual([['read'], ['unread']]);
	await advance(1000);
	await operation;
	expect(readNotification).toHaveBeenCalledTimes(2);
	expect(store.unreadCount).toBe(1);
	expect(update).toHaveBeenLastCalledWith('read');
});

it('keeps a saturated badge until an authoritative mutation count and drops an older poll', async () => {
	const { store, readNotification, notificationSummary } = setup(100);
	store.setVisible(true);
	await advance();
	const old = Promise.withResolvers<{ unreadCount: number }>();
	notificationSummary.mockReturnValueOnce(old.promise);
	readNotification.mockResolvedValueOnce({ unreadCount: 99 });
	store.refresh();
	await advance();
	const operation = store.read('1', notification());
	expect(store.unreadCount).toBe(100);
	await operation;
	old.resolve({ unreadCount: 100 });
	await advance();
	expect(store.unreadCount).toBe(99);
});

it('clears the panel cache on account change and a 401, and ignores the previous account response', async () => {
	const { store, notifications, unauthorized } = setup();
	const pending = Promise.withResolvers<Awaited<ReturnType<typeof api.notifications>>>();
	notifications
		.mockResolvedValueOnce({ notifications: [notification()], nextCursor: null })
		.mockReturnValueOnce(pending.promise)
		.mockResolvedValueOnce({ notifications: [], nextCursor: null })
		.mockRejectedValueOnce(new ApiError('unauthorized', 401));
	store.openPanel('1');
	await advance();
	expect(store.panelItems).toHaveLength(1);
	store.openPanel('1');
	const signal = notifications.mock.calls[1][1];
	store.setOwner('2');
	expect(signal?.aborted).toBe(true);
	expect(store.panelItems).toBeUndefined();
	store.openPanel('1');
	expect(notifications).toHaveBeenCalledTimes(2);
	store.openPanel('2');
	await advance();
	pending.resolve({ notifications: [notification()], nextCursor: null });
	await advance();
	expect(store.panelItems).toEqual([]);
	store.openPanel('2');
	await advance();
	expect(store.panelItems).toBeUndefined();
	expect(store.panelLoading).toBe(false);
	expect(unauthorized).toHaveBeenCalledWith('2');
});

it('prefetches when summary changes and retains the stale list until the response arrives', async () => {
	const { store, notificationSummary, notifications } = setup(0);
	store.watchPanel('1', () => true);
	store.setVisible(true);
	await advance();
	expect(notifications).not.toHaveBeenCalled();
	store.openPanel('1');
	await advance();
	const cached = store.panelItems;
	expect(cached).toEqual([]);

	const pending = Promise.withResolvers<Awaited<ReturnType<typeof api.notifications>>>();
	notifications.mockReturnValueOnce(pending.promise);
	notificationSummary.mockResolvedValue({ unreadCount: 1 });
	store.refresh();
	await advance();
	expect(store.panelItems).toBe(cached);
	expect(store.panelStale).toBe(true);
	expect(notifications).toHaveBeenCalledTimes(2);
	store.openPanel('1');
	expect(notifications).toHaveBeenCalledTimes(2);
	pending.resolve({ notifications: [notification()], nextCursor: null });
	await advance();
	expect(store.panelItems).toHaveLength(1);
	expect(store.panelStale).toBe(false);
	store.refresh();
	await advance();
	expect(notifications).toHaveBeenCalledTimes(2);
});

it('shares the list request when the panel is opened while the first summary is loading', async () => {
	const { store, notificationSummary, notifications } = setup(1);
	const summary = Promise.withResolvers<{ unreadCount: number }>();
	notificationSummary.mockReturnValueOnce(summary.promise);
	notifications.mockResolvedValue({ notifications: [notification()], nextCursor: null });
	store.watchPanel('1', () => true);
	store.setVisible(true);
	await advance();

	store.openPanel('1');
	await advance();
	expect(store.panelItems).toHaveLength(1);
	summary.resolve({ unreadCount: 1 });
	await advance();
	expect(notifications).toHaveBeenCalledOnce();
});

it('reuses unchanged records and reconciles read-all with the panel cache', async () => {
	const { store, notifications, readAllNotifications } = setup();
	const first = notification();
	const second = notification({ id: '2' });
	const unread = [first, second];
	notifications.mockResolvedValue({ notifications: unread, nextCursor: null });
	store.openPanel('1');
	await advance();

	notifications.mockResolvedValueOnce({
		notifications: unread.map((item) => ({ ...item })),
		nextCursor: null
	});
	store.openPanel('1');
	await advance();
	expect(store.panelItems).toBe(unread);

	notifications.mockResolvedValueOnce({
		notifications: [{ ...first, updatedAt: '2026-11-27T13:00:00Z' }, { ...second }],
		nextCursor: null
	});
	store.openPanel('1');
	await advance();
	expect(store.panelItems?.[0]).not.toBe(first);
	expect(store.panelItems?.[1]).toBe(second);
	await store.readAllInPanel('1');
	expect(readAllNotifications).toHaveBeenCalledWith(
		{ until: '2026-11-27T13:00:00Z' },
		expect.any(AbortSignal)
	);
	expect(store.panelItems?.every((item) => item.read)).toBe(true);
});

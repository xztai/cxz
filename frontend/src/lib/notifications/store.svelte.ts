import { api, ApiError, type Notification } from '#lib/api/client.js';
import { requestIssue, retryDelay, type RequestIssue } from '#lib/reader/requests.js';
import { SvelteSet } from 'svelte/reactivity';

const interval = 60_000;
const maxInterval = 300_000;
const focusInterval = 15_000;

type Scope = {
	owner: string;
	controller: AbortController;
	reading: Set<string>;
	writes: number;
	revision: number;
	queue: Promise<unknown>;
	panelSummaryChanged: boolean;
};

type Count = { unreadCount: number };
type NotificationApi = Pick<
	typeof api,
	'notificationSummary' | 'notifications' | 'readNotification' | 'readAllNotifications'
>;
type ReadState = 'read' | 'unread' | 'missing';

export class NotificationStore {
	#count = $state<number>();
	#optimistic = $state(0);
	#increases = $state(0);
	#scope = $state.raw<Scope>();
	#visible = false;
	#polling = false;
	#timer?: ReturnType<typeof setTimeout>;
	#lastRequest = -Infinity;
	#nextRequest = 0;
	#retryAt = 0;
	#backoff = interval;
	#panelItems = $state.raw<Notification[]>();
	#panelLoading = $state(false);
	#panelIssue = $state.raw<RequestIssue>();
	#panelRequestedAt = -Infinity;
	#panelPrefetched = false;
	#panelObserver?: { owner: string; available: () => boolean };

	constructor(
		private unauthorized: (owner: string) => void,
		private transport: NotificationApi = api
	) {}

	get unreadCount() {
		// A capped count cannot be decremented until the server confirms the new value.
		return this.#count === 100 ? 100 : Math.max(0, (this.#count ?? 0) - this.#optimistic);
	}

	get increases() {
		return this.#increases;
	}

	get panelItems() {
		return this.#panelItems;
	}

	get panelLoading() {
		return this.#panelLoading;
	}

	get panelIssue() {
		return this.#panelIssue;
	}

	get panelStale() {
		return (
			this.#count !== undefined &&
			this.#panelItems !== undefined &&
			this.#panelItems.filter((item) => !item.read).length !== this.#count
		);
	}

	isOwner(owner: string) {
		return this.#scope?.owner === owner;
	}

	setOwner(owner: string | undefined) {
		if (this.#scope?.owner === owner) return;
		this.#scope?.controller.abort();
		this.#scope = undefined;
		clearTimeout(this.#timer);
		this.#polling = false;
		this.#lastRequest = -Infinity;
		this.#nextRequest = 0;
		this.#retryAt = 0;
		this.#backoff = interval;
		this.#count = undefined;
		this.#optimistic = 0;
		this.#increases = 0;
		this.#panelItems = undefined;
		this.#panelLoading = false;
		this.#panelIssue = undefined;
		this.#panelRequestedAt = -Infinity;
		this.#panelPrefetched = false;
		if (!owner) return;
		this.#scope = {
			owner,
			controller: new AbortController(),
			reading: new SvelteSet(),
			writes: 0,
			revision: 0,
			queue: Promise.resolve(),
			panelSummaryChanged: false
		};
		this.wake();
	}

	setVisible(visible: boolean) {
		this.#visible = visible;
		if (visible) this.wake();
		else clearTimeout(this.#timer);
	}

	wake() {
		if (this.#polling) return;
		if (Date.now() - this.#lastRequest > focusInterval) this.refresh();
		else this.#schedule();
	}

	refresh() {
		this.#nextRequest = Date.now();
		this.#schedule();
	}

	#schedule() {
		clearTimeout(this.#timer);
		if (!this.#visible || !this.#scope || this.#polling || this.#scope.writes) return;
		const delay = Math.max(this.#nextRequest, this.#retryAt) - Date.now();
		this.#timer = setTimeout(() => void this.#poll(), Math.max(0, delay));
	}

	#accept(count: number) {
		if (this.#count !== undefined && count > this.#count) this.#increases++;
		this.#count = count;
	}

	#handleUnauthorized(error: unknown, scope: Scope) {
		if (!(error instanceof ApiError) || error.status !== 401) return false;
		this.setOwner(undefined);
		this.unauthorized(scope.owner);
		return true;
	}

	async #poll() {
		const scope = this.#scope;
		if (!scope || !this.#visible || this.#polling || scope.writes) return;
		const { signal } = scope.controller;
		const revision = scope.revision;
		this.#polling = true;
		this.#lastRequest = Date.now();
		this.#nextRequest = this.#lastRequest + interval + Math.random() * 10_000;
		try {
			const result = await this.transport.notificationSummary(signal);
			if (signal.aborted) return;
			this.#backoff = interval;
			this.#retryAt = 0;
			if (revision === scope.revision) {
				const previous = this.#count;
				this.#accept(result.unreadCount);
				const changed = previous === undefined ? this.panelStale : result.unreadCount !== previous;
				if (changed) this.#prefetchForSummary(scope);
			}
		} catch (error) {
			if (signal.aborted) return;
			if (this.#handleUnauthorized(error, scope)) return;
			if (error instanceof ApiError && error.status === 429) {
				this.#nextRequest = Date.now() + retryDelay(error);
				this.#retryAt = this.#nextRequest;
			} else if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) {
				this.#backoff = Math.min(maxInterval, this.#backoff * 2);
				this.#retryAt = Date.now() + this.#backoff;
			}
		} finally {
			if (!signal.aborted) {
				this.#polling = false;
				this.#schedule();
			}
		}
	}

	watchPanel(owner: string, available: () => boolean) {
		const observer = { owner, available };
		this.#panelObserver = observer;
		return () => {
			if (this.#panelObserver === observer) this.#panelObserver = undefined;
		};
	}

	#prefetchForSummary(scope: Scope) {
		if (this.#panelObserver?.owner !== scope.owner || !this.#panelObserver.available()) return;
		if (this.#panelLoading) scope.panelSummaryChanged = true;
		else void this.#loadPanel(scope, true);
	}

	prefetchPanel(owner: string) {
		const scope = this.#scope;
		if (scope?.owner === owner && Date.now() - this.#panelRequestedAt >= focusInterval)
			void this.#loadPanel(scope, true);
	}

	openPanel(owner: string) {
		const scope = this.#scope;
		if (scope?.owner !== owner) return;
		const prefetched =
			this.#panelPrefetched &&
			!this.#panelIssue &&
			Date.now() - this.#panelRequestedAt < focusInterval;
		this.#panelPrefetched = false;
		if (!prefetched) void this.#loadPanel(scope, false);
	}

	async #loadPanel(scope: Scope, prefetch: boolean) {
		if (this.#panelLoading || (this.#panelIssue && this.#panelIssue.retryAt > Date.now())) return;
		this.#panelLoading = true;
		this.#panelIssue = undefined;
		this.#panelPrefetched = prefetch;
		const { signal } = scope.controller;
		try {
			while (!signal.aborted) {
				while (scope.writes && !signal.aborted) await scope.queue;
				if (signal.aborted) return;
				const revision = scope.revision;
				scope.panelSummaryChanged = false;
				this.#panelRequestedAt = Date.now();
				const result = await this.transport.notifications({ limit: 8 }, signal);
				if (signal.aborted) return;
				// A list started before a write can contain the old read status.
				if (revision !== scope.revision) continue;
				this.#replacePanelItems(result.notifications);
				if (!scope.panelSummaryChanged || !this.panelStale) return;
			}
		} catch (error) {
			if (!signal.aborted && !this.#handleUnauthorized(error, scope))
				this.#panelIssue = requestIssue(error);
		} finally {
			if (!signal.aborted) this.#panelLoading = false;
		}
	}

	#replacePanelItems(items: Notification[]) {
		const previous = this.#panelItems;
		if (!previous) {
			this.#panelItems = items;
			return;
		}
		if (
			items.length === previous.length &&
			items.every((item, index) => sameNotification(item, previous[index]))
		)
			return;
		this.#panelItems = items.map(
			(item) => previous.find((cached) => sameNotification(item, cached)) ?? item
		);
	}

	#markPanelRead(id?: string) {
		if (this.#panelItems)
			this.#replacePanelItems(
				this.#panelItems.map((item) =>
					!item.read && (id === undefined || item.id === id) ? { ...item, read: true } : item
				)
			);
	}

	readAllInPanel(owner: string) {
		const until = this.#panelItems?.[0]?.updatedAt;
		if (!until) return;
		return this.mutate(
			owner,
			(signal) => this.transport.readAllNotifications({ until }, signal),
			() => this.#markPanelRead()
		);
	}

	mutate<T extends Count>(
		owner: string,
		request: (signal: AbortSignal) => Promise<T>,
		settle?: () => void
	): Promise<T | undefined> {
		const scope = this.#scope;
		if (!scope || scope.owner !== owner) return Promise.resolve(undefined);
		const { signal } = scope.controller;
		scope.writes++;
		scope.revision++;
		const result = scope.queue.then(async () => {
			if (signal.aborted) return;
			try {
				const response = await request(signal);
				if (signal.aborted) return;
				settle?.();
				this.#accept(response.unreadCount);
				return response;
			} catch (error) {
				if (signal.aborted) return;
				if (this.#handleUnauthorized(error, scope)) return;
				throw error;
			} finally {
				if (!signal.aborted) {
					scope.writes--;
					this.#schedule();
				}
			}
		});
		scope.queue = result.catch(() => {});
		return result;
	}

	async read(owner: string, item: Notification, update?: (state: ReadState) => void) {
		const scope = this.#scope;
		if (!scope || scope.owner !== owner || item.read || scope.reading.has(item.id)) return;
		const { signal } = scope.controller;
		const settle = () => {
			this.#optimistic = Math.max(0, this.#optimistic - 1);
		};
		scope.reading.add(item.id);
		this.#optimistic++;
		update?.('read');
		const request = (signal: AbortSignal) => this.transport.readNotification(item.id, signal);
		try {
			await this.mutate(owner, request, () => {
				settle();
				this.#markPanelRead(item.id);
			});
		} catch (error) {
			if (signal.aborted) return;
			settle();
			update?.('unread');
			if (error instanceof ApiError && error.status === 404) {
				update?.('missing');
				this.#removeFromPanel(item.id);
				this.refresh();
				return;
			}
			await wait(retryDelay(error) || 1000, signal);
			if (signal.aborted) return;
			try {
				if (await this.mutate(owner, request, () => this.#markPanelRead(item.id))) update?.('read');
			} catch (retryError) {
				if (signal.aborted) return;
				if (retryError instanceof ApiError && retryError.status === 404) {
					update?.('missing');
					this.#removeFromPanel(item.id);
					this.refresh();
				}
			}
		} finally {
			scope.reading.delete(item.id);
		}
	}

	#removeFromPanel(id: string) {
		if (this.#panelItems)
			this.#replacePanelItems(this.#panelItems.filter((item) => item.id !== id));
	}
}

function sameNotification(item: Notification, previous: Notification) {
	return (
		item.id === previous.id && item.updatedAt === previous.updatedAt && item.read === previous.read
	);
}

function wait(delay: number, signal: AbortSignal) {
	return new Promise<void>((resolve) => {
		if (signal.aborted) return resolve();
		const timer = setTimeout(done, delay);
		signal.addEventListener('abort', done, { once: true });

		function done() {
			clearTimeout(timer);
			signal.removeEventListener('abort', done);
			resolve();
		}
	});
}

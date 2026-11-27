import { api, ApiError, type Notification } from '#lib/api/client.js';
import { retryDelay } from '#lib/reader/requests.js';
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
};

type Count = { unreadCount: number };
type NotificationApi = Pick<typeof api, 'notificationSummary' | 'readNotification'>;
type ReadState = 'read' | 'unread' | 'missing';

export class NotificationStore {
	#count = $state<number>();
	#optimistic = $state(0);
	#increases = $state(0);
	#scope?: Scope;
	#visible = false;
	#polling = false;
	#timer?: ReturnType<typeof setTimeout>;
	#lastRequest = -Infinity;
	#nextRequest = 0;
	#retryAt = 0;
	#backoff = interval;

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
		if (!owner) return;
		this.#scope = {
			owner,
			controller: new AbortController(),
			reading: new SvelteSet(),
			writes: 0,
			revision: 0,
			queue: Promise.resolve()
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
			if (revision === scope.revision) this.#accept(result.unreadCount);
		} catch (error) {
			if (signal.aborted) return;
			if (error instanceof ApiError && error.status === 401) {
				this.setOwner(undefined);
				this.unauthorized(scope.owner);
				return;
			}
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
				if (error instanceof ApiError && error.status === 401) {
					this.setOwner(undefined);
					this.unauthorized(scope.owner);
					return;
				}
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
			await this.mutate(owner, request, settle);
		} catch (error) {
			settle();
			update?.('unread');
			if (error instanceof ApiError && error.status === 404) {
				update?.('missing');
				this.refresh();
				return;
			}
			await wait(retryDelay(error) || 1000, signal);
			if (signal.aborted) return;
			try {
				if (await this.mutate(owner, request)) update?.('read');
			} catch (retryError) {
				if (retryError instanceof ApiError && retryError.status === 404) {
					update?.('missing');
					this.refresh();
				}
			}
		} finally {
			scope.reading.delete(item.id);
		}
	}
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

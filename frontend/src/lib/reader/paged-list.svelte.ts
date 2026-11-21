import { appendUnique, requestIssue, type RequestIssue } from './requests.js';

type ListPage<T, Key> = { items: T[]; next: Key | null };

export class PagedList<T extends { id: string }, Key> {
	items = $state.raw<T[]>([]);
	busy = $state(true);
	issue = $state.raw<RequestIssue | null>(null);
	done = $state(false);
	#next: Key;
	#controller?: AbortController;

	constructor(
		private start: Key,
		private fetchPage: (key: Key, signal: AbortSignal) => Promise<ListPage<T, Key>>,
		private unauthorized: (error: unknown) => boolean
	) {
		this.#next = start;
	}

	async load() {
		if (this.#controller || this.done || (this.issue && Date.now() < this.issue.retryAt)) return;
		const controller = new AbortController();
		this.#controller = controller;
		this.busy = true;
		this.issue = null;
		try {
			const page = await this.fetchPage(this.#next, controller.signal);
			if (controller.signal.aborted) return;
			this.items = appendUnique(this.items, page.items);
			this.done = page.next === null;
			if (page.next !== null) this.#next = page.next;
		} catch (error) {
			if (!controller.signal.aborted && !this.unauthorized(error)) this.issue = requestIssue(error);
		} finally {
			if (!controller.signal.aborted) {
				this.busy = false;
				this.#controller = undefined;
			}
		}
	}

	reload() {
		this.dispose();
		this.items = [];
		this.done = false;
		this.#next = this.start;
		return this.load();
	}

	dispose() {
		this.#controller?.abort();
		this.#controller = undefined;
	}
}

import { createContext } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

export type ToastType = 'success' | 'error' | 'info';

type Toast = { id: number; type: ToastType; message: string };

export class ToastStore {
	items = $state.raw<Toast[]>([]);
	#nextId = 0;
	#timers = new SvelteMap<number, ReturnType<typeof setTimeout>>();

	show(type: ToastType, message: string) {
		const id = ++this.#nextId;
		if (this.items.length === 3) this.dismiss(this.items[0].id);
		this.items = [...this.items, { id, type, message }];
		this.#timers.set(
			id,
			setTimeout(() => this.dismiss(id), type === 'error' ? 6500 : 3800)
		);
	}

	dismiss(id: number) {
		clearTimeout(this.#timers.get(id));
		this.#timers.delete(id);
		this.items = this.items.filter((item) => item.id !== id);
	}

	clear() {
		for (const timer of this.#timers.values()) clearTimeout(timer);
		this.#timers.clear();
		this.items = [];
	}
}

export const [getToasts, setToasts] = createContext<ToastStore>();

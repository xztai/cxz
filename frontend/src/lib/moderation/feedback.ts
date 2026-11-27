import { getToasts } from '#lib/toast/store.svelte.js';

export function getNotice() {
	const toasts = getToasts();
	return (message: string) => toasts.show('info', message);
}

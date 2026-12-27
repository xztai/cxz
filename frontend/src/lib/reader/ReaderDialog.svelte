<script lang="ts">
	import type { Snippet } from 'svelte';
	import { on } from 'svelte/events';
	import { SvelteMap } from 'svelte/reactivity';
	let {
		title,
		busy = false,
		onClose,
		children
	}: {
		title: string;
		busy?: boolean;
		onClose: () => void;
		children: Snippet<[() => void]>;
	} = $props();
	const titleId = $props.id();
	let dialog: HTMLDialogElement;

	function open(element: HTMLDialogElement) {
		dialog = element;
		const removeClose = on(element, 'close', () => onClose());
		element.showModal();
		element.querySelector<HTMLElement>('[data-dialog-initial-focus]')?.focus();
		return () => {
			// A route change closes the dialog too. Only user actions should navigate back.
			removeClose();
			if (element.open) element.close();
		};
	}

	function close() {
		if (!busy) dialog.close();
	}

	function trapFocus(event: KeyboardEvent) {
		if (event.key !== 'Tab') return;
		const controls = Array.from(
			dialog.querySelectorAll<HTMLElement>(
				'a[href], button, input, select, textarea, summary, [tabindex]'
			)
		).filter(
			(element) =>
				element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length
		);
		const radios = new SvelteMap<string, HTMLInputElement>();
		for (const control of controls) {
			if (
				control instanceof HTMLInputElement &&
				control.type === 'radio' &&
				control.name &&
				(control.checked || !radios.has(control.name))
			)
				radios.set(control.name, control);
		}
		const tabbable = controls.filter(
			(control) =>
				!(control instanceof HTMLInputElement && control.type === 'radio' && control.name) ||
				radios.get(control.name) === control
		);
		const first = tabbable[0];
		const last = tabbable.at(-1);
		if (first && last && event.target === (event.shiftKey ? first : last)) {
			event.preventDefault();
			(event.shiftKey ? last : first).focus();
		}
	}
</script>

<dialog
	{@attach open}
	aria-labelledby={titleId}
	onkeydown={trapFocus}
	oncancel={(event) => {
		if (busy) event.preventDefault();
	}}
>
	<h2 id={titleId}>{title}</h2>
	{@render children(close)}
</dialog>

<style>
	dialog {
		inset: 0;
		width: min(520px, calc(100% - 32px));
		max-height: calc(100% - 32px);
		margin: auto;
		padding: 24px;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--white);
		color: var(--ink);
		overflow-y: auto;
		overflow-wrap: anywhere;
	}
	dialog::backdrop {
		background: #171a247a;
	}
	h2 {
		margin-bottom: 16px;
		font-size: 24px;
		font-weight: 800;
		letter-spacing: -0.025em;
		line-height: 1.25;
	}
	@media (max-width: 440px) {
		dialog {
			padding: 16px;
		}
	}
</style>

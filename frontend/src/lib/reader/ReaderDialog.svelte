<script lang="ts">
	import type { Snippet } from 'svelte';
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
		element.showModal();
		return () => {
			if (element.open) element.close();
		};
	}

	function close() {
		if (!busy) dialog.close();
	}
</script>

<dialog
	{@attach open}
	aria-labelledby={titleId}
	onclose={onClose}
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

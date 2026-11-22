<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import type { ResolvedPathname } from '$app/types';
	import type { Snippet } from 'svelte';
	import ModerationNotice from '#lib/moderation/ModerationNotice.svelte';
	import Icon from './Icon.svelte';

	let { children }: { children: Snippet } = $props();

	const id = $props.id();
	let open = $state(false);
	let dialog: HTMLDialogElement;
	let trigger: HTMLButtonElement;

	function show() {
		dialog.showModal();
		open = true;
	}

	function close() {
		if (dialog?.open) dialog.close();
	}

	function closed() {
		open = false;
		trigger.focus({ preventScroll: true });
	}

	function keepFocus(event: KeyboardEvent) {
		if (event.key !== 'Tab') return;
		const targets = dialog.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)');
		const first = targets[0];
		const last = targets[targets.length - 1];
		const edge = event.shiftKey ? first : last;
		if (document.activeElement !== edge) return;
		event.preventDefault();
		(event.shiftKey ? last : first)?.focus();
	}

	function closeOnWiden() {
		if (open && !trigger.getClientRects().length) close();
	}

	function clickDialog(event: MouseEvent) {
		if (event.target === dialog) {
			close();
			return;
		}
		if (
			event.defaultPrevented ||
			event.button ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		)
			return;
		const link =
			event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href]');
		if (
			!link ||
			!link.hash ||
			link.origin !== location.origin ||
			link.pathname !== location.pathname ||
			link.search !== location.search
		)
			return;
		// Route fragment links through afterNavigate so native hash focus cannot overwrite the burger focus.
		event.preventDefault();
		const href = (link.pathname + link.search + link.hash) as ResolvedPathname;
		void goto(href, { reset: true });
	}

	afterNavigate(close);
</script>

<svelte:window onresize={closeOnWiden} />

<button
	type="button"
	class="header-icon-button toggle"
	{@attach (element) => {
		trigger = element;
	}}
	aria-label="Открыть навигацию"
	aria-haspopup="dialog"
	aria-controls={id}
	aria-expanded={open}
	onclick={show}
>
	<Icon name="menu" size={22} />
</button>

<dialog
	class="site-navigation-dialog"
	{id}
	{@attach (element) => {
		dialog = element;
	}}
	aria-labelledby={id + '-title'}
	onclose={closed}
	onkeydown={keepFocus}
	onclick={clickDialog}
>
	<div class="drawer">
		<div class="drawer-heading">
			<h2 id={id + '-title'}>Навигация</h2>
			<button
				type="button"
				class="header-icon-button"
				aria-label="Закрыть навигацию"
				onclick={close}
			>
				<Icon name="close" size={21} />
			</button>
		</div>
		<ModerationNotice>
			{@render children()}
		</ModerationNotice>
	</div>
</dialog>

<style>
	.toggle {
		display: none;
	}

	.site-navigation-dialog {
		position: fixed;
		inset: 0 0 0 auto;
		width: min(360px, calc(100% - 32px));
		max-width: none;
		height: 100%;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: var(--white);
		color: var(--ink);
		overscroll-behavior: contain;
	}

	.site-navigation-dialog::backdrop {
		background: #171a246b;
	}

	.drawer {
		min-block-size: 100%;
		padding: max(14px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
			max(16px, env(safe-area-inset-bottom)) 16px;
	}

	.drawer-heading {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-block-end: 12px;
	}

	h2 {
		margin: 0;
		font-size: 1.1875rem;
		font-weight: 800;
	}

	@media (max-width: 768px) {
		.toggle {
			display: inline-grid;
		}
	}
</style>

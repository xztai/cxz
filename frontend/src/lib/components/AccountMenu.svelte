<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import type { Profile, User } from '#lib/api/client.js';
	import AccountLinks from './AccountLinks.svelte';
	import Avatar from './Avatar.svelte';
	import Icon from './Icon.svelte';

	let {
		user,
		profile,
		loggingOut,
		onLogout
	}: {
		user: User;
		profile: Profile | null | undefined;
		loggingOut: boolean;
		onLogout: () => Promise<void>;
	} = $props();

	const menuId = $props.id();
	let open = $state(false);
	let menu: HTMLDivElement;
	let trigger: HTMLButtonElement;

	function close() {
		open = false;
	}

	function closeOutside(event: FocusEvent | PointerEvent) {
		const target = event.type === 'focusout' ? (event as FocusEvent).relatedTarget : event.target;
		if (open && (!(target instanceof Node) || !menu.contains(target))) close();
	}

	function handleEscape(event: KeyboardEvent) {
		if (!open || event.key !== 'Escape') return;
		event.preventDefault();
		close();
		trigger.focus();
	}

	afterNavigate(close);
</script>

<svelte:document onpointerdown={closeOutside} onkeydown={handleEscape} />

<div
	class="account"
	{@attach (element) => {
		menu = element;
	}}
	onfocusout={closeOutside}
>
	<button
		class={[
			'trigger',
			{
				current:
					page.route.id === '/settings' ||
					page.route.id === '/(reader)/subscriptions' ||
					page.route.id === '/(reader)/payments'
			}
		]}
		{@attach (element) => {
			trigger = element;
		}}
		type="button"
		aria-label={'Аккаунт @' + user.nickname}
		aria-expanded={open}
		aria-controls={menuId}
		onclick={() => (open = !open)}
	>
		<Avatar
			image={profile?.avatar ?? null}
			name={profile?.displayName || user.nickname}
			nickname={user.nickname}
			size={34}
			--avatar-radius="50%"
			--avatar-font-size="0.8125rem"
		/>
		<span class="nickname">@{user.nickname}</span>
		<span class="chevron"><Icon name="chevron" size={15} /></span>
	</button>
	<div class="disclosure" id={menuId} hidden={!open}>
		<AccountLinks {user} {profile} {loggingOut} {onLogout} onNavigate={close} />
	</div>
</div>

<style>
	.account {
		position: relative;
		min-width: 0;
	}

	.trigger {
		display: flex;
		align-items: center;
		gap: 9px;
		min-block-size: 44px;
		min-inline-size: 44px;
		max-inline-size: 100%;
		padding: 4px 8px 4px 4px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--white);
		font-size: 0.875rem;
		font-weight: 750;
		cursor: pointer;
	}

	.trigger:hover,
	.trigger[aria-expanded='true'] {
		background: var(--surface);
	}
	.trigger.current {
		border-color: var(--blue);
	}

	.nickname {
		max-inline-size: 18ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.chevron {
		flex: none;
		color: var(--muted);
	}

	[aria-expanded='true'] .chevron {
		transform: rotate(180deg);
	}

	.disclosure {
		position: absolute;
		inset-block-start: calc(100% + 10px);
		inset-inline-end: 0;
		inline-size: min(260px, calc(100vw - 44px));
		padding: 6px;
		border-radius: 12px;
		background: var(--white);
		box-shadow: 0 8px 26px #171a2433;
	}

	@media (max-width: 768px) {
		.trigger {
			padding: 4px;
		}

		.nickname,
		.chevron {
			display: none;
		}

		.disclosure {
			inset-inline-end: -52px;
		}
	}
</style>

<script lang="ts">
	import type { Profile } from '#lib/api/client.js';
	import { avatarColor, avatarInitials } from './avatar.js';

	let {
		image,
		name,
		nickname,
		size = 96,
		alt = ''
	}: {
		image: Profile['avatar'];
		name: string;
		nickname?: string;
		size?: number;
		alt?: string;
	} = $props();

	let failedUrl = $state<string>();
	let loadedUrl = $state<string>();
	const initials = $derived(avatarInitials(name, nickname));
	const source = $derived(image?.url);
	const loaded = $derived(source !== undefined && source === loadedUrl && source !== failedUrl);

	function checkImage(image: HTMLImageElement) {
		if (!image.complete) return;
		const url = image.getAttribute('src') ?? undefined;
		if (image.naturalWidth) loadedUrl = url;
		else failedUrl = url;
	}
</script>

<span
	class="avatar"
	style:--default-avatar-size={size + 'px'}
	style:--initials-background={nickname ? avatarColor(nickname) : undefined}
>
	{#if !loaded}
		<span aria-hidden="true">{initials}</span>
	{/if}
	{#if source && source !== failedUrl}
		<img
			src={source}
			{alt}
			width={size}
			height={size}
			loading="lazy"
			decoding="async"
			class={{ loaded }}
			{@attach checkImage}
			onload={(event) => (loadedUrl = event.currentTarget.getAttribute('src') ?? undefined)}
			onerror={(event) => (failedUrl = event.currentTarget.getAttribute('src') ?? undefined)}
		/>
	{/if}
</span>

<style>
	.avatar {
		display: grid;
		place-items: center;
		flex: none;
		inline-size: var(--avatar-size, var(--default-avatar-size));
		block-size: var(--avatar-size, var(--default-avatar-size));
		overflow: hidden;
		border: var(--avatar-border, 0) solid var(--white);
		border-radius: var(--avatar-radius, 16px);
		background: var(--avatar-background, var(--initials-background, var(--blue-soft)));
		color: var(--ink);
		font-size: var(--avatar-font-size, 2rem);
		font-weight: 800;
		line-height: 1;
		user-select: none;
	}

	.avatar > * {
		grid-area: 1 / 1;
	}

	img {
		inline-size: 100%;
		block-size: 100%;
		object-fit: cover;
		opacity: 0;
	}

	img.loaded {
		opacity: 1;
	}
</style>

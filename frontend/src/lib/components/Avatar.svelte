<script lang="ts">
	import type { Profile } from '#lib/api/client.js';

	let {
		image,
		name,
		size = 96,
		alt = ''
	}: { image: Profile['avatar']; name: string; size?: number; alt?: string } = $props();

	let failedUrl = $state<string>();
	let initials = $derived(
		name
			.trim()
			.split(/\s+/, 2)
			.map((word) => Array.from(word)[0] ?? '')
			.join('')
			.toLocaleUpperCase('ru-RU')
	);
</script>

<span class="avatar" style:--default-avatar-size={size + 'px'}>
	{#if image && image.url !== failedUrl}
		{@const url = image.url}
		<img
			src={url}
			{alt}
			width={image.width}
			height={image.height}
			loading="lazy"
			decoding="async"
			onerror={() => (failedUrl = url)}
		/>
	{:else}
		<span aria-hidden="true">{initials}</span>
	{/if}
</span>

<style>
	.avatar {
		display: grid;
		place-items: center;
		inline-size: var(--avatar-size, var(--default-avatar-size));
		block-size: var(--avatar-size, var(--default-avatar-size));
		overflow: hidden;
		border: var(--avatar-border, 0) solid var(--white);
		border-radius: 16px;
		background: var(--avatar-background, var(--blue-soft));
		color: var(--ink);
		font-size: var(--avatar-font-size, 2rem);
		font-weight: 800;
		line-height: 1;
		user-select: none;
	}

	img {
		inline-size: 100%;
		block-size: 100%;
		object-fit: cover;
	}
</style>

<script lang="ts">
	import PostMedia from '../../routes/posts/[id]/PostMedia.svelte';
	import AdminDate from './AdminDate.svelte';
	import { targetHref, type AdminLive } from './admin.js';

	let { live }: { live: NonNullable<AdminLive> } = $props();
	let mediaUnavailable = $state(false);
	let failedAvatar = $state(false);
	let failedCover = $state(false);
</script>

{#snippet adminAccount(id: string, label = `№${id}`)}
	<a class="admin-link" href={targetHref({ type: 'account', id })}>{label}</a>
{/snippet}

{#if 'authorId' in live}
	<h3>{live.title}</h3>
	<p class="admin-muted">
		{@render adminAccount(live.authorId, `@${live.authorNickname}`)} · {live.minimumTierName ??
			'Для всех'}
	</p>
	<p class="admin-muted">
		{#if live.publishedAt}Опубликован <AdminDate value={live.publishedAt} />{:else}Черновик{/if}
		· Изменён <AdminDate value={live.updatedAt} />
	</p>
	{#if live.teaser}<p class="admin-plain">{live.teaser}</p>{/if}
	{#if live.bodyMarkdown}<p class="admin-plain">{live.bodyMarkdown}</p>{/if}
	{#if live.media.length}
		{#if mediaUnavailable}
			<p class="admin-muted" role="status">Медиа недоступны.</p>
		{:else}
			<PostMedia files={live.media} onAccessLost={() => (mediaUnavailable = true)} />
		{/if}
	{/if}
{:else if 'userId' in live}
	<p class="admin-muted">
		{@render adminAccount(live.userId, `@${live.nickname}`)} · <AdminDate value={live.createdAt} />
		·
		<a class="admin-link" href={targetHref({ type: 'post', id: live.postId })}
			>Пост №{live.postId}</a
		>
	</p>
	<p class="admin-plain">{live.body}</p>
{:else}
	{#if live.images.cover && !failedCover}
		<img
			class="cover"
			src={live.images.cover.url}
			alt="Обложка профиля"
			onerror={() => (failedCover = true)}
		/>
	{/if}
	<div class="account">
		{#if live.images.avatar && !failedAvatar}
			<img
				class="avatar"
				src={live.images.avatar.url}
				alt=""
				width="52"
				height="52"
				onerror={() => (failedAvatar = true)}
			/>
		{/if}
		<div>
			{#if live.displayName}<h3>{live.displayName}</h3>{/if}
			<p>@{live.nickname}</p>
		</div>
	</div>
	{#if live.description}<p class="admin-plain">{live.description}</p>{/if}
	<p class="admin-muted">
		{live.isAdmin ? 'Администратор' : 'Пользователь'} ·
		{live.emailVerified ? 'Email подтверждён' : 'Email не подтверждён'}
	</p>
	<p class="admin-muted">Регистрация <AdminDate value={live.createdAt} /></p>
	{#if failedAvatar || failedCover}<p class="admin-muted" role="status">
			Изображение недоступно.
		</p>{/if}
	{#if live.blockedAt}
		<div class="moderation">
			<p>
				Заблокирован <AdminDate value={live.blockedAt} />
				{#if live.blockedBy}
					· {@render adminAccount(live.blockedBy)}{/if}
			</p>
			{#if live.blockReason}<p class="admin-plain">{live.blockReason}</p>{/if}
		</div>
	{/if}
{/if}

{#if 'moderation' in live && live.moderation.hiddenAt}
	<div class="moderation">
		<p>
			Скрыт <AdminDate value={live.moderation.hiddenAt} />
			{#if live.moderation.hiddenBy}
				· {@render adminAccount(live.moderation.hiddenBy)}{/if}
		</p>
		{#if live.moderation.hiddenReason}<p class="admin-plain">{live.moderation.hiddenReason}</p>{/if}
	</div>
{/if}

<style>
	h3 {
		margin: 0 0 4px;
		font-weight: 800;
	}
	p {
		margin: 0 0 10px;
	}
	.moderation {
		margin-top: 12px;
		padding: 10px;
		background: var(--surface);
		border-radius: 8px;
		font-size: 13px;
	}
	.moderation p:last-child,
	.account p {
		margin: 0;
	}
	.cover {
		width: 100%;
		max-height: 220px;
		object-fit: cover;
		margin-bottom: 10px;
		border-radius: 8px;
	}
	.account {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-bottom: 10px;
	}
	.avatar {
		border-radius: 8px;
		object-fit: cover;
	}
</style>

<script lang="ts">
	import type { AdminLive, AdminReportDetail, AdminTargetHistory } from './admin.js';
	import { targetStateLabel } from './labels.js';
	import AdminLiveContent from './AdminLiveContent.svelte';

	let {
		evidence,
		live,
		target
	}: {
		evidence?: AdminReportDetail['report']['evidence'];
		live: AdminLive;
		target: AdminTargetHistory['target'];
	} = $props();
</script>

<div class={['comparison', { paired: evidence }]}>
	{#if evidence}
		<section class="admin-panel">
			<h2>Снимок на момент жалобы</h2>
			<p class="admin-muted">Как было при подаче жалобы</p>
			{#if 'title' in evidence}
				<h3>{evidence.title}</h3>
				{#if evidence.teaser}<p class="admin-plain">{evidence.teaser}</p>{/if}
				{#if evidence.bodyMarkdown}<p class="admin-plain">{evidence.bodyMarkdown}</p>{/if}
			{:else if 'body' in evidence}
				<p class="admin-plain">{evidence.body}</p>
			{:else}
				{#if evidence.displayName}<h3>{evidence.displayName}</h3>{/if}
				<p>@{evidence.nickname}</p>
			{/if}
		</section>
	{/if}
	<section class="admin-panel">
		<h2>{evidence ? 'Сейчас' : 'Текущее состояние'}</h2>
		{#if evidence}<p class="admin-muted">Текущее состояние</p>{/if}
		<span class="admin-chip state" data-state={target.state}>{targetStateLabel(target)}</span>
		{#if live}
			<AdminLiveContent {live} />
		{/if}
	</section>
</div>

<style>
	.comparison {
		display: grid;
		gap: 16px;
	}
	.paired {
		grid-template-columns: repeat(2, minmax(0, 1fr));
		align-items: start;
	}
	.state {
		margin-bottom: 10px;
	}
	h3 {
		font-weight: 800;
		margin: 0 0 4px;
	}
	p {
		margin: 0 0 10px;
	}
	@media (max-width: 810px) {
		.paired {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>

<script lang="ts">
	import {
		hiddenPostEditNote,
		hiddenPostLabel,
		hiddenPostNote,
		hiddenPostPublishNote
	} from './labels.js';

	let { badge = false }: { badge?: boolean } = $props();
	const id = $props.id();
</script>

{#if badge}
	<span class="hidden-badge" title={hiddenPostNote} aria-describedby={id}>{hiddenPostLabel}</span>
	<span class="sr-only" {id}>{hiddenPostNote}</span>
{:else}
	<div class="hidden-notice" role="status">
		<strong>{hiddenPostLabel}</strong>
		<p>{hiddenPostNote}</p>
		<p>{hiddenPostEditNote} {hiddenPostPublishNote}</p>
	</div>
{/if}

<style>
	.hidden-badge,
	.hidden-notice {
		background: #fff4df;
		color: #6d4811;
	}
	.hidden-badge {
		display: inline-block;
		width: fit-content;
		padding: 3px 8px;
		border-radius: 6px;
		font-size: 12px;
		font-weight: 800;
	}
	.hidden-notice {
		margin-bottom: 20px;
		padding: 14px 18px;
		border: 1px solid #ead6ad;
		border-radius: 12px;
		font-size: 14px;
	}
	p {
		margin: 3px 0 0;
	}
</style>

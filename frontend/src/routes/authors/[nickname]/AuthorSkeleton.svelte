<script lang="ts">
	let { kind }: { kind: 'profile' | 'tiers' | 'posts' } = $props();
</script>

{#if kind === 'profile'}
	<div class="profile" aria-hidden="true">
		<div class="cover block"></div>
		<div class="heading">
			<div class="avatar block"></div>
			<div class="identity">
				<div class="line title block"></div>
				<div class="line short block"></div>
			</div>
		</div>
	</div>
{:else if kind === 'tiers'}
	<div class="tiers" aria-hidden="true">
		{#each [1, 2, 3, 4] as item (item)}
			<div class="tier">
				<div class="line title block"></div>
				<div class="line short block"></div>
				<div class="control block"></div>
			</div>
		{/each}
	</div>
{:else}
	<div class="posts" aria-hidden="true">
		{#each [1, 2, 3] as item (item)}
			<div class="post">
				<div class="line short block"></div>
				<div class="line title block"></div>
				<div class="line block"></div>
			</div>
		{/each}
	</div>
{/if}

<style>
	.block {
		border-radius: 6px;
		background: var(--surface);
	}
	.cover {
		aspect-ratio: 4 / 1;
		border-radius: 16px;
	}
	.heading {
		display: flex;
		align-items: start;
		gap: 20px;
	}
	.avatar {
		flex: none;
		inline-size: 112px;
		block-size: 112px;
		margin: -32px 0 0 12px;
		border: 4px solid var(--white);
		border-radius: 16px;
	}
	.identity {
		flex: auto;
		padding-top: 18px;
	}
	.line {
		inline-size: min(80%, 460px);
		block-size: 14px;
	}
	.line + .line {
		margin-top: 9px;
	}
	.line.title {
		inline-size: min(65%, 260px);
		block-size: 21px;
	}
	.line.short {
		inline-size: min(40%, 120px);
	}
	.tiers {
		display: grid;
		grid-template-columns: repeat(
			auto-fit,
			minmax(min(100%, max(15rem, calc((100% - 16px) / 2))), 1fr)
		);
		gap: 16px;
	}
	.tier,
	.posts {
		border: 1px solid var(--line);
		border-radius: 16px;
	}
	.tier,
	.post {
		padding: 18px;
	}
	.control {
		block-size: 44px;
		margin-top: 16px;
	}
	.post + .post {
		border-top: 1px solid var(--line);
	}
	@media (min-width: 1120px) {
		.tiers {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}
	@media (max-width: 800px) {
		.heading {
			gap: 14px;
		}
		.avatar {
			inline-size: 96px;
			block-size: 96px;
			margin: -24px 0 0 6px;
		}
		.identity {
			padding-top: 12px;
		}
	}
</style>

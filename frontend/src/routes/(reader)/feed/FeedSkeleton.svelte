<div class="loading" role="status">
	<span class="sr-only">Загружаем ленту…</span>
	{#each { length: 4 }, index (index)}
		<div class="card" aria-hidden="true">
			<div class="metadata">
				<span class="avatar"></span>
				<span class="byline"></span>
				<span class="access"></span>
			</div>
			<span class="title"></span>
			<span class="teaser"></span>
		</div>
	{/each}
</div>

<style>
	.loading {
		display: grid;
		gap: 10px;
	}
	.card {
		display: grid;
		gap: 8px;
		padding: 4px 16px 14px;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.metadata {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
	}
	.metadata span,
	.title,
	.teaser {
		display: block;
		border-radius: 6px;
		background: var(--line);
	}
	.avatar {
		width: 26px;
		height: 26px;
	}
	.byline {
		width: 30%;
		height: 12px;
	}
	.access {
		width: 84px;
		height: 24px;
		margin-inline-start: auto;
	}
	.title {
		width: 62%;
		height: 20px;
	}
	.teaser {
		width: 84%;
		height: 14px;
	}
	@media (max-width: 540px) {
		.card {
			padding-inline: 12px;
		}
		.metadata {
			display: grid;
			grid-template-columns: 26px 1fr;
			row-gap: 0;
		}
		.avatar,
		.byline {
			margin-block: 9px;
		}
		.access {
			grid-column: span 2;
			margin-inline-start: 0;
		}
	}
</style>

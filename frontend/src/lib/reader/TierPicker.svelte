<script lang="ts">
	import type { Tier } from '#lib/api/client.js';
	import { formatMoney, formatSubscriptionPrice } from './format.js';
	import { minimumPriceNote, selectableTier } from './billing.js';

	let {
		tiers,
		selected,
		onSelect,
		busy = false,
		current,
		rejected
	}: {
		tiers: Tier[];
		selected?: string;
		onSelect: (id: string) => void;
		busy?: boolean;
		current?: string;
		rejected?: string;
	} = $props();
	const group = $props.id();
	const changingTier = $derived(current !== undefined);
</script>

<fieldset disabled={busy}>
	<legend>Уровень подписки</legend>
	{#if tiers.length}
		<div class="options">
			{#each tiers as tier (tier.id)}
				<label class={{ selected: tier.id === selected }}>
					<input
						type="radio"
						name={group}
						value={tier.id}
						checked={selected === tier.id}
						disabled={!selectableTier(tier) || tier.id === rejected || tier.id === current}
						onchange={() => onSelect(tier.id)}
					/>
					<span class="tier">
						<span class="heading">
							<strong>{tier.name}</strong>
							<strong class="amount"
								>{changingTier
									? formatSubscriptionPrice(tier.priceKopecks)
									: formatMoney(tier.priceKopecks)}</strong
							>
						</span>
						{#if tier.id === current}<span class="current">Текущий</span>{/if}
						{#if tier.description}<span class={['description', { compact: changingTier }]}
								>{tier.description}</span
							>{/if}
						{#if !selectableTier(tier)}<span class="note">{minimumPriceNote}</span>
						{:else if tier.id === rejected}<span class="note">Этот уровень нельзя оформить</span
							>{/if}
					</span>
				</label>
			{/each}
		</div>
	{:else}
		<p class="reader-muted">У автора пока нет открытых уровней подписки.</p>
	{/if}
</fieldset>

<style>
	legend {
		margin-bottom: 8px;
		font-size: 14px;
		font-weight: 800;
	}
	.options {
		display: grid;
		gap: 8px;
		max-block-size: min(42dvh, 24rem);
		overflow-y: auto;
		padding: 4px;
		margin: -4px;
		scrollbar-gutter: stable;
	}
	label {
		display: flex;
		align-items: start;
		gap: 10px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		font-size: 14px;
	}
	label:has(input:enabled) {
		cursor: pointer;
	}
	label:has(input:enabled):hover,
	label.selected {
		border-color: #aebce9;
		background: var(--blue-soft);
	}
	label:has(input:focus-visible) {
		outline: 2px solid var(--blue);
		outline-offset: 2px;
	}
	input {
		flex: none;
		width: 18px;
		height: 18px;
		margin-top: 1px;
		accent-color: var(--blue);
	}
	.tier {
		display: grid;
		gap: 4px;
		width: 100%;
		min-width: 0;
	}
	.heading {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 4px 8px;
	}
	.amount {
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.description,
	.note,
	.current {
		color: var(--muted);
		font-size: 13px;
		white-space: pre-wrap;
	}
	.current {
		color: var(--blue-hover);
		font-weight: 800;
	}
	.description.compact {
		display: -webkit-box;
		overflow: hidden;
		line-clamp: 3;
		-webkit-line-clamp: 3;
		-webkit-box-orient: vertical;
	}
</style>

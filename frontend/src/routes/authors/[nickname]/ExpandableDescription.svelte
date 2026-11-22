<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';

	let { text, lines, moreLabel }: { text: string; lines: number; moreLabel: string } = $props();

	const id = $props.id();
	let expanded = $state(false);
	let overflows = $state(false);

	function observeText(element: HTMLParagraphElement) {
		function measure() {
			const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
			overflows = element.scrollHeight > Math.ceil(lines * lineHeight);
		}

		const resize = new ResizeObserver(measure);
		resize.observe(element);
		const mutation = new MutationObserver(measure);
		mutation.observe(element, { childList: true, characterData: true, subtree: true });
		return () => {
			resize.disconnect();
			mutation.disconnect();
		};
	}
</script>

<p {id} class={{ collapsed: !expanded }} style:--lines={lines} {@attach observeText}>{text}</p>
{#if overflows}
	<button
		type="button"
		aria-expanded={expanded}
		aria-controls={id}
		onclick={() => (expanded = !expanded)}
	>
		{expanded ? 'Свернуть' : moreLabel}
		<Icon name="chevron" size={16} />
	</button>
{/if}

<style>
	p {
		margin: 0;
		color: var(--muted);
		font-size: var(--description-size, 0.9375rem);
		line-height: 1.6;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.collapsed {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: var(--lines);
		line-clamp: var(--lines);
		overflow: hidden;
	}
	button {
		display: inline-flex;
		min-block-size: 44px;
		align-items: center;
		gap: 6px;
		color: var(--blue-hover);
		font-size: 0.875rem;
		font-weight: 800;
		text-align: start;
		cursor: pointer;
	}
	button:hover {
		text-decoration: underline;
	}
	button[aria-expanded='true'] :global(svg) {
		transform: rotate(180deg);
	}
</style>

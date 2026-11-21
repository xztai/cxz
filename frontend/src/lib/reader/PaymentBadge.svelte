<script lang="ts">
	import type { Payment } from '#lib/api/client.js';
	import { statusLabel } from './format.js';
	let { status }: { status: Payment['status'] } = $props();
</script>

<span class={status}>{statusLabel(status)}</span>

<style>
	span {
		display: inline-block;
		justify-self: start;
		padding: 4px 9px;
		border-radius: 8px;
		background: var(--surface);
		color: var(--ink);
		font-size: 13px;
		font-weight: 700;
	}
	.pending,
	.queued {
		background: var(--blue-soft);
		color: var(--blue-hover);
	}
	.succeeded {
		background: #e8f5ee;
		color: #19573c;
	}
	.canceled {
		background: #fceef0;
		color: var(--error);
	}
	.review {
		background: #fff5da;
		color: #66451a;
	}
</style>

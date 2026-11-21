<script lang="ts">
	import { paymentsUnavailable } from './billing.js';
</script>

<p class="unavailable" role="status">{paymentsUnavailable}</p>

<style>
	.unavailable {
		margin: 0 0 16px;
		padding: 12px 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--surface);
		font-size: 14px;
		font-weight: 700;
	}
</style>

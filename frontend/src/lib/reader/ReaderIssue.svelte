<script lang="ts">
	import type { RequestIssue } from './requests.js';

	let {
		issue,
		retry,
		polite = false,
		waiting = $bindable(false)
	}: {
		issue: RequestIssue;
		retry?: () => void;
		polite?: boolean;
		waiting?: boolean;
	} = $props();

	function waitForRetry() {
		const delay = issue.retryAt - Date.now();
		waiting = delay > 0;
		if (delay <= 0) return;
		const timer = setTimeout(() => (waiting = false), delay);
		return () => clearTimeout(timer);
	}

	let text = $derived(
		!waiting && issue.retryAt ? 'Слишком много запросов. Теперь можно повторить.' : issue.text
	);
</script>

<div class="reader-issue" {@attach waitForRetry}>
	<p
		class="feedback error-feedback"
		role={polite ? undefined : 'alert'}
		aria-live={polite ? 'polite' : undefined}
	>
		{text}
	</p>
	{#if retry}
		<button class="button button-outline" type="button" disabled={waiting} onclick={retry}>
			Повторить
		</button>
	{/if}
</div>

<style>
	.reader-issue {
		margin-block: 12px;
	}
	.feedback {
		margin: 0 0 8px;
	}
</style>

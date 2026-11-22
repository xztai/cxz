<script lang="ts">
	import { formatDate } from '#lib/reader/format.js';

	let { value }: { value: string } = $props();
</script>

<time datetime={value} title={`${formatDate(value, true)} по местному времени`}
	>{formatDate(value, true, 'UTC')} UTC</time
>

<style>
	time {
		font-variant-numeric: tabular-nums;
	}
</style>

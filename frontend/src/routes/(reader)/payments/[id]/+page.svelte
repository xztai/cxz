<script lang="ts">
	import type { PageProps } from './$types';
	import PaymentDetail from './PaymentDetail.svelte';

	let { data }: PageProps = $props();
</script>

{#key data.id}
	<PaymentDetail id={data.id} />
{/key}

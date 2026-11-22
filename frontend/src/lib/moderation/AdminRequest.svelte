<script lang="ts" generics="T">
	import type { Snippet } from 'svelte';
	import { ApiError } from '#lib/api/client.js';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import ReaderSkeleton from '#lib/reader/ReaderSkeleton.svelte';
	import { requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { getSession } from '#lib/session.svelte.js';
	import { adminAccessError } from './admin.js';

	let {
		load,
		children,
		label = 'Загружаем…',
		notFound = 'Материал недоступен'
	}: {
		load: (signal: AbortSignal) => Promise<T>;
		children: Snippet<[T, () => void]>;
		label?: string;
		notFound?: string;
	} = $props();
	const session = getSession();
	let data = $state.raw<{ value: T }>();
	let issue = $state.raw<RequestIssue>();
	let revision = $state(0);

	function fetchData() {
		void revision;
		const controller = new AbortController();
		const owner = session.user?.id;
		data = undefined;
		issue = undefined;
		void load(controller.signal).then(
			(value) => {
				if (!controller.signal.aborted) data = { value };
			},
			(error: unknown) => {
				if (controller.signal.aborted || adminAccessError(error, session, owner)) return;
				issue = requestIssue(
					error,
					error instanceof ApiError && error.status === 404 ? notFound : undefined
				);
			}
		);
		return () => controller.abort();
	}
</script>

<div {@attach fetchData}>
	{#if data}
		{@render children(data.value, () => revision++)}
	{:else if issue}
		<ReaderIssue {issue} retry={() => revision++} />
	{:else}
		<ReaderSkeleton {label} rows={2} />
	{/if}
</div>

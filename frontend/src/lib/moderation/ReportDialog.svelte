<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { api, type ReportInput, type ReportTarget } from '#lib/api/client.js';
	import ReaderDialog from '#lib/reader/ReaderDialog.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import {
		characterCount,
		moderationError,
		reasonOptions,
		reportReasons,
		reportTitles,
		validateReport
	} from './labels.js';

	let {
		target,
		onClose,
		onSent,
		onError
	}: {
		target: ReportTarget;
		onClose: () => void;
		onSent: () => void;
		onError: (error: unknown) => boolean;
	} = $props();
	const id = $props.id();
	const controller = new AbortController();
	let reason = $state<ReportInput['reason']>();
	let comment = $state('');
	let length = $derived(characterCount(comment));
	let busy = $state(false);
	let waiting = $state(false);
	let validation = $state('');
	let issue = $state.raw<RequestIssue>();
	onDestroy(() => controller.abort());

	async function submit(event: SubmitEvent, close: () => void) {
		event.preventDefault();
		if (busy || (issue && Date.now() < issue.retryAt)) return;
		validation = validateReport(reason, comment);
		if (validation || !reason) {
			await tick();
			document.getElementById(reason ? `${id}-comment` : `${id}-spam`)?.focus();
			return;
		}
		busy = true;
		issue = undefined;
		let done = false;
		try {
			// A repeated report has the same 202 response and the same UI.
			await api.report(target, { reason, comment }, controller.signal);
			if (controller.signal.aborted) return;
			done = true;
			onSent();
		} catch (error) {
			if (controller.signal.aborted) return;
			done = onError(error);
			if (!done) issue = requestIssue(error, moderationError(error, 'report').text);
		} finally {
			if (!controller.signal.aborted) {
				busy = false;
				if (done) {
					await tick();
					close();
				}
			}
		}
	}
</script>

<ReaderDialog title={reportTitles[target.type]} {busy} {onClose}>
	{#snippet children(close)}
		<form onsubmit={(event) => void submit(event, close)} novalidate aria-busy={busy}>
			<fieldset disabled={busy}>
				<legend>Причина жалобы</legend>
				{#each reasonOptions as value (value)}
					<label class="report-option">
						<input
							type="radio"
							id={`${id}-${value}`}
							name={id}
							bind:group={reason}
							{value}
							onchange={() => (validation = '')}
							required
						/>
						<span
							><strong>{reportReasons[value].label}</strong><small
								>{reportReasons[value].hint}</small
							></span
						>
					</label>
				{/each}
			</fieldset>
			<div class="report-comment">
				<label for={`${id}-comment`}
					>Комментарий{reason === 'other' ? ' (обязателен)' : ' (необязательно)'}</label
				>
				<textarea
					id={`${id}-comment`}
					bind:value={comment}
					rows="3"
					maxlength="2000"
					readonly={busy}
					required={reason === 'other'}
					aria-describedby={`${id}-count ${id}-validation`}
					aria-invalid={length > 1000 || (reason === 'other' && !!validation) || undefined}
					oninput={() => (validation = '')}></textarea>
				<output id={`${id}-count`} class={{ invalid: length > 1000 }}>{length} / 1000</output>
			</div>
			<p class="report-note">
				Жалоба анонимна для автора. Мы рассмотрим её, но не сообщим результат.
			</p>
			<p class="feedback error-feedback" id={`${id}-validation`} aria-live="polite">
				{length > 1000 ? 'Сократите комментарий до 1000 символов.' : validation}
			</p>
			{#if issue}<ReaderIssue {issue} bind:waiting />{/if}
			<div class="report-actions">
				<button class="button button-outline" type="button" disabled={busy} onclick={close}
					>Отмена</button
				>
				<button
					class="button button-primary"
					type="submit"
					disabled={busy || waiting || length > 1000}>{busy ? 'Отправляем…' : 'Отправить'}</button
				>
			</div>
		</form>
	{/snippet}
</ReaderDialog>

<style>
	fieldset {
		padding: 0;
		margin: 0 0 14px;
		border: 0;
		min-inline-size: 0;
	}
	legend,
	.report-comment label {
		font-size: 14px;
		font-weight: 800;
		margin-bottom: 4px;
	}
	.report-option {
		display: grid;
		grid-template-columns: auto 1fr;
		align-items: baseline;
		gap: 10px;
		padding: 6px 4px;
		cursor: pointer;
	}
	.report-option span {
		display: grid;
		font-size: 14px;
	}
	small,
	output,
	.report-note {
		color: var(--muted);
		font-size: 13px;
	}
	input {
		accent-color: var(--blue);
	}
	.report-comment {
		display: grid;
		gap: 4px;
	}
	textarea {
		width: 100%;
		border: 1px solid var(--field-line, #aeb6ca);
		border-radius: 9px;
		padding: 10px;
		resize: vertical;
	}
	output {
		justify-self: end;
		font-variant-numeric: tabular-nums;
	}
	output.invalid {
		color: var(--error);
	}
	.report-note {
		margin-block: 8px;
	}
	.report-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: end;
		gap: 8px;
		margin-top: 14px;
	}
</style>

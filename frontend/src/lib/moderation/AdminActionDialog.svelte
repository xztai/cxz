<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { api } from '#lib/api/client.js';
	import ReaderDialog from '#lib/reader/ReaderDialog.svelte';
	import ReaderIssue from '#lib/reader/ReaderIssue.svelte';
	import { requestIssue, type RequestIssue } from '#lib/reader/requests.js';
	import { actionRequest, actions, type ActionChoice } from './admin.js';
	import { moderationError, moderationReason } from './labels.js';

	let {
		choice,
		onClose,
		onApplied,
		onAccessError
	}: {
		choice: ActionChoice;
		onClose: () => void;
		onApplied: (notice: string) => void;
		onAccessError: (error: unknown) => boolean;
	} = $props();
	const id = $props.id();
	const controller = new AbortController();
	let input = $state('');
	let closeAllForTarget = $state(false);
	let busy = $state(false);
	let waiting = $state(false);
	let issue = $state.raw<RequestIssue>();
	let reason = $derived(moderationReason(input));
	let outcome: string | undefined;
	let destructive = $derived(choice.action === 'block' || choice.action === 'hide');
	let title = $derived(
		choice.action === 'block' || choice.action === 'unblock'
			? `${actions[choice.action].label} аккаунт`
			: choice.action === 'hide' || choice.action === 'restore'
				? `${actions[choice.action].label} ${choice.target.type === 'post' ? 'пост' : 'комментарий'}`
				: actions[choice.action].label
	);
	onDestroy(() => controller.abort());

	async function submit(event: SubmitEvent, close: () => void) {
		event.preventDefault();
		if (busy || outcome || !reason.valid || (issue && Date.now() < issue.retryAt)) return;
		busy = true;
		issue = undefined;
		try {
			const result = await api.adminAction(
				actionRequest(choice, reason.reason, closeAllForTarget),
				controller.signal
			);
			if (controller.signal.aborted) return;
			outcome =
				'closedCount' in result ? `Закрыто жалоб: ${result.closedCount}` : 'Действие выполнено';
		} catch (error) {
			if (controller.signal.aborted || onAccessError(error)) return;
			const { text, refresh } = moderationError(error, 'admin');
			if (refresh) outcome = text;
			else issue = requestIssue(error, text);
		} finally {
			if (!controller.signal.aborted) {
				busy = false;
				if (outcome) {
					await tick();
					close();
				}
			}
		}
	}

	function closed() {
		onClose();
		if (outcome) onApplied(outcome);
	}
</script>

<ReaderDialog {title} {busy} onClose={closed}>
	{#snippet children(close)}
		<form class="action-form" onsubmit={(event) => void submit(event, close)} aria-busy={busy}>
			<div class={['consequences', { destructive }]}>
				<p>{actions[choice.action].consequence}</p>
				{#if choice.action === 'block'}
					<ul>
						<li>Материалы аккаунта станут недоступны.</li>
						<li>Продления подписок аккаунта и подписок на автора остановятся.</li>
						<li>
							Оплаченный период сохранится. Платежи в очереди могут отмениться, а отправленные —
							попасть на проверку.
						</li>
					</ul>
				{/if}
				{#if 'reportId' in choice && choice.reportId}<p>
						Жалоба закроется вместе с выполнением действия.
					</p>{/if}
			</div>
			{#if 'id' in choice}
				<label class="close-all"
					><input type="checkbox" bind:checked={closeAllForTarget} disabled={busy} /> Закрыть все открытые
					жалобы на эту цель</label
				>
			{/if}
			<div class="reason">
				<label for={id}>Причина</label>
				<textarea
					{id}
					rows="4"
					bind:value={input}
					readonly={busy}
					required
					aria-describedby={`${id}-hint ${id}-count`}
					aria-invalid={reason.length > 1000 || undefined}></textarea>
				<p id={`${id}-hint`}>
					От 10 до 1000 символов. Запишется в журнал аудита и не видна пользователю.
				</p>
				<output id={`${id}-count`} class={{ invalid: reason.length > 1000 }}
					>{reason.length} / 1000</output
				>
			</div>
			{#if issue}<ReaderIssue {issue} bind:waiting />{/if}
			<div class="dialog-actions">
				<button type="button" class="button button-outline" onclick={close} disabled={busy}
					>Отмена</button
				>
				<button
					type="submit"
					class={['button', destructive ? 'button-danger' : 'button-primary']}
					disabled={!reason.valid || busy || waiting}
				>
					{busy ? 'Выполняем…' : actions[choice.action].label}
				</button>
			</div>
		</form>
	{/snippet}
</ReaderDialog>

<style>
	.action-form {
		display: grid;
		gap: 14px;
	}
	.consequences {
		border-radius: 8px;
		padding: 10px 12px;
		background: var(--blue-soft);
		font-size: 14px;
	}
	.consequences.destructive {
		background: #fff1f2;
	}
	.consequences p {
		margin: 0;
	}
	.consequences p + p {
		margin-top: 6px;
	}
	ul {
		padding-inline-start: 20px;
		list-style: disc;
		margin: 5px 0 0;
	}
	.close-all {
		display: flex;
		align-items: baseline;
		gap: 7px;
		font-weight: 700;
		font-size: 14px;
	}
	input {
		accent-color: var(--blue);
	}
	.reason {
		display: grid;
		gap: 4px;
	}
	.reason label {
		font-size: 14px;
		font-weight: 800;
	}
	textarea {
		width: 100%;
		padding: 10px;
		border: 1px solid #aeb6ca;
		border-radius: 9px;
		resize: vertical;
	}
	.reason p,
	output {
		color: var(--muted);
		font-size: 13px;
		margin: 0;
	}
	output {
		justify-self: end;
		font-variant-numeric: tabular-nums;
	}
	.invalid {
		color: var(--error);
	}
	.dialog-actions {
		display: flex;
		justify-content: end;
		flex-wrap: wrap;
		gap: 8px;
	}
	.button-danger {
		background: var(--error);
		color: var(--white);
	}
	.button-danger:hover:not(:disabled) {
		background: #842031;
	}
</style>

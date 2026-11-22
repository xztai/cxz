<script lang="ts">
	import Icon from './Icon.svelte';
	let {
		value = $bindable(''),
		label = 'Пароль',
		name = 'password',
		error = '',
		autocomplete = 'new-password',
		disabled = false,
		hint = true,
		description
	}: {
		value?: string;
		label?: string;
		name?: string;
		error?: string;
		autocomplete?: 'new-password' | 'current-password';
		disabled?: boolean;
		hint?: boolean;
		description?: string;
	} = $props();
	const id = $props.id();
	const help = $derived(description ?? (hint ? 'Не менее 12 символов. Максимум 256 байт.' : ''));
	let visible = $state(false);
</script>

<div class="field">
	<label for={id}>{label}</label>
	<div class="password-wrap">
		<input
			{id}
			{name}
			type={visible ? 'text' : 'password'}
			bind:value
			{autocomplete}
			{disabled}
			required
			aria-invalid={!!error}
			aria-describedby={error ? `${id}-error` : help ? `${id}-hint` : undefined}
		/>
		<button
			class="password-toggle"
			type="button"
			onclick={() => (visible = !visible)}
			aria-label={label === 'Пароль'
				? visible
					? 'Скрыть пароль'
					: 'Показать пароль'
				: `${visible ? 'Скрыть' : 'Показать'} поле «${label}»`}
			aria-pressed={visible}
			{disabled}><Icon name={visible ? 'eye-off' : 'eye'} /></button
		>
	</div>
	<div aria-live="polite">
		{#if error}<p class="field-error" id={`${id}-error`}>{error}</p>{/if}
	</div>
	{#if !error && help}<p class="field-hint" id={`${id}-hint`}>{help}</p>{/if}
</div>

<style>
	.password-wrap {
		position: relative;
	}
	.password-wrap input {
		padding-right: 52px;
	}
	.password-toggle {
		position: absolute;
		right: 4px;
		top: 3px;
		width: 44px;
		height: 44px;
		border: 0;
		display: grid;
		place-items: center;
		border-radius: 8px;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
	}
	.password-toggle:hover {
		color: var(--blue);
		background: var(--blue-soft);
	}
</style>

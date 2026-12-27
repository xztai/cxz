<script lang="ts">
	import { DEMO_MODE } from '#lib/demo.js';
	import { page } from '$app/state';
	import { authHref, authNext } from '#lib/auth/navigation.js';
	import GuestPage from '#lib/auth/GuestPage.svelte';
	import RegistrationForm from '#lib/components/RegistrationForm.svelte';

	const next = $derived(authNext(page.url));
</script>

<GuestPage title="Создать аккаунт" {next}>
	<div class="auth-panel">
		<h1>Создайте аккаунт</h1>
		<p class="auth-intro">
			{#if DEMO_MODE}Учебный стенд. Используйте вымышленный адрес с окончанием @example.test и
				отдельный пароль. Письмо получит только владелец стенда.{:else}После регистрации подтвердите
				email по ссылке из письма.{/if}
		</p>
		<RegistrationForm {next} />
		<div class="auth-links">
			<p>Уже есть аккаунт? <a href={authHref('/login', next)}>Войти</a></p>
		</div>
	</div>
</GuestPage>

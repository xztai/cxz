<script lang="ts">
	import { page } from '$app/state';
	import { authHref, authNext } from '#lib/auth/navigation.js';
	import RegistrationForm from '#lib/components/RegistrationForm.svelte';

	const next = $derived(authNext(page.url));
</script>

<svelte:head>
	<title>Создать аккаунт — etheyl</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main id="main" class="shell simple-page">
	<div class="auth-panel">
		<h1>Создайте аккаунт</h1>
		<p class="auth-intro">После регистрации подтвердите email по ссылке из письма.</p>
		<RegistrationForm {next} />
		<div class="auth-links">
			<p>Уже есть аккаунт? <a href={authHref('/login', next)}>Войти</a></p>
		</div>
	</div>
</main>

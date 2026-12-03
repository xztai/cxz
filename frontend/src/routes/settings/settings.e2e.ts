import { test as mockedTest } from '../../../tests/mocked-session.js';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const oldPassword = 'settings-example-password';
const newPassword = 'updated-settings-example-password';
const mailURL = process.env.E2E_ACCOUNT_MAIL_URL;

mockedTest('guards settings before private requests and returns after login', async ({ page }) => {
	let signedIn = false;
	let sessionRequests = 0;
	const user = {
		id: '1',
		nickname: 'reader',
		email: 'reader@example.test',
		isAdmin: false,
		emailVerified: true,
		pendingEmail: null
	};
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: signedIn ? user : null } })
	);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile: null } })
	);
	await page.route('**/api/v1/me/sessions', (route) => {
		sessionRequests++;
		return route.fulfill({ json: { sessions: [] } });
	});
	await page.route('**/api/v1/auth/csrf', (route) => route.fulfill({ json: { token: 'csrf' } }));
	await page.route('**/api/v1/auth/login', (route) => {
		signedIn = true;
		return route.fulfill({ json: { user } });
	});

	await page.goto('/settings');
	await expect(page).toHaveURL(
		(url) => url.pathname === '/login' && url.searchParams.get('next') === '/settings'
	);
	expect(sessionRequests).toBe(0);
	await login(page, user.email, oldPassword);
	await expect(page).toHaveURL('/settings');
	await expect(page.getByRole('heading', { name: 'Настройки' })).toBeVisible();
	await page.getByRole('button', { name: 'Аккаунт @reader' }).click();
	await expect(page.getByRole('link', { name: 'Настройки' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	await expect(
		page.getByRole('navigation', { name: 'Основная' }).locator('[aria-current]')
	).toHaveCount(0);
	expect(sessionRequests).toBe(1);
});

async function login(page: Page, email: string, password: string) {
	const form = page.getByRole('main');
	await form.getByLabel('Email', { exact: true }).fill(email);
	await form.getByLabel('Пароль', { exact: true }).fill(password);
	await form.getByRole('button', { name: 'Войти', exact: true }).click();
}

type MailSummary = { ID: string; To: { Address: string }[] };

async function readActionLink(request: APIRequestContext, email: string, linkPattern: RegExp) {
	let link: string | undefined;
	await expect
		.poll(
			async () => {
				const inbox = await request.get(mailURL + '/api/v1/messages');
				if (!inbox.ok()) return false;
				const { messages } = (await inbox.json()) as { messages: MailSummary[] };
				for (const summary of messages.filter((message) =>
					message.To.some((to) => to.Address === email)
				)) {
					const message = await request.get(
						mailURL + '/api/v1/message/' + encodeURIComponent(summary.ID)
					);
					if (!message.ok()) continue;
					const { Text } = (await message.json()) as { Text: string };
					link = Text.match(linkPattern)?.[0];
					if (link) return true;
				}
				return false;
			},
			{ timeout: 20_000 }
		)
		.toBe(true);
	if (!link) throw new Error('Mailpit did not deliver the expected action link.');
	return link;
}

async function register(page: Page) {
	const nickname = 'settings-' + randomUUID().slice(0, 12);
	const email = nickname + '@e2e.etheyl.test';
	await page.goto('/register');
	const registration = page.locator('#registration');
	await registration.getByLabel('Email', { exact: true }).fill(email);
	await registration.getByLabel('Никнейм').fill(nickname);
	await registration.getByLabel('Пароль', { exact: true }).fill(oldPassword);
	const response = page.waitForResponse(
		(result) => new URL(result.url()).pathname === '/api/v1/auth/register'
	);
	await registration.getByRole('button', { name: 'Создать аккаунт' }).click();
	expect((await response).status()).toBe(202);
	await expect(page).toHaveURL('/auth/check-email');
	const verify = await readActionLink(
		page.request,
		email,
		/https?:\/\/[^\s]+\/auth\/verify#token=[\w-]{43}/
	);
	await page.goto(verify);
	await page.getByRole('button', { name: 'Подтвердить email и войти' }).click();
	await expect(page).toHaveURL('/feed');
	await page.goto('/settings');
	await expect(page.getByRole('heading', { name: 'Аккаунт' })).toBeVisible();
	return { email, nickname };
}

test.describe('account settings against the local API and Mailpit', () => {
	test.skip(!mailURL, 'Set E2E_ACCOUNT_MAIL_URL for a disposable backend with Mailpit.');

	test('changes the password, removes the other session and sends it to login', async ({
		page,
		browser,
		baseURL
	}) => {
		const { email } = await register(page);
		const device = await browser.newContext({
			baseURL,
			userAgent: 'Mozilla/5.0 (iPhone) Version/18.0 Safari/604.1'
		});
		try {
			const other = await device.newPage();
			await other.goto('/login?next=/settings');
			await login(other, email, oldPassword);
			await expect(other).toHaveURL('/settings');
			await page.reload();
			await expect(page.getByText('Safari · iOS')).toBeVisible();
			await page.getByLabel('Текущий пароль', { exact: true }).fill(oldPassword);
			await page.getByLabel('Новый пароль', { exact: true }).fill(newPassword);
			await page.getByLabel('Повторите новый пароль', { exact: true }).fill(newPassword);
			await page.getByRole('button', { name: 'Сменить пароль' }).click();
			await expect(page.getByText('Пароль изменён. На других устройствах вы вышли')).toBeVisible();
			await expect(page.getByText('Других активных устройств нет')).toBeVisible();
			await expect(page.getByText('Это устройство')).toBeVisible();
			await other.reload();
			await expect(other).toHaveURL(
				(url) => url.pathname === '/login' && url.searchParams.get('next') === '/settings'
			);
			await login(other, email, newPassword);
			await expect(other).toHaveURL('/settings');
		} finally {
			await device.close();
		}
	});

	test('confirms a new email from the letter while signed in and signs in again', async ({
		page
	}) => {
		const { nickname } = await register(page);
		const nextEmail = nickname + '-new@e2e.etheyl.test';
		await page.getByRole('button', { name: 'Изменить', exact: true }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByLabel('Новый email').fill(nextEmail);
		await dialog.getByLabel('Текущий пароль', { exact: true }).fill(oldPassword);
		await dialog.getByRole('button', { name: 'Отправить письмо' }).click();
		await expect(page.getByText(/Ожидает подтверждения.*Проверьте почту/)).toContainText(nextEmail);
		const link = await readActionLink(
			page.request,
			nextEmail,
			/https?:\/\/[^\s]+\/auth\/confirm-email-change#token=[\w-]{43}/
		);
		await page.goto(link);
		await expect(page.getByRole('banner')).toHaveCount(0);
		const confirm = page.getByRole('button', { name: 'Подтвердить' });
		await expect(confirm).toBeEnabled();
		expect(await page.evaluate(() => location.hash)).toBe('');
		expect(
			await page.request
				.get('/api/v1/me')
				.then((response) => response.json())
				.then((result) => !!result.user)
		).toBe(true);
		await confirm.click();
		await expect(page.getByText('Email изменён. Войдите с новым адресом')).toBeVisible();
		await page.getByRole('link', { name: 'Войти' }).click();
		await expect(page.getByRole('banner').getByRole('link', { name: 'Войти' })).toBeVisible();
		await login(page, nextEmail, oldPassword);
		await expect(page).toHaveURL('/feed');
		await page.goto('/settings');
		await expect(page.getByText(nextEmail, { exact: true })).toBeVisible();
	});

	test('resets a password from the letter in an active session and handles a consumed link', async ({
		page
	}) => {
		const { email } = await register(page);
		await page.getByRole('button', { name: 'Не помните текущий пароль?' }).click();
		await page.getByRole('button', { name: 'Отправить письмо для сброса' }).click();
		const link = await readActionLink(
			page.request,
			email,
			/https?:\/\/[^\s]+\/auth\/reset#token=[\w-]{43}/
		);
		await page.goto(link);
		await page.getByLabel('Пароль', { exact: true }).fill(oldPassword);
		await page.getByRole('button', { name: 'Сохранить пароль' }).click();
		await expect(page.getByText(/который отличается от текущего/)).toBeVisible();
		await page.getByLabel('Пароль', { exact: true }).fill(newPassword);
		await page.getByRole('button', { name: 'Сохранить пароль' }).click();
		await expect(page).toHaveURL('/login');
		await expect(page.getByText('Пароль изменён. Войдите заново')).toBeVisible();
		await expect(page.getByRole('banner').getByRole('link', { name: 'Войти' })).toBeVisible();
		await page.goto(link);
		await page.getByLabel('Пароль', { exact: true }).fill(newPassword);
		await page.getByRole('button', { name: 'Сохранить пароль' }).click();
		await expect(page.getByText('Ссылка устарела или уже использована.')).toBeVisible();
	});

	test('deletes an account and clears session access', async ({ page }) => {
		const { nickname } = await register(page);
		await page.getByRole('button', { name: 'Удалить аккаунт' }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
		await dialog.getByLabel('Пароль', { exact: true }).fill(oldPassword);
		await dialog.getByLabel('Введите ваш ник для подтверждения').fill(nickname.toUpperCase());
		await dialog.getByRole('button', { name: 'Удалить навсегда' }).click();
		await expect(page).toHaveURL('/');
		await expect(page.getByText('Аккаунт удалён')).toBeVisible();
		await expect(page.getByRole('banner').getByRole('link', { name: 'Войти' })).toBeVisible();
		await page.goto('/settings');
		await expect(page).toHaveURL(
			(url) => url.pathname === '/login' && url.searchParams.get('next') === '/settings'
		);
	});
});

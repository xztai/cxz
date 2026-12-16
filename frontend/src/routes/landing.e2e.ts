import { test } from '../../tests/mocked-session.js';
import { expect, type Page } from '@playwright/test';

const csrf = 'a'.repeat(43);
const user = {
	id: '1',
	email: 'artist@example.com',
	nickname: 'artist',
	emailVerified: true,
	isAdmin: false
};

test.beforeEach(async ({ page }) => {
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user: null } }));
});

test('login and registration forms require JavaScript', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, javaScriptEnabled: false });
	const page = await context.newPage();
	for (const path of ['/register', '/login']) {
		const response = await page.goto(path);
		await expect(page.locator('main form')).toHaveCount(0);
		expect(await response?.text()).toContain(
			'Для работы с аккаунтом включите JavaScript в браузере.'
		);
	}
	await context.close();
});

async function mockCsrf(page: Page) {
	await page.route('**/api/v1/auth/csrf', (route) =>
		route.fulfill({
			json: { token: csrf },
			headers: { 'Set-Cookie': `csrf=${csrf}; HttpOnly; Path=/; SameSite=Lax` }
		})
	);
}

for (const [path, destination] of [
	['/login?next=%2F%2Foutside.example', '/feed'],
	['/register', '/feed'],
	['/register?next=%2Fabout%3Ffrom%3Dauth%23how-it-works', '/about?from=auth#how-it-works']
] as const) {
	test(`an active session skips ${path}`, async ({ page }) => {
		await mockCsrf(page);
		const session = Promise.withResolvers<void>();
		await page.route('**/api/v1/me', async (route) => {
			await session.promise;
			await route.fulfill({ json: { user } });
		});
		await page.route('**/api/v1/me/profile', (route) =>
			route.fulfill({ json: { ownerId: user.id, profile: null } })
		);
		await page.route('**/api/v1/me/feed', (route) =>
			route.fulfill({ json: { posts: [], nextCursor: null } })
		);
		await page.route('**/api/v1/me/feed/authors', (route) =>
			route.fulfill({ json: { authors: [] } })
		);
		await page.route('**/api/v1/me/notifications/summary', (route) =>
			route.fulfill({ json: { unreadCount: 0 } })
		);
		try {
			await page.goto(path);
			await expect(page.getByRole('main').getByRole('status')).toHaveText('Проверяем сеанс…');
			await expect(page.getByLabel('Пароль', { exact: true })).toHaveCount(0);
		} finally {
			session.resolve();
		}
		await expect(page).toHaveURL(destination);
		await expect(page.getByLabel('Пароль', { exact: true })).toHaveCount(0);
	});
}

async function fillRegistration(page: Page, password = ' original password 🌿 ') {
	await page.getByLabel('Email', { exact: true }).fill('artist@example.com');
	await page.getByLabel('Никнейм', { exact: true }).fill('artist');
	await page.getByLabel('Пароль', { exact: true }).fill(password);
}

test('registration sends exact password with same-origin CSRF cookie and header; success and resend work', async ({
	page
}) => {
	await page.clock.install();
	await mockCsrf(page);
	await page.route('**/api/v1/auth/register', async (route) => {
		const request = route.request();
		expect(request.headers()['x-csrf-token']).toBe(csrf);
		expect(request.headers().cookie).toContain(`csrf=${csrf}`);
		expect(request.headers().origin).toBe(new URL(page.url()).origin);
		expect(request.postDataJSON()).toEqual({
			email: user.email,
			nickname: user.nickname,
			password: ' original password 🌿 '
		});
		await route.fulfill({ status: 202, json: { message: 'accepted' } });
	});
	await page.route('**/api/v1/auth/resend-verification', (route) =>
		route.fulfill({ status: 202, json: { message: 'accepted' } })
	);
	await page.goto('/register');
	await fillRegistration(page);
	await page.getByRole('button', { name: 'Показать пароль' }).click();
	await expect(page.getByLabel('Пароль', { exact: true })).toHaveAttribute('type', 'text');
	await page.getByRole('button', { name: 'Скрыть пароль' }).click();
	await page.getByRole('button', { name: 'Создать аккаунт', exact: true }).click();
	await expect(page).toHaveURL('/auth/check-email');
	await expect(page.getByRole('heading', { name: 'Проверьте почту' })).toBeVisible();
	await expect(page.getByText(user.email, { exact: true })).toBeVisible();
	const resend = page.getByRole('button', { name: 'Отправить письмо ещё раз' });
	await expect(resend).toBeDisabled();
	await expect(page.getByText(/Повторная отправка через \d+ сек\./)).toBeVisible();
	await page.reload();
	await expect(resend).toBeDisabled();
	await page.clock.fastForward(61_000);
	await expect(resend).toBeEnabled();
	await resend.click();
	await expect(
		page.locator('.toast-viewport').getByText(/Запрос на повторную отправку принят/)
	).toBeVisible();
	await expect(resend).toBeDisabled();
});

test('invalid fields focus the first error and reject short Unicode passwords before requesting', async ({
	page
}) => {
	let requests = 0;
	await page.route('**/api/v1/auth/**', (route) => {
		requests++;
		return route.abort();
	});
	await mockCsrf(page);
	await page.goto('/register');
	await page.getByRole('button', { name: 'Создать аккаунт', exact: true }).click();
	await expect(page.getByLabel('Email', { exact: true })).toBeFocused();
	await fillRegistration(page, '🌿'.repeat(11));
	await page.getByRole('button', { name: 'Создать аккаунт', exact: true }).click();
	await expect(page.getByText('Пароль должен содержать не менее 12 символов.')).toBeVisible();
	await expect(page.getByLabel('Пароль', { exact: true })).toBeFocused();
	expect(requests).toBe(0);
});

for (const [code, status, text] of [
	['email_exists', 409, 'Этот email уже зарегистрирован'],
	['nickname_exists', 409, 'Этот никнейм уже занят'],
	['rate_limit', 429, 'через 15 мин.'],
	['unavailable', 503, 'Сервис временно недоступен']
] as const) {
	test(`registration recovers from ${code} and preserves inputs`, async ({ page }) => {
		await mockCsrf(page);
		await page.route('**/api/v1/auth/register', (route) =>
			route.fulfill({
				status,
				headers: { 'Retry-After': '900' },
				json: { error: { code, message: 'ignored' } }
			})
		);
		await page.goto('/register');
		await fillRegistration(page);
		await page.getByRole('button', { name: 'Создать аккаунт', exact: true }).click();
		await expect(page.getByRole('alert')).toContainText(text);
		await expect(page.getByLabel('Email', { exact: true })).toHaveValue(user.email);
		await expect(page.getByLabel('Никнейм', { exact: true })).toHaveValue(user.nickname);
		await page.route('**/api/v1/auth/register', (route) =>
			route.fulfill({ status: 202, json: { message: 'accepted' } })
		);
		await page.getByRole('button', { name: 'Создать аккаунт', exact: true }).click();
		await expect(page.getByRole('heading', { name: 'Проверьте почту' })).toBeVisible();
	});
}

test('network failure allows retry and submitting blocks duplicate requests', async ({ page }) => {
	await mockCsrf(page);
	await page.route('**/api/v1/auth/register', (route) => route.abort('failed'));
	await page.goto('/register');
	await fillRegistration(page);
	await page.getByRole('button', { name: 'Создать аккаунт', exact: true }).click();
	await expect(page.getByRole('alert')).toContainText('Нет связи с сервером');
	let release: () => void = () => {};
	const hold = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route('**/api/v1/auth/register', async (route) => {
		await hold;
		await route.fulfill({ status: 202, json: { message: 'accepted' } });
	});
	await page.getByRole('button', { name: 'Создать аккаунт', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Создаём аккаунт…' })).toBeDisabled();
	release();
	await expect(page.getByRole('heading', { name: 'Проверьте почту' })).toBeVisible();
});

test('login uses CSRF and opens the feed with a discovery action', async ({ page }) => {
	await mockCsrf(page);
	await page.route('**/api/v1/me/feed', (route) =>
		route.fulfill({ json: { posts: [], nextCursor: null } })
	);
	await page.route('**/api/v1/me/feed/authors', (route) =>
		route.fulfill({ json: { authors: [] } })
	);
	let signedIn = false;
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: signedIn ? user : null } })
	);
	await page.route('**/api/v1/auth/logout', (route) => {
		signedIn = false;
		return route.fulfill({ json: { message: 'ok' } });
	});
	await page.route('**/api/v1/auth/login', async (route) => {
		expect(route.request().headers()['x-csrf-token']).toBe(csrf);
		expect(route.request().postDataJSON().password).toBe('original password');
		signedIn = true;
		await route.fulfill({ json: { user } });
	});
	await page.goto('/login?next=%2F%2Foutside.example');
	await expect(page.getByRole('link', { name: 'Подтвердить email', exact: true })).toHaveCount(0);
	await page.getByLabel('Email', { exact: true }).fill(user.email);
	await page.getByLabel('Пароль', { exact: true }).fill('original password');
	await page.getByRole('button', { name: 'Войти', exact: true }).click();
	await expect(page).toHaveURL('/feed');
	await expect(page.getByRole('heading', { name: 'Лента', exact: true })).toBeVisible();
	await expect(page.getByRole('banner')).toContainText('@artist');
	await expect(
		page.getByRole('banner').getByRole('link', { name: 'Войти', exact: true })
	).toHaveCount(0);
	await expect(page.getByRole('main').getByRole('link', { name: 'Найти авторов' })).toHaveAttribute(
		'href',
		'/authors'
	);
	await expect(page.locator('main form')).toHaveCount(0);
	await page.getByRole('button', { name: 'Аккаунт @artist' }).click();
	await page.getByRole('button', { name: 'Выйти', exact: true }).click();
	await expect(page).toHaveURL('/');
	await expect(page.getByRole('banner').getByRole('link', { name: 'Регистрация' })).toBeVisible();
});

test('restores the session on refresh and retries a failed logout without losing it', async ({
	page
}) => {
	let signedIn = true;
	let failLogout = true;
	await mockCsrf(page);
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: signedIn ? user : null } })
	);
	await page.route('**/api/v1/auth/logout', (route) => {
		expect(route.request().method()).toBe('POST');
		expect(route.request().headers()['x-csrf-token']).toBe(csrf);
		if (failLogout) {
			failLogout = false;
			return route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } });
		}
		signedIn = false;
		return route.fulfill({ json: { message: 'ok' } });
	});
	await page.goto('/');
	await expect(page).toHaveURL('/feed');
	await expect(page.getByRole('heading', { name: 'Лента', exact: true })).toBeVisible();
	await expect(page.locator('main form')).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('banner')).toContainText('@artist');
	await page.getByRole('button', { name: 'Аккаунт @artist' }).click();
	await page.getByRole('button', { name: 'Выйти', exact: true }).click();
	await expect(page.getByText(/Сервис временно недоступен/)).toBeVisible();
	await expect(page.getByRole('banner')).toContainText('@artist');
	await page.getByRole('button', { name: 'Выйти', exact: true }).click();
	await expect(
		page.getByRole('banner').getByRole('link', { name: 'Войти', exact: true })
	).toBeVisible();
	await expect(page).toHaveURL('/');
});

test('a stale session response cannot overwrite a successful login', async ({ page }) => {
	let signedIn = false;
	const hold = Promise.withResolvers<void>();
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: signedIn ? user : null } })
	);
	await mockCsrf(page);
	await page.route('**/api/v1/auth/login', (route) => {
		signedIn = true;
		return route.fulfill({ json: { user } });
	});
	await page.goto('/login');
	await page.getByLabel('Email', { exact: true }).fill(user.email);
	await page.getByLabel('Пароль', { exact: true }).fill('original password');
	await page.route(
		'**/api/v1/me',
		async (route) => {
			await hold.promise;
			await route.fulfill({ json: { user: null } });
		},
		{ times: 1 }
	);
	const stale = page.waitForRequest('**/api/v1/me');
	const restored = page.waitForResponse(
		async (response) =>
			response.url().endsWith('/api/v1/me') && (await response.json()).user === null
	);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	try {
		await stale;
		await page.getByRole('button', { name: 'Войти', exact: true }).click();
		await expect(page.getByRole('banner')).toContainText('@artist');
	} finally {
		hold.resolve();
	}
	await restored;
	await expect(page).toHaveURL('/feed');
	await expect(page.getByRole('heading', { name: 'Лента', exact: true })).toBeVisible();
	await expect(page.getByRole('banner')).toContainText('@artist');
});

test('verification clears the URL fragment, previews without consuming and requires confirmation', async ({
	page
}) => {
	await mockCsrf(page);
	let verified = false;
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: verified ? user : null } })
	);
	await page.route('**/api/v1/authors?**', (route) =>
		route.fulfill({ json: { authors: [], hasMore: false, total: 0 } })
	);
	await page.route('**/api/v1/auth/verify-email/preview', async (route) => {
		expect(route.request().postDataJSON()).toEqual({ token: csrf });
		await route.fulfill({ json: { email: user.email } });
	});
	await page.route('**/api/v1/auth/verify-email', async (route) => {
		verified = true;
		expect(route.request().postDataJSON()).toEqual({ token: csrf });
		await route.fulfill({ json: { user } });
	});
	await page.goto(`/auth/verify?next=%2Fauthors#token=${csrf}`);
	await expect(page.getByText(`Подтвердите, что ${user.email} — ваш адрес.`)).toBeVisible();
	expect(page.url()).not.toContain('token');
	expect(verified).toBe(false);
	await page.getByRole('button', { name: 'Подтвердить email и войти' }).click();
	await expect(page).toHaveURL('/authors');
	await expect(page.getByRole('banner')).toContainText('@artist');
	await page.reload();
	await expect(page.getByRole('banner')).toContainText('@artist');
});

test('expired verification offers a working resend destination', async ({ page }) => {
	await mockCsrf(page);
	await page.route('**/api/v1/auth/verify-email/preview', (route) =>
		route.fulfill({ status: 400, json: { error: { code: 'invalid_token', message: 'expired' } } })
	);
	await page.goto(`/auth/verify#token=${csrf}`);
	await expect(page.getByRole('alert')).toContainText('Ссылка недействительна');
	await page.getByRole('link', { name: 'Запросить новое письмо' }).click();
	await expect(page).toHaveURL('/auth/check-email');
	await expect(page.getByRole('heading', { name: 'Проверьте почту' })).toBeVisible();
	await expect(page.locator('main form')).toHaveCount(0);
	await page.getByRole('link', { name: 'Перейти ко входу' }).click();
	await expect(page.getByRole('heading', { name: 'С возвращением' })).toBeVisible();
});

async function unverifiedLogin(page: Page) {
	await mockCsrf(page);
	await page.route('**/api/v1/auth/login', (route) =>
		route.fulfill({ status: 403, json: { error: { code: 'email_unverified' } } })
	);
	await page.goto('/login');
	await page.getByLabel('Email', { exact: true }).fill(user.email);
	await page.getByLabel('Пароль', { exact: true }).fill('original password');
	await page.getByRole('button', { name: 'Войти', exact: true }).click();
	await expect(page).toHaveURL('/auth/check-email');
}

test('unverified login opens the same check-email screen without signing in or sending automatically', async ({
	page
}) => {
	await page.clock.install();
	let sends = 0;
	await page.route('**/api/v1/auth/resend-verification', (route) => {
		sends++;
		expect(route.request().postDataJSON()).toEqual({ email: user.email });
		return route.fulfill({ status: 202, json: { message: 'accepted' } });
	});
	await unverifiedLogin(page);
	await expect(page.getByRole('heading', { name: 'Проверьте почту' })).toBeVisible();
	await expect(page.getByText(user.email, { exact: true })).toBeVisible();
	await expect(page.getByRole('banner')).not.toContainText('@artist');
	await expect(page.getByLabel('Пароль', { exact: true })).toHaveCount(0);
	expect(sends).toBe(0);
	const resend = page.getByRole('button', { name: 'Отправить письмо ещё раз' });
	await resend.click();
	await expect(resend).toBeDisabled();
	expect(sends).toBe(1);
	await page.getByRole('link', { name: 'Перейти ко входу' }).click();
	await page.getByLabel('Email', { exact: true }).fill(user.email);
	await page.getByLabel('Пароль', { exact: true }).fill('original password');
	await page.getByRole('button', { name: 'Войти', exact: true }).click();
	await expect(resend).toBeDisabled();
	expect(sends).toBe(1);
	expect(await page.evaluate(() => sessionStorage.getItem('etheyl.verification'))).not.toContain(
		'original password'
	);
});

test('incorrect credentials stay on login and never open verification', async ({ page }) => {
	await mockCsrf(page);
	await page.route('**/api/v1/auth/login', (route) =>
		route.fulfill({ status: 401, json: { error: { code: 'credentials' } } })
	);
	await page.goto('/login');
	await page.getByLabel('Email', { exact: true }).fill(user.email);
	await page.getByLabel('Пароль', { exact: true }).fill('wrong password');
	await page.getByRole('button', { name: 'Войти', exact: true }).click();
	await expect(page.getByRole('alert')).toContainText('Неверный email или пароль');
	await expect(page).toHaveURL('/login');
	expect(await page.evaluate(() => sessionStorage.getItem('etheyl.verification'))).toBeNull();
});

test('email correction reauthenticates, handles errors and persists the new address and cooldown', async ({
	page
}) => {
	const correctedEmail = 'corrected@example.com';
	let attempts = 0;
	await page.route('**/api/v1/auth/change-unverified-email', (route) => {
		attempts++;
		expect(route.request().headers()['x-csrf-token']).toBe(csrf);
		expect(route.request().headers().cookie).toContain(`csrf=${csrf}`);
		expect(route.request().headers().origin).toBe(new URL(page.url()).origin);
		expect(route.request().postDataJSON()).toEqual({
			email: user.email,
			newEmail: correctedEmail,
			password: attempts === 1 ? 'wrong password' : 'original password'
		});
		if (attempts < 3) {
			return route.fulfill({
				status: attempts === 1 ? 401 : 409,
				json: { error: { code: attempts === 1 ? 'credentials' : 'email_exists' } }
			});
		}
		return route.fulfill({ status: 202, json: { message: 'accepted' } });
	});
	await unverifiedLogin(page);
	await page.getByRole('button', { name: 'Изменить email' }).click();
	await expect(page.getByLabel('Новый email')).toBeFocused();
	await page.getByLabel('Новый email').fill(correctedEmail);
	for (const [index, password] of [
		'wrong password',
		'original password',
		'original password'
	].entries()) {
		await page.getByLabel('Пароль', { exact: true }).fill(password);
		await page.getByRole('button', { name: 'Сохранить и отправить письмо' }).click();
		if (index === 0) {
			await expect(page.getByText('Неверный пароль. Попробуйте ещё раз.')).toBeVisible();
			await expect(page.getByLabel('Пароль', { exact: true })).toHaveValue('');
		} else if (index === 1) {
			await expect(page.getByLabel('Новый email')).toHaveAttribute('aria-invalid', 'true');
		}
	}
	await expect(page.getByRole('heading', { name: 'Проверьте почту' })).toBeVisible();
	await expect(page.locator('.toast-viewport').getByText(/Если письмо не придёт/)).toBeVisible();
	await expect(page.getByText(correctedEmail, { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Отправить письмо ещё раз' })).toBeDisabled();
	await expect(page.getByRole('banner')).not.toContainText('@artist');
	await page.reload();
	await expect(page.getByText(correctedEmail, { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Отправить письмо ещё раз' })).toBeDisabled();
	await page.getByRole('button', { name: 'Изменить email' }).click();
	await page.getByLabel('Пароль', { exact: true }).fill('discard me');
	await page.getByRole('button', { name: 'Отмена', exact: true }).click();
	await page.getByRole('button', { name: 'Изменить email' }).click();
	await expect(page.getByLabel('Пароль', { exact: true })).toHaveValue('');
});

test('resend recovers from network failure and respects server Retry-After', async ({ page }) => {
	await page.clock.install();
	await unverifiedLogin(page);
	const resend = page.getByRole('button', { name: 'Отправить письмо ещё раз' });
	await page.route('**/api/v1/auth/resend-verification', (route) => route.abort('failed'));
	await resend.click();
	await expect(page.getByRole('alert')).toContainText('Нет связи с сервером');
	await expect(resend).toBeEnabled();
	await page.route('**/api/v1/auth/resend-verification', (route) =>
		route.fulfill({
			status: 429,
			headers: { 'Retry-After': '120' },
			json: { error: { code: 'rate_limit' } }
		})
	);
	await resend.click();
	await expect(page.getByRole('alert')).toContainText('через 2 мин.');
	await page.clock.fastForward(61_000);
	await expect(resend).toBeDisabled();
	await page.clock.fastForward(60_000);
	await expect(resend).toBeEnabled();
});

test('legacy resend route redirects to the check-email screen without a separate email form', async ({
	page
}) => {
	await page.goto('/auth/resend');
	await expect(page).toHaveURL('/auth/check-email');
	await expect(page.locator('main form')).toHaveCount(0);
});

test('check-email and email correction fit narrow screens with long addresses', async ({
	page
}) => {
	await page.addInitScript(() => {
		sessionStorage.setItem(
			'etheyl.verification',
			JSON.stringify({
				email: 'very.long.email.address.for.a.creator@very-long-domain.example.com',
				resendAt: Date.now() + 60_000,
				sent: true
			})
		);
	});
	for (const width of [320, 390, 768, 1440]) {
		await page.setViewportSize({ width, height: 900 });
		await page.goto('/auth/check-email');
		await expect(page.getByRole('heading', { name: 'Проверьте почту' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Изменить email' })).toBeVisible();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
		).toBe(true);
		await page.getByRole('button', { name: 'Изменить email' }).click();
		await expect(page.getByLabel('Новый email')).toBeFocused();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
		).toBe(true);
	}
});

test('discovery searches real API results and opens the public profile', async ({ page }) => {
	await mockAuthorSections(page);
	const profile = {
		id: '2',
		nickname: 'studio',
		displayName: 'Мастерская',
		description: 'Иллюстрации и 3D',
		avatar: null,
		cover: null
	};
	const preview = '/api/v1/media/42/thumbnail';
	const card = {
		...profile,
		category: 'illustration',
		subscribed: false,
		minPriceKopecks: 35000,
		lastPostAt: '2026-11-28T12:00:00Z',
		previewThumbnailUrls: [preview]
	};
	await page.route(`**${preview}`, (route) =>
		route.fulfill({ contentType: 'image/png', body: authorImage })
	);
	await page.route('**/api/v1/authors?**', (route) => {
		const params = new URL(route.request().url()).searchParams;
		expect(params.get('limit')).toBe('9');
		const maxPrice = params.get('maxPriceKopecks');
		const hasMatch =
			params.get('q') &&
			!params.has('category') &&
			(maxPrice === null || card.minPriceKopecks <= Number(maxPrice));
		return route.fulfill({
			json: { authors: hasMatch ? [card] : [], hasMore: false, total: hasMatch ? 1 : 0 }
		});
	});
	await page.route('**/api/v1/authors/studio', (route) =>
		route.fulfill({ json: { profile, tiers: [] } })
	);
	await page.goto('/authors');
	await expect(page.getByRole('heading', { name: 'Здесь появятся авторы' })).toBeVisible();
	await page.getByLabel('Поиск авторов').fill('Иллюстрации');
	await page.getByRole('button', { name: 'Найти', exact: true }).click();
	await expect(page.getByText('1 автор', { exact: true })).toBeVisible();
	await expect(page.locator(`img[src="${preview}"]`)).toBeVisible();
	await page.getByRole('button', { name: 'Фото', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Никого не нашлось' })).toBeVisible();
	await page.getByRole('button', { name: 'Сбросить всё' }).click();
	await expect(page.getByLabel('Поиск авторов')).toHaveValue('');
	await expect(page.getByRole('button', { name: 'Все', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.getByLabel('Поиск авторов').fill('Иллюстрации');
	await expect(page.getByRole('heading', { name: 'Мастерская' })).toBeVisible();
	const openPosts = page.getByRole('switch', { name: 'Есть открытые посты' });
	const publicSearch = page.waitForRequest((request) => {
		const url = new URL(request.url());
		return (
			url.pathname === '/api/v1/authors' &&
			url.searchParams.get('hasPublicPosts') === 'true' &&
			!url.searchParams.has('maxPriceKopecks')
		);
	});
	await openPosts.check();
	await publicSearch;
	await expect(page.getByRole('heading', { name: 'Мастерская' })).toBeVisible();
	await expect(page.getByText('от 350 ₽', { exact: true })).toBeVisible();
	await page.getByRole('combobox', { name: 'Цена подписки' }).selectOption('До 300 ₽');
	await expect(page.getByRole('heading', { name: 'Никого не нашлось' })).toBeVisible();
	await page.getByRole('button', { name: 'Сбросить всё' }).click();
	await expect(openPosts).not.toBeChecked();
	await page.getByLabel('Поиск авторов').fill('Иллюстрации');
	await page.getByRole('link', { name: 'Мастерская', exact: false }).click();
	await expect(page.getByRole('heading', { name: 'Мастерская' })).toBeVisible();
});

const authorImage = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRVEAAAAASUVORK5CYII=',
	'base64'
);

async function mockAuthorSections(page: Page) {
	await page.route('**/api/v1/authors/*/images/*', (route) =>
		route.fulfill({ contentType: 'image/png', body: authorImage })
	);
	await page.route('**/api/v1/authors/*/posts?*', (route) =>
		route.fulfill({ json: { posts: [], hasMore: false } })
	);
}

function authorProfile(nickname: string, displayName: string, description: string) {
	const image = {
		contentType: 'image/png',
		sizeBytes: authorImage.length,
		width: 1,
		height: 1
	};
	return {
		id: nickname,
		nickname,
		displayName,
		description,
		avatar: { ...image, url: `/api/v1/authors/${nickname}/images/avatar` },
		cover: { ...image, url: `/api/v1/authors/${nickname}/images/cover` }
	};
}

const firstAuthor = authorProfile('ceramist', 'Керамическая мастерская', 'Посуда ручной работы');
const secondAuthor = authorProfile('printmaker', 'Печатная мастерская', 'Гравюры и литографии');

async function navigateToSecondAuthor(page: Page) {
	const documentMarker = await page.evaluate((nickname) => {
		const marker = crypto.randomUUID();
		Reflect.set(window, 'authorNavigationMarker', marker);
		const link = document.createElement('a');
		link.href = '/authors/' + nickname;
		link.textContent = 'Открыть страницу второго автора';
		document.querySelector('main')!.prepend(link);
		return marker;
	}, secondAuthor.nickname);
	await page.getByRole('link', { name: 'Открыть страницу второго автора' }).click();
	await expect(page).toHaveURL(`/authors/${secondAuthor.nickname}`);
	expect(await page.evaluate(() => Reflect.get(window, 'authorNavigationMarker'))).toBe(
		documentMarker
	);
}

async function expectAuthorProfile(page: Page, profile: ReturnType<typeof authorProfile>) {
	await expect(page.getByRole('heading', { name: profile.displayName })).toBeVisible();
	await expect(page.getByText(`@${profile.nickname}`, { exact: true })).toBeVisible();
	await expect(page.getByText(profile.description, { exact: true })).toBeVisible();
	await expect(page.locator('main img[alt=""]')).toHaveAttribute('src', profile.avatar.url);
	await expect(page.getByRole('img', { name: 'Обложка страницы автора' })).toHaveAttribute(
		'src',
		profile.cover.url
	);
	await expect(page).toHaveTitle(`${profile.displayName} — etheyl`);
	await expect(page.getByText('Пока нет публикаций')).toBeVisible();
}

test('author nickname navigation updates the public profile and browser history', async ({
	page
}) => {
	await mockAuthorSections(page);
	for (const profile of [firstAuthor, secondAuthor]) {
		await page.route(`**/api/v1/authors/${profile.nickname}`, (route) =>
			route.fulfill({ json: { profile, tiers: [] } })
		);
	}
	await page.goto(`/authors/${firstAuthor.nickname}`);
	await expectAuthorProfile(page, firstAuthor);
	await navigateToSecondAuthor(page);
	await expectAuthorProfile(page, secondAuthor);
	await page.goBack();
	await expect(page).toHaveURL(`/authors/${firstAuthor.nickname}`);
	await expectAuthorProfile(page, firstAuthor);
});

test('author nickname navigation discards a superseded profile response', async ({ page }) => {
	const releaseFirst = Promise.withResolvers<void>();
	const firstHandled = Promise.withResolvers<void>();
	await mockAuthorSections(page);
	await page.route(`**/api/v1/authors/${firstAuthor.nickname}`, async (route) => {
		await releaseFirst.promise;
		try {
			await route.fulfill({ json: { profile: firstAuthor, tiers: [] } });
		} catch (error) {
			if (route.request().failure()?.errorText !== 'net::ERR_ABORTED') throw error;
		} finally {
			firstHandled.resolve();
		}
	});
	await page.route(`**/api/v1/authors/${secondAuthor.nickname}`, (route) =>
		route.fulfill({ json: { profile: secondAuthor, tiers: [] } })
	);

	const firstRequest = page.waitForRequest(`**/api/v1/authors/${firstAuthor.nickname}`);
	try {
		await page.goto(`/authors/${firstAuthor.nickname}`);
		await firstRequest;
		await expect(page.getByRole('main').getByRole('status')).toHaveText(
			'Загружаем страницу автора…'
		);
		await expect(page.locator('main [aria-busy="true"]')).toBeVisible();
		await navigateToSecondAuthor(page);
		await expectAuthorProfile(page, secondAuthor);
	} finally {
		releaseFirst.resolve();
	}
	await firstHandled.promise;
	await expectAuthorProfile(page, secondAuthor);
});

test('author nickname navigation retries the current profile after an error', async ({ page }) => {
	const requestedNicknames: string[] = [];
	await mockAuthorSections(page);
	await page.route('**/api/v1/authors/*', (route) => {
		const nickname = new URL(route.request().url()).pathname.split('/').at(-1)!;
		requestedNicknames.push(nickname);
		if (nickname === firstAuthor.nickname) {
			return route.fulfill({ json: { profile: firstAuthor, tiers: [] } });
		}
		if (requestedNicknames.length === 2) {
			return route.fulfill({
				status: 503,
				json: { error: { code: 'busy', message: 'Сервис временно недоступен.' } }
			});
		}
		return route.fulfill({ json: { profile: secondAuthor, tiers: [] } });
	});

	await page.goto(`/authors/${firstAuthor.nickname}`);
	await expectAuthorProfile(page, firstAuthor);
	await navigateToSecondAuthor(page);
	await expect(
		page.getByRole('heading', { name: 'Не удалось открыть страницу автора' })
	).toBeVisible();
	await expect(page.getByText(/Сервис временно недоступен/)).toBeVisible();
	await expect(page.locator('main img')).toHaveCount(0);
	await expect(page).toHaveTitle('Страница автора — etheyl');
	await page.getByRole('button', { name: 'Повторить' }).click();
	await expectAuthorProfile(page, secondAuthor);
	expect(requestedNicknames).toEqual([
		firstAuthor.nickname,
		secondAuthor.nickname,
		secondAuthor.nickname
	]);
});

test('the landing and separate registration fit mobile and desktop', async ({ page }) => {
	for (const width of [320, 390, 768, 1440]) {
		await page.setViewportSize({ width, height: 900 });
		await page.goto('/');
		await expect(
			page.getByRole('heading', { name: 'Создавайте. Делитесь. Получайте поддержку.' })
		).toBeVisible();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
		).toBe(true);
	}
	await page.getByRole('link', { name: 'Создать аккаунт', exact: true }).first().click();
	await expect(page).toHaveURL('/register');
	await expect(page.getByLabel('Email', { exact: true })).toBeEnabled();
	await expect(page.getByText('Минимум 12 символов', { exact: true })).toBeVisible();
	await page.goBack();
	await page.getByRole('contentinfo').getByRole('link', { name: 'Как это работает' }).click();
	await expect(page).toHaveURL('/about#how-it-works');
	await page.locator('summary').filter({ hasText: 'Что нужно, чтобы начать?' }).click();
	await expect(page.getByText('Создайте аккаунт: укажите email', { exact: false })).toBeVisible();
});

test('guest auth links preserve the author path, query and fragment', async ({ page }) => {
	await mockCsrf(page);
	await mockAuthorSections(page);
	let signedIn = false;
	const destination = `/authors/${firstAuthor.nickname}?from=direct#posts`;
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({ json: { user: signedIn ? user : null } })
	);
	await page.route(`**/api/v1/authors/${firstAuthor.nickname}`, (route) =>
		route.fulfill({ json: { profile: firstAuthor, tiers: [] } })
	);
	await page.route('**/api/v1/auth/login', (route) => {
		signedIn = true;
		return route.fulfill({ json: { user } });
	});
	await page.goto(destination);
	const header = page.getByRole('banner');
	await header.getByRole('link', { name: 'Войти', exact: true }).click();
	await expect(page).toHaveURL(
		(url) => url.pathname === '/login' && url.searchParams.get('next') === destination
	);
	await page.getByRole('main').getByRole('link', { name: 'Зарегистрироваться' }).click();
	await expect(page).toHaveURL(
		(url) => url.pathname === '/register' && url.searchParams.get('next') === destination
	);
	await page.getByRole('main').getByRole('link', { name: 'Войти', exact: true }).click();
	await expect(page).toHaveURL((url) => url.pathname === '/login');
	await page.getByLabel('Email', { exact: true }).fill(user.email);
	await page.getByLabel('Пароль', { exact: true }).fill('original password');
	await page.getByRole('main').getByRole('button', { name: 'Войти', exact: true }).click();
	await expect(page).toHaveURL(destination);
	await expectAuthorProfile(page, firstAuthor);
});

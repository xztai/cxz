import { test } from '../../../tests/mocked-session.js';
import { expect, test as liveTest, type Page } from '@playwright/test';
import type { User } from '#lib/api/client.js';

const reader: User = {
	id: '13',
	nickname: 'reader',
	email: 'reader@example.com',
	emailVerified: true,
	isAdmin: false
};

test('admin paths preserve the login return URL and deny regular accounts', async ({ page }) => {
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user: null } }));
	await page.goto('/admin/reports?targetType=post');
	await expect(page).toHaveURL(/\/login\?next=/);
	expect(new URL(page.url()).searchParams.get('next')).toBe('/admin/reports?targetType=post');

	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user: reader } }));
	const privateRequests: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/api/v1/admin/')) privateRequests.push(request.url());
	});
	await page.goto('/admin/audit');
	await expect(page).toHaveURL(/\/403$/);
	await expect(page.getByRole('heading', { name: /Доступ запрещён/ })).toBeVisible();
	expect(privateRequests).toEqual([]);
});

for (const [status, code, destination] of [
	[401, 'unauthorized', /\/login\?next=/],
	[403, 'forbidden', /\/403$/]
] as const) {
	test(`a denied admin API request with status ${status} clears the screen`, async ({ page }) => {
		let user: User | null = { ...reader, isAdmin: true };
		await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user } }));
		await page.route('**/api/v1/admin/reports?*', (route) => {
			if (status === 401) user = null;
			return route.fulfill({ status, json: { error: { code, message: 'Доступ недоступен.' } } });
		});
		await page.goto('/admin/reports');
		await expect(page).toHaveURL(destination);
		await expect(page.getByText('Режим администратора')).toHaveCount(0);
	});
}

test('reports a paywalled post and restores focus after the dialog closes', async ({ page }) => {
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user: reader } }));
	await page.route('**/api/v1/posts/5', (route) =>
		route.fulfill({
			json: {
				post: {
					id: '5',
					authorNickname: 'garden',
					title: 'Платная публикация',
					teaser: 'Публичный анонс',
					publishedAt: '2026-11-22T00:00:00Z',
					minimumTierId: '7',
					minimumTierName: 'Клуб',
					canRead: false
				}
			}
		})
	);
	await page.route('**/api/v1/authors/garden', (route) => route.fulfill({ status: 404 }));
	await page.route('**/api/v1/auth/csrf', (route) =>
		route.fulfill({ json: { token: 'test-csrf' } })
	);
	await page.route('**/api/v1/posts/5/report', (route) => {
		expect(route.request().headers()['x-csrf-token']).toBe('test-csrf');
		expect(route.request().postDataJSON()).toEqual({ reason: 'spam', comment: '' });
		return route.fulfill({ status: 202, json: { message: 'Жалоба принята.' } });
	});

	await page.goto('/posts/5');
	await expect(page.getByText('Публичный анонс')).toBeVisible();
	const report = page.getByRole('button', { name: 'Пожаловаться', exact: true });
	await report.click();
	const dialog = page.getByRole('dialog', { name: 'Пожаловаться на публикацию' });
	await expect(dialog).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(report).toBeFocused();
	await report.click();
	const spam = dialog.getByRole('radio', { name: /^Спам/ });
	const submit = dialog.getByRole('button', { name: 'Отправить' });
	await spam.click();
	await page.keyboard.press('Shift+Tab');
	await expect(submit).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(spam).toBeFocused();
	await submit.click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByText('Жалоба отправлена')).toBeVisible();
	await expect(report).toBeFocused();
});

async function signIn(page: Page, nickname: string) {
	await page.goto('/login');
	await page.getByLabel('Email', { exact: true }).fill(`${nickname}@seed.etheyl.test`);
	await page.getByLabel('Пароль', { exact: true }).fill('qweqweqweqweqwe');
	await page.getByRole('button', { name: 'Войти', exact: true }).click();
}

async function seededAccount(page: Page, nickname: string) {
	await signIn(page, nickname);
	await expect(page).toHaveURL('/feed');
}

liveTest('seeded moderation on the real API', async ({ browser, baseURL }) => {
	liveTest.skip(
		process.env.E2E_MODERATION_SEED !== '1',
		'Requires an isolated, seeded moderation API'
	);
	liveTest.setTimeout(60_000);
	const contexts = await Promise.all(
		Array.from({ length: 4 }, () => browser.newContext({ baseURL }))
	);
	const [admin, readerPage, author, blocked] = await Promise.all(
		contexts.map((context) => context.newPage())
	);
	try {
		await Promise.all([
			seededAccount(admin, 'seed-admin'),
			seededAccount(readerPage, 'seed-reader'),
			seededAccount(author, 'seed-nina-lis')
		]);
		await admin.goto('/admin');
		await expect(admin.getByText('Режим администратора')).toBeVisible();
		await expect(admin.getByText('API доступен')).toBeVisible();
		await admin.getByRole('link', { name: 'Очередь жалоб' }).click();
		const queue = admin.getByRole('table', { name: 'Очередь жалоб' });
		await expect(queue.getByText('@seed-anna-shum')).toBeVisible();

		await admin.getByRole('combobox', { name: 'Статус', exact: true }).selectOption('dismissed');
		await admin.getByRole('button', { name: 'Применить' }).click();
		await expect(
			queue
				.getByRole('row')
				.filter({ hasText: '@seed-reader' })
				.getByRole('link', { name: /^Комментарий · жалоба/ })
		).toBeVisible();
		await admin.getByRole('combobox', { name: 'Статус', exact: true }).selectOption('resolved');
		await admin.getByRole('button', { name: 'Применить' }).click();
		const hiddenFixture = queue.getByRole('row').filter({ hasText: 'Записи о летнем саде' });
		await hiddenFixture.getByRole('link', { name: /^Пост · жалоба/ }).click();
		await expect(admin.getByRole('heading', { name: 'Снимок на момент жалобы' })).toBeVisible();
		await expect(admin.getByRole('heading', { name: 'Сейчас' })).toBeVisible();
		await admin.getByRole('link', { name: 'К действиям' }).click();
		await expect(admin.getByRole('region', { name: 'Действия модерации' })).toBeFocused();
		await expect(admin.getByRole('button', { name: 'Восстановить', exact: true })).toBeEnabled();
		await expect(admin.getByRole('button', { name: 'Отклонить жалобу' })).toBeDisabled();

		await readerPage.goto('/subscriptions');
		await expect(readerPage.getByText('Материалы автора сейчас недоступны')).toBeVisible();
		await expect(readerPage.getByText(/Оплачено до/)).toBeVisible();
		await expect(readerPage.getByRole('link', { name: /К автору/ })).toHaveCount(0);
		await expect(readerPage.getByRole('link', { name: /Оформить снова/ })).toHaveCount(0);
		await readerPage.goto('/authors/seed-anna-shum');
		await expect(readerPage.getByRole('heading', { name: /Страница не найдена/ })).toBeVisible();

		for (const nickname of ['seed-anna-shum', 'seed-vera-nik']) {
			await signIn(blocked, nickname);
			await expect(
				blocked.getByText(/Аккаунт заблокирован. Если считаете это ошибкой/)
			).toBeVisible();
		}

		await admin.goto('/admin/reports?targetType=account');
		await queue.getByRole('link', { name: 'Анна Шум', exact: true }).click();
		await expect(admin).toHaveURL(/\/admin\/accounts\/[1-9]\d*$/);
		const accountPath = new URL(admin.url()).pathname;
		await expect(admin.getByRole('button', { name: 'Разблокировать', exact: true })).toBeEnabled();
		await admin.getByRole('button', { name: 'Разблокировать', exact: true }).click();
		const accountDialog = admin.getByRole('dialog');
		await accountDialog
			.getByLabel('Причина', { exact: true })
			.fill('Проверка возврата доступа в локальном сиде.');
		try {
			await accountDialog.getByRole('button', { name: 'Разблокировать', exact: true }).click();
			await expect(admin.getByRole('button', { name: 'Заблокировать', exact: true })).toBeVisible();
			await seededAccount(blocked, 'seed-anna-shum');
			await readerPage.goto('/subscriptions');
			await expect(readerPage.getByRole('link', { name: /К автору/ })).toBeVisible();
			await expect(readerPage.getByRole('link', { name: /Оформить снова/ })).toHaveCount(0);
			await expect(readerPage.getByText('Материалы автора сейчас недоступны')).toHaveCount(0);
			await expect(
				readerPage.getByText('Автор был заблокирован. Продления остановлены')
			).toBeVisible();
			const subscriptions = await readerPage.request.get('/api/v1/me/subscriptions');
			await expect(subscriptions).toBeOK();
			expect((await subscriptions.json()).subscriptions).toContainEqual(
				expect.objectContaining({ nickname: 'seed-anna-shum', active: true, autoRenew: false })
			);
		} finally {
			await admin.goto(accountPath);
			const block = admin.getByRole('button', { name: 'Заблокировать', exact: true });
			const unblock = admin.getByRole('button', { name: 'Разблокировать', exact: true });
			await expect(block.or(unblock)).toBeVisible();
			if (await block.isVisible()) {
				await block.click();
				await accountDialog
					.getByLabel('Причина', { exact: true })
					.fill('Учебное решение модератора.');
				await accountDialog.getByRole('button', { name: 'Заблокировать', exact: true }).click();
				await expect(unblock).toBeVisible();
			}
		}
		await signIn(blocked, 'seed-anna-shum');
		await expect(
			blocked.getByText(/Аккаунт заблокирован. Если считаете это ошибкой/)
		).toBeVisible();

		// Exercise mutations on a temporary publication so later runs do not depend on its state.
		const title = `Проверка модерации ${Date.now()}`;
		await author.goto('/studio/posts/new');
		await author.getByLabel('Заголовок', { exact: true }).fill(title);
		await author.getByLabel('Текст поста', { exact: true }).fill('Текст временной публикации.');
		await author.getByRole('button', { name: 'Опубликовать', exact: true }).click();
		await expect(author).toHaveURL(/\/posts\/[1-9]\d*$/);
		const path = new URL(author.url()).pathname;
		const postId = path.split('/').at(-1)!;
		const editorPath = `/studio/posts/${postId}/edit`;
		try {
			await expect(author.getByText('Пост опубликован.', { exact: true })).toBeVisible();
			await readerPage.goto(path);
			await readerPage.getByRole('button', { name: 'Пожаловаться', exact: true }).click();
			const report = readerPage.getByRole('dialog');
			await report.getByRole('radio', { name: /^Другое/ }).click();
			await report
				.getByLabel('Комментарий (обязателен)')
				.fill('Проверка жалобы на локальном сиде.');
			await report.getByRole('button', { name: 'Отправить' }).click();
			await expect(readerPage.getByText('Жалоба отправлена')).toBeVisible();

			await admin.goto('/admin/reports?targetType=post');
			const row = queue.getByRole('row').filter({ hasText: title });
			await expect(row).toBeVisible();
			await row.getByRole('link', { name: /^Пост · жалоба/ }).click();
			await expect(admin.getByRole('heading', { name: title }).first()).toBeVisible();
			await admin.getByRole('button', { name: 'Скрыть', exact: true }).click();
			const action = admin.getByRole('dialog', { name: 'Скрыть пост' });
			await expect(
				action.getByText('Жалоба закроется вместе с выполнением действия.')
			).toBeVisible();
			const reason = 'Скрытие поста для проверки модерации.';
			await action.getByLabel('Причина', { exact: true }).fill(reason);
			await action.getByRole('button', { name: 'Скрыть', exact: true }).click();
			await expect(admin.getByText('Действие выполнено')).toBeVisible();
			await expect(admin.getByRole('main', { name: 'Администрирование' })).toBeFocused();
			await expect(admin.getByRole('button', { name: 'Восстановить', exact: true })).toBeVisible();

			await readerPage.reload();
			await expect(readerPage.getByRole('heading', { name: /Страница не найдена/ })).toBeVisible();
			await author.goto(editorPath);
			await expect(author.getByText('Скрыт модератором', { exact: true })).toBeVisible();
			await expect(author.getByRole('button', { name: 'Снять', exact: true })).toBeDisabled();
			await expect(author.getByRole('button', { name: 'Удалить пост' })).toBeEnabled();
			await admin.goto(`/admin/audit?targetType=post&targetId=${postId}&action=content_hidden`);
			await expect(admin.getByRole('table').getByText(reason, { exact: true })).toBeVisible();

			await admin.goto(`/admin/posts/${postId}`);
			await admin.getByRole('button', { name: 'Восстановить', exact: true }).click();
			const restore = admin.getByRole('dialog', { name: 'Восстановить пост' });
			await restore
				.getByLabel('Причина', { exact: true })
				.fill('Завершение проверки на локальном сиде.');
			await restore.getByRole('button', { name: 'Восстановить', exact: true }).click();
			await expect(admin.getByRole('button', { name: 'Скрыть', exact: true })).toBeVisible();
			await readerPage.goto(path);
			await expect(readerPage.getByRole('heading', { name: title })).toBeVisible();
		} finally {
			await author.goto('/studio/posts?status=published');
			const postRow = author.getByRole('row').filter({ hasText: title });
			await postRow.getByRole('button', { name: 'Удалить', exact: true }).click();
			await author
				.getByRole('dialog')
				.getByRole('button', { name: 'Удалить', exact: true })
				.click();
			await expect(postRow).toHaveCount(0);
		}
	} finally {
		await Promise.allSettled(contexts.map((context) => context.close()));
	}
});

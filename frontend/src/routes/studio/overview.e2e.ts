import { test } from '../../../tests/mocked-session.js';
import { PostDraftStore } from './posts/draft.js';
import { expect, type BrowserContext, type Page, type Request } from '@playwright/test';
import type {
	Analytics,
	OwnPostSummary,
	OwnTier,
	Post,
	PostFile,
	Profile,
	Tier,
	User
} from '#lib/api/client.js';

const csrf = 'a'.repeat(43);
const user = {
	id: '1',
	email: 'artist@example.com',
	nickname: 'artist',
	emailVerified: true,
	isAdmin: false
};
const profile: Profile = {
	id: '1',
	displayName: 'Мастерская',
	nickname: 'artist',
	description: '',
	avatar: null,
	cover: null
};
const tier: Tier = {
	id: '1',
	name: 'Мастерская',
	description: '',
	priceKopecks: 15050,
	used: false,
	archived: false
};
const ownTier: OwnTier = { ...tier, activeSubscribers: 0, monthlyRevenueKopecks: 0 };
const analytics: Analytics = {
	from: '2026-10-20',
	to: '2026-11-18',
	asOf: '2026-11-18T12:00:00Z',
	currency: 'RUB',
	timezone: 'UTC',
	test: true,
	paymentCount: 0,
	amountKopecks: 0,
	activeSubscriptions: 14,
	daily: [],
	tiers: []
};
const publishedAt = '2026-11-18T12:00:00Z';

function post(id: string, published: string | null = null): Post {
	return {
		id,
		authorNickname: profile.nickname,
		title: `Работа ${id}`,
		teaser: '',
		minimumTierId: null,
		minimumTierName: null,
		canRead: true,
		bodyMarkdown: '',
		publishedAt: published
	};
}

async function mockAccount(page: Page) {
	page.on('request', (request) => {
		const path = new URL(request.url()).pathname;
		if (request.method() === 'GET' && /^\/api\/v1\/me\/(tiers|posts|analytics)/.test(path)) {
			expect(request.headers()['x-expected-user-id']).toBe(user.id);
		}
	});
	await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user } }));
	await page.route('**/api/v1/auth/csrf', (route) =>
		route.fulfill({
			json: { token: csrf },
			headers: { 'Set-Cookie': `csrf=${csrf}; HttpOnly; Path=/; SameSite=Lax` }
		})
	);
}

function expectStudioMutation(request: Request) {
	expect(request.headers()['x-expected-user-id']).toBe(user.id);
	expect(request.headers().origin).toBe(new URL(request.url()).origin);
	expect(request.headers()['x-csrf-token']).toBe(csrf);
	expect(request.headers().cookie).toContain(`csrf=${csrf}`);
}

function tierList(tiers: OwnTier[]) {
	return {
		tiers: tiers.toSorted((a, b) => b.priceKopecks - a.priceKopecks || Number(b.id) - Number(a.id)),
		totalMonthlyRevenueKopecks: tiers.reduce((total, tier) => total + tier.monthlyRevenueKopecks, 0)
	};
}

test('Studio guides setup and supports a public post before the first tier', async ({ page }) => {
	await mockAccount(page);
	let savedProfile: Profile | null = null;
	let savedPost: Post | null = null;
	let tiers = [{ ...ownTier, id: '2', archived: true }];
	await page.route('**/api/v1/me', (route) =>
		route.fulfill({
			json: { user: { ...user, nickname: savedProfile?.nickname ?? user.nickname } }
		})
	);
	await page.route('**/api/v1/me/profile', async (route) => {
		const request = route.request();
		if (request.method() === 'PUT') {
			expectStudioMutation(request);
			expect(request.postDataJSON().category).toBe('illustration');
			savedProfile = { ...profile, ...request.postDataJSON() };
		}
		await route.fulfill({ json: { ownerId: user.id, profile: savedProfile } });
	});
	await page.route('**/api/v1/me/tiers', async (route) => {
		const request = route.request();
		if (request.method() === 'POST') {
			expectStudioMutation(request);
			expect(request.postDataJSON().priceKopecks).toBe(15050);
			tiers = [...tiers, ownTier];
			await route.fulfill({ status: 201, json: { tier } });
			return;
		}
		await route.fulfill({ json: tierList(tiers) });
	});
	await page.route('**/api/v1/me/analytics', async (route) => {
		expect(savedProfile).not.toBeNull();
		await route.fulfill({ json: analytics });
	});
	await page.route('**/api/v1/me/posts', async (route) => {
		const request = route.request();
		if (request.method() === 'POST') {
			expectStudioMutation(request);
			expect(request.postDataJSON().minimumTierId).toBeNull();
			savedPost = { ...post('7'), ...request.postDataJSON() };
			await route.fulfill({ status: 201, json: { post: savedPost } });
			return;
		}
		await route.fulfill({
			json: {
				posts: savedPost ? [savedPost] : [],
				hasMore: false,
				hasPublishedPost: savedPost?.publishedAt != null
			}
		});
	});
	await page.route('**/api/v1/me/posts/7/publish', async (route) => {
		expectStudioMutation(route.request());
		savedPost = { ...savedPost!, publishedAt };
		await route.fulfill({ json: { post: savedPost } });
	});
	await page.route('**/api/v1/me/posts/7', (route) => route.fulfill({ json: { post: savedPost } }));

	await page.route('**/api/v1/posts/7', (route) => route.fulfill({ json: { post: savedPost } }));

	await page.goto('/studio');
	const main = page.getByRole('main');
	const setup = main.getByRole('region', { name: 'Настройте студию' });
	await expect(setup).toContainText('0 из 3');
	await expect(
		main.getByText('Аналитика станет доступна после сохранения профиля автора.')
	).toBeVisible();
	await expect(main.getByText('Тестовый режим')).toHaveCount(0);
	await setup.getByRole('link', { name: 'Создать профиль' }).click();
	const uploadCover = main.getByRole('button', { name: 'Загрузить обложку' });
	await expect(uploadCover).toBeDisabled();
	await page.getByLabel('Отображаемое имя').fill('Мастерская');
	await page.getByLabel('Ник', { exact: true }).fill('new-artist');
	await page.getByLabel('Категория', { exact: true }).selectOption('illustration');
	await main.getByRole('button', { name: 'Сохранить', exact: true }).click();
	await expect(page.getByText('Профиль сохранён.', { exact: true })).toBeVisible();
	const header = page.getByRole('banner');
	const account = header.getByRole('button', { name: 'Аккаунт @new-artist' });
	await account.click();
	await expect(header.getByRole('strong')).toHaveText('Мастерская');
	await expect(header.getByRole('link', { name: 'Мой профиль' })).toHaveAttribute(
		'href',
		'/authors/new-artist'
	);
	await account.press('Escape');
	await expect(uploadCover).toBeEnabled();
	await page
		.getByRole('navigation', { name: 'Студия', exact: true })
		.getByRole('link', { name: 'Обзор' })
		.click();
	await expect(page).toHaveURL('/studio');
	await expect(setup).toContainText('1 из 3');
	await expect(main.getByRole('link', { name: 'Открыть профиль' })).toHaveAttribute(
		'href',
		'/authors/new-artist'
	);

	await main.getByRole('link', { name: 'Новый пост' }).click();
	await page.getByLabel('Заголовок').fill('Первый пост');
	await page.getByLabel('Текст поста').fill('Моя первая работа');
	await page.getByRole('button', { name: 'Опубликовать', exact: true }).click();
	await expect(page).toHaveURL('/posts/7');
	await expect(page.getByRole('heading', { name: 'Первый пост', exact: true })).toBeVisible();
	await header.getByRole('link', { name: 'Студия', exact: true }).click();
	await expect(setup).toContainText('2 из 3');
	const recentPost = main.getByRole('link', { name: /Первый пост Опубликован/ });
	await expect(recentPost).toHaveAttribute('href', '/studio/posts/7/edit');
	await expect(recentPost.locator('time')).toHaveAttribute('datetime', publishedAt);

	await setup.getByRole('link', { name: 'Добавить уровень' }).click();
	await page.getByRole('button', { name: 'Новый уровень' }).click();
	await page.getByLabel('Название', { exact: true }).fill('Поддержка');
	await page.getByLabel('Стоимость в месяц, ₽').fill('150,50');
	await page.getByRole('button', { name: 'Создать уровень' }).click();
	await expect(page.locator('.toast-viewport').getByText('Уровень создан.')).toBeVisible();
	await expect(main.getByText('Уровень создан.')).toHaveCount(0);
	await page
		.getByRole('navigation', { name: 'Студия', exact: true })
		.getByRole('link', { name: 'Обзор' })
		.click();
	await expect(setup).toHaveCount(0);
	await expect(main.getByRole('link', { name: 'Новый пост' })).toBeVisible();
});

test('Post editor previews Markdown and unlocks attachments after saving a draft', async ({
	page
}) => {
	await mockAccount(page);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList([ownTier]) }));

	let savedPost = post('7');
	let publishAttempts = 0;
	await page.route('**/api/v1/me/posts', async (route) => {
		expectStudioMutation(route.request());
		savedPost = { ...savedPost, ...route.request().postDataJSON() };
		await route.fulfill({ status: 201, json: { post: savedPost } });
	});
	await page.route('**/api/v1/me/posts/7', async (route) => {
		if (route.request().method() === 'PUT') {
			expectStudioMutation(route.request());
			savedPost = { ...savedPost, ...route.request().postDataJSON() };
		}
		await route.fulfill({ json: { post: savedPost } });
	});
	await page.route('**/api/v1/me/posts/7/publish', async (route) => {
		expectStudioMutation(route.request());
		if (++publishAttempts === 1) {
			await route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } });
			return;
		}
		savedPost = { ...savedPost, publishedAt };
		await route.fulfill({ json: { post: savedPost } });
	});
	await page.route('**/api/v1/posts/7', (route) => route.fulfill({ json: { post: savedPost } }));
	await page.route('**/api/v1/me/posts/7/unpublish', async (route) => {
		expectStudioMutation(route.request());
		savedPost = { ...savedPost, publishedAt: null };
		await route.fulfill({ json: { post: savedPost } });
	});

	const file: PostFile = {
		id: '12',
		kind: 'image',
		filename: 'эскиз.png',
		contentType: 'image/png',
		sizeBytes: 1024,
		url: '/api/v1/media/12/original',
		thumbnailUrl: '/api/v1/media/12/thumbnail'
	};
	let allowUpload: () => void;
	const waitForUpload = new Promise<void>((resolve) => (allowUpload = resolve));
	await page.route('**/api/v1/me/posts/7/media?*', async (route) => {
		const request = route.request();
		expectStudioMutation(request);
		expect(request.headers()['content-type']).toBe('application/octet-stream');
		expect(request.postDataBuffer()?.length).toBe(file.sizeBytes);
		expect(Object.fromEntries(new URL(request.url()).searchParams)).toEqual({
			kind: file.kind,
			filename: file.filename
		});
		await waitForUpload;
		savedPost = { ...savedPost, media: [file] };
		await route.fulfill({ status: 201, json: { media: file } });
	});
	await page.route('**/api/v1/me/posts/7/media/12', async (route) => {
		expectStudioMutation(route.request());
		expect(route.request().method()).toBe('DELETE');
		savedPost = { ...savedPost, media: [] };
		await route.fulfill({ json: { message: 'Файл удалён из публикации.' } });
	});
	await page.route('**/api/v1/media/12/thumbnail', (route) =>
		route.fulfill({
			contentType: 'image/png',
			body: Buffer.from(
				'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=',
				'base64'
			)
		})
	);

	await page.goto('/studio/posts/new');
	const files = page.getByRole('region', { name: 'Файлы' });
	const picker = files.getByLabel('Выбрать файлы');
	await expect(page.getByRole('link', { name: 'Назад' })).toHaveAttribute('href', '/studio/posts');
	await expect(picker).toBeDisabled();
	await expect(
		files.getByRole('checkbox', { name: 'Загружать аудио и видео как вложения' })
	).toBeDisabled();
	await expect(page.getByText('Виден всем', { exact: true })).toBeVisible();
	await page.getByLabel('Заголовок').fill('Новый эскиз');
	await page.getByLabel('Тизер').fill('Заметки из мастерской');
	await page.getByLabel('Доступ').selectOption({ label: tier.name });
	const markdown = '## Эскиз\n\n**Подпись** <mark>текст</mark>';
	await page.getByLabel('Текст поста').fill(markdown);
	await page.getByRole('button', { name: 'Предпросмотр' }).click();
	await expect(page.getByRole('heading', { name: 'Эскиз' })).toBeVisible();
	await expect(page.locator('#post-preview strong')).toHaveText('Подпись');
	await expect(page.locator('#post-preview mark')).toHaveCount(0);
	await page.getByRole('button', { name: 'Редактор' }).click();
	await expect(page.getByLabel('Текст поста')).toHaveValue(markdown);

	const localStatus = page.getByRole('status').filter({ hasText: 'Сохранено в браузере' });
	await expect(localStatus).toBeVisible();
	const savedAt = await localStatus.locator('time').getAttribute('datetime');
	await page.reload();
	await expect(
		page.getByRole('status').filter({ hasText: 'Восстановлен черновик' }).locator('time')
	).toHaveAttribute('datetime', savedAt!);
	await expect(page.getByLabel('Заголовок')).toHaveValue('Новый эскиз');
	await expect(page.getByLabel('Тизер')).toHaveValue('Заметки из мастерской');
	await expect(page.getByLabel('Текст поста')).toHaveValue(markdown);
	await expect(page.getByLabel('Доступ')).toHaveValue(tier.id);
	await expect(picker).toBeDisabled();
	await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
	await expect(page).toHaveURL('/studio/posts/7/edit');
	await expect(page.getByText('Сохранено', { exact: true })).toBeVisible();
	await page.goto('/studio/posts/new');
	await expect(page.getByLabel('Заголовок')).toHaveValue('');
	await expect(page.getByLabel('Текст поста')).toHaveValue('');
	await page.goBack();
	await expect(page.getByLabel('Заголовок')).toHaveValue('Новый эскиз');
	await page.getByRole('button', { name: 'Опубликовать' }).click();
	await expect(page).toHaveURL('/studio/posts/7/edit');
	await expect(page.getByText(/Черновик сохранён\./)).toBeVisible();
	await expect(page.getByText('Черновик', { exact: true })).toBeVisible();
	await expect(picker).toBeEnabled();
	await expect(page.getByLabel('Доступ')).toHaveValue(tier.id);

	try {
		await picker.setInputFiles({
			name: file.filename,
			mimeType: file.contentType,
			buffer: Buffer.alloc(file.sizeBytes)
		});
		await expect(
			files.getByRole('progressbar', { name: `Загрузка ${file.filename}` })
		).toBeVisible();
		await expect(page.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
	} finally {
		allowUpload!();
	}
	await expect(files.getByText('Изображение · 1 КБ')).toBeVisible();
	await expect(files.locator('img')).toHaveAttribute('src', file.thumbnailUrl!);
	await files.getByRole('button', { name: `Открепить ${file.filename}` }).click();
	const confirmation = page.getByRole('dialog', { name: 'Открепить файл?' });
	await expect(confirmation.getByRole('button', { name: 'Отмена' })).toBeFocused();
	await confirmation.getByRole('button', { name: 'Открепить' }).click();
	await expect(confirmation).toBeHidden();
	await expect(picker).toBeFocused();
	await expect(files.getByRole('list', { name: 'Прикреплённые файлы' })).toHaveCount(0);
	await expect(page.locator('.toast-viewport').getByText('Файл откреплён.')).toBeVisible();
	await expect(files.getByText('Файл откреплён.')).toHaveCount(0);

	const dataTransfer = await page.evaluateHandle(({ filename, sizeBytes, contentType }) => {
		const transfer = new DataTransfer();
		transfer.items.add(new File([new Uint8Array(sizeBytes)], filename, { type: contentType }));
		return transfer;
	}, file);
	await files.getByText('или перетащить сюда').dispatchEvent('drop', { dataTransfer });
	await expect(files.getByRole('list', { name: 'Прикреплённые файлы' })).toContainText(
		file.filename
	);
	await expect(files.getByRole('button', { name: `Открепить ${file.filename}` })).toBeEnabled();
	await dataTransfer.dispose();

	await page.getByRole('button', { name: 'Опубликовать' }).click();
	await expect(page).toHaveURL('/posts/7');
	await expect(page.getByRole('heading', { name: 'Новый эскиз', exact: true })).toBeVisible();
	await expect(page.getByText('Пост опубликован.', { exact: true })).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL('/studio/posts/7/edit');
	await files.getByRole('button', { name: `Открепить ${file.filename}` }).click();
	await expect(confirmation).toContainText('Читатели сразу потеряют доступ к файлу.');
	await page.keyboard.press('Escape');
	await expect(confirmation).toBeHidden();
	await page.getByRole('button', { name: 'Снять', exact: true }).click();
	await expect(page.getByText('Черновик', { exact: true })).toBeVisible();
});

test('Post editor recovers the last input and offers a choice when the published post changed', async ({
	page
}) => {
	await mockAccount(page);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList([]) }));
	let remote = { ...post('7', publishedAt), bodyMarkdown: 'Опубликованный текст' };
	let writes = 0;
	await page.route('**/api/v1/me/posts/7', (route) => {
		if (route.request().method() === 'GET') return route.fulfill({ json: { post: remote } });
		writes++;
		return route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } });
	});

	await page.goto('/studio/posts/7/edit');
	const body = page.getByLabel('Текст поста');
	await body.fill('Последняя строка');
	await page.reload();
	await expect(body).toHaveValue('Последняя строка');
	expect(writes).toBe(0);
	await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
	await expect(page.getByText(/Сервис временно недоступен/)).toBeVisible();
	expect(writes).toBe(1);
	remote = { ...remote, bodyMarkdown: 'Новая версия с сервера' };
	await page.reload();
	await expect(body).toHaveValue(remote.bodyMarkdown);
	await expect(body).toBeDisabled();
	await page.getByRole('button', { name: 'Восстановить черновик' }).click();
	await expect(body).toHaveValue('Последняя строка');
	await expect(body).toBeEnabled();
	remote = { ...remote, title: 'Новый заголовок с сервера' };
	await page.reload();
	await page.getByRole('button', { name: 'Оставить версию с сервера' }).click();
	await expect(body).toHaveValue(remote.bodyMarkdown);
	await page.reload();
	await expect(page.getByLabel('Заголовок')).toHaveValue(remote.title);
	await expect(body).toBeEnabled();
	expect(writes).toBe(1);
});

test('Post editor warns before leaving when a local copy cannot be written', async ({ page }) => {
	await mockAccount(page);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList([]) }));
	await page.goto('/studio/posts/new');
	await page.evaluate(() => {
		const setItem = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, value) {
			if (this === localStorage) throw new DOMException('Storage full', 'QuotaExceededError');
			setItem.call(this, key, value);
		};
	});
	const body = page.getByLabel('Текст поста');
	await body.fill('Незаконченный текст');
	await expect(page.getByText(/Автосохранение недоступно/)).toBeVisible();
	const confirm = page.waitForEvent('dialog');
	const back = page.getByRole('link', { name: 'Назад' }).click();
	const dialog = await confirm;
	expect(dialog.type()).toBe('confirm');
	await dialog.dismiss();
	await back;
	await expect(body).toHaveValue('Незаконченный текст');
	const unload = page.waitForEvent('dialog');
	await page.evaluate(() => {
		setTimeout(() => location.reload(), 0);
	});
	const warning = await unload;
	expect(warning.type()).toBe('beforeunload');
	await warning.dismiss();
	await expect(body).toHaveValue('Незаконченный текст');
	await body.fill('');
	await page.reload();
	await expect(body).toHaveValue('');
});

test('studio can abort an upload and retry a rate-limited file as an attachment', async ({
	page
}) => {
	await mockAccount(page);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList([]) }));
	let savedPost = post('8');
	await page.route('**/api/v1/me/posts/8', (route) => route.fulfill({ json: { post: savedPost } }));

	const media: PostFile = {
		id: '21',
		kind: 'attachment',
		filename: 'аудио #1.mp3',
		contentType: 'application/octet-stream',
		sizeBytes: 1024,
		url: '/api/v1/media/21/original',
		thumbnailUrl: null
	};
	const response = Promise.withResolvers<void>();
	let attempts = 0;
	await page.route('**/api/v1/me/posts/8/media?*', async (route) => {
		const request = route.request();
		expectStudioMutation(request);
		const params = new URL(request.url()).searchParams;
		if (params.get('filename') === 'отмена.mp3') {
			await response.promise;
			await route.abort().catch(() => {});
			return;
		}
		expect(params.get('kind')).toBe('attachment');
		expect(params.get('filename')).toBe(media.filename);
		if (++attempts === 1) {
			await route.fulfill({
				status: 429,
				headers: { 'Retry-After': '2' },
				json: { error: { code: 'rate_limit' } }
			});
			return;
		}
		savedPost = { ...savedPost, media: [media] };
		await route.fulfill({ status: 201, json: { media } });
	});

	await page.goto('/studio/posts/8/edit');
	const files = page.getByRole('region', { name: 'Файлы' });
	const picker = files.getByLabel('Выбрать файлы');
	const uploadStarted = page.waitForRequest((request) => request.url().includes('/8/media?'));
	try {
		await picker.setInputFiles({
			name: 'отмена.mp3',
			mimeType: 'audio/mpeg',
			buffer: Buffer.alloc(media.sizeBytes)
		});
		await uploadStarted;
		await expect(files.getByRole('progressbar', { name: 'Загрузка отмена.mp3' })).toBeVisible();
		await files.getByRole('button', { name: 'Отмена загрузки отмена.mp3' }).click();
		await expect(files.getByText('Отменено', { exact: true })).toBeVisible();
		await expect(files.getByRole('progressbar', { name: 'Загрузка отмена.mp3' })).toBeHidden();
	} finally {
		response.resolve();
	}

	await files.getByRole('checkbox', { name: 'Загружать аудио и видео как вложения' }).check();
	await picker.setInputFiles({
		name: media.filename,
		mimeType: 'audio/mpeg',
		buffer: Buffer.alloc(media.sizeBytes)
	});
	await expect(files.getByText('Слишком много запросов', { exact: true })).toBeVisible();
	const retry = files.getByRole('button', { name: `Повторить загрузку ${media.filename}` });
	await expect(retry).toBeDisabled();
	await expect(retry).toBeEnabled();
	await retry.click();
	await expect(files.getByRole('list', { name: 'Прикреплённые файлы' })).toContainText(
		media.filename
	);
	expect(attempts).toBe(2);
});

test('Studio shows tier revenue and restores an archived tier after its price becomes available', async ({
	page
}) => {
	await mockAccount(page);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	let tiers: OwnTier[] = [
		{ ...ownTier, name: 'Эскизы', activeSubscribers: 1, monthlyRevenueKopecks: 2500 },
		{
			...ownTier,
			id: '2',
			name: 'Чертежи',
			priceKopecks: 40000,
			used: true,
			activeSubscribers: 2,
			monthlyRevenueKopecks: 5000
		},
		{
			...ownTier,
			id: '3',
			name: 'Архивная',
			archived: true,
			used: true,
			activeSubscribers: 1,
			monthlyRevenueKopecks: 2500
		}
	];
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList(tiers) }));
	await page.route('**/api/v1/me/tiers/1', async (route) => {
		const request = route.request();
		expectStudioMutation(request);
		expect(request.method()).toBe('PUT');
		const { priceKopecks } = request.postDataJSON();
		if (
			tiers.some((tier) => tier.id !== '1' && !tier.archived && tier.priceKopecks === priceKopecks)
		) {
			await route.fulfill({ status: 409, json: { error: { code: 'tier_price_exists' } } });
			return;
		}
		const updated = { ...tiers[0], priceKopecks };
		tiers = [updated, ...tiers.slice(1)];
		await route.fulfill({ json: { tier: updated } });
	});
	await page.route('**/api/v1/me/tiers/3/unarchive', async (route) => {
		expectStudioMutation(route.request());
		expect(route.request().method()).toBe('POST');
		if (tiers[0].priceKopecks === tiers[2].priceKopecks) {
			await route.fulfill({ status: 409, json: { error: { code: 'tier_price_exists' } } });
			return;
		}
		const restored = { ...tiers[2], archived: false };
		tiers = [...tiers.slice(0, 2), restored];
		await route.fulfill({ json: { tier: restored } });
	});

	await page.goto('/studio/tiers');
	const active = page.getByRole('list', { name: 'Активные уровни' });
	const archive = page.getByRole('list', { name: 'Архивные уровни' });
	const sketches = active.getByRole('listitem').filter({ hasText: 'Эскизы' });
	const conflict = 'Уже есть активный уровень с такой ценой.';
	await expect(active.getByRole('heading')).toHaveText(['Чертежи', 'Эскизы']);
	await expect(active.getByRole('listitem').first().locator('dd')).toHaveText([
		'2',
		/^50\s*₽$/,
		/^50\s*%$/
	]);
	await expect(archive).toBeHidden();
	await page.getByText('Архив', { exact: true }).click();
	await expect(archive.locator('dd')).toHaveText(['1', /^25\s*₽$/, /^25\s*%$/]);
	await archive.getByRole('button', { name: 'Восстановить' }).click();
	await expect(archive.getByRole('alert')).toHaveText(conflict);

	await sketches.getByRole('button', { name: 'Изменить' }).click();
	const dialog = page.getByRole('dialog');
	const price = dialog.getByLabel('Стоимость в месяц, ₽');
	await price.fill('400');
	await dialog.getByRole('button', { name: 'Сохранить' }).click();
	await expect(dialog.getByRole('alert')).toHaveText(conflict);
	await expect(price).toHaveValue('400');
	await price.fill('500');
	await dialog.getByRole('button', { name: 'Сохранить' }).click();
	await expect(dialog).toBeHidden();
	await expect(active.getByRole('heading')).toHaveText(['Эскизы', 'Чертежи']);
	await archive.getByRole('button', { name: 'Восстановить' }).click();
	await expect(archive).toHaveCount(0);
	await expect(active.getByRole('heading')).toHaveText(['Эскизы', 'Чертежи', 'Архивная']);
	await expect(page.getByRole('heading', { name: 'Уровни подписки' })).toBeFocused();
	await expect(page.getByText('Уровень восстановлен.')).toBeVisible();
});

test('Studio explains tier prices and reloads a deletion that becomes an archive', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await mockAccount(page);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	let tiers = [
		{ ...ownTier, name: 'Эскизы', priceKopecks: 99 },
		{ ...ownTier, id: '2', name: 'Мастерская', priceKopecks: 100, used: true },
		{ ...ownTier, id: '3', name: 'Чертежи' }
	];
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList(tiers) }));
	await page.route('**/api/v1/me/tiers/1', async (route) => {
		expectStudioMutation(route.request());
		expect(route.request().method()).toBe('DELETE');
		tiers = tiers.map((current) =>
			current.id === '1' ? { ...current, used: true, archived: true } : current
		);
		await route.fulfill({
			json: { message: 'Уровень убран с публичной страницы.', archived: true }
		});
	});
	await page.route('**/api/v1/me/tiers/2/archive', async (route) => {
		expectStudioMutation(route.request());
		expect(route.request().method()).toBe('POST');
		tiers = tiers.map((current) => (current.id === '2' ? { ...current, archived: true } : current));
		await route.fulfill({
			json: { message: 'Уровень убран с публичной страницы.', archived: true }
		});
	});

	await page.goto('/studio/tiers');
	const active = page.getByRole('list', { name: 'Активные уровни' });
	const sketches = active.getByRole('listitem').filter({ hasText: 'Эскизы' });
	const workshop = active.getByRole('listitem').filter({ hasText: 'Мастерская' });
	const modal = page.getByRole('dialog');
	const paymentWarning = 'Этот уровень нельзя оформить как подписку, минимальный платёж 1 ₽';
	await expect(sketches).toContainText(paymentWarning);
	await expect(workshop).not.toContainText(paymentWarning);
	await expect(active.getByRole('heading')).toHaveText(['Чертежи', 'Мастерская', 'Эскизы']);
	await workshop.getByRole('button', { name: 'Изменить' }).click();
	await expect(modal.getByLabel('Стоимость в месяц, ₽')).toHaveValue('1');
	await expect(modal).toContainText('Действующие подписки продлеваются по прежней цене.');
	await modal.getByRole('button', { name: 'Отмена' }).click();
	await expect(workshop.getByRole('button', { name: 'Изменить' })).toBeFocused();

	await sketches.getByRole('button', { name: 'Удалить' }).click();
	await expect(modal).toContainText('«Эскизы»');
	await modal.getByRole('button', { name: 'Удалить безвозвратно' }).click();
	await expect(sketches).toHaveCount(0);
	await expect(
		page.locator('.toast-viewport').getByText('Уровень перемещён в архив.')
	).toBeVisible();
	await workshop.getByRole('button', { name: 'Архивировать' }).click();
	await expect(modal).toContainText(
		'Доступ у действующих подписчиков сохранится до конца оплаченного периода.'
	);
	await modal.getByRole('button', { name: 'Отмена' }).click();
	await expect(workshop).toBeVisible();
	await workshop.getByRole('button', { name: 'Архивировать' }).click();
	await modal.getByRole('button', { name: 'Архивировать' }).click();
	await expect(workshop).toHaveCount(0);
	await page.getByText('Архив', { exact: true }).first().click();
	await expect(page.getByRole('list', { name: 'Архивные уровни' }).getByRole('heading')).toHaveText(
		['Мастерская', 'Эскизы']
	);
});

test('Studio detects older publications in one request and retries analytics on mobile', async ({
	page
}) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await mockAccount(page);
	const postRequests: { offset: string | null; ownerId: string | undefined }[] = [];
	page.on('request', (request) => {
		const url = new URL(request.url());
		if (request.method() === 'GET' && url.pathname === '/api/v1/me/posts') {
			postRequests.push({
				offset: url.searchParams.get('offset'),
				ownerId: request.headers()['x-expected-user-id']
			});
		}
	});
	let failAnalytics = true;
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList([ownTier]) }));
	await page.route('**/api/v1/me/posts', (route) =>
		route.fulfill({
			json: {
				posts: Array.from({ length: 24 }, (_, index) => post(String(25 - index))),
				hasMore: true,
				hasPublishedPost: true
			}
		})
	);
	await page.route(/\/api\/v1\/me\/analytics(?:\?|$)/, (route) =>
		failAnalytics ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: analytics })
	);

	await page.goto('/studio');
	const posts = page.getByRole('region', { name: 'Последние посты' });
	const latest = posts.getByRole('link', { name: /Работа/ });
	await expect(latest).toHaveCount(3);
	await expect(latest).toHaveText([
		/Работа 25.*Черновик/,
		/Работа 24.*Черновик/,
		/Работа 23.*Черновик/
	]);
	await expect(page.getByRole('region', { name: 'Настройте студию' })).toHaveCount(0);
	const metrics = page.getByRole('region', { name: 'Аналитика' });
	await expect(metrics.getByText('Не удалось загрузить аналитику.')).toBeVisible();
	await expect(metrics.locator('dd')).toHaveCount(0);
	expect(postRequests).toEqual([{ offset: null, ownerId: user.id }]);

	failAnalytics = false;
	await metrics.getByRole('button', { name: 'Повторить' }).click();
	await expect(metrics.getByText('Тестовый режим')).toBeVisible();
	await expect(metrics.locator('dd')).toHaveText([/^0\s*₽$/, '14']);

	await page.getByText('Меню студии', { exact: true }).click();
	const nav = page.getByRole('navigation', { name: 'Студия', exact: true });
	await expect(nav.getByRole('link', { name: 'Обзор' })).toHaveAttribute('aria-current', 'page');
	await nav.getByRole('link', { name: 'Аналитика' }).click();
	await expect(page).toHaveURL('/studio/analytics');
	await expect(page.getByRole('heading', { name: 'Аналитика', level: 1 })).toBeVisible();
	await expect(page.getByRole('main').getByText('Тестовый режим')).toBeVisible();
	await expect(nav).toBeHidden();
});

test('Studio links to the newest draft when the author has no publications', async ({ page }) => {
	await mockAccount(page);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList([ownTier]) }));
	await page.route('**/api/v1/me/posts', (route) =>
		route.fulfill({
			json: { posts: [post('2'), post('1')], hasMore: false, hasPublishedPost: false }
		})
	);
	await page.route('**/api/v1/me/analytics', (route) => route.fulfill({ json: analytics }));

	await page.goto('/studio');
	const setup = page.getByRole('region', { name: 'Настройте студию' });
	await expect(setup).toContainText('2 из 3');
	await expect(setup.getByRole('link', { name: 'Открыть черновик' })).toHaveAttribute(
		'href',
		'/studio/posts/2/edit'
	);
});

test('Profile preview uses public content and keeps the draft after following section links', async ({
	page
}) => {
	await page.setViewportSize({ width: 375, height: 800 });
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await mockAccount(page);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	const publicRequests: string[] = [];
	const privateRequests: string[] = [];
	await page.route('**/api/v1/authors/**', (route) => {
		const path = new URL(route.request().url()).pathname;
		publicRequests.push(path);
		if (path.endsWith('/posts')) {
			return route.fulfill({
				json: {
					posts: [
						{
							id: '7',
							authorNickname: profile.nickname,
							title: 'Закрытая публикация',
							teaser: 'Публичный анонс',
							minimumTierId: tier.id,
							minimumTierName: tier.name,
							publishedAt
						}
					],
					hasMore: false
				}
			});
		}
		return route.fulfill({ json: { profile, tiers: [tier] } });
	});
	await page.route(/\/api\/v1\/(?:me\/(?:subscriptions|tiers|posts)|posts|billing)\b/, (route) => {
		privateRequests.push(new URL(route.request().url()).pathname);
		return route.fulfill({ status: 500, json: {} });
	});
	await page.goto('/studio/profile');
	await page.getByLabel('Ник', { exact: true }).fill('Draft_Nickname');
	await page.getByLabel('Отображаемое имя').fill('Текущее имя');
	await page.getByLabel('Описание').fill('Текущее описание');
	await page.getByRole('link', { name: 'Как это видят читатели' }).click();

	const main = page.getByRole('main');
	await expect(page.getByRole('main')).toHaveCount(1);
	await expect(main.getByRole('heading', { name: 'Предпросмотр профиля' })).toBeFocused();
	await expect(main.getByRole('heading', { name: 'Текущее имя' })).toBeVisible();
	await expect(main.getByText('@draft_nickname')).toBeVisible();
	await expect(main.getByText('Текущее описание')).toBeVisible();
	await expect(main.getByRole('link', { name: 'Редактировать профиль' })).toHaveCount(0);

	const checkout = main.getByRole('button', { name: /Подписаться на уровень/ });
	const cta = main.getByRole('link', { name: 'Подписаться', exact: true });
	const postLink = main.getByRole('link', { name: 'Закрытая публикация' });
	await expect(postLink).toHaveAccessibleDescription(/Уровень доступа: Мастерская/);
	for (const action of [cta, checkout, postLink]) {
		await expect(action).toBeDisabled();
		await action.click({ force: true });
		await action.press('Enter');
	}
	await checkout.press('Space');
	await expect(page).toHaveURL(/\/studio\/profile\?preview$/);
	await expect(page.getByRole('dialog')).toHaveCount(0);

	const nav = main.getByRole('navigation', { name: 'Разделы страницы автора' });
	await nav.getByRole('link', { name: 'Публикации' }).press('Enter');
	await expect(main.getByRole('heading', { name: 'Публикации' })).toBeFocused();
	await expect(page).toHaveURL(/\?preview#author-posts-heading$/);
	await nav.getByRole('link', { name: 'О себе' }).click();
	await expect(main.getByRole('heading', { name: 'О себе' })).toBeFocused();
	await main.getByRole('link', { name: 'Вернуться к редактированию' }).click();
	await expect(page).toHaveURL(/\/studio\/profile$/);
	await expect(page.getByLabel('Ник', { exact: true })).toHaveValue('Draft_Nickname');
	await expect(page.getByLabel('Отображаемое имя')).toHaveValue('Текущее имя');
	await expect(page.getByLabel('Описание')).toHaveValue('Текущее описание');
	expect(publicRequests.sort()).toEqual(['/api/v1/authors/artist', '/api/v1/authors/artist/posts']);
	expect(privateRequests).toEqual([]);
});

test('Profile previews draft text and applies each image crop independently', async ({ page }) => {
	await mockAccount(page);
	let savedProfile = { ...profile };
	let rejectCover = true;
	let rejectRemoval = true;
	let uploadCount = 0;
	await page.route('**/api/v1/authors/artist', (route) =>
		route.fulfill({ json: { profile: savedProfile, tiers: [] } })
	);
	await page.route('**/api/v1/authors/artist/posts?*', (route) =>
		route.fulfill({ json: { posts: [], hasMore: false } })
	);
	await page.route('**/api/v1/me/profile', async (route) => {
		if (route.request().method() === 'PUT') {
			expectStudioMutation(route.request());
			await route.fulfill({ status: 409, json: { error: { code: 'nickname_exists' } } });
		} else {
			await route.fulfill({ json: { ownerId: user.id, profile: savedProfile } });
		}
	});
	await page.route('**/api/v1/me/profile/images/*', async (route) => {
		const request = route.request();
		expectStudioMutation(request);
		const kind = new URL(request.url()).pathname.endsWith('/cover') ? 'cover' : 'avatar';
		if (request.method() === 'DELETE') {
			if (rejectRemoval) {
				rejectRemoval = false;
				await route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } });
				return;
			}
			savedProfile = { ...savedProfile, [kind]: null };
		} else {
			expect(request.method()).toBe('PUT');
			expect(request.headers()['content-type']).toBe('image/png');
			const bytes = request.postDataBuffer()!;
			const width = bytes.readUInt32BE(16);
			const height = bytes.readUInt32BE(20);
			expect(width).toBe(height * (kind === 'cover' ? 4 : 1));
			uploadCount += 1;
			if (kind === 'cover' && rejectCover) {
				rejectCover = false;
				await route.fulfill({ status: 503, json: { error: { code: 'storage_unavailable' } } });
				return;
			}
			savedProfile = {
				...savedProfile,
				[kind]: {
					url: '/artwork/garden.webp',
					contentType: 'image/png',
					width,
					height,
					sizeBytes: bytes.length
				}
			};
		}
		await route.fulfill({ json: { ownerId: user.id, profile: savedProfile } });
	});

	await page.goto('/studio/profile');
	await page.getByLabel('Ник', { exact: true }).fill('New_Artist');
	await page.getByLabel('Отображаемое имя').fill('Новая мастерская');
	await page.getByLabel('Описание').fill('Описание с текущими правками.');
	await page.getByRole('link', { name: 'Как это видят читатели' }).click();
	await expect(page.getByRole('heading', { name: 'Новая мастерская' })).toBeVisible();
	await expect(page.getByText('@new_artist', { exact: true })).toBeVisible();
	await expect(page.getByText('Описание с текущими правками.')).toBeVisible();
	await page.goBack();
	await expect(page.getByLabel('Описание')).toHaveValue('Описание с текущими правками.');

	await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
	await expect(page.getByRole('alert')).toHaveText('Этот ник уже занят. Попробуйте другой.');
	await expect(page.getByLabel('Ник', { exact: true })).toBeFocused();
	await expect(page.getByLabel('Отображаемое имя')).toHaveValue('Новая мастерская');

	const png = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 400;
		canvas.height = 240;
		const drawing = canvas.getContext('2d')!;
		const gradient = drawing.createLinearGradient(0, 0, 400, 240);
		gradient.addColorStop(0, '#315de8');
		gradient.addColorStop(1, '#118961');
		drawing.fillStyle = gradient;
		drawing.fillRect(0, 0, 400, 240);
		return canvas.toDataURL().split(',')[1];
	});
	const file = { name: 'picture.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
	const cover = page.getByRole('region', { name: 'Обложка' });
	const avatar = page.getByRole('region', { name: 'Аватар' });
	const crop = page.getByRole('dialog');
	const apply = crop.getByRole('button', { name: 'Применить и загрузить' });

	await cover.locator('input[type=file]').setInputFiles(file);
	await expect(crop.getByRole('application', { name: 'Положение изображения' })).toBeFocused();
	const slider = crop.getByRole('slider', { name: 'Масштаб' });
	await slider.press('ArrowRight');
	await expect(slider).toHaveAttribute('aria-valuetext', '101%');
	await crop.getByRole('button', { name: 'Увеличить масштаб' }).click();
	await expect(slider).toHaveAttribute('aria-valuetext', '111%');
	await crop.getByRole('button', { name: 'Уменьшить масштаб' }).click();
	await expect(slider).toHaveAttribute('aria-valuetext', '101%');
	const frame = crop.getByRole('application');
	const canvas = frame.locator('canvas');
	const box = (await frame.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.wheel(0, -120);
	await expect(slider).toHaveAttribute('aria-valuetext', '136%');
	const beforeDrag = await canvas.evaluate((element) => element.style.top);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 20, { steps: 4 });
	await page.mouse.up();
	await expect.poll(() => canvas.evaluate((element) => element.style.top)).not.toBe(beforeDrag);
	await apply.click();
	await expect(crop.getByText('Хранилище изображений недоступно.')).toBeVisible({
		timeout: 10_000
	});
	await expect(cover.getByRole('img', { name: 'Обложка профиля' })).toHaveCount(0);
	await apply.click();
	await expect(page.getByText('Обложка обновлена.', { exact: true })).toBeVisible();
	await expect(crop).toHaveCount(0);

	await avatar.locator('input[type=file]').setInputFiles(file);
	await crop.getByRole('button', { name: 'Отмена' }).click();
	await expect(crop).toHaveCount(0);
	expect(uploadCount).toBe(2);
	await page.setViewportSize({ width: 390, height: 844 });
	await avatar.locator('input[type=file]').setInputFiles(file);
	await expect(frame).toBeVisible();
	const touch = await page.context().newCDPSession(page);
	await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
	const mobileBox = (await frame.boundingBox())!;
	const touchPoint = (id: number, fraction: number) => ({
		id,
		x: Math.round(mobileBox.x + mobileBox.width * fraction),
		y: Math.round(mobileBox.y + mobileBox.height / 2)
	});
	await touch.send('Input.dispatchTouchEvent', {
		type: 'touchStart',
		touchPoints: [touchPoint(0, 0.5)]
	});
	const beforeTouch = await canvas.evaluate((element) => element.style.left);
	await touch.send('Input.dispatchTouchEvent', {
		type: 'touchMove',
		touchPoints: [touchPoint(0, 0.65)]
	});
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect.poll(() => canvas.evaluate((element) => element.style.left)).not.toBe(beforeTouch);
	await touch.send('Input.dispatchTouchEvent', {
		type: 'touchStart',
		touchPoints: [touchPoint(0, 0.35), touchPoint(1, 0.65)]
	});
	await touch.send('Input.dispatchTouchEvent', {
		type: 'touchMove',
		touchPoints: [touchPoint(0, 0.2), touchPoint(1, 0.8)]
	});
	await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await expect
		.poll(async () => parseFloat((await slider.getAttribute('aria-valuetext'))!))
		.toBeGreaterThan(170);
	await touch.detach();
	await apply.click();
	await expect(page.getByText('Аватар обновлён.', { exact: true })).toBeVisible();
	await expect(
		page.getByRole('button', { name: 'Аккаунт @artist' }).locator('img')
	).toHaveAttribute('src', '/artwork/garden.webp');

	await page.getByRole('link', { name: 'Как это видят читатели' }).click();
	await expect(page.getByRole('img', { name: 'Обложка страницы автора' })).toBeVisible();
	await page.getByRole('link', { name: 'Вернуться к редактированию' }).click();
	await expect(page.getByLabel('Отображаемое имя')).toHaveValue('Новая мастерская');
	const remove = cover.getByRole('button', { name: 'Удалить обложку' });
	await remove.press('Enter');
	await expect(page.getByText('Сервис временно недоступен.', { exact: false })).toBeVisible();
	await expect(remove).toBeFocused();
	await remove.press('Enter');
	await expect(page.getByText('Обложка удалена.', { exact: true })).toBeVisible();
	await expect(cover.getByRole('button', { name: 'Загрузить обложку' })).toBeFocused();
	await expect(avatar.getByRole('img', { name: 'Аватар профиля' })).toBeVisible();
	await avatar.getByRole('button', { name: 'Удалить аватар' }).click();
	await expect(page.getByText('Аватар удалён.', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Аккаунт @artist' }).locator('img')).toHaveCount(0);
});

const secondUser: User = { ...user, id: '2', email: 'potter@example.com', nickname: 'potter' };
const firstProfile: Profile = {
	...profile,
	description: 'Заметки первой мастерской',
	avatar: {
		url: '/artwork/garden.webp',
		contentType: 'image/png',
		sizeBytes: 100,
		width: 80,
		height: 80
	}
};
const secondProfile: Profile = {
	...profile,
	id: secondUser.id,
	nickname: secondUser.nickname,
	displayName: 'Гончарная студия',
	description: 'Заметки второй мастерской'
};

async function mockSharedAccounts(context: BrowserContext) {
	let current: User | null = user;
	await context.route('**/api/v1/me', (route) => route.fulfill({ json: { user: current } }));
	await context.route('**/api/v1/auth/csrf', (route) =>
		route.fulfill({
			json: { token: csrf },
			headers: { 'Set-Cookie': `csrf=${csrf}; HttpOnly; Path=/; SameSite=Lax` }
		})
	);
	await context.route('**/api/v1/auth/login', (route) => {
		current = secondUser;
		return route.fulfill({ json: { user: current } });
	});
	await context.route('**/api/v1/auth/logout', (route) => {
		current = null;
		return route.fulfill({ json: { message: 'ok' } });
	});
	return () => current;
}

async function logout(page: Page) {
	await page.getByRole('button', { name: /^Аккаунт/ }).click();
	await page.getByRole('button', { name: 'Выйти', exact: true }).click();
	await expect(page).toHaveURL('/');
}

async function signInAsSecondUser(page: Page) {
	await logout(page);
	await page.getByRole('banner').getByRole('link', { name: 'Войти' }).click();
	await expect(page).toHaveURL('/login');
	await page.getByLabel('Email', { exact: true }).fill(secondUser.email);
	await page.getByLabel('Пароль', { exact: true }).fill('test-password');
	await page.getByRole('main').getByRole('button', { name: 'Войти', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Аккаунт @potter' })).toBeVisible();
}

for (const scenario of ['second creator', 'second account without a profile', 'guest'] as const) {
	test(`Studio replaces the previous editor after session refresh as ${scenario}`, async ({
		page,
		context
	}) => {
		const currentAccount = await mockSharedAccounts(context);
		const enteredReload = Promise.withResolvers<void>();
		const reload = Promise.withResolvers<void>();
		await context.route('**/api/v1/me/profile', async (route) => {
			const current = currentAccount();
			if (current?.id === user.id) {
				await route.fulfill({ json: { ownerId: user.id, profile: firstProfile } });
				return;
			}
			enteredReload.resolve();
			await reload.promise;
			if (current) {
				await route.fulfill({
					json: {
						ownerId: current.id,
						profile: scenario === 'second creator' ? secondProfile : null
					}
				});
			} else {
				await route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } });
			}
		});

		const otherTab = await context.newPage();
		await otherTab.goto('/login');
		await page.goto('/studio/profile');
		const main = page.getByRole('main');
		const name = main.getByLabel('Отображаемое имя');
		const description = main.getByLabel('Описание');
		const deleteAvatar = main.getByRole('button', { name: 'Удалить аватар' });
		await expect(name).toHaveValue(firstProfile.displayName);
		await expect(description).toHaveValue(firstProfile.description);
		await expect(deleteAvatar).toBeVisible();
		await description.fill('Несохранённый черновик первого автора');

		const enteredRefresh = Promise.withResolvers<void>();
		const refresh = Promise.withResolvers<void>();
		await page.route(
			'**/api/v1/me',
			async (route) => {
				enteredRefresh.resolve();
				await refresh.promise;
				await route.fulfill({ json: { user: currentAccount() } });
			},
			{ times: 1 }
		);
		const sameAccountRefresh = page.waitForResponse('**/api/v1/me');
		try {
			await page.evaluate(() => window.dispatchEvent(new Event('focus')));
			await enteredRefresh.promise;
			await expect(description).toHaveValue('Несохранённый черновик первого автора');
		} finally {
			refresh.resolve();
		}
		await sameAccountRefresh;
		await expect(description).toHaveValue('Несохранённый черновик первого автора');

		if (scenario === 'guest') {
			await logout(otherTab);
			await expect(otherTab.getByRole('banner').getByText('@artist', { exact: true })).toHaveCount(
				0
			);
		} else {
			await signInAsSecondUser(otherTab);
		}

		try {
			if (scenario === 'second account without a profile') {
				await page.evaluate(() =>
					window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
				);
			} else {
				await page.evaluate(() => window.dispatchEvent(new Event('focus')));
			}
			await enteredReload.promise;
			await expect(name).toHaveCount(0);
			await expect(description).toHaveCount(0);
			await expect(deleteAvatar).toHaveCount(0);
			await expect(main.getByRole('img', { name: 'Аватар профиля' })).toHaveCount(0);
			if (scenario === 'guest') {
				await expect(main.getByRole('link', { name: 'Войти', exact: true })).toBeVisible();
			} else {
				await expect(main.getByRole('status')).toHaveText('Загружаем…');
			}
		} finally {
			reload.resolve();
		}

		if (scenario === 'guest') {
			await expect(main.getByRole('link', { name: 'Войти', exact: true })).toBeVisible();
		} else if (scenario === 'second account without a profile') {
			await expect(main.getByRole('heading', { name: 'Создать профиль' })).toBeVisible();
			await expect(name).toHaveValue('');
			await expect(description).toHaveValue('');
			await expect(main.getByLabel('Ник', { exact: true })).toHaveValue(secondUser.nickname);
		} else {
			await expect(name).toHaveValue(secondProfile.displayName);
			await expect(description).toHaveValue(secondProfile.description);
		}
		if (scenario !== 'guest') await expect(deleteAvatar).toBeDisabled();
	});
}

test('An image mutation delayed by CSRF retains its original account and is never replayed', async ({
	page,
	context
}) => {
	const currentAccount = await mockSharedAccounts(context);
	const enteredCSRF = Promise.withResolvers<void>();
	const releaseCSRF = Promise.withResolvers<void>();
	await context.route('**/api/v1/me/profile', (route) => {
		const current = currentAccount()!;
		return route.fulfill({
			json: { ownerId: current.id, profile: current.id === user.id ? firstProfile : secondProfile }
		});
	});
	const mutationOwners: string[] = [];
	await context.route('**/api/v1/me/profile/images/avatar', (route) => {
		const request = route.request();
		expectStudioMutation(request);
		expect(request.method()).toBe('DELETE');
		mutationOwners.push(request.headers()['x-expected-user-id']);
		expect(currentAccount()?.id).toBe(secondUser.id);
		return route.fulfill({ status: 412, json: { error: { code: 'account_changed' } } });
	});

	const otherTab = await context.newPage();
	await otherTab.goto('/login');
	await page.goto('/studio/profile');
	const remove = page.getByRole('button', { name: 'Удалить аватар' });
	await expect(remove).toBeEnabled();
	await page.route('**/api/v1/auth/csrf', async (route) => {
		enteredCSRF.resolve();
		await releaseCSRF.promise;
		await route.fallback();
	});
	await remove.click();
	await enteredCSRF.promise;
	try {
		await signInAsSecondUser(otherTab);
	} finally {
		releaseCSRF.resolve();
	}
	await expect(page.getByLabel('Отображаемое имя')).toHaveValue(secondProfile.displayName);
	await expect(page.getByRole('button', { name: 'Удалить аватар' })).toBeDisabled();
	expect(mutationOwners).toEqual([user.id]);
});

test('A private read can restart session verification during an account reload', async ({
	page,
	context
}) => {
	const currentAccount = await mockSharedAccounts(context);
	const enteredTiers = Promise.withResolvers<void>();
	const releaseTiers = Promise.withResolvers<void>();
	await context.route('**/api/v1/me/profile', (route) => {
		const current = currentAccount();
		return current
			? route.fulfill({
					json: {
						ownerId: current.id,
						profile: current.id === user.id ? firstProfile : secondProfile
					}
				})
			: route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } });
	});
	await context.route('**/api/v1/me/tiers', async (route) => {
		const ownerId = route.request().headers()['x-expected-user-id'];
		if (ownerId === secondUser.id) {
			enteredTiers.resolve();
			await releaseTiers.promise;
		}
		const current = currentAccount();
		if (!current) {
			await route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } });
		} else {
			expect(ownerId).toBe(current.id);
			await route.fulfill({ json: tierList([ownTier]) });
		}
	});

	const otherTab = await context.newPage();
	await otherTab.goto('/login');
	await page.goto('/studio/tiers');
	const main = page.getByRole('main');
	await expect(main.getByRole('heading', { name: tier.name })).toBeVisible();

	try {
		await signInAsSecondUser(otherTab);
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await enteredTiers.promise;
		await expect(main.getByRole('status')).toHaveText('Загружаем…');
		await logout(otherTab);
		await expect(otherTab.getByRole('banner').getByText('@potter', { exact: true })).toHaveCount(0);
	} finally {
		releaseTiers.resolve();
	}
	await expect(page).toHaveURL(
		(url) => url.pathname === '/login' && url.searchParams.get('next') === '/studio/tiers'
	);
	await expect(main.getByRole('heading', { name: tier.name })).toHaveCount(0);
});

test('Studio keeps write controls hidden until the bootstrap response identifies its owner', async ({
	page
}) => {
	await mockAccount(page);
	let hasOwner = false;
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: hasOwner ? { ownerId: user.id, profile } : { profile } })
	);

	await page.goto('/studio/profile');
	const main = page.getByRole('main');
	const retry = main.getByRole('button', { name: 'Повторить' });
	await expect(retry).toBeVisible();
	await expect(main.getByRole('button', { name: 'Сохранить', exact: true })).toHaveCount(0);
	hasOwner = true;
	await retry.click();
	await expect(main.getByLabel('Отображаемое имя')).toHaveValue(profile.displayName);
});

test('Studio reuses the initial overview read after verifying its matching account', async ({
	page
}) => {
	const releaseSession = Promise.withResolvers<void>();
	const sessionStarted = Promise.withResolvers<void>();
	let firstPageRequests = 0;
	await page.route('**/api/v1/me', async (route) => {
		sessionStarted.resolve();
		await releaseSession.promise;
		await route.fulfill({ json: { user } });
	});
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList([ownTier]) }));
	await page.route('**/api/v1/me/analytics', (route) => route.fulfill({ json: analytics }));
	await page.route('**/api/v1/me/posts', (route) => {
		firstPageRequests++;
		expect(route.request().headers()['x-expected-user-id']).toBe(user.id);
		return route.fulfill({
			json: { posts: [post('1', publishedAt)], hasMore: false, hasPublishedPost: true }
		});
	});

	const firstPage = page.waitForResponse('**/api/v1/me/posts');
	try {
		await page.goto('/studio');
		await Promise.all([sessionStarted.promise, firstPage]);
		await expect(page.getByRole('main').getByRole('status')).toHaveText('Загружаем…');
		expect(firstPageRequests).toBe(1);
	} finally {
		releaseSession.resolve();
	}

	await expect(page.getByRole('link', { name: /Работа 1/ })).toBeVisible();
	expect(firstPageRequests).toBe(1);
});

for (const initialUser of [secondUser, null] as const) {
	test(`Studio discards initial profile data after verifying ${initialUser?.nickname ?? 'a guest'}`, async ({
		page
	}) => {
		const reloadStarted = Promise.withResolvers<void>();
		const releaseReload = Promise.withResolvers<void>();
		let reads = 0;
		await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user: initialUser } }));
		await page.route('**/api/v1/me/profile', async (route) => {
			if (++reads === 1) {
				return route.fulfill({ json: { ownerId: user.id, profile: firstProfile } });
			}
			reloadStarted.resolve();
			await releaseReload.promise;
			if (initialUser) {
				return route.fulfill({ json: { ownerId: initialUser.id, profile: secondProfile } });
			}
			return route.fulfill({ status: 401, json: { error: { code: 'unauthorized' } } });
		});

		await page.goto('/studio/profile');
		const main = page.getByRole('main');
		const editor = main.getByLabel('Отображаемое имя');
		try {
			await reloadStarted.promise;
			await expect(editor).toHaveCount(0);
			if (initialUser) {
				await expect(main.getByRole('status')).toHaveText('Загружаем…');
			} else {
				await expect(main.getByRole('link', { name: 'Войти', exact: true })).toBeVisible();
			}
		} finally {
			releaseReload.resolve();
		}
		if (initialUser) await expect(editor).toHaveValue(secondProfile.displayName);
		else await expect(editor).toHaveCount(0);
	});
}

test('Studio keeps the initial editor hidden when session verification fails', async ({ page }) => {
	let verifySession = false;
	await page.route('**/api/v1/me', (route) =>
		verifySession ? route.fulfill({ json: { user } }) : route.fulfill({ status: 503, json: {} })
	);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile: firstProfile } })
	);

	await page.goto('/studio/profile');
	const main = page.getByRole('main');
	const editor = main.getByLabel('Отображаемое имя');
	await expect(main.getByRole('status')).toHaveText('Не удалось загрузить студию.');
	await expect(editor).toHaveCount(0);
	verifySession = true;
	await main.getByRole('button', { name: 'Повторить' }).click();
	await expect(editor).toHaveValue(firstProfile.displayName);
});

for (const refreshFails of [false, true]) {
	test(`Studio keeps the current post tab and returns from an emptied page after publishing${refreshFails ? ' and retrying the list' : ''}`, async ({
		page
	}) => {
		await mockAccount(page);
		await page.route('**/api/v1/me/profile', (route) =>
			route.fulfill({ json: { ownerId: user.id, profile } })
		);
		const updatedAt = '2026-11-19T12:00:00Z';
		const posts: OwnPostSummary[] = Array.from({ length: 25 }, (_, index) => ({
			...post(String(25 - index)),
			updatedAt,
			minimumTierName: null
		}));
		const lastDraft = posts[24];
		lastDraft.minimumTierId = tier.id;
		lastDraft.minimumTierName = tier.name;
		let failNextRefresh = refreshFails;
		await page.route(/\/api\/v1\/me\/posts\?/, (route) => {
			const params = new URL(route.request().url()).searchParams;
			const status = params.get('status');
			expect(['draft', 'published']).toContain(status);
			const offset = Number(params.get('offset') ?? 0);
			if (failNextRefresh && status === 'draft' && offset === 24 && lastDraft.publishedAt) {
				failNextRefresh = false;
				return route.fulfill({ status: 503, json: {} });
			}
			const filtered = posts.filter((entry) => !!entry.publishedAt === (status === 'published'));
			return route.fulfill({
				json: {
					posts: filtered.slice(offset, offset + 24),
					hasMore: filtered.length > offset + 24,
					hasPublishedPost: lastDraft.publishedAt !== null
				}
			});
		});
		await page.route('**/api/v1/me/posts/1/publish', (route) => {
			expectStudioMutation(route.request());
			lastDraft.publishedAt = publishedAt;
			return route.fulfill({ json: { post: lastDraft } });
		});
		await page.route('**/api/v1/me/posts/1/unpublish', (route) => {
			expectStudioMutation(route.request());
			lastDraft.publishedAt = null;
			return route.fulfill({ json: { post: lastDraft } });
		});

		await page.goto('/studio/posts');
		const main = page.getByRole('main');
		await expect(main.getByRole('link', { name: 'Черновики' })).toHaveAttribute(
			'aria-current',
			'page'
		);
		await expect(main.getByText('Работа 25', { exact: true })).toBeVisible();
		await expect(main.getByText('Работа 1', { exact: true })).toHaveCount(0);
		await expect(main.getByText('Для всех').first()).toBeVisible();
		await expect(main.getByRole('link', { name: 'Новый пост' })).toHaveAttribute(
			'href',
			'/studio/posts/new'
		);
		await main.getByRole('link', { name: 'Следующая' }).click();
		await expect(page).toHaveURL('/studio/posts?status=draft&page=2');
		await page.reload();
		await expect(main.getByText('Работа 1', { exact: true })).toBeVisible();
		await expect(main.getByText(tier.name, { exact: true })).toBeVisible();
		await expect(main.locator('time')).toHaveAttribute('datetime', updatedAt);
		await expect(main.getByRole('link', { name: 'Редактировать' })).toHaveAttribute(
			'href',
			'/studio/posts/1/edit'
		);
		await main.getByRole('button', { name: 'Опубликовать' }).click();
		if (refreshFails) await main.getByRole('button', { name: 'Повторить' }).click();
		await expect(page).toHaveURL('/studio/posts?status=draft&page=1');
		await expect(page.getByText('Пост опубликован.', { exact: true })).toBeVisible();
		await expect(main.getByText('Работа 1', { exact: true })).toHaveCount(0);
		await expect(main.getByRole('link', { name: 'Следующая' })).toHaveCount(0);

		await main.getByRole('link', { name: 'Опубликованные' }).click();
		await expect(page).toHaveURL('/studio/posts?status=published&page=1');
		await expect(main.getByText('Работа 1', { exact: true })).toBeVisible();
		await expect(main.locator('time')).toHaveAttribute('datetime', publishedAt);
		await main.getByRole('button', { name: 'Снять', exact: true }).click();
		await expect(page).toHaveURL('/studio/posts?status=published&page=1');
		await expect(page.getByText('Пост снят с публикации.', { exact: true })).toBeVisible();
		await expect(main.getByText(/Опубликованных постов пока нет/)).toBeVisible();
	});
}

test('Studio retries loading posts and keeps a row when deletion fails', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await mockAccount(page);
	await page.route('**/api/v1/me/profile', (route) =>
		route.fulfill({ json: { ownerId: user.id, profile } })
	);
	const draft: OwnPostSummary = { ...post('7'), updatedAt: publishedAt, minimumTierName: null };
	let failLoad = true;
	let failDelete = true;
	let deleted = false;
	await page.route(/\/api\/v1\/me\/posts\?/, (route) =>
		failLoad
			? route.fulfill({ status: 503, json: {} })
			: route.fulfill({
					json: { posts: deleted ? [] : [draft], hasMore: false, hasPublishedPost: false }
				})
	);
	await page.route('**/api/v1/me/tiers', (route) => route.fulfill({ json: tierList([]) }));
	await page.route('**/api/v1/me/posts/7', (route) => {
		if (route.request().method() === 'GET') return route.fulfill({ json: { post: draft } });
		expect(route.request().method()).toBe('DELETE');
		expectStudioMutation(route.request());
		if (failDelete) return route.fulfill({ status: 503, json: {} });
		deleted = true;
		return route.fulfill({ json: { message: 'Публикация удалена.' } });
	});

	await page.goto('/studio/posts/7/edit');
	await page.getByLabel('Текст поста').fill('Локальные правки');
	const { key } = new PostDraftStore(user.id, draft.id);
	const readCopy = () => page.evaluate((key) => localStorage.getItem(key), key);
	await page.goto('/studio/posts');
	const main = page.getByRole('main');
	const retry = main.getByRole('button', { name: 'Повторить' });
	await expect(retry).toBeVisible();
	failLoad = false;
	await retry.click();
	const remove = main.getByRole('button', { name: 'Удалить', exact: true });
	await remove.click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText(draft.title);
	await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(remove).toBeFocused();
	await remove.click();
	await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
	await expect(main.getByRole('alert')).toBeVisible();
	await expect(main.getByText(draft.title, { exact: true })).toBeVisible();
	expect(await readCopy()).not.toBeNull();
	failDelete = false;
	await remove.click();
	await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
	await expect(main.getByText('Черновиков пока нет')).toBeVisible();
	expect(await readCopy()).toBeNull();
});

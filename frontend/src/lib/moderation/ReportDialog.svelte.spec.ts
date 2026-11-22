import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { api, type ReportTarget } from '#lib/api/client.js';
import ReportDialog from './ReportDialog.svelte';

function dialog(target: ReportTarget) {
	const onSent = vi.fn();
	const onClose = vi.fn();
	const report = vi.spyOn(api, 'report').mockResolvedValue({ message: 'Жалоба принята.' });
	render(ReportDialog, { props: { target, onSent, onClose, onError: vi.fn(() => false) } });
	return { report, onClose, onSent };
}

afterEach(() => vi.restoreAllMocks());

describe('report dialog', () => {
	it.each([
		[{ type: 'post', id: '5' }, 'публикацию'],
		[{ type: 'comment', postId: '5', id: '6' }, 'комментарий'],
		[{ type: 'account', nickname: 'garden' }, 'аккаунт']
	] satisfies [ReportTarget, string][])('submits the selected target %j', async (target, name) => {
		const { report, onSent, onClose } = dialog(target);
		await expect
			.element(page.getByRole('dialog', { name: `Пожаловаться на ${name}` }))
			.toBeVisible();
		await page.getByRole('radio', { name: /^Спам/ }).click();
		await page.getByRole('button', { name: 'Отправить' }).click();
		await expect.poll(() => onClose.mock.calls.length).toBe(1);
		expect(report).toHaveBeenCalledWith(
			target,
			{ reason: 'spam', comment: '' },
			expect.any(AbortSignal)
		);
		expect(onSent).toHaveBeenCalledOnce();
	});

	it('requires a non-blank comment for other and keeps the form open on validation errors', async () => {
		const { report } = dialog({ type: 'post', id: '5' });
		await page.getByRole('radio', { name: /^Другое/ }).click();
		await page.getByRole('button', { name: 'Отправить' }).click();
		await expect.element(page.getByText('Опишите причину жалобы.')).toBeVisible();
		const comment = page.getByRole('textbox', { name: 'Комментарий (обязателен)' });
		await expect.element(comment).toHaveFocus();
		expect(report).not.toHaveBeenCalled();
		await comment.fill('Причина жалобы');
		await page.getByRole('button', { name: 'Отправить' }).click();
		expect(report).toHaveBeenCalledWith(
			{ type: 'post', id: '5' },
			{ reason: 'other', comment: 'Причина жалобы' },
			expect.any(AbortSignal)
		);
	});
});

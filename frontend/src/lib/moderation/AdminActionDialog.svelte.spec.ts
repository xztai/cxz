import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { api, ApiError } from '#lib/api/client.js';
import AdminActionDialog from './AdminActionDialog.svelte';

function dialog() {
	const onApplied = vi.fn();
	const onClose = vi.fn();
	const result = render(AdminActionDialog, {
		choice: { action: 'hide', target: { type: 'post', id: '5' }, reportId: '6' },
		onApplied,
		onClose,
		onAccessError: vi.fn(() => false)
	});
	return { onApplied, onClose, container: result.container };
}

afterEach(() => vi.restoreAllMocks());

it('requires 10 to 1000 trimmed characters and prevents a second submission', async () => {
	const { promise, resolve } = Promise.withResolvers<{ message: string }>();
	const request = vi.spyOn(api, 'adminAction').mockReturnValue(promise);
	const { onApplied, container } = dialog();
	const reason = page.getByRole('textbox', { name: 'Причина', exact: true });
	const submit = page.getByRole('button', { name: 'Скрыть' });
	await expect.element(submit).toBeDisabled();
	await reason.fill('   коротко   ');
	await expect.element(submit).toBeDisabled();
	await reason.fill('🙂'.repeat(1001));
	await expect.element(submit).toBeDisabled();
	await reason.fill('  Достаточная причина  ');
	await submit.click();
	await expect.element(page.getByRole('button', { name: 'Выполняем…' })).toBeDisabled();
	container
		.querySelector('form')
		?.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
	expect(request).toHaveBeenCalledOnce();
	expect(request).toHaveBeenCalledWith(
		{
			action: 'hide',
			target: { type: 'post', id: '5' },
			body: { reason: 'Достаточная причина', reportId: '6' }
		},
		expect.any(AbortSignal)
	);
	resolve({ message: 'Успех' });
	await expect.poll(() => onApplied.mock.calls).toEqual([['Действие выполнено']]);
});

it('closes and requests refreshed data after a concurrent change', async () => {
	vi.spyOn(api, 'adminAction').mockRejectedValue(new ApiError('already_hidden', 409));
	const { onApplied, onClose } = dialog();
	await page.getByRole('textbox', { name: 'Причина', exact: true }).fill('Достаточная причина');
	await page.getByRole('button', { name: 'Скрыть' }).click();
	await expect.poll(() => onApplied.mock.calls).toEqual([['Состояние уже изменилось']]);
	expect(onClose).toHaveBeenCalledOnce();
});

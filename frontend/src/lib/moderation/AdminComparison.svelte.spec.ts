import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import AdminComparison from './AdminComparison.svelte';
import type { AdminTargetHistory } from './admin.js';

const target: AdminTargetHistory['target'] = {
	type: 'comment',
	id: '6',
	ownerId: '7',
	nickname: 'reader',
	label: 'Текст',
	postId: '5',
	state: 'visible'
};
const evidence = { body: '<em>Снимок</em>\nВторая строка' };

it('shows the evidence and live comment as plain text in separate panels', async () => {
	const body = '<b>Живой комментарий</b>';
	const { container } = render(AdminComparison, {
		props: {
			evidence,
			target,
			live: {
				id: '6',
				postId: '5',
				userId: '7',
				nickname: 'reader',
				body,
				createdAt: '2026-11-22T00:00:00Z',
				moderation: { hiddenAt: null, hiddenBy: null, hiddenReason: null }
			}
		}
	});
	await expect
		.element(page.getByRole('heading', { name: 'Снимок на момент жалобы' }))
		.toBeVisible();
	await expect.element(page.getByRole('heading', { name: 'Сейчас' })).toBeVisible();
	await expect.element(page.getByText(body)).toBeVisible();
	expect(container.querySelector('.admin-plain')?.textContent).toBe(evidence.body);
	expect(container.querySelector('em, b')).toBeNull();
});

it('keeps the evidence when the live target is deleted', async () => {
	render(AdminComparison, {
		props: { evidence, target: { ...target, state: 'deleted' }, live: null }
	});
	await expect.element(page.getByText('Удалён', { exact: true })).toBeVisible();
	await expect.element(page.getByText(/<em>Снимок<\/em>/)).toBeVisible();
});

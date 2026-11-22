import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import HiddenPostNotice from './HiddenPostNotice.svelte';

it('shows the author-facing banner and editing consequence', async () => {
	render(HiddenPostNotice);
	await expect.element(page.getByRole('status')).toHaveTextContent('Скрыт модератором');
	await expect
		.element(page.getByText('Пост недоступен читателям. Свяжитесь с поддержкой.'))
		.toBeVisible();
	await expect.element(page.getByText(/Редактирование не снимает скрытие/)).toBeVisible();
});

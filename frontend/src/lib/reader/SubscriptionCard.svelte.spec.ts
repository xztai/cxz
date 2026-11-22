import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { Subscription } from '#lib/api/client.js';
import SubscriptionCard from './SubscriptionCard.svelte';

const subscription: Subscription = {
	id: '23',
	authorId: '4',
	nickname: 'quiet-garden',
	displayName: 'Тихий сад',
	tierId: '2',
	tierName: 'Оранжерея',
	priceKopecks: 15050,
	autoRenew: true,
	paidUntil: '2026-12-20T12:00:00Z',
	nextTierId: null,
	nextPriceKopecks: null,
	nextTierName: '',
	stoppedReason: '',
	active: true
};

function card(overrides: Partial<Subscription> = {}, paymentsEnabled = true) {
	return render(SubscriptionCard, {
		subscription: { ...subscription, ...overrides },
		paymentsEnabled,
		onChange: vi.fn(),
		onCancel: vi.fn()
	});
}

describe('subscription card', () => {
	it('shows actions on a paid subscription with auto-renewal', async () => {
		card();
		await expect.element(page.getByText('Продлевается автоматически')).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Сменить уровень' })).toBeEnabled();
		await expect.element(page.getByRole('button', { name: 'Отменить' })).toBeEnabled();
	});

	it('shows paid access without auto-renewal', async () => {
		card({ autoRenew: false });
		await expect.element(page.getByText('Не продлевается')).toBeVisible();
		await expect
			.element(page.getByText('Доступ сохранится до конца оплаченного периода.'))
			.toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Отменить' })).not.toBeInTheDocument();
	});

	it('retains the paid period for a canceled renewal', async () => {
		card({ autoRenew: false, stoppedReason: 'canceled' });
		await expect.element(page.getByText('Автопродление отменено')).toBeVisible();
		await expect.element(page.getByText('Вы отменили автопродление.')).toBeVisible();
		await expect.element(page.getByText(/Оплачено до/)).toBeVisible();
	});

	it('points an expired subscription at the previous tier and shows a missing date', async () => {
		card({ active: false, autoRenew: false, paidUntil: null });
		await expect
			.element(page.getByText(/Доступ закончился/))
			.toHaveTextContent('Доступ закончился —');
		await expect
			.element(page.getByRole('link', { name: 'Оформить снова' }))
			.toHaveAttribute('href', '/authors/quiet-garden/subscribe?tier=2');
	});

	it('shows the scheduled new level and frozen price', async () => {
		card({ nextTierId: '3', nextTierName: 'Сад', nextPriceKopecks: 20000 });
		await expect
			.element(page.getByText(/Со следующего периода/))
			.toHaveTextContent(/Сад,\s*200,00\s*₽/);
	});

	it('keeps the archived name and explains why it cannot renew', async () => {
		card({ autoRenew: false, stoppedReason: 'tier_archived' });
		await expect.element(page.getByText('Уровень подписки архивирован.')).toBeVisible();
		await expect.element(page.getByText(/Оранжерея/)).toBeVisible();
	});

	it('disables tier changes and cancellation while payments are disabled', async () => {
		card({}, false);
		await expect.element(page.getByRole('button', { name: 'Сменить уровень' })).toBeDisabled();
		await expect.element(page.getByRole('button', { name: 'Отменить' })).toBeDisabled();
	});
});

it('offers a new checkout after the author regains access', async () => {
	card({ active: true, autoRenew: false, stoppedReason: 'author_blocked' });
	await expect
		.element(page.getByText('Автор был заблокирован. Продления остановлены'))
		.toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'Оформить снова' }))
		.toHaveAttribute('href', '/authors/quiet-garden/subscribe?tier=2');
});

it('offers a new checkout for a recovered subscriber and keeps the paid date', async () => {
	card({ active: true, autoRenew: false, stoppedReason: 'account_blocked' });
	await expect.element(page.getByText('Продления остановлены')).toBeVisible();
	await expect.element(page.getByText(/Оплачено до/)).toBeVisible();
	await expect.element(page.getByRole('link', { name: 'Оформить снова' })).toBeVisible();
});

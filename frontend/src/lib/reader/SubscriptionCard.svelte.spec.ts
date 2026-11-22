import { describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { ApiError, type Subscription } from '#lib/api/client.js';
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

function card(
	overrides: Partial<Subscription> = {},
	paymentsEnabled = true,
	loadAuthor?: () => Promise<null>
) {
	return render(SubscriptionCard, {
		subscription: { ...subscription, ...overrides },
		paymentsEnabled,
		onChange: vi.fn(),
		onCancel: vi.fn(),
		loadAuthor
	});
}

describe('subscription card', () => {
	it('shows the author, regular price, end of the paid period and renewal controls', async () => {
		const { container } = card();
		await expect.element(page.getByText('Продлевается автоматически')).toBeVisible();
		await expect
			.element(page.getByText(/Оплачено до \d+ [^,]+, продление автоматически/))
			.toBeVisible();
		await expect.element(page.getByText(/150,50\s*₽ \/ мес/)).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: /Сменить уровень.*Тихий сад/ }))
			.toBeEnabled();
		await expect
			.element(page.getByRole('button', { name: /Отключить автопродление.*Тихий сад/ }))
			.toBeEnabled();
		await expect
			.element(page.getByRole('link', { name: /К автору/ }))
			.toHaveAttribute('href', '/authors/quiet-garden');
		await expect.element(page.getByRole('link', { name: 'Тихий сад', exact: true })).toBeVisible();
		expect(container.querySelector('.avatar')?.textContent?.trim()).toBe('ТС');
		expect(container.querySelector('.status svg')).toHaveAttribute('aria-hidden', 'true');
		expect(container.querySelector('time')).toHaveAttribute('datetime', subscription.paidUntil!);
		expect(container.querySelector('time')).toHaveAttribute(
			'title',
			expect.stringMatching(/\d+:\d+/u)
		);
	});

	it('shows paid access without auto-renewal and omits tier changes unavailable in the API', async () => {
		card({ autoRenew: false });
		await expect.element(page.getByText('Не продлевается')).toBeVisible();
		await expect.element(page.getByText(/Доступ до.*дальше не продлится/)).toBeVisible();
		await expect
			.element(page.getByRole('button', { name: /Сменить уровень/ }))
			.not.toBeInTheDocument();
	});

	it('retains paid access for a canceled renewal', async () => {
		card({ autoRenew: false, stoppedReason: 'canceled' });
		await expect.element(page.getByText('Отменена', { exact: true })).toBeVisible();
		await expect.element(page.getByText('Вы отменили автопродление.')).toBeVisible();
		await expect.element(page.getByText(/Доступ сохранится до/)).toBeVisible();
	});

	it('links an expired subscription to checkout for the previous tier', async () => {
		card({ active: false, autoRenew: false, paidUntil: '2026-10-20T12:00:00Z' });
		await expect.element(page.getByText('Закончилась')).toBeVisible();
		await expect.element(page.getByText(/Доступ закончился/)).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: /Оформить снова/ }))
			.toHaveAttribute('href', '/authors/quiet-garden/subscribe?tier=2');
	});

	it('explains disabled checkout and a missing paid period', async () => {
		card({ active: false, autoRenew: false, paidUntil: null }, false);
		await expect.element(page.getByText('Оплаченного доступа пока нет.')).toBeVisible();
		await expect.element(page.getByRole('button', { name: /Оформить снова/ })).toBeDisabled();
		await expect.element(page.getByText('Оплата временно недоступна')).toBeVisible();
	});

	it('shows the scheduled new level and frozen price without zero kopecks', async () => {
		card({ nextTierId: '3', nextTierName: 'Сад', nextPriceKopecks: 20000 });
		await expect
			.element(page.getByText(/Со следующего периода/))
			.toHaveTextContent(/Сад,\s*200\s*₽/);
	});

	it('keeps the archived name and explains why it cannot renew', async () => {
		card({ autoRenew: false, stoppedReason: 'tier_archived' });
		await expect.element(page.getByText('Уровень подписки архивирован.')).toBeVisible();
		await expect.element(page.getByText('Оранжерея')).toBeVisible();
	});

	it('explains the payment outage and keeps the author destination', async () => {
		card({}, false);
		await expect.element(page.getByRole('button', { name: /Сменить уровень/ })).toBeDisabled();
		await expect
			.element(page.getByRole('button', { name: /Отключить автопродление/ }))
			.toBeDisabled();
		await expect.element(page.getByRole('link', { name: /К автору/ })).toBeVisible();
		await expect.element(page.getByText('Оплата временно недоступна')).toBeVisible();
	});

	it('announces the block and avoids unavailable author links', async () => {
		card(
			{
				active: false,
				autoRenew: false,
				stoppedReason: 'author_blocked',
				paidUntil: '2099-01-01T00:00:00Z'
			},
			true,
			() => Promise.reject(new ApiError('not_found', 404))
		);
		await expect.element(page.getByText('Остановлена', { exact: true })).toBeVisible();
		await expect.element(page.getByText('Материалы автора сейчас недоступны.')).toBeVisible();
		await expect.element(page.getByRole('link', { name: /К автору/ })).not.toBeInTheDocument();
	});

	it('indicates the historical block after the profile becomes public again', async () => {
		card({ active: true, autoRenew: false, stoppedReason: 'author_blocked' });
		await expect
			.element(page.getByText('Автор был заблокирован. Продления остановлены'))
			.toBeVisible();
		await expect.element(page.getByRole('link', { name: /К автору/ })).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: /Оформить снова/ }))
			.not.toBeInTheDocument();
	});

	it('shows the account block reason and the paid date', async () => {
		card({ active: true, autoRenew: false, stoppedReason: 'account_blocked' });
		await expect.element(page.getByText('Остановлена', { exact: true })).toBeVisible();
		await expect.element(page.getByText('Продления остановлены', { exact: true })).toBeVisible();
		await expect.element(page.getByText(/Оплачено до/)).toBeVisible();
	});

	it('does not expose unknown stop codes', async () => {
		const stoppedReason = 'unknown_code' as Subscription['stoppedReason'];
		card({ autoRenew: false, stoppedReason });
		await expect.element(page.getByText('Автопродление отключено.')).toBeVisible();
		await expect.element(page.getByText(stoppedReason)).not.toBeInTheDocument();
	});
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Payment } from '#lib/api/client.js';
import { pollPayment } from './payment-poll.js';

const payment: Payment = {
	id: 'payment',
	agreementId: '1',
	nickname: 'alina',
	displayName: 'Алина Вербова',
	tierId: '1',
	tierName: 'Мастерская',
	createdAt: '2026-11-20T12:00:00Z',
	periodStart: null,
	periodEnd: null,
	status: 'pending',
	test: true,
	renewal: false,
	failureCode: '',
	amountKopecks: 100,
	confirmationUrl: '',
	avatar: null
};

function setup(
	fetchPayment = vi.fn<(signal: AbortSignal) => Promise<Payment>>().mockResolvedValue(payment)
) {
	const onPayment = vi.fn();
	const onError = vi.fn();
	const onPhase = vi.fn();
	const poll = pollPayment({ fetchPayment, onPayment, onError, onPhase });
	poll.setVisible(true);
	return { poll, fetchPayment, onPayment, onError, onPhase };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('payment polling', () => {
	it.each(['succeeded', 'canceled', 'review'] as const)('stops for %s', async (status) => {
		const { fetchPayment, onPayment } = setup();
		fetchPayment.mockResolvedValue({ ...payment, status });
		await vi.advanceTimersByTimeAsync(1999);
		expect(fetchPayment).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(onPayment).toHaveBeenLastCalledWith(expect.objectContaining({ status }));
		await vi.advanceTimersByTimeAsync(600_000);
		expect(fetchPayment).toHaveBeenCalledTimes(2);
	});

	it('slows down after one minute, stops at ten and restarts manually', async () => {
		const { fetchPayment, onPhase, poll } = setup();
		await vi.advanceTimersByTimeAsync(4750);
		expect(fetchPayment).toHaveBeenCalledTimes(3);
		await vi.advanceTimersByTimeAsync(55_250);
		expect(onPhase).toHaveBeenLastCalledWith('slow');
		const minute = fetchPayment.mock.calls.length;
		await vi.advanceTimersByTimeAsync(5000);
		expect(fetchPayment).toHaveBeenCalledTimes(minute);
		await vi.advanceTimersByTimeAsync(5000);
		expect(fetchPayment).toHaveBeenCalledTimes(minute + 1);
		await vi.advanceTimersByTimeAsync(530_000);
		expect(onPhase).toHaveBeenLastCalledWith('stopped');
		const stopped = fetchPayment.mock.calls.length;
		await vi.advanceTimersByTimeAsync(60_000);
		expect(fetchPayment).toHaveBeenCalledTimes(stopped);
		poll.restart();
		await vi.advanceTimersByTimeAsync(0);
		expect(fetchPayment).toHaveBeenCalledTimes(stopped + 1);
	});

	it('aborts in-flight checks in a hidden tab and on disposal', async () => {
		const fetchPayment = vi.fn<(signal: AbortSignal) => Promise<Payment>>(
			() => new Promise(() => {})
		);
		const { poll } = setup(fetchPayment);
		poll.setVisible(false);
		expect(fetchPayment.mock.calls[0][0].aborted).toBe(true);
		await vi.advanceTimersByTimeAsync(15_000);
		expect(fetchPayment).toHaveBeenCalledTimes(1);
		poll.setVisible(true);
		expect(fetchPayment).toHaveBeenCalledTimes(2);
		poll.dispose();
		expect(fetchPayment.mock.calls[1][0].aborted).toBe(true);
	});

	it('counts consecutive failures and honors Retry-After through a tab switch', async () => {
		const { poll, fetchPayment, onError, onPayment } = setup();
		fetchPayment
			.mockRejectedValueOnce(new ApiError('network'))
			.mockRejectedValueOnce(new ApiError('unavailable', 503))
			.mockRejectedValueOnce(new ApiError('rate_limit', 429, 20));
		await vi.advanceTimersByTimeAsync(8250);
		expect(onError).toHaveBeenLastCalledWith(expect.objectContaining({ status: 429 }), 3, false);
		poll.setVisible(false);
		poll.setVisible(true);
		poll.restart();
		await vi.advanceTimersByTimeAsync(19_999);
		expect(fetchPayment).toHaveBeenCalledTimes(4);
		await vi.advanceTimersByTimeAsync(1);
		expect(onPayment).toHaveBeenCalledTimes(2);
		fetchPayment.mockRejectedValueOnce(new ApiError('network'));
		await vi.advanceTimersByTimeAsync(5000);
		expect(onError).toHaveBeenLastCalledWith(
			expect.objectContaining({ code: 'network' }),
			1,
			false
		);
		poll.dispose();
	});
});

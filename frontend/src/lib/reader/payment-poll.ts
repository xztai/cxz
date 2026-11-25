import { ApiError, type Payment } from '#lib/api/client.js';
import { retryDelay } from './requests.js';

const slowerAfter = 60_000;
const stopAfter = 600_000;

export function isChecking(status: Payment['status']) {
	return status === 'queued' || status === 'pending';
}

export function pollPayment({
	fetchPayment,
	onPayment,
	onError,
	onPhase
}: {
	fetchPayment: (signal: AbortSignal) => Promise<Payment>;
	onPayment: (payment: Payment) => void;
	onError: (error: unknown, failures: number, permanent: boolean) => boolean | void;
	onPhase: (phase: 'checking' | 'slow' | 'stopped') => void;
}) {
	let startedAt = Date.now();
	let retryAt = 0;
	let completedAt = 0;
	let failures = 0;
	let attempts = 0;
	let visible = false;
	let stopped = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let boundary: ReturnType<typeof setTimeout> | undefined;
	let controller: AbortController | undefined;

	function pause() {
		clearTimeout(timer);
		clearTimeout(boundary);
		controller?.abort();
		controller = undefined;
	}

	function stop() {
		pause();
		stopped = true;
		onPhase('stopped');
	}

	function phase() {
		const elapsed = Date.now() - startedAt;
		if (elapsed >= stopAfter) {
			stop();
			return;
		}
		if (elapsed >= slowerAfter) {
			onPhase('slow');
			if (!controller && completedAt) schedule();
		} else {
			onPhase('checking');
		}
		boundary = setTimeout(phase, (elapsed < slowerAfter ? slowerAfter : stopAfter) - elapsed);
	}

	function schedule() {
		const elapsed = Date.now() - startedAt;
		const interval = elapsed >= slowerAfter ? 10_000 : Math.min(5000, 2000 + 750 * (attempts - 1));
		clearTimeout(timer);
		timer = setTimeout(
			() => void check(),
			Math.max(0, Math.max(completedAt + interval, retryAt) - Date.now())
		);
	}

	async function check() {
		if (!visible || stopped || controller) return;
		clearTimeout(timer);
		const remaining = retryAt - Date.now();
		if (remaining > 0) {
			timer = setTimeout(() => void check(), remaining);
			return;
		}
		const request = new AbortController();
		controller = request;
		attempts++;
		try {
			const payment = await fetchPayment(request.signal);
			if (request.signal.aborted) return;
			failures = 0;
			retryAt = 0;
			onPayment(payment);
			if (!isChecking(payment.status)) {
				stop();
				return;
			}
		} catch (error) {
			if (request.signal.aborted) return;
			failures++;
			retryAt = Date.now() + retryDelay(error);
			const permanent =
				error instanceof ApiError &&
				error.status >= 400 &&
				error.status < 500 &&
				error.status !== 429;
			const pauseUntilRetry = onError(error, failures, permanent);
			if (permanent || pauseUntilRetry) {
				stop();
				return;
			}
		} finally {
			if (controller === request) controller = undefined;
		}
		if (!request.signal.aborted && visible && !stopped) {
			completedAt = Date.now();
			schedule();
		}
	}

	return {
		setVisible(next: boolean) {
			if (visible === next) return;
			visible = next;
			if (!visible) pause();
			else if (!stopped) {
				phase();
				void check();
			}
		},
		restart() {
			if (Date.now() < retryAt) return;
			pause();
			startedAt = Date.now();
			completedAt = 0;
			attempts = 0;
			failures = 0;
			stopped = false;
			if (visible) {
				phase();
				void check();
			}
		},
		dispose() {
			pause();
			stopped = true;
		}
	};
}

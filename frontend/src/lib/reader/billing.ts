import { ApiError, errorMessage, type Payment, type Tier } from '#lib/api/client.js';
import { formatMoney } from './format.js';

export const minimumPrice = 100;
export const minimumPriceNote = 'Минимальный платёж 1 ₽, этот уровень нельзя оформить';
export const paymentsUnavailable = 'Оплата временно недоступна';
export const isPaymentId = (id: string) => /^[A-Za-z0-9_-]+$/.test(id);

// Keep provider and moderation details out of user-facing payment messages.
const failureReasons = new Map([
	['payment_canceled', 'Оплата не прошла.'],
	['provider_rejected', 'Оплата не прошла.'],
	['renewal_stopped', 'Автопродление отключено.'],
	['provider_unavailable', 'Не удалось проверить оплату.'],
	['provider_mismatch', 'Не удалось проверить оплату.'],
	['unexpected_status', 'Не удалось проверить оплату.'],
	['unknown_result', 'Не удалось проверить оплату.'],
	['author_blocked', 'Платёж не был выполнен. Оформление сейчас недоступно'],
	['account_blocked', 'Платёж не был выполнен. Оформление сейчас недоступно'],
	['author_deleted', 'Продление не выполнено'],
	['account_deleted', 'Продление не выполнено'],
	['moderation_unknown_result', 'Результат платежа уточняется'],
	['moderation_payment_captured', 'Платёж получен, но доступ пока не выдан. Он на проверке']
]);

const stoppedReasons = new Map([
	['canceled', 'Вы отменили автопродление.'],
	['tier_archived', 'Уровень подписки архивирован.'],
	['author_blocked', 'Автор заблокирован. Продления остановлены'],
	['account_blocked', 'Продления остановлены'],
	['payment_canceled', 'Оплата не прошла. Автопродление отключено.'],
	['provider_rejected', 'Оплата не прошла. Автопродление отключено.']
]);

export function failureLabel(code: string, fallback = 'Оплата не прошла.') {
	return failureReasons.get(code) ?? fallback;
}

export function stoppedLabel(code: string) {
	return code ? (stoppedReasons.get(code) ?? 'Автопродление отключено.') : '';
}

const billingErrors = new Map([
	['checkout_terms_conflict', 'Есть незавершённый платёж с другими условиями.'],
	['subscription_active', 'Подписка уже оплачена. Сменить уровень можно в управлении подписками.'],
	['own_subscription', 'Нельзя подписаться на себя.'],
	['subscription_inactive', 'Смена уровня доступна для оплаченной подписки с автопродлением.'],
	['payment_in_progress', 'Дождитесь завершения текущей оплаты.'],
	['tier_unavailable', 'Уровень недоступен.'],
	['forbidden', 'Аккаунт недоступен.'],
	['payments_disabled', paymentsUnavailable]
]);

export const checkoutUnavailable = 'Оформление недоступно';

export function unavailableCheckout(error: unknown) {
	return (
		error instanceof ApiError &&
		(error.status === 404 || (error.status === 409 && error.code === 'payment_in_progress'))
	);
}

export function billingError(error: unknown) {
	return error instanceof ApiError
		? (billingErrors.get(error.code) ?? errorMessage(error))
		: errorMessage(error);
}

export function sortTiers(tiers: Tier[]) {
	return tiers.toSorted((a, b) => b.position - a.position);
}

export function selectableTier(tier: Tier | undefined) {
	return tier && !tier.archived && tier.priceKopecks >= minimumPrice ? tier : undefined;
}

export function priceChanged(tier: Tier | undefined) {
	const available = selectableTier(tier);
	return available
		? `Цена изменилась, теперь ${formatMoney(available.priceKopecks)}. Продолжить?`
		: 'Цена изменилась. Этот уровень нельзя оформить.';
}

export function priceError(error: unknown) {
	if (error instanceof ApiError) {
		if (error.status === 409 && error.code === 'price_changed') return 'changed';
		if (error.status === 422 && error.code === 'invalid_price') return 'invalid';
	}
	return null;
}

export function confirmationLink(raw: string) {
	// Match the backend's safeConfirmation allowlist. Accept only absolute HTTPS
	// URLs without credentials or custom ports.
	if (!/^https:\/\/(?:yookassa\.ru|yoomoney\.ru)(?:[/?#]|$)/i.test(raw) || /[\\\s]/.test(raw))
		return null;
	try {
		const url = new URL(raw);
		return url.href;
	} catch {
		return null;
	}
}

export function checkoutResult(payment: Payment, tier: Pick<Tier, 'id' | 'priceKopecks'>) {
	const link = confirmationLink(payment.confirmationUrl);
	if (payment.tierId !== tier.id || payment.amountKopecks !== tier.priceKopecks)
		return { kind: 'open', link } as const;
	if (!payment.confirmationUrl && payment.status !== 'pending') return { kind: 'status' } as const;
	return link ? ({ kind: 'redirect', link } as const) : ({ kind: 'invalid-url' } as const);
}

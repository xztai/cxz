import { ApiError, errorMessage, type ReportInput } from '#lib/api/client.js';
import type { components } from '#lib/api/schema.js';

type Schema = components['schemas'];

export const reportReasons = {
	spam: { label: 'Спам', hint: 'Нежелательная реклама или повторяющиеся сообщения.' },
	harassment: { label: 'Травля', hint: 'Оскорбления, угрозы или преследование.' },
	illegal_content: { label: 'Незаконный контент', hint: 'Материал может нарушать закон.' },
	explicit_content: {
		label: 'Откровенный контент',
		hint: 'Например, материалы сексуального характера.'
	},
	impersonation: {
		label: 'Выдача себя за другого',
		hint: 'Кто-то использует чужую личность или имя.'
	},
	other: { label: 'Другое', hint: 'Расскажите, что случилось.' }
} satisfies Record<Schema['ReportReason'], { label: string; hint: string }>;

export const reasonOptions = Object.keys(reportReasons) as Schema['ReportReason'][];

export const reportTitles = {
	post: 'Пожаловаться на публикацию',
	comment: 'Пожаловаться на комментарий',
	account: 'Пожаловаться на аккаунт'
} satisfies Record<Schema['ModerationTargetType'], string>;

export const targetTypes = {
	post: 'Пост',
	comment: 'Комментарий',
	account: 'Аккаунт'
} satisfies Record<Schema['ModerationTargetType'], string>;

export const targetStates = {
	visible: 'Видим',
	hidden: 'Скрыт',
	blocked: 'Аккаунт заблокирован',
	deleted: 'Удалён',
	unavailable: 'Недоступен'
} satisfies Record<Schema['ModerationTargetState'], string>;

export function targetStateLabel(target: Pick<Schema['AdminTargetCard'], 'type' | 'state'>) {
	return target.state === 'blocked' && target.type !== 'account'
		? 'Автор заблокирован'
		: targetStates[target.state];
}

export const reportStatuses = {
	open: 'Открыта',
	resolved: 'Обработана',
	dismissed: 'Отклонена'
} satisfies Record<Schema['ReportStatus'], string>;

const reportCount = new Intl.PluralRules('ru');
const reportCountWords = {
	zero: 'открытых жалоб',
	one: 'открытая жалоба',
	two: 'открытые жалобы',
	few: 'открытые жалобы',
	many: 'открытых жалоб',
	other: 'открытых жалоб'
};

export function otherReportsLabel(count: number) {
	return `Ещё ${count} ${reportCountWords[reportCount.select(count)]} на эту цель`;
}

export const auditActions = {
	report_resolved: 'Жалоба обработана',
	report_dismissed: 'Жалоба отклонена',
	content_hidden: 'Материал скрыт',
	content_restored: 'Материал восстановлен',
	account_blocked: 'Аккаунт заблокирован',
	account_unblocked: 'Аккаунт разблокирован'
} satisfies Record<Schema['ModerationAuditAction'], string>;

export const hiddenPostLabel = 'Скрыт модератором';
// The project has no configured support contact.
export const hiddenPostNote = 'Пост недоступен читателям. Свяжитесь с поддержкой.';
export const hiddenPostEditNote = 'Редактирование не снимает скрытие.';
export const hiddenPostPublishNote = 'Действие недоступно, пока пост скрыт модератором.';
export const unavailableMaterial = 'Этот материал уже недоступен';
export const blockedVerification =
	'Не удалось подтвердить email. Если проблема повторяется, обратитесь в поддержку.';

const errors = new Map([
	['report_self', 'На собственный аккаунт или контент пожаловаться нельзя.'],
	['reason_required', 'Укажите причину от 10 до 1000 символов.'],
	['cannot_block_admin', 'Нельзя заблокировать администратора.'],
	['report_target_mismatch', 'Жалоба относится к другой цели.']
]);

const conflicts = new Set([
	'already_hidden',
	'not_hidden',
	'already_blocked',
	'not_blocked',
	'report_closed'
]);

export function moderationError(error: unknown, context: 'report' | 'admin') {
	const code = error instanceof ApiError ? error.code : '';
	const status = error instanceof ApiError ? error.status : 0;
	if (conflicts.has(code)) return { text: 'Состояние уже изменилось', refresh: true };
	if (status === 404) return { text: unavailableMaterial, refresh: true };
	if (context === 'report' && error instanceof ApiError && error.status === 429) {
		const minutes = Math.max(1, Math.ceil((error.retryAfter || 900) / 60));
		return {
			text: `Слишком много жалоб, попробуйте позже. Примерно через ${minutes} мин.`,
			refresh: false
		};
	}
	if (context === 'report' && code === 'validation')
		return { text: 'Проверьте причину и текст жалобы.', refresh: false };
	return { text: errors.get(code) ?? errorMessage(error), refresh: false };
}

export function characterCount(text: string) {
	return [...text].length;
}

function trimSpace(text: string) {
	// Match Go strings.TrimSpace, including Unicode whitespace.
	return text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
}

export function validateReport(reason: ReportInput['reason'] | undefined, comment: string) {
	if (!reason || !reasonOptions.includes(reason)) return 'Выберите причину жалобы.';
	if (characterCount(comment) > 1000) return 'Сократите комментарий до 1000 символов.';
	if (comment.includes('\0')) return 'Удалите недопустимые символы из комментария.';
	if (reason === 'other' && !trimSpace(comment)) return 'Опишите причину жалобы.';
	return '';
}

export function moderationReason(text: string) {
	const reason = trimSpace(text);
	const length = characterCount(reason);
	return { reason, length, valid: length >= 10 && length <= 1000 && !reason.includes('\0') };
}

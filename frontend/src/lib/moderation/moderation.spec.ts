import { describe, expect, it } from 'vitest';
import { ApiError, errorMessage } from '#lib/api/client.js';
import { stoppedLabel, unavailableCheckout } from '#lib/reader/billing.js';
import { safeReturnPath } from '#lib/auth/navigation.js';
import {
	accountAction,
	actionRequest,
	contentAction,
	type AdminAccount,
	type AdminLive
} from './admin.js';
import {
	auditActions,
	blockedVerification,
	moderationError,
	moderationReason,
	reasonOptions,
	reportReasons,
	targetStateLabel,
	validateReport
} from './labels.js';

const account: AdminAccount = {
	id: '1',
	nickname: 'mod',
	displayName: null,
	description: null,
	emailVerified: true,
	isAdmin: false,
	createdAt: '2026-11-22T00:00:00Z',
	blockedAt: null,
	blockedBy: null,
	blockReason: null,
	images: {}
};

describe('moderation labels and validation', () => {
	it('maps the contract enums and supplies a fallback for unknown subscription reasons', () => {
		expect(reasonOptions).toEqual([
			'spam',
			'harassment',
			'illegal_content',
			'explicit_content',
			'impersonation',
			'other'
		]);
		expect(reportReasons.other.hint).toMatch(/Расскажите/);
		expect(auditActions.content_hidden).toBe('Материал скрыт');
		expect(targetStateLabel({ type: 'post', state: 'blocked' })).toBe('Автор заблокирован');
		expect(targetStateLabel({ type: 'account', state: 'deleted' })).toBe('Удалён');
		expect(stoppedLabel('author_blocked')).toBe('Автор заблокирован. Продления остановлены');
		expect(stoppedLabel('account_blocked')).toBe('Продления остановлены');
		expect(stoppedLabel('future_code')).toBe('Автопродление отключено.');
	});

	it('counts Unicode code points, uses trimmed reasons and rejects NUL', () => {
		expect(validateReport('spam', '')).toBe('');
		expect(validateReport('other', '\u2003\n')).toBe('Опишите причину жалобы.');
		expect(validateReport('other', '🙂'.repeat(1000))).toBe('');
		expect(validateReport('other', '🙂'.repeat(1001))).toMatch(/1000/);
		expect(validateReport('spam', '\0')).toMatch(/символы/);
		expect(moderationReason('   Коротко   ').valid).toBe(false);
		expect(moderationReason('\u2003  🙂'.concat('а'.repeat(9), ' '))).toEqual({
			reason: '🙂' + 'а'.repeat(9),
			length: 10,
			valid: true
		});
		expect(moderationReason('🙂'.repeat(1001)).valid).toBe(false);
		expect(moderationReason('Недопустимый\0символ').valid).toBe(false);
	});

	it('refreshes on conflicts and handles blocked sign-in and denied blocks by code', () => {
		for (const code of [
			'already_hidden',
			'already_blocked',
			'not_hidden',
			'not_blocked',
			'report_closed'
		]) {
			expect(moderationError(new ApiError(code, 409), 'admin')).toEqual({
				refresh: true,
				text: 'Состояние уже изменилось'
			});
		}
		expect(moderationError(new ApiError('cannot_block_admin', 409), 'admin')).toEqual({
			refresh: false,
			text: 'Нельзя заблокировать администратора.'
		});
		expect(errorMessage(new ApiError('account_blocked', 403))).toContain('Аккаунт заблокирован.');
		expect(errorMessage(new ApiError('email_unverified', 403))).toContain('подтвердите email');
		expect(blockedVerification).toContain('Не удалось подтвердить email');
		expect(moderationError(new ApiError('rate_limit', 429, 121), 'report').text).toContain('3 мин');
		expect(unavailableCheckout(new ApiError('tier_unavailable', 404))).toBe(true);
		expect(unavailableCheckout(new ApiError('payment_in_progress', 409))).toBe(true);
		expect(unavailableCheckout(new ApiError('price_changed', 409))).toBe(false);
	});

	it('accepts internal return paths for reports and the admin area', () => {
		expect(safeReturnPath('/admin/reports/12?status=open')).toBe('/admin/reports/12?status=open');
		expect(safeReturnPath('/posts/5')).toBe('/posts/5');
		expect(safeReturnPath('/authors/quiet-garden')).toBe('/authors/quiet-garden');
		expect(safeReturnPath('/admin/%2e%2e')).toBeUndefined();
		expect(safeReturnPath('/admin/reports/11/../12')).toBeUndefined();
	});
});

describe('moderation action selection', () => {
	it('restores only explicit hides and offers no action on deleted content', () => {
		const live: AdminLive = {
			id: '5',
			postId: '11',
			userId: '21',
			nickname: 'reader',
			body: 'Текст',
			createdAt: account.createdAt,
			moderation: { hiddenAt: null, hiddenBy: null, hiddenReason: null }
		};
		expect(contentAction(null)).toBeNull();
		expect(contentAction(live)).toBe('hide');
		expect(
			contentAction({ ...live, moderation: { ...live.moderation, hiddenAt: account.createdAt } })
		).toBe('restore');
	});

	it('allows blocking and unblocking, with a disabled block for administrators and self', () => {
		expect(accountAction(account, '2')).toEqual({ action: 'block', disabled: false });
		expect(accountAction(account, '1')).toEqual({ action: 'block', disabled: true });
		expect(accountAction({ ...account, isAdmin: true }, '2')).toEqual({
			action: 'block',
			disabled: true
		});
		expect(accountAction({ ...account, blockedAt: account.createdAt }, '2')).toEqual({
			action: 'unblock',
			disabled: false
		});
	});

	it('builds an atomic action for the same target and supports bulk closing', () => {
		const reason = 'Решение модератора';
		const target = { type: 'post', id: '8' } as const;
		expect(actionRequest({ action: 'hide', target, reportId: '9' }, reason, false)).toEqual({
			action: 'hide',
			target,
			body: { reason, reportId: '9' }
		});
		expect(actionRequest({ action: 'dismiss', id: '9' }, reason, true)).toEqual({
			action: 'dismiss',
			id: '9',
			body: { reason, closeAllForTarget: true }
		});
	});
});

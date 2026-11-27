import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { page } from '$app/state';
import { currentPath } from '#lib/auth/navigation.js';
import { ApiError, type AdminMutation, type AdminTargetRef } from '#lib/api/client.js';
import type { components } from '#lib/api/schema.js';
import { handleUnauthorized, readerLogin } from '#lib/reader/requests.js';
import type { Session } from '#lib/session.svelte.js';

type Schema = components['schemas'];
export type AdminReportDetail = Schema['AdminReportDetail'];
export type AdminTargetHistory = Schema['AdminTargetHistory'];
export type AdminLive = AdminReportDetail['live'];
export type AdminAudit = Schema['AdminAuditEntry'];
export type AdminReport = Schema['AdminReport'];
export type AdminAccount = Schema['AdminAccountData'];
export type AdminAction = AdminMutation['action'];

export const actions = {
	resolve: {
		label: 'Закрыть жалобу как обработанную',
		consequence: 'Жалоба получит статус «Обработана».'
	},
	dismiss: { label: 'Отклонить жалобу', consequence: 'Жалоба получит статус «Отклонена».' },
	hide: { label: 'Скрыть', consequence: 'Материал станет недоступен всем, кроме администраторов.' },
	restore: {
		label: 'Восстановить',
		consequence: 'Материал снова станет видим по обычным правилам.'
	},
	block: { label: 'Заблокировать', consequence: 'Вход будет закрыт, а текущие сессии отозваны.' },
	unblock: {
		label: 'Разблокировать',
		consequence:
			'Контент снова станет доступен по обычным правилам. Автопродление не включится, подписчикам придётся оформить подписку заново.'
	}
} satisfies Record<AdminAction, { label: string; consequence: string }>;

export function contentAction(live: AdminLive): 'hide' | 'restore' | null {
	if (!live || !('moderation' in live)) return null;
	// The queue state can come from the parent post or blocked author. Only
	// the explicit moderation timestamp decides whether this item can be restored.
	return live.moderation.hiddenAt ? 'restore' : 'hide';
}

export function accountAction(account: AdminAccount, actorId: string) {
	return {
		action: account.blockedAt ? ('unblock' as const) : ('block' as const),
		// isAdmin is only present in live account data, not in a target card.
		disabled: !account.blockedAt && (account.isAdmin || account.id === actorId)
	};
}

type ActionChoice =
	| { action: 'resolve' | 'dismiss'; id: string }
	| {
			action: 'hide' | 'restore';
			target: AdminTargetRef & { type: 'post' | 'comment' };
			reportId?: string;
	  }
	| {
			action: 'block' | 'unblock';
			target: AdminTargetRef & { type: 'account' };
			reportId?: string;
	  };

export type { ActionChoice };

export function actionRequest(
	choice: ActionChoice,
	reason: string,
	closeAllForTarget: boolean
): AdminMutation {
	if ('id' in choice) return { ...choice, body: { reason, closeAllForTarget } };
	const { reportId, ...action } = choice;
	return { ...action, body: { reason, reportId } };
}

export function targetHref({ type, id }: AdminTargetRef) {
	switch (type) {
		case 'post':
			return resolve('/admin/posts/[id]', { id });
		case 'comment':
			return resolve('/admin/comments/[id]', { id });
		// Admin account paths use stable user IDs. Report submission uses a public nickname.
		case 'account':
			return resolve('/admin/accounts/[id]', { id });
	}
}

export function reportHref(id: string) {
	return resolve('/admin/reports/[id]', { id });
}

export function adminAccessError(error: unknown, session: Session, ownerId: string | undefined) {
	if (handleUnauthorized(error, session, ownerId)) return true;
	if (error instanceof ApiError && error.status === 403 && error.code !== 'csrf') {
		void goto(resolve('/403'), { replaceState: true });
		return true;
	}
	return false;
}

export function adminLogin() {
	return readerLogin(currentPath(page.url));
}

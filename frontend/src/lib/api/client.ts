import type { components, operations } from './schema';

export type User = components['schemas']['User'];
export type AccountSession = components['schemas']['Session'];
export type Profile = components['schemas']['Profile'];
export type ProfileInput = components['schemas']['ProfileInput'];
export type AuthorCategory = components['schemas']['AuthorCategory'];
export type CatalogAuthor = components['schemas']['CatalogAuthor'];
export type CatalogQuery = NonNullable<operations['listAuthors']['parameters']['query']>;
export type ProfileImageKind = operations['uploadProfileImage']['parameters']['path']['kind'];
export type Tier = components['schemas']['Tier'];
export type TierInput = components['schemas']['TierInput'];
export type Post = components['schemas']['Post'];
export type PostInput = components['schemas']['PostInput'];
export type PostFile = components['schemas']['PostFile'];
export type PostSummary = components['schemas']['PostSummary'];
export type PostListItem = components['schemas']['PostListItem'];
export type OwnPostSummary = components['schemas']['OwnPostSummary'];
export type Comment = components['schemas']['Comment'];
export type InteractionSummary = components['schemas']['InteractionSummary'];
export type Subscription = components['schemas']['Subscription'];
export type Payment = components['schemas']['Payment'];
export type PaymentHistory = components['schemas']['PaymentHistory'];
export type FeedPost = components['schemas']['FeedPost'];
export type FeedAuthor = components['schemas']['FeedAuthor'];
export type FeedQuery = NonNullable<operations['feed']['parameters']['query']>;
export type Notification = components['schemas']['Notification'];
export type NotificationCategory = components['schemas']['NotificationCategory'];
export type NotificationPreference = components['schemas']['NotificationPreference'];
export type NotificationQuery = NonNullable<operations['listNotifications']['parameters']['query']>;
export type ReadAllNotificationsInput = components['schemas']['ReadAllNotificationsInput'];
export type UpdateNotificationPreferencesInput =
	components['schemas']['UpdateNotificationPreferencesInput'];
export type OwnPostStatus = Required<
	NonNullable<operations['ownPosts']['parameters']['query']>
>['status'];
export type Analytics = components['schemas']['Analytics'];
export type RegisterInput = components['schemas']['Register'];
export type ReportInput = components['schemas']['ReportInput'];
export type ModerationActionInput = components['schemas']['ModerationActionInput'];
export type CloseReportInput = components['schemas']['CloseReportInput'];
export type AdminReportsQuery = NonNullable<operations['adminReports']['parameters']['query']>;
export type AdminAuditQuery = NonNullable<
	operations['adminModerationAudit']['parameters']['query']
>;
export type ReportTarget =
	| { type: 'post'; id: string }
	| { type: 'comment'; postId: string; id: string }
	| { type: 'account'; nickname: string };
export type AdminTargetRef = {
	type: components['schemas']['ModerationTargetType'];
	id: string;
};
export type AdminMutation =
	| { action: 'resolve' | 'dismiss'; id: string; body: CloseReportInput }
	| {
			action: 'hide' | 'restore';
			target: AdminTargetRef & { type: 'post' | 'comment' };
			body: ModerationActionInput;
	  }
	| {
			action: 'block' | 'unblock';
			target: AdminTargetRef & { type: 'account' };
			body: ModerationActionInput;
	  };
type Result<K extends keyof operations, S extends number> = operations[K] extends {
	responses: Record<S, { content: { 'application/json': infer T } }>;
}
	? T
	: never;

export type TierOrderConflictCode = Result<'reorderTiers', 409>['error']['code'];

export class ApiError extends Error {
	constructor(
		public code: string,
		public status = 0,
		public retryAfter = 0,
		public serverMessage?: string
	) {
		super(code);
	}
}

export const studioAccountFailure = 'studio-account-failure';

type RequestOptions = {
	// Studio bootstrap uses null until it has discovered the current owner.
	expectedUserId?: string | null;
	body?: unknown;
	signal?: AbortSignal;
	method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
	fetcher?: typeof fetch;
	onUploadProgress?: (fraction: number) => void;
};

function upload(
	url: string,
	headers: Headers,
	file: Blob,
	onProgress: (fraction: number) => void,
	signal?: AbortSignal
) {
	return new Promise<Response>((resolve, reject) => {
		signal?.throwIfAborted();
		const xhr = new XMLHttpRequest();
		const abort = () => xhr.abort();
		xhr.open('POST', url);
		xhr.timeout = 10 * 60 * 1000;
		headers.forEach((value, name) => xhr.setRequestHeader(name, value));
		xhr.upload.onprogress = ({ loaded, total, lengthComputable }) => {
			if (lengthComputable && total > 0) onProgress(loaded / total);
		};
		xhr.upload.onload = () => onProgress(1);
		xhr.onload = () => {
			const retryAfter = xhr.getResponseHeader('Retry-After');
			resolve(
				new Response(xhr.responseText || null, {
					status: xhr.status,
					headers: retryAfter ? { 'Retry-After': retryAfter } : undefined
				})
			);
		};
		xhr.onerror = () => reject(new ApiError('network'));
		xhr.ontimeout = xhr.onerror;
		xhr.onabort = () => reject(signal?.reason);
		xhr.onloadend = () => signal?.removeEventListener('abort', abort);
		signal?.addEventListener('abort', abort, { once: true });
		xhr.send(file);
	});
}

const pendingCsrf = new WeakMap<typeof fetch, Promise<Result<'csrf', 200>>>();

function sharedCsrf(fetcher: typeof fetch) {
	const pending = pendingCsrf.get(fetcher);
	if (pending) return pending;
	const response = request<Result<'csrf', 200>>('/auth/csrf', { fetcher }).finally(() => {
		pendingCsrf.delete(fetcher);
	});
	pendingCsrf.set(fetcher, response);
	return response;
}

function retryAfterSeconds(header: string | null) {
	if (!header) return 0;
	if (/^\d+$/.test(header)) return Number(header);
	return Math.max(0, Math.ceil((Date.parse(header) - Date.now()) / 1000)) || 0;
}

async function request<T>(
	path: string,
	{
		body,
		expectedUserId,
		signal,
		method = body === undefined ? 'GET' : 'POST',
		fetcher = fetch,
		onUploadProgress
	}: RequestOptions = {}
): Promise<T> {
	signal?.throwIfAborted();
	const headers = new Headers({ Accept: 'application/json' });
	if (expectedUserId != null) headers.set('X-Expected-User-ID', expectedUserId);
	const rawBody = body instanceof Blob ? body : undefined;
	if (method !== 'GET') {
		// Bootstrap and mutations can run concurrently before the browser has a CSRF cookie.
		const csrf = await sharedCsrf(fetcher);
		signal?.throwIfAborted();
		headers.set('X-CSRF-Token', csrf.token);
		if (body !== undefined) {
			headers.set(
				'Content-Type',
				onUploadProgress ? 'application/octet-stream' : (rawBody?.type ?? 'application/json')
			);
		}
	}
	let response: Response;
	try {
		const url = `/api/v1${path}`;
		response =
			rawBody && onUploadProgress
				? await upload(url, headers, rawBody, onUploadProgress, signal)
				: await fetcher(url, {
						method,
						credentials: 'same-origin',
						cache: 'no-store',
						headers,
						body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
						signal: signal
							? AbortSignal.any([signal, AbortSignal.timeout(15000)])
							: AbortSignal.timeout(15000)
					});
	} catch (error) {
		if (signal?.aborted) throw error;
		throw new ApiError('network');
	}
	if (!response.ok) {
		const payload: components['schemas']['Error'] | null = await response.json().catch(() => null);
		const code = payload?.error?.code ?? 'unavailable';
		if (
			typeof window !== 'undefined' &&
			expectedUserId !== undefined &&
			(response.status === 401 || code === 'account_changed')
		) {
			window.dispatchEvent(new CustomEvent(studioAccountFailure, { detail: expectedUserId }));
		}
		throw new ApiError(
			code,
			response.status,
			retryAfterSeconds(response.headers.get('Retry-After')),
			payload?.error?.message
		);
	}
	try {
		return await response.json();
	} catch {
		throw new ApiError('unavailable');
	}
}

function withQuery(path: string, params: Record<string, string | number | boolean | undefined>) {
	const query = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined) query.set(key, String(value));
	}
	return query.size ? `${path}?${query}` : path;
}

const adminTargetPaths = { post: 'posts', comment: 'comments', account: 'accounts' } as const;

export const api = {
	csrf: () => sharedCsrf(fetch),
	me: () => request<Result<'me', 200>>('/me'),
	changePassword: (body: components['schemas']['ChangePasswordInput']) =>
		request<Result<'changePassword', 200>>('/me/password', { body }),
	listSessions: (signal?: AbortSignal) =>
		request<Result<'listSessions', 200>>('/me/sessions', { signal }),
	revokeSession: (id: operations['revokeSession']['parameters']['path']['id']) =>
		request<Result<'revokeSession', 200>>(`/me/sessions/${encodeURIComponent(id)}`, {
			method: 'DELETE'
		}),
	revokeOtherSessions: () =>
		request<Result<'revokeOtherSessions', 200>>('/me/sessions/revoke-others', { method: 'POST' }),
	requestEmailChange: (body: components['schemas']['RequestEmailChangeInput']) =>
		request<Result<'requestEmailChange', 202>>('/me/email', { body }),
	confirmEmailChange: (token: string) =>
		request<Result<'confirmEmailChange', 200>>('/auth/confirm-email-change', { body: { token } }),
	cancelEmailChange: () =>
		request<Result<'cancelEmailChange', 200>>('/me/email-change', { method: 'DELETE' }),
	deleteAccount: (body: components['schemas']['DeleteAccountInput']) =>
		request<Result<'deleteAccount', 200>>('/me', { body, method: 'DELETE' }),
	logout: () => request<Result<'logout', 200>>('/auth/logout', { body: {} }),
	register: (input: RegisterInput) =>
		request<Result<'register', 202>>('/auth/register', { body: input }),
	login: (input: { email: string; password: string }) =>
		request<Result<'login', 200>>('/auth/login', { body: input }),
	resend: (body: components['schemas']['ResendVerification']) =>
		request<Result<'resendVerification', 202>>('/auth/resend-verification', { body }),
	changeUnverifiedEmail: (
		input: operations['changeUnverifiedEmail']['requestBody']['content']['application/json']
	) =>
		request<Result<'changeUnverifiedEmail', 202>>('/auth/change-unverified-email', { body: input }),
	forgot: (email: string) =>
		request<Result<'forgotPassword', 202>>('/auth/forgot-password', { body: { email } }),
	preview: (token: string) =>
		request<Result<'previewVerification', 200>>('/auth/verify-email/preview', { body: { token } }),
	verify: (token: string) =>
		request<Result<'verifyEmail', 200>>('/auth/verify-email', { body: { token } }),
	reset: (token: string, password: string) =>
		request<Result<'resetPassword', 200>>('/auth/reset-password', { body: { token, password } }),
	ownProfile: (options?: Pick<RequestOptions, 'fetcher' | 'expectedUserId' | 'signal'>) =>
		request<Result<'ownProfile', 200>>('/me/profile', options),
	saveProfile: (expectedUserId: string, input: ProfileInput) =>
		request<Result<'saveProfile', 200>>('/me/profile', {
			expectedUserId,
			body: input,
			method: 'PUT'
		}),
	uploadProfileImage: (expectedUserId: string, kind: ProfileImageKind, image: Blob) =>
		request<Result<'uploadProfileImage', 200>>(`/me/profile/images/${kind}`, {
			expectedUserId,
			body: image,
			method: 'PUT'
		}),
	removeProfileImage: (expectedUserId: string, kind: ProfileImageKind) =>
		request<Result<'removeProfileImage', 200>>(`/me/profile/images/${kind}`, {
			expectedUserId,
			method: 'DELETE'
		}),
	ownTiers: (expectedUserId: string, fetcher?: typeof fetch) =>
		request<Result<'ownTiers', 200>>('/me/tiers', { expectedUserId, fetcher }),
	createTier: (expectedUserId: string, input: TierInput) =>
		request<Result<'createTier', 201>>('/me/tiers', { expectedUserId, body: input }),
	updateTier: (expectedUserId: string, id: string, input: TierInput) =>
		request<Result<'updateTier', 200>>(`/me/tiers/${encodeURIComponent(id)}`, {
			expectedUserId,
			body: input,
			method: 'PUT'
		}),
	archiveTier: (expectedUserId: string, id: string) =>
		request<Result<'archiveTier', 200>>(`/me/tiers/${encodeURIComponent(id)}/archive`, {
			expectedUserId,
			method: 'POST'
		}),
	deleteTier: (expectedUserId: string, id: string) =>
		request<Result<'deleteTier', 200>>(`/me/tiers/${encodeURIComponent(id)}`, {
			expectedUserId,
			method: 'DELETE'
		}),
	reorderTiers: (
		expectedUserId: string,
		body: operations['reorderTiers']['requestBody']['content']['application/json']
	) =>
		request<Result<'reorderTiers', 200>>('/me/tiers/order', {
			expectedUserId,
			body,
			method: 'PUT'
		}),
	ownPosts: (
		expectedUserId: string,
		{
			offset = 0,
			status,
			fetcher
		}: { offset?: number; status?: OwnPostStatus; fetcher?: typeof fetch } = {}
	) => {
		const query = new URLSearchParams();
		if (offset) query.set('offset', String(offset));
		if (status) query.set('status', status);
		return request<Result<'ownPosts', 200>>(query.size ? `/me/posts?${query}` : '/me/posts', {
			expectedUserId,
			fetcher
		});
	},
	ownPost: (expectedUserId: string, id: string, fetcher?: typeof fetch, signal?: AbortSignal) =>
		request<Result<'ownPost', 200>>(`/me/posts/${encodeURIComponent(id)}`, {
			expectedUserId,
			fetcher,
			signal
		}),
	createPost: (expectedUserId: string, input: PostInput) =>
		request<Result<'createPost', 201>>('/me/posts', { expectedUserId, body: input }),
	updatePost: (expectedUserId: string, id: string, input: PostInput) =>
		request<Result<'updatePost', 200>>(`/me/posts/${encodeURIComponent(id)}`, {
			expectedUserId,
			body: input,
			method: 'PUT'
		}),
	publishPost: (expectedUserId: string, id: string) =>
		request<Result<'publishPost', 200>>(`/me/posts/${encodeURIComponent(id)}/publish`, {
			expectedUserId,
			body: {}
		}),
	unpublishPost: (expectedUserId: string, id: string) =>
		request<Result<'unpublishPost', 200>>(`/me/posts/${encodeURIComponent(id)}/unpublish`, {
			expectedUserId,
			body: {}
		}),
	uploadPostMedia: (
		expectedUserId: string,
		id: string,
		{ kind, filename }: operations['uploadPostMedia']['parameters']['query'],
		file: File,
		onUploadProgress: (fraction: number) => void,
		signal: AbortSignal
	) =>
		request<Result<'uploadPostMedia', 201>>(
			`/me/posts/${encodeURIComponent(id)}/media?kind=${encodeURIComponent(kind)}&filename=${encodeURIComponent(filename)}`,
			{ expectedUserId, body: file, onUploadProgress, signal }
		),
	detachPostMedia: (expectedUserId: string, id: string, mediaId: string, signal?: AbortSignal) =>
		request<Result<'detachPostMedia', 200>>(
			`/me/posts/${encodeURIComponent(id)}/media/${encodeURIComponent(mediaId)}`,
			{ expectedUserId, method: 'DELETE', signal }
		),
	headPostMedia: async (url: string, signal: AbortSignal) => {
		const response = await fetch(url, {
			method: 'HEAD',
			credentials: 'same-origin',
			cache: 'no-store',
			signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
		});
		return response.status;
	},
	deletePost: (expectedUserId: string, id: string) =>
		request<Result<'deletePost', 200>>(`/me/posts/${encodeURIComponent(id)}`, {
			expectedUserId,
			method: 'DELETE'
		}),
	analytics: (
		expectedUserId: string,
		fetcher?: typeof fetch,
		period?: operations['analytics']['parameters']['query']
	) =>
		request<Result<'analytics', 200>>(
			period ? `/me/analytics?${new URLSearchParams(period)}` : '/me/analytics',
			{ expectedUserId, fetcher }
		),
	authors: (query: CatalogQuery, signal?: AbortSignal) => {
		const params = new URLSearchParams();
		for (const [key, value] of Object.entries(query)) {
			if (value !== undefined) params.set(key, String(value));
		}
		return request<Result<'listAuthors', 200>>(`/authors?${params}`, { signal });
	},
	author: (nickname: string, signal?: AbortSignal) =>
		request<Result<'publicAuthor', 200>>(`/authors/${encodeURIComponent(nickname)}`, { signal }),
	authorPosts: (nickname: string, offset: number, signal?: AbortSignal) =>
		request<Result<'authorPosts', 200>>(
			`/authors/${encodeURIComponent(nickname)}/posts?${new URLSearchParams({ offset: String(offset) })}`,
			{ signal }
		),
	post: (id: string, signal?: AbortSignal) =>
		request<Result<'getPost', 200>>(`/posts/${encodeURIComponent(id)}`, { signal }),
	discussion: (id: string, signal: AbortSignal, before?: string) =>
		request<Result<'discussion', 200>>(
			`/posts/${encodeURIComponent(id)}/discussion${before ? `?${new URLSearchParams({ before })}` : ''}`,
			{ signal }
		),
	setPostLike: (id: string, liked: boolean, signal: AbortSignal) =>
		request<Result<'likePost', 200> | Result<'unlikePost', 200>>(
			`/posts/${encodeURIComponent(id)}/like`,
			{ method: liked ? 'PUT' : 'DELETE', signal }
		),
	createComment: (id: string, body: string, signal: AbortSignal) =>
		request<Result<'createComment', 201>>(`/posts/${encodeURIComponent(id)}/comments`, {
			body: { body },
			signal
		}),
	deleteComment: (id: string, commentId: string, signal: AbortSignal) =>
		request<Result<'deleteComment', 200>>(
			`/posts/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`,
			{ method: 'DELETE', signal }
		),
	report: (target: ReportTarget, body: ReportInput, signal: AbortSignal) => {
		const options = { body, signal };
		switch (target.type) {
			case 'account':
				return request<Result<'reportAuthor', 202>>(
					`/authors/${encodeURIComponent(target.nickname)}/report`,
					options
				);
			case 'post':
				return request<Result<'reportPost', 202>>(
					`/posts/${encodeURIComponent(target.id)}/report`,
					options
				);
			case 'comment':
				return request<Result<'reportComment', 202>>(
					`/posts/${encodeURIComponent(target.postId)}/comments/${encodeURIComponent(target.id)}/report`,
					options
				);
		}
	},
	adminStatus: (signal: AbortSignal) =>
		request<Result<'adminStatus', 200>>('/admin/status', { signal }),
	adminReports: (query: AdminReportsQuery, signal: AbortSignal) =>
		request<Result<'adminReports', 200>>(withQuery('/admin/reports', query), { signal }),
	adminReport: (id: string, signal: AbortSignal) =>
		request<Result<'adminReport', 200>>(`/admin/reports/${encodeURIComponent(id)}`, { signal }),
	adminPost: (id: string, signal: AbortSignal) =>
		request<Result<'adminPost', 200>>(`/admin/posts/${encodeURIComponent(id)}`, { signal }),
	adminComment: (id: string, signal: AbortSignal) =>
		request<Result<'adminComment', 200>>(`/admin/comments/${encodeURIComponent(id)}`, { signal }),
	adminAccount: (id: string, signal: AbortSignal) =>
		request<Result<'adminAccount', 200>>(`/admin/accounts/${encodeURIComponent(id)}`, { signal }),
	adminAudit: (query: AdminAuditQuery, signal: AbortSignal) =>
		request<Result<'adminModerationAudit', 200>>(withQuery('/admin/audit', query), { signal }),
	adminAction: (mutation: AdminMutation, signal: AbortSignal) => {
		const { action, body } = mutation;
		if ('id' in mutation) {
			return request<Result<'adminResolveReport' | 'adminDismissReport', 200>>(
				`/admin/reports/${encodeURIComponent(mutation.id)}/${action}`,
				{ body, signal }
			);
		}
		const { type, id } = mutation.target;
		return request<
			Result<
				| 'adminHidePost'
				| 'adminRestorePost'
				| 'adminHideComment'
				| 'adminRestoreComment'
				| 'adminBlockAccount'
				| 'adminUnblockAccount',
				200
			>
		>(`/admin/${adminTargetPaths[type]}/${encodeURIComponent(id)}/${action}`, { body, signal });
	},
	feed: (query: FeedQuery, signal: AbortSignal) =>
		request<Result<'feed', 200>>(withQuery('/me/feed', query), { signal }),
	feedAuthors: (signal: AbortSignal) =>
		request<Result<'feedAuthors', 200>>('/me/feed/authors', { signal }),
	notifications: (query: NotificationQuery, signal: AbortSignal) =>
		request<Result<'listNotifications', 200>>(withQuery('/me/notifications', query), { signal }),
	notificationSummary: (signal: AbortSignal) =>
		request<Result<'notificationSummary', 200>>('/me/notifications/summary', { signal }),
	readNotification: (id: Notification['id'], signal: AbortSignal) =>
		request<Result<'readNotification', 200>>(`/me/notifications/${encodeURIComponent(id)}/read`, {
			method: 'POST',
			signal
		}),
	readAllNotifications: (body: ReadAllNotificationsInput, signal: AbortSignal) =>
		request<Result<'readAllNotifications', 200>>('/me/notifications/read-all', { body, signal }),
	deleteNotification: (id: Notification['id'], signal: AbortSignal) =>
		request<Result<'deleteNotification', 200>>(`/me/notifications/${encodeURIComponent(id)}`, {
			method: 'DELETE',
			signal
		}),
	notificationPreferences: (signal: AbortSignal) =>
		request<Result<'getNotificationPreferences', 200>>('/me/notification-preferences', { signal }),
	updateNotificationPreferences: (body: UpdateNotificationPreferencesInput, signal: AbortSignal) =>
		request<Result<'updateNotificationPreferences', 200>>('/me/notification-preferences', {
			method: 'PUT',
			body,
			signal
		}),
	payments: (offset: number, signal: AbortSignal) =>
		request<Result<'payments', 200>>(
			`/me/payments?${new URLSearchParams({ offset: String(offset) })}`,
			{ signal }
		),
	subscriptions: (offset: number, signal?: AbortSignal) =>
		request<Result<'subscriptions', 200>>(
			`/me/subscriptions?${new URLSearchParams({ offset: String(offset) })}`,
			{ signal }
		),
	cancelSubscription: (id: string, signal: AbortSignal) =>
		request<Result<'cancelSubscription', 200>>(
			`/me/subscriptions/${encodeURIComponent(id)}/cancel`,
			{
				method: 'POST',
				signal
			}
		),
	changeSubscriptionTier: (
		id: string,
		body: operations['changeSubscriptionTier']['requestBody']['content']['application/json'],
		signal: AbortSignal
	) =>
		request<Result<'changeSubscriptionTier', 200>>(
			`/me/subscriptions/${encodeURIComponent(id)}/tier`,
			{
				method: 'PUT',
				body,
				signal
			}
		),
	checkout: (
		body: operations['checkout']['requestBody']['content']['application/json'],
		signal?: AbortSignal
	) => request<Result<'checkout', 202>>('/billing/checkout', { body, signal }),
	payment: (id: string, signal?: AbortSignal) =>
		request<Result<'payment', 200>>(`/me/payments/${encodeURIComponent(id)}`, { signal })
};

export function errorMessage(error: unknown): string {
	if (!(error instanceof ApiError)) return 'Не удалось выполнить запрос. Попробуйте ещё раз.';
	if (error.status === 429)
		return `Слишком много попыток. Повторите примерно через ${Math.max(1, Math.ceil((error.retryAfter || 900) / 60))} мин.`;
	const messages: Record<string, string> = {
		email_exists: 'Этот email уже зарегистрирован. Войдите или укажите другой адрес.',
		nickname_exists: 'Этот никнейм уже занят. Попробуйте другой.',
		credentials: 'Неверный email или пароль. Проверьте данные и попробуйте снова.',
		email_unverified: 'Сначала подтвердите email. Если письмо не пришло, запросите новое.',
		// No support address is configured for the application.
		account_blocked: 'Аккаунт заблокирован. Если считаете это ошибкой, обратитесь в поддержку.',
		email_already_verified: 'Этот email уже подтверждён. Войдите в аккаунт.',
		invalid_token: 'Ссылка недействительна или срок её действия истёк. Запросите новое письмо.',
		password_unchanged: 'Придумайте пароль, который отличается от текущего.',
		current_password_invalid: 'Неверный текущий пароль.',
		email_unchanged: 'Укажите адрес, который отличается от текущего.',
		email_taken: 'Этот адрес уже используется.',
		confirmation_mismatch: 'Введите ваш ник из настроек аккаунта.',
		pending_payments: 'Есть незавершённые платежи. Дождитесь их обработки и повторите.',
		admin_cannot_delete: 'Администратор не может удалить аккаунт самостоятельно.',
		validation: 'Проверьте заполненные поля и попробуйте снова.',
		invalid_nickname: 'Никнейм: от 3 до 30 латинских букв, цифр, знаков _ или -.',
		tier_limit: 'Можно создать не более 50 активных уровней.',
		tier_order_locked: 'Позицию используемого уровня менять нельзя.',
		payments_disabled: 'Оплата пока недоступна.',
		price_changed: 'Цена изменилась. Обновите страницу, чтобы увидеть новую сумму.',
		tier_unavailable: 'Уровень больше недоступен. Обновите страницу.',
		checkout_terms_conflict: 'У вас есть незавершённый платёж с другими условиями.',
		subscription_active: 'У вас уже есть действующая подписка на этого автора.',
		invalid_price: 'Минимальная сумма оплаты — 1 ₽.',
		own_subscription: 'Вы смотрите свой профиль.',
		file_too_large: 'Размер файла не должен превышать 100 МБ.',
		invalid_file: 'Проверьте формат файла или загрузите его с типом «Вложение».',
		storage_unavailable: 'Хранилище временно недоступно. Попробуйте позже.',
		forbidden: 'Недостаточно прав.',
		csrf: 'Не удалось проверить запрос. Обновите страницу и повторите попытку.',
		network: 'Нет связи с сервером. Проверьте подключение и попробуйте ещё раз.'
	};
	return messages[error.code] ?? 'Сервис временно недоступен. Попробуйте ещё раз чуть позже.';
}

import { createContext, onDestroy } from 'svelte';
import {
	ApiError,
	api,
	type Profile,
	type ProfileImageKind,
	type ProfileInput,
	type User
} from '#lib/api/client.js';
import { safeReturnPath } from '#lib/auth/navigation.js';
import { FeedCache } from '#lib/reader/feed-cache.js';
import { NotificationStore } from '#lib/notifications/store.svelte.js';
import { handleUnauthorized } from '#lib/reader/requests.js';

type Verification = {
	email: string;
	resendAt: number;
	sent: boolean;
	next?: string;
};
const verificationKey = 'etheyl.verification';

export class Session {
	user = $state.raw<User | null>(null);
	profile = $state.raw<Profile | null | undefined>();
	profileIssue = $state(false);
	ready = $state(false);
	loggingOut = $state(false);
	refreshIssue = $state.raw<unknown>();
	verification = $state.raw<Verification | null>(null);
	verified = $state(false);
	readerPaymentsEnabled = $state<boolean>();
	readonly readerFeed = new FeedCache();
	readonly notifications = new NotificationStore((owner) => {
		handleUnauthorized(new ApiError('unauthorized', 401), this, owner);
	});
	studioStatus = $state<'ready' | 'pending' | 'retry'>('ready');
	#revision = 0;
	#accountRevision = 0;
	#profileRequest?: AbortController;
	#csrfBootstrap?: Promise<void>;
	#studioRevision = 0;
	#studioRecovery?: { ownerId: string | undefined };
	#lastStudioRecoveryOwner?: string;

	constructor(
		private invalidateStudio: () => Promise<void>,
		private loadedStudioOwner: () => string | undefined,
		private sessionExpired: () => void = () => {}
	) {}

	restoreVerification() {
		if (this.verification) return;
		try {
			const saved: unknown = JSON.parse(sessionStorage.getItem(verificationKey) ?? 'null');
			if (
				saved &&
				typeof saved === 'object' &&
				'email' in saved &&
				typeof saved.email === 'string' &&
				'resendAt' in saved &&
				typeof saved.resendAt === 'number' &&
				Number.isFinite(saved.resendAt) &&
				'sent' in saved &&
				typeof saved.sent === 'boolean'
			) {
				this.verification = {
					email: saved.email,
					resendAt: saved.resendAt,
					sent: saved.sent,
					next:
						'next' in saved && typeof saved.next === 'string'
							? safeReturnPath(saved.next)
							: undefined
				};
			}
		} catch {
			// The current page still works when browser storage is unavailable.
		}
	}

	setVerification(email: string, sent = false, delay = 60, next?: string) {
		this.restoreVerification();
		const address = email.trim().toLowerCase();
		const previous = this.verification?.email === address ? this.verification : null;
		this.verification = {
			email: address,
			resendAt: sent ? Date.now() + delay * 1000 : (previous?.resendAt ?? 0),
			sent: sent || !!previous?.sent,
			next: safeReturnPath(next) ?? previous?.next
		};
		this.saveVerification();
	}

	waitForResend(seconds: number) {
		if (!this.verification) return;
		this.verification = { ...this.verification, resendAt: Date.now() + seconds * 1000 };
		this.saveVerification();
	}

	private saveVerification() {
		try {
			if (this.verification)
				sessionStorage.setItem(verificationKey, JSON.stringify(this.verification));
			else sessionStorage.removeItem(verificationKey);
		} catch {
			// Keep the state in this browser tab's component context as a fallback.
		}
	}

	setUser(user: User | null) {
		this.#revision++;
		const changed = this.user?.id !== user?.id;
		const initialStudioOwner = this.verified ? undefined : this.loadedStudioOwner();
		const reloadStudio =
			initialStudioOwner === undefined ? changed : initialStudioOwner !== user?.id;
		this.user = user;
		this.refreshIssue = undefined;
		this.verified = true;
		this.ready = true;
		if (user) {
			this.verification = null;
			this.saveVerification();
		}
		const recovery = this.#studioRecovery;
		this.#studioRecovery = undefined;
		if (changed) {
			this.notifications.setOwner(undefined);
			this.#accountRevision++;
			this.#profileRequest?.abort();
			this.#profileRequest = undefined;
			this.profile = undefined;
			this.profileIssue = false;
			this.readerFeed.setOwner(user?.id);
			this.resetReaderCache();
			this.#lastStudioRecoveryOwner = undefined;
			if (user) void this.#loadProfile(user.id);
		} else if (recovery) {
			// A repeated rejection with the same verified account should offer a manual retry.
			if (recovery.ownerId !== undefined && recovery.ownerId === this.#lastStudioRecoveryOwner) {
				this.studioStatus = 'retry';
				return;
			}
			this.#lastStudioRecoveryOwner = recovery.ownerId;
		}
		if (!this.loggingOut && (reloadStudio || recovery)) void this.#reloadStudio();
	}

	async #loadProfile(userId: string) {
		this.#profileRequest?.abort();
		const request = new AbortController();
		this.#profileRequest = request;
		this.profileIssue = false;
		try {
			const { ownerId, profile } = await api.ownProfile({ signal: request.signal });
			if (request.signal.aborted) return;
			if (ownerId === userId && (!profile || profile.id === userId)) this.profile = profile;
			else this.profileIssue = true;
		} catch {
			if (!request.signal.aborted) this.profileIssue = true;
		} finally {
			if (this.#profileRequest === request) this.#profileRequest = undefined;
		}
	}

	retryProfile() {
		if (this.user) return this.#loadProfile(this.user.id);
	}

	async #mutateProfile(mutate: () => Promise<{ profile: Profile }>) {
		const account = this.#accountRevision;
		const { profile } = await mutate();
		if (this.#accountRevision === account && this.user?.id === profile.id) {
			this.#profileRequest?.abort();
			this.profile = profile;
			this.profileIssue = false;
			if (this.user.nickname !== profile.nickname) {
				// A /me read started before the write can still have the previous nickname.
				this.#revision++;
				this.user = { ...this.user, nickname: profile.nickname };
			}
		}
		return profile;
	}

	saveProfile(ownerId: string, input: ProfileInput) {
		return this.#mutateProfile(() => api.saveProfile(ownerId, input));
	}

	changeProfileImage(ownerId: string, kind: ProfileImageKind, image?: Blob) {
		return this.#mutateProfile(() =>
			image ? api.uploadProfileImage(ownerId, kind, image) : api.removeProfileImage(ownerId, kind)
		);
	}

	async logout(navigateHome: () => Promise<void>) {
		if (this.loggingOut) return;
		this.loggingOut = true;
		try {
			await api.logout();
			this.clearAccount();
			await navigateHome();
		} finally {
			this.loggingOut = false;
		}
	}

	clearAccount() {
		this.notifications.setOwner(undefined);
		if (!this.user) this.resetReaderCache();
		this.verification = null;
		this.saveVerification();
		this.setUser(null);
	}

	resetReaderCache() {
		this.readerFeed.clear();
		this.readerPaymentsEnabled = undefined;
	}

	async #reloadStudio() {
		const revision = ++this.#studioRevision;
		this.studioStatus = 'pending';
		try {
			await this.invalidateStudio();
			if (revision === this.#studioRevision) this.studioStatus = 'ready';
		} catch {
			if (revision === this.#studioRevision) this.studioStatus = 'retry';
		}
	}

	recheckStudio(ownerId?: string) {
		if (this.loggingOut) return;
		if (this.verified && ownerId !== undefined && ownerId !== this.user?.id) return;
		if (this.#studioRecovery && this.studioStatus === 'pending') return;
		// A private request can fail while invalidation is still loading child data.
		this.#studioRevision++;
		this.#studioRecovery = { ownerId };
		this.studioStatus = 'pending';
		void this.refresh();
	}

	isStudioOwner(ownerId: string) {
		return this.studioStatus === 'ready' && this.user?.id === ownerId;
	}

	async refresh() {
		if (this.loggingOut) return;
		const revision = ++this.#revision;
		try {
			this.#csrfBootstrap ??= api.csrf().then(
				() => undefined,
				() => undefined
			);
			await this.#csrfBootstrap;
			if (revision !== this.#revision || this.loggingOut) return;
			const { user } = await api.me();
			// A response started before login/logout must not replace the new session.
			if (revision !== this.#revision || this.loggingOut) return;
			const expired = this.user && !user && this.#studioRecovery;
			this.setUser(user);
			this.notifications.setOwner(user?.id);
			if (expired) this.sessionExpired();
		} catch (error) {
			if (revision === this.#revision && !this.loggingOut) {
				if (error instanceof ApiError && error.status === 401) {
					const expired = this.user !== null;
					this.setUser(null);
					if (expired) this.sessionExpired();
					return;
				}
				this.refreshIssue = error;
				this.ready = true;
				if (this.#studioRecovery) this.studioStatus = 'retry';
			}
		}
	}
}

export const [getSession, setSession] = createContext<Session>();

export function studioEditorIsActive(ownerId: string) {
	const session = getSession();
	let mounted = true;
	onDestroy(() => (mounted = false));
	return () => mounted && session.isStudioOwner(ownerId);
}

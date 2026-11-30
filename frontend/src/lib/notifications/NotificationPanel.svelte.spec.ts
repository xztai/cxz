import ToastProvider from '#lib/toast/ToastProvider.svelte';
import '../../routes/layout.css';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { api, ApiError, type Notification } from '#lib/api/client.js';
import { notification } from './fixtures.js';
import NotificationBell from './NotificationBell.svelte';
import { NotificationStore } from './store.svelte.js';

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock('#lib/session.svelte.js', () => ({ getSession }));
vi.mock('$app/navigation', () => ({ afterNavigate: vi.fn(), goto: vi.fn() }));
vi.mock('$app/state', () => ({ page: { route: { id: '/' } } }));

const owner = '1';
let store: NotificationStore;

beforeEach(async () => {
	await page.viewport(1280, 900);
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
	store = new NotificationStore(vi.fn());
	store.setOwner(owner);
	getSession.mockReturnValue({ notifications: store });
});

afterEach(() => {
	store.setOwner(undefined);
	vi.restoreAllMocks();
	vi.useRealTimers();
});

async function mount() {
	const screen = await render(NotificationBell, { owner }, { wrapper: ToastProvider });
	const bell = screen.getByRole('button', { name: /^Уведомления/ }).element() as HTMLButtonElement;
	const panel = document.getElementById(bell.getAttribute('aria-controls')!)!;
	return {
		bell,
		panel,
		toggle: () => flushSync(() => bell.click()),
		body: () => panel.querySelector('.panel-body')!,
		skeleton: () => panel.querySelector('.skeleton'),
		markAll: () => panel.querySelector<HTMLButtonElement>('.heading button')!
	};
}

function listAfter(delay: number, notifications: Notification[] = []) {
	return () =>
		new Promise<Awaited<ReturnType<typeof api.notifications>>>((resolve) =>
			setTimeout(() => resolve({ notifications, nextCursor: null }), delay)
		);
}

async function advance(ms: number) {
	await vi.advanceTimersByTimeAsync(ms);
	flushSync();
}

it('shows a fast empty response without ever rendering the skeleton', async () => {
	const list = vi.spyOn(api, 'notifications').mockImplementation(listAfter(149));
	const { panel, body, toggle, skeleton, markAll } = await mount();
	const observedSkeletons: Element[] = [];
	const observer = new MutationObserver((records) => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (!(node instanceof Element)) continue;
				const added = node.matches('.skeleton') ? node : node.querySelector('.skeleton');
				if (added) observedSkeletons.push(added);
			}
		}
	});
	observer.observe(panel, { childList: true, subtree: true });
	try {
		toggle();
		expect(body()).toHaveAttribute('aria-busy', 'true');
		expect(skeleton()).toBeNull();
		await advance(149);
		expect(body().textContent).toContain('Уведомлений пока нет');
		expect(body()).toHaveAttribute('aria-busy', 'false');
		expect(markAll()).toHaveAttribute('aria-disabled', 'true');
		await advance(301);
		expect(observedSkeletons).toEqual([]);
		expect(list).toHaveBeenCalledOnce();
	} finally {
		observer.disconnect();
	}
});

it('holds a slow skeleton for 300 ms and keeps the empty panel and footer the same size', async () => {
	vi.spyOn(api, 'notifications').mockImplementation(listAfter(200));
	const { panel, body, toggle, skeleton } = await mount();
	const dimensions = () => [
		panel.getBoundingClientRect().height,
		body().getBoundingClientRect().height,
		panel.querySelector('.footer-link')!.getBoundingClientRect().top
	];
	toggle();
	const initial = dimensions();
	expect(initial[1]).toBe(128);
	await advance(149);
	expect(skeleton()).toBeNull();
	await advance(1);
	expect(skeleton()).toBeVisible();
	expect(dimensions()).toEqual(initial);
	expect(body().querySelector('[aria-live], [role="status"], [role="alert"]')).toBeNull();
	await advance(299);
	expect(skeleton()).toBeVisible();
	expect(body()).toHaveAttribute('aria-busy', 'true');
	await advance(1);
	expect(skeleton()).toBeNull();
	expect(body()).toHaveAttribute('aria-busy', 'false');
	expect(body().textContent).toContain('Уведомлений пока нет');
	expect(dimensions()).toEqual(initial);
});

it('shows the cached rows on reopen and quietly replaces them when the response differs', async () => {
	const list = vi
		.spyOn(api, 'notifications')
		.mockImplementationOnce(listAfter(80, [notification()]))
		.mockImplementationOnce(listAfter(500, [notification({ type: 'email_changed', read: true })]));
	const readAll = vi.spyOn(api, 'readAllNotifications');
	const { body, toggle, skeleton, markAll } = await mount();
	toggle();
	await advance(80);
	expect(body().textContent).toContain('Пароль был изменён');
	expect(markAll()).toHaveAttribute('aria-disabled', 'false');
	toggle();
	toggle();
	expect(list).toHaveBeenCalledTimes(2);
	expect(body().textContent).toContain('Пароль был изменён');
	expect(body()).toHaveAttribute('aria-busy', 'true');
	expect(markAll()).toHaveAttribute('aria-disabled', 'true');
	flushSync(() => markAll().click());
	expect(readAll).not.toHaveBeenCalled();
	await advance(450);
	expect(skeleton()).toBeNull();
	expect(body().textContent).toContain('Пароль был изменён');
	await advance(50);
	expect(body().textContent).toContain('Email изменён');
	expect(body()).toHaveAttribute('aria-busy', 'false');
	expect(markAll()).toHaveAttribute('aria-disabled', 'true');
});

it('keeps the panel open when retrying a load failure', async () => {
	const list = vi
		.spyOn(api, 'notifications')
		.mockRejectedValueOnce(new ApiError('unavailable', 503))
		.mockImplementationOnce(listAfter(80));
	const { bell, body, toggle } = await mount();
	toggle();
	await advance(0);
	const retry = body().querySelector('button')!;
	expect(retry).toBeVisible();
	expect(body().getBoundingClientRect().height).toBe(128);
	expect(body().querySelector('[aria-live], [role="alert"]')).toBeNull();
	retry.focus();
	flushSync(() => retry.click());
	await advance(80);
	expect(bell).toHaveAttribute('aria-expanded', 'true');
	expect(body().textContent).toContain('Уведомлений пока нет');
	expect(list).toHaveBeenCalledTimes(2);
});

it.each([0, 100])(
	'shares a hover prefetch that started %i ms before opening',
	async (headStart) => {
		const list = vi.spyOn(api, 'notifications').mockImplementation(listAfter(80));
		const { bell, body, toggle, skeleton } = await mount();
		const hover = () => bell.dispatchEvent(new PointerEvent('pointerenter'));
		hover();
		await advance(headStart);
		bell.focus();
		hover();
		toggle();
		await advance(100);
		expect(body().textContent).toContain('Уведомлений пока нет');
		expect(skeleton()).toBeNull();
		expect(list).toHaveBeenCalledOnce();

		toggle();
		await advance(15_000 - headStart - 101);
		hover();
		expect(list).toHaveBeenCalledOnce();
		await advance(1);
		hover();
		expect(list).toHaveBeenCalledTimes(2);
	}
);

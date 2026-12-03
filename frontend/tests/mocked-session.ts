import { test as base } from '@playwright/test';

export const test = base.extend({
	context: async ({ context }, use) => {
		// A real 401 would invalidate the simulated session and restart navigation.
		await context.route('**/api/v1/**', (route) => route.abort());
		await context.route('**/api/v1/me/notifications/summary', (route) =>
			route.fulfill({ json: { unreadCount: 0 } })
		);
		await context.route(/\/api\/v1\/me\/notifications(?:\?|$)/, (route) =>
			route.fulfill({ json: { notifications: [], nextCursor: null } })
		);
		await use(context);
	}
});

export const readerTabs = {
	feed: { path: '/(reader)/feed', label: 'Лента' },
	subscriptions: { path: '/(reader)/subscriptions', label: 'Мои подписки' },
	payments: { path: '/(reader)/payments', label: 'Платежи' }
} as const;

export function isReaderTab(route: string | null) {
	return Object.values(readerTabs).some(({ path }) => path === route);
}

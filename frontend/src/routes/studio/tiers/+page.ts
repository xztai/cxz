import { api } from '#lib/api/client.js';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent, depends, fetch }) => {
	depends('studio:tiers');
	const { access } = await parent();
	if (access.state !== 'ready' || !access.profile) return { tierList: null };
	try {
		const tierList = await api.ownTiers(access.ownerId, fetch);
		return { tierList };
	} catch {
		return { tierList: null };
	}
};

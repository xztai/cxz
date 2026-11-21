import type { PageLoad } from './$types';

export const load: PageLoad = ({ params, url }) => ({
	nickname: params.nickname,
	tier: url.searchParams.get('tier') ?? undefined
});

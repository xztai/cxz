import { resolve } from '$app/paths';
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

// YooKassa's return_url contains the application's payment id at this path.
export const load: PageLoad = ({ params }) =>
	redirect(307, resolve('/(reader)/payments/[id]', { id: params.id }));

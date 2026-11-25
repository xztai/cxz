import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ params }) => {
	// Payment IDs are opaque URL-safe strings, including for seeded payments.
	if (!/^[A-Za-z0-9_-]+$/.test(params.id)) error(404, 'Страница не найдена');
	return { id: params.id };
};

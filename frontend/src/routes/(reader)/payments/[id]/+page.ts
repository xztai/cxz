import { error } from '@sveltejs/kit';
import { isPaymentId } from '#lib/reader/billing.js';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ params }) => {
	// Payment IDs are opaque URL-safe strings, including for seeded payments.
	if (!isPaymentId(params.id)) error(404, 'Страница не найдена');
	return { id: params.id };
};

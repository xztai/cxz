import type { AuthorCategory } from '#lib/api/client.js';

export const authorCategories = {
	illustration: 'Иллюстрация',
	'3d': '3D',
	design: 'Дизайн',
	photo: 'Фото',
	music: 'Музыка и звук',
	writing: 'Тексты',
	crafts: 'Ремёсла',
	blogs: 'Блоги'
} satisfies Record<AuthorCategory, string>;

export const authorCategoryOptions = Object.entries(authorCategories) as [AuthorCategory, string][];

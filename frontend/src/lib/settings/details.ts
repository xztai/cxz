import type { Profile, User } from '#lib/api/client.js';
import { emailError } from '#lib/validation.js';

export function settingsAccess(user: Pick<User, 'isAdmin'>, profile: Profile | null | undefined) {
	return {
		author: profile === undefined ? 'loading' : profile ? 'profile' : 'reader',
		admin: user.isAdmin,
		canDelete: !user.isAdmin
	} as const;
}

const readerDeletionWarnings = [
	'Удаление аккаунта необратимо.',
	'Если у вас есть подписки, их автопродление остановится. Оплаченный период не возвращается.',
	'Платёжные записи сохранятся с обезличенными данными аккаунта.',
	'Ваш ник останется занятым.'
];

const authorDeletionWarning =
	'Ваш публичный профиль, публикации, комментарии и лайки будут удалены. Уровни исчезнут из профиля, а использованные могут сохраниться в архиве. Файлы удаляются в фоне. Подписчики потеряют доступ к материалам, продления остановятся, возвратов не будет.';

export function deletionWarnings(isAuthor: boolean) {
	return { account: readerDeletionWarnings, author: isAuthor ? authorDeletionWarning : null };
}

export function emailChangeError(value: string, current: string) {
	const email = value.trim().toLowerCase();
	if (new TextEncoder().encode(email).length > 254)
		return 'Email должен занимать не более 254 байт.';
	if (emailError(email) || /[<>()",:;]/u.test(email) || email.includes('..'))
		return 'Укажите корректный email.';
	return email === current.toLowerCase() ? 'Укажите адрес, который отличается от текущего.' : '';
}

export function currentPasswordError(value: string) {
	if (!value) return 'Введите пароль.';
	if (!value.isWellFormed()) return 'Пароль содержит некорректный символ.';
	return new TextEncoder().encode(value).length > 256
		? 'Пароль слишком длинный: максимум 256 байт в UTF-8.'
		: '';
}

const relative = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });
const fullDate = new Intl.DateTimeFormat('ru', { dateStyle: 'long', timeStyle: 'short' });

function localDay(date: Date) {
	return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function formatSessionDate(value: string, now = new Date()) {
	const date = new Date(value);
	return {
		text: relative.format(localDay(date) - localDay(now), 'day'),
		title: fullDate.format(date)
	};
}

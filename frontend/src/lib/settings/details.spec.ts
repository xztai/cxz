import { expect, it } from 'vitest';
import type { Profile } from '#lib/api/client.js';
import {
	deletionWarnings,
	emailChangeError,
	formatSessionDate,
	settingsAccess
} from './details.js';
import { currentPasswordError } from '#lib/validation.js';

const profile: Profile = {
	id: '1',
	nickname: 'potter',
	displayName: 'Гончар',
	description: '',
	avatar: null,
	cover: null
};

it('chooses sections using the profile and administrator status independently', () => {
	expect(settingsAccess({ isAdmin: false }, null)).toEqual({
		author: 'reader',
		admin: false,
		canDelete: true
	});
	expect(settingsAccess({ isAdmin: false }, profile)).toEqual({
		author: 'profile',
		admin: false,
		canDelete: true
	});
	expect(settingsAccess({ isAdmin: true }, null)).toEqual({
		author: 'reader',
		admin: true,
		canDelete: false
	});
	expect(settingsAccess({ isAdmin: true }, undefined)).toEqual({
		author: 'loading',
		admin: true,
		canDelete: false
	});
});

it('omits creator-specific consequences for readers', () => {
	const reader = deletionWarnings(false);
	const creator = deletionWarnings(true);
	expect(reader.author).toBeNull();
	expect(reader.account).toEqual(creator.account);
	expect(reader.account.join(' ')).toMatch(/автопродление.*ник останется занятым/);
	expect(creator.author).toMatch(/профиль.*потеряют доступ.*возвратов не будет/);
});

it('uses calendar days across local midnight and a full date in the title', () => {
	const midnight = new Date(2026, 10, 22, 0, 5);
	const previousDay = new Date(2026, 10, 21, 23, 55).toISOString();
	expect(formatSessionDate(previousDay, midnight)).toEqual({
		text: 'вчера',
		title: new Intl.DateTimeFormat('ru', { dateStyle: 'long', timeStyle: 'short' }).format(
			new Date(previousDay)
		)
	});
	expect(formatSessionDate(midnight.toISOString(), midnight).text).toBe('сегодня');
	expect(formatSessionDate(new Date(2026, 10, 18, 12).toISOString(), midnight).text).toBe(
		'4 дня назад'
	);
});

it('validates the normalized address and the unchanged address locally', () => {
	expect(emailChangeError('  PERSON@example.test ', 'person@example.test')).toMatch(/отличается/);
	expect(emailChangeError('person@', 'person@example.test')).toMatch(/корректный/);
	expect(emailChangeError('я'.repeat(122) + '@example.test', 'person@example.test')).toMatch(
		/254 байт/
	);
	expect(emailChangeError('another@example.test', 'person@example.test')).toBe('');
});

it('applies the UTF-8 maximum to current passwords without trimming or requiring 12 characters', () => {
	expect(currentPasswordError('')).toMatch(/Введите/);
	expect(currentPasswordError(' ')).toBe('');
	expect(currentPasswordError('🌿'.repeat(64))).toBe('');
	expect(currentPasswordError('🌿'.repeat(65))).toBe('Пароль слишком длинный.');
});

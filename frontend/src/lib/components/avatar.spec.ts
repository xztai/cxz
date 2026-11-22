import { expect, it } from 'vitest';
import { avatarColor, avatarInitials } from './avatar.js';

it.each([
	['  Алина Вербова  ', 'seed-alina', 'АВ'],
	['@seed-admin', 'seed-admin', 'SA'],
	['Лев', 'stone', 'ЛЕ'],
	['🙂', 'potter', 'PO'],
	['𐐷', '', '𐐏']
])('derives initials from %s', (name, nickname, initials) => {
	expect(avatarInitials(name, nickname)).toBe(initials);
});

it('chooses a reproducible color by nickname', () => {
	expect(avatarColor('seed-admin')).toBe(avatarColor('SEED-ADMIN'));
	expect(avatarColor('seed-admin')).not.toBe(avatarColor('seed-reader'));
	expect(avatarColor('seed-admin')).toMatch(/^#[a-f0-9]{6}$/);
});

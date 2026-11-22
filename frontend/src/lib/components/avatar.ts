const avatarColors = ['#e4ecff', '#e1f2e9', '#f8e8df', '#ece5f8', '#f9edd2', '#e1f0f4'] as const;

export function avatarInitials(name: string, nickname = '') {
	const words = name.trim().match(/[\p{L}\p{N}]+/gu) ?? nickname.match(/[\p{L}\p{N}]+/gu) ?? [];
	const initials =
		words.length > 1
			? words
					.slice(0, 2)
					.map((word) => Array.from(word)[0])
					.join('')
			: Array.from(words[0] ?? '')
					.slice(0, 2)
					.join('');
	return initials.toLocaleUpperCase('ru-RU');
}

export function avatarColor(nickname: string) {
	let hash = 0;
	for (const character of nickname.toLowerCase()) {
		hash = (Math.imul(hash, 31) + (character.codePointAt(0) ?? 0)) >>> 0;
	}
	return avatarColors[hash % avatarColors.length];
}

import { DEMO_MODE } from '#lib/demo.js';

export function passwordError(value: string): string {
	if ([...value].length < 12) return 'Пароль должен содержать не менее 12 символов.';
	return currentPasswordError(value);
}
export function emailError(value: string): string {
	if (DEMO_MODE && value.trim() && !value.trim().toLowerCase().endsWith('@example.test'))
		return 'На учебном стенде используйте адрес с окончанием @example.test.';
	return value.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(value.trim())
		? ''
		: 'Укажите корректный email.';
}
export function nicknameError(value: string): string {
	return /^[A-Za-z0-9_-]{3,30}$/.test(value)
		? ''
		: 'От 3 до 30 латинских букв, цифр, знаков _ или -.';
}

export function currentPasswordError(value: string) {
	if (!value) return 'Введите пароль.';
	if (!value.isWellFormed()) return 'Пароль содержит некорректный символ.';
	return new TextEncoder().encode(value).length > 256 ? 'Пароль слишком длинный.' : '';
}

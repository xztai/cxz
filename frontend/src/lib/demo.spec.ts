import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.resetModules();
});

it('limits new demonstration accounts to the reserved domain', async () => {
	vi.stubEnv('VITE_DEMO_MODE', 'true');
	const { emailError } = await import('./validation.js');
	expect(emailError(' Demo@Example.Test ')).toBe('');
	expect(emailError('reader@example.test.net')).toContain('@example.test');
	expect(emailError('reader@example.org')).toContain('@example.test');
});

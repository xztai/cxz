export function readActionToken() {
	const token = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
	// Use the existing history state so SvelteKit retains its navigation state.
	if (window.location.hash)
		window.history.replaceState(
			window.history.state,
			'',
			window.location.pathname + window.location.search
		);
	return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : '';
}

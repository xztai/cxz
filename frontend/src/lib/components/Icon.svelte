<script lang="ts">
	let { name, size = 20 }: { name: keyof typeof paths; size?: number } = $props();
	const paths = {
		plus: 'M12 5v14M5 12h14',
		minus: 'M5 12h14',
		info: 'M12 11v5m0-8h.01M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z',
		arrow: 'M4 12h16m-6-6 6 6-6 6',
		'arrow-up': 'M12 20V4m-6 6 6-6 6 6',
		'arrow-down': 'M12 4v16m-6-6 6 6 6-6',
		eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
		'eye-off':
			'm3 3 18 18M10.6 5.1 12 5c6.5 0 10 7 10 7a20 20 0 0 1-3 3.8M6.3 6.3A20 20 0 0 0 2 12s3.5 7 10 7a11 11 0 0 0 5-1.2M10 10a3 3 0 0 0 4 4',
		lock: 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5V10Zm7 5v2',
		check: 'm5 12 4 4L19 6',
		search: 'M21 21l-4.35-4.35m2.35-5.65a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
		mail: 'M3 5h18v14H3V5Zm0 1 9 7 9-7',
		overview: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
		profile: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
		layers: 'm12 3 9 5-9 5-9-5zm-9 9 9 5 9-5m-18 4 9 5 9-5',
		post: 'M6 3h9l4 4v14H6zm8 0v5h5m-9 4h5m-5 4h5',
		file: 'M6 3h9l4 4v14H6zm8 0v5h5',
		archive: 'M4 8h16v13H4zM3 3h18v5H3zm7 9h4',
		image: 'M3 4h18v16H3zM3 17l5-5 4 4 3-3 6 6M17 8h.01',
		audio: 'M9 18V5l11-2v13M9 18c0 3-6 4-6 1s6-4 6-1Zm11-2c0 3-6 4-6 1s6-4 6-1Z',
		video: 'M3 5h18v14H3zm7 4 5 3-5 3z',
		close: 'm6 6 12 12M18 6 6 18',
		'log-out': 'M10 4H5v16h5m4-12 4 4-4 4m-5-4h9',
		upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
		download: 'M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4',
		heart:
			'M20.8 5.6a5.1 5.1 0 0 0-7.2 0L12 7.2l-1.6-1.6a5.1 5.1 0 0 0-7.2 7.2L12 21l8.8-8.2a5.1 5.1 0 0 0 0-7.2Z',
		comment: 'M5 5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9l-6 3v-3a2 2 0 0 1-1-2V7a2 2 0 0 1 2-2Z',
		analytics: 'M4 3v17h17M9 16v-4m5 4V8m5 8V4',
		menu: 'M4 6h16M4 12h16M4 18h16',
		settings: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
		chevron: 'm6 9 6 6 6-6',
		bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 20a2 2 0 0 0 4 0',
		grip: 'M9 5.5v1m6-1v1m-6 5v1m6-1v1m-6 5v1m6-1v1',
		warning: 'M12 3 2.5 20h19L12 3Zm0 6v4m0 3v.5',
		external: 'M13 5h6v6m0-6-9 9m6-1v6H5V8h6',
		wallet: 'M20 8H5a2 2 0 0 1 0-4h12v4M3 6v12a2 2 0 0 0 2 2h15V8m0 4h-5a2 2 0 0 0 0 4h5',
		users:
			'M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM6 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M4 18H2v-2a4 4 0 0 1 4-4m12 0a4 4 0 0 1 4 4v2h-2'
	};
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="1.7"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"><path d={paths[name]} /></svg
>

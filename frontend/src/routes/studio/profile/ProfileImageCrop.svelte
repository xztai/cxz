<script lang="ts">
	import { SvelteMap } from 'svelte/reactivity';
	import Icon from '#lib/components/Icon.svelte';
	import ToastViewport from '#lib/toast/ToastViewport.svelte';
	import { ToastStore } from '#lib/toast/store.svelte.js';

	let {
		file,
		kind,
		upload,
		onclose
	}: {
		file: File;
		kind: 'cover' | 'avatar';
		upload: (image: Blob) => Promise<void>;
		onclose: () => void;
	} = $props();

	const id = $props.id();
	const aspect = $derived(kind === 'cover' ? 4 : 1);
	let dialog: HTMLDialogElement;
	let initialFocus: Element | null;
	let source = $state.raw<ImageBitmap>();
	let loading = $state(true);
	let pending = $state(false);
	let message = $state('');
	let zoom = $state(1);
	let center = $state.raw({ x: 0, y: 0 });
	type Point = { x: number; y: number };
	const pointers = new SvelteMap<number, Point>();
	const toasts = new ToastStore();
	const minZoom = 1;
	const maxZoom = 3;
	const zoomStep = 0.1;
	const middle = { x: 0.5, y: 0.5 };

	const percent = $derived(`${Math.round(zoom * 100)}%`);
	const crop = $derived.by(() => {
		if (!source) return;
		const width = Math.min(source.width, source.height * aspect) / zoom;
		const height = width / aspect;
		return {
			x: clamp(center.x - width / 2, source.width - width),
			y: clamp(center.y - height / 2, source.height - height),
			width,
			height
		};
	});

	const arrows = new Map([
		['ArrowLeft', [-1, 0]],
		['ArrowRight', [1, 0]],
		['ArrowUp', [0, -1]],
		['ArrowDown', [0, 1]]
	]);

	function clamp(value: number, max: number) {
		return Math.max(0, Math.min(value, max));
	}

	function openDialog(element: HTMLDialogElement) {
		let active = true;
		let decoded: ImageBitmap | undefined;
		dialog = element;
		element.showModal();
		initialFocus = element.ownerDocument.activeElement;
		void decode(file);
		return () => {
			active = false;
			decoded?.close();
			toasts.clear();
			element.close();
		};

		async function decode(selected: File) {
			try {
				const bitmap = await createImageBitmap(selected);
				if (!active) {
					bitmap.close();
					return;
				}
				const { width, height } = bitmap;
				if (width > 8192 || height > 8192 || width * height > 16_000_000) {
					message = 'Выберите изображение до 16 Мп и до 8192 пикселей по каждой стороне.';
					bitmap.close();
					return;
				}
				center = { x: width / 2, y: height / 2 };
				source = decoded = bitmap;
			} catch {
				if (active) message = 'Не удалось открыть изображение. Выберите другой файл.';
			} finally {
				if (active) loading = false;
			}
		}
	}

	function focusFrame(frame: HTMLElement) {
		if (frame.ownerDocument.activeElement === initialFocus) frame.focus({ preventScroll: true });
	}

	function drawPreview(canvas: HTMLCanvasElement) {
		if (!source) return;
		const scale = Math.min(1, 2048 / Math.max(source.width, source.height));
		canvas.width = Math.max(1, Math.round(source.width * scale));
		canvas.height = Math.max(1, Math.round(source.height * scale));
		canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
	}

	function moveImage(horizontal: number, vertical: number) {
		if (!source || !crop) return;
		const { x, y, width, height } = crop;
		center = {
			x: width / 2 + clamp(x - horizontal * width, source.width - width),
			y: height / 2 + clamp(y - vertical * height, source.height - height)
		};
	}

	function zoomImage(value: number, from = middle, to = from) {
		if (pending || !source || !crop) return;
		const next = Math.max(minZoom, Math.min(maxZoom, value));
		const width = (crop.width * zoom) / next;
		const height = width / aspect;
		const x = crop.x + from.x * crop.width - to.x * width;
		const y = crop.y + from.y * crop.height - to.y * height;
		center = {
			x: width / 2 + clamp(x, source.width - width),
			y: height / 2 + clamp(y, source.height - height)
		};
		zoom = next;
	}

	function relativePoint(point: Point, frame: DOMRect) {
		return { x: (point.x - frame.left) / frame.width, y: (point.y - frame.top) / frame.height };
	}

	function midpoint(a: Point, b: Point) {
		return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
	}

	function wheelZoom(frame: HTMLElement) {
		function wheel(event: WheelEvent) {
			event.preventDefault();
			const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? frame.clientHeight : 1;
			const delta = Math.max(-160, Math.min(160, event.deltaY * unit));
			const at = relativePoint(
				{ x: event.clientX, y: event.clientY },
				frame.getBoundingClientRect()
			);
			zoomImage(zoom * Math.exp(-delta * 0.0025), at);
		}
		frame.addEventListener('wheel', wheel, { passive: false });
		return () => frame.removeEventListener('wheel', wheel);
	}

	function startDrag(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (event.button !== 0 || pending || pointers.size >= 2) return;
		if (pointers.size && event.pointerType !== 'touch') return;
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		event.currentTarget.setPointerCapture(event.pointerId);
	}

	function dragImage(event: PointerEvent & { currentTarget: HTMLElement }) {
		const previous = pointers.get(event.pointerId);
		if (!previous || pending) return;
		const point = { x: event.clientX, y: event.clientY };
		const frame = event.currentTarget.getBoundingClientRect();
		pointers.set(event.pointerId, point);
		if (pointers.size === 1) {
			moveImage((point.x - previous.x) / frame.width, (point.y - previous.y) / frame.height);
			return;
		}
		for (const [id, other] of pointers) {
			if (id === event.pointerId) continue;
			const distance = Math.hypot(previous.x - other.x, previous.y - other.y);
			const nextDistance = Math.hypot(point.x - other.x, point.y - other.y);
			zoomImage(
				distance > 0 ? (zoom * nextDistance) / distance : zoom,
				relativePoint(midpoint(previous, other), frame),
				relativePoint(midpoint(point, other), frame)
			);
		}
	}

	function stopDrag(event: PointerEvent) {
		pointers.delete(event.pointerId);
	}

	function moveWithKeys(event: KeyboardEvent) {
		const direction = arrows.get(event.key);
		if (!direction || pending) return;
		event.preventDefault();
		const [horizontal, vertical] = direction;
		const step = event.shiftKey ? 0.01 : 0.04;
		moveImage(horizontal * step, vertical * step);
	}

	function close(event?: Event) {
		event?.preventDefault();
		if (pending) return;
		dialog.close();
		onclose();
	}

	async function encodeCrop() {
		if (!source || !crop) return null;
		const canvas = document.createElement('canvas');
		const targetHeight = kind === 'cover' ? 400 : 512;
		canvas.height = Math.max(1, Math.min(targetHeight, Math.floor(crop.height)));
		canvas.width = canvas.height * aspect;
		const context = canvas.getContext('2d');
		if (!context) return null;
		context.imageSmoothingQuality = 'high';
		context.drawImage(
			source,
			crop.x,
			crop.y,
			crop.width,
			crop.height,
			0,
			0,
			canvas.width,
			canvas.height
		);
		const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
		return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
	}

	async function apply() {
		if (pending || !source) return;
		pending = true;
		message = '';
		try {
			const image = await encodeCrop().catch(() => null);
			if (!image || image.size > 5 * 1024 * 1024) {
				toasts.show('error', 'Не удалось подготовить кадр. Попробуйте ещё раз.');
				return;
			}
			await upload(image);
		} catch (error) {
			toasts.show(
				'error',
				error instanceof Error
					? error.message
					: 'Не удалось загрузить изображение. Повторите попытку.'
			);
			return;
		} finally {
			pending = false;
		}
		close();
	}
</script>

<dialog
	class="profile-image-crop"
	{@attach openDialog}
	aria-labelledby="{id}-title"
	oncancel={close}
>
	<div class="dialog-body" aria-busy={pending}>
		<h2 id="{id}-title">{kind === 'cover' ? 'Кадрирование обложки' : 'Кадрирование аватара'}</h2>
		{#if source && crop}
			<div class="workspace">
				<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (The crop widget needs focus for two-axis arrow key input.) -->
				<div
					class={['crop-frame', { avatar: kind === 'avatar' }]}
					role="application"
					aria-label="Положение изображения"
					aria-describedby="{id}-instructions"
					aria-disabled={pending}
					tabindex="0"
					{@attach focusFrame}
					{@attach wheelZoom}
					onkeydown={moveWithKeys}
					onpointerdown={startDrag}
					onpointermove={dragImage}
					onpointerup={stopDrag}
					onpointercancel={stopDrag}
					onlostpointercapture={stopDrag}
				>
					<canvas
						{@attach drawPreview}
						aria-hidden="true"
						style:left={`${(-crop.x / crop.width) * 100}%`}
						style:top={`${(-crop.y / crop.height) * 100}%`}
						style:width={`${(source.width / crop.width) * 100}%`}
						style:height={`${(source.height / crop.height) * 100}%`}
					></canvas>
				</div>
			</div>
			<p id="{id}-instructions" class="instructions">
				Перетащите изображение пальцем, мышью или стрелками. Масштабируйте щипком или колёсиком.
			</p>
			<div class="zoom">
				<label for="{id}-zoom">Масштаб</label>
				<span aria-hidden="true">{percent}</span>
				<div class="zoom-controls">
					<button
						type="button"
						aria-label="Уменьшить масштаб"
						disabled={pending || zoom <= minZoom}
						onclick={() => zoomImage(zoom - zoomStep)}><Icon name="minus" size={18} /></button
					>
					<input
						id="{id}-zoom"
						type="range"
						min={minZoom}
						max={maxZoom}
						step="0.01"
						value={zoom}
						aria-valuetext={percent}
						disabled={pending}
						style:--zoom-fill={`${((zoom - minZoom) / (maxZoom - minZoom)) * 100}%`}
						oninput={(event) => zoomImage(event.currentTarget.valueAsNumber)}
					/>
					<button
						type="button"
						aria-label="Увеличить масштаб"
						disabled={pending || zoom >= maxZoom}
						onclick={() => zoomImage(zoom + zoomStep)}><Icon name="plus" size={18} /></button
					>
				</div>
			</div>
		{:else if loading}
			<p class="instructions" role="status">Открываем изображение…</p>
		{/if}
		{#if message}<p class="feedback error-feedback" role="alert">{message}</p>{/if}
		<div class="actions">
			<button type="button" class="button button-outline" disabled={pending} onclick={close}>
				Отмена
			</button>
			{#if loading || source}
				<button
					type="button"
					class="button button-primary"
					disabled={!source}
					aria-disabled={pending}
					onclick={apply}
				>
					{pending ? 'Загружаем…' : 'Применить и загрузить'}
				</button>
			{/if}
		</div>
	</div>
	<ToastViewport store={toasts} />
</dialog>

<style>
	:global(html:has(dialog.profile-image-crop[open])) {
		overflow: hidden;
	}
	dialog {
		inset: 0;
		width: min(600px, calc(100% - 24px));
		max-height: calc(100% - 24px);
		overscroll-behavior: contain;
		margin: auto;
		padding: 24px;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--white);
		color: var(--ink);
	}
	dialog::backdrop {
		background: #171a246e;
	}
	.dialog-body {
		display: grid;
		gap: 16px;
	}
	h2 {
		margin: 0;
		font-size: 22px;
		font-weight: 800;
		line-height: 1.3;
		letter-spacing: -0.025em;
	}
	.workspace {
		display: grid;
		place-items: center;
		overflow: hidden;
		padding: 20px;
		border-radius: 12px;
		background: var(--surface);
	}
	.crop-frame {
		position: relative;
		width: 100%;
		aspect-ratio: 4;
		cursor: grab;
		touch-action: none;
	}
	.crop-frame.avatar {
		width: min(256px, 100%);
		aspect-ratio: 1;
	}
	.crop-frame::after {
		position: absolute;
		inset: 0;
		border: 1px solid var(--white);
		border-radius: 7px;
		box-shadow: 0 0 0 100vmax #171a246e;
		content: '';
		pointer-events: none;
	}
	.crop-frame.avatar::after {
		border-radius: 18%;
	}
	.crop-frame:focus-visible {
		outline: 0;
	}
	.crop-frame:focus-visible::after {
		outline: 3px solid var(--blue);
		outline-offset: 2px;
	}
	.crop-frame:active {
		cursor: grabbing;
	}
	.crop-frame[aria-disabled='true'] {
		cursor: wait;
	}
	canvas {
		position: absolute;
		display: block;
		pointer-events: none;
	}
	.instructions,
	.feedback {
		margin: 0;
		font-size: 13px;
		line-height: 1.5;
	}
	.instructions {
		color: var(--muted);
	}
	.zoom {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		gap: 6px 12px;
		font-size: 13px;
		font-weight: 700;
	}
	.zoom span {
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
	.zoom-controls {
		display: grid;
		grid-column: 1 / -1;
		grid-template-columns: 44px minmax(0, 1fr) 44px;
		align-items: center;
		gap: 12px;
	}
	.zoom-controls button {
		display: grid;
		height: 44px;
		place-items: center;
		border: 1px solid var(--line);
		border-radius: 9px;
		color: var(--blue-hover);
		cursor: pointer;
	}
	.zoom-controls button:hover:not(:disabled) {
		background: var(--blue-soft);
	}
	.zoom-controls button:disabled,
	.zoom-controls input:disabled {
		color: var(--muted);
		opacity: 0.55;
		cursor: default;
	}
	.zoom-controls input {
		appearance: none;
		width: 100%;
		height: 44px;
		margin: 0;
		border-radius: 8px;
		background: transparent;
		cursor: pointer;
		touch-action: none;
		--zoom-track: linear-gradient(
			to right,
			var(--blue) var(--zoom-fill),
			var(--line) var(--zoom-fill)
		);
	}
	.zoom-controls input::-webkit-slider-runnable-track {
		height: 4px;
		border-radius: 2px;
		background: var(--zoom-track);
	}
	.zoom-controls input::-moz-range-track {
		height: 4px;
		border-radius: 2px;
		background: var(--zoom-track);
	}
	.zoom-controls input::-webkit-slider-thumb {
		appearance: none;
		width: 18px;
		height: 18px;
		margin-top: -7px;
		border-radius: 50%;
		background: var(--blue);
	}
	.zoom-controls input::-moz-range-thumb {
		width: 18px;
		height: 18px;
		border: 0;
		border-radius: 50%;
		background: var(--blue);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 8px;
	}
	.actions .button {
		min-height: 44px;
		padding: 9px 16px;
		font-size: 14px;
	}
	.actions .button[aria-disabled='true'] {
		background: var(--blue);
		opacity: 0.65;
		cursor: wait;
	}
	@media (max-width: 420px) {
		dialog {
			padding: 16px;
		}
		.workspace {
			padding: 12px;
		}
		.actions .button {
			flex: auto;
		}
	}
</style>

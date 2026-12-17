<script lang="ts">
	import { artCorners, type ArtPlacement } from '$lib/core/design/art.js';
	import type { Point } from '$lib/core/geometry/primitives.js';
	import { round } from '$lib/core/units.js';

	/**
	 * One face of a box, looked at square on, to drag art about on. A bought box has
	 * no flat pattern to place it on, so this stands in for the plan.
	 */
	let {
		face,
		url,
		placement,
		color,
		label,
		onMove,
		onScale,
		onDone
	}: {
		face: { readonly w: number; readonly h: number };
		url: string | null;
		placement: ArtPlacement;
		color: string;
		label: string;
		/** The art's middle, from the middle of the face. */
		onMove: (at: Point) => void;
		/** Its size, in the proportions it had. */
		onScale: (size: { w: number; h: number }) => void;
		/** The drag is over. */
		onDone: () => void;
	} = $props();

	let svg = $state<SVGSVGElement>();
	let drag = $state.raw<{
		pointerId: number;
		start: Point;
		from: ArtPlacement;
		scaling: boolean;
	} | null>(null);

	const pad = $derived(Math.max(face.w, face.h) * 0.04);
	/** Millimetres to a pixel, for handles that keep their size. */
	const unit = $derived((face.w + pad * 2) / 283);

	function at(event: PointerEvent): Point {
		const matrix = svg?.getScreenCTM()?.inverse();
		const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
		return { x: p.x, y: -p.y };
	}

	function press(event: PointerEvent, scaling: boolean): void {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		svg?.setPointerCapture(event.pointerId);
		drag = { pointerId: event.pointerId, start: at(event), from: placement, scaling };
	}

	function move(event: PointerEvent): void {
		if (!drag || event.pointerId !== drag.pointerId) return;
		const { start, from, scaling } = drag;
		const now = at(event);
		if (scaling) {
			const reach = (p: Point) => Math.hypot(p.x - from.x, p.y - from.y);
			const smallest = 4 / Math.min(from.w, from.h);
			const factor = Math.max(smallest, reach(now) / Math.max(reach(start), 0.1));
			onScale({ w: round(from.w * factor), h: round(from.h * factor) });
			return;
		}
		// Catches on the middle lines, where art is put more often than not.
		const caught = (value: number) => (Math.abs(value) < unit * 5 ? 0 : value);
		const within = (value: number, half: number) => Math.max(-half, Math.min(half, value));
		onMove({
			x: round(within(caught(from.x + now.x - start.x), face.w / 2)),
			y: round(within(caught(from.y + now.y - start.y), face.h / 2))
		});
	}

	function release(event: PointerEvent): void {
		if (!drag || event.pointerId !== drag.pointerId) return;
		drag = null;
		onDone();
	}

	const turn = $derived(`translate(${placement.x} ${-placement.y}) rotate(${-placement.rotation})`);
</script>

<svg
	bind:this={svg}
	role="group"
	aria-label={label}
	viewBox="{-face.w / 2 - pad} {-face.h / 2 - pad} {face.w + pad * 2} {face.h + pad * 2}"
	onpointermove={move}
	onpointerup={release}
	onpointercancel={release}
>
	<clipPath id="face-placer"
		><rect x={-face.w / 2} y={-face.h / 2} width={face.w} height={face.h} /></clipPath
	>
	<rect
		class="face"
		x={-face.w / 2}
		y={-face.h / 2}
		width={face.w}
		height={face.h}
		rx={unit * 2}
		fill={color}
	/>
	{#if drag && !drag.scaling}
		<path
			class="middle"
			d="M0 {-face.h / 2}V{face.h / 2}M{-face.w / 2} 0H{face.w / 2}"
			stroke-width={unit}
		/>
	{/if}
	{#if url}
		<g clip-path="url(#face-placer)">
			<image
				href={url}
				x={-placement.w / 2}
				y={-placement.h / 2}
				width={placement.w}
				height={placement.h}
				preserveAspectRatio="none"
				transform={turn}
			/>
		</g>
	{/if}
	<!-- For a pointer only: the art's size and place are fields as well. -->
	<rect
		class="art"
		role="presentation"
		x={-placement.w / 2}
		y={-placement.h / 2}
		width={placement.w}
		height={placement.h}
		transform={turn}
		stroke-width={unit * 1.2}
		stroke-dasharray="{unit * 4} {unit * 3}"
		onpointerdown={(event) => press(event, false)}
	/>
	{#each artCorners(placement) as corner, index (index)}
		<rect
			class="handle"
			role="presentation"
			x={corner.x - unit * 4.5}
			y={-corner.y - unit * 4.5}
			width={unit * 9}
			height={unit * 9}
			rx={unit * 1.5}
			stroke-width={unit * 1.2}
			onpointerdown={(event) => press(event, true)}
		/>
	{/each}
</svg>

<style>
	svg {
		display: block;
		width: 100%;
		max-height: 260px;
		border-radius: 8px;
		background: var(--canvas);
		touch-action: none;
	}

	.middle {
		stroke: var(--accent);
		opacity: 0.5;
	}

	.art {
		fill: transparent;
		stroke: var(--accent);
		cursor: move;
	}

	.handle {
		fill: var(--surface);
		stroke: var(--accent);
		cursor: nwse-resize;
	}
</style>

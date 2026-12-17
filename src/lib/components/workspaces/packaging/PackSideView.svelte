<script lang="ts">
	import type { PackItem, PackLayout } from '$lib/features/packaging/planner.js';
	import { productColor } from '$lib/features/packaging/products.js';

	/**
	 * A pack seen from the side, one of each product in a row: how high the panel
	 * stands, what reaches it from the floor, and what is lifted or hung to it.
	 * Heights are to scale and widths are the products' own, but it is a diagram of
	 * how each is held and not of where it lies.
	 */
	let {
		layout,
		items,
		thickness,
		boxHeight
	}: {
		layout: PackLayout;
		items: readonly PackItem[];
		thickness: number;
		boxHeight: number | null;
	} = $props();

	const GAP = 22;
	const places = $derived.by(() => {
		let x = GAP;
		return items.map(({ product }, index) => {
			const at = x;
			x += product.length + GAP;
			return { x: at, w: product.length, hold: layout.holds[index]!, color: productColor(index) };
		});
	});
	const width = $derived(places.reduce((sum, place) => sum + place.w + GAP, GAP));
	const top = $derived(Math.max(layout.height, boxHeight ?? 0));
	const face = $derived(layout.wall + thickness);
	/** The panel's board, broken by each opening. */
	const board = $derived(
		[0, ...places.map((place) => place.x + place.w + 1)].map((from, index) => ({
			from,
			to: places[index] ? places[index].x - 1 : width
		}))
	);
</script>

<svg
	viewBox="-6 -6 {width + 12} {top + 12}"
	role="img"
	aria-label="How each product is held, from the side"
>
	<g transform="translate(0 {top}) scale(1 -1)">
		{#if boxHeight !== null}
			<path class="box" d="M0 {boxHeight}V0H{width}V{boxHeight}" />
		{/if}
		{#each places as { x, w, hold, color }, index (index)}
			{#if hold.kind === 'riser'}
				<path class="support" d="M{x} 0V{hold.size}H{x + w}V0" />
			{:else if hold.kind === 'tray'}
				<path
					class="support"
					d="M{x - 9} {layout.wall}H{x - 1}V{layout.wall - hold.size}H{x + w + 1}V{layout.wall}H{x +
						w +
						9}"
				/>
			{/if}
			<rect {x} y={hold.foot} width={w} height={hold.top - hold.foot} rx="2" fill={color} />
		{/each}
		<path class="wall" d="M1 0V{layout.wall}M{width - 1} 0V{layout.wall}" />
		{#each board as { from, to } (from)}
			<rect
				class="panel"
				x={from}
				y={layout.wall}
				width={Math.max(0, to - from)}
				height={face - layout.wall}
			/>
		{/each}
		<path class="floor" d="M-6 0H{width + 6}" />
	</g>
</svg>

<style>
	svg {
		width: 100%;
		max-height: 190px;
		padding: 14px;
		border-radius: var(--radius-large);
		background: var(--canvas);
	}

	path {
		fill: none;
		vector-effect: non-scaling-stroke;
	}

	.panel {
		fill: #b99b70;
	}

	.wall,
	.support {
		stroke: #b99b70;
		stroke-width: 2.5;
	}

	.box {
		stroke: var(--ink-faint);
		stroke-width: 1;
		stroke-dasharray: 4 3;
	}

	.floor {
		stroke: var(--line-strong);
		stroke-width: 1;
	}
</style>

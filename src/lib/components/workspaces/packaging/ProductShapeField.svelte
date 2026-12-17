<script lang="ts">
	import type { Point } from '$lib/core/geometry/primitives.js';
	import { readProductOutline } from '$lib/features/packaging/products.js';
	import type { ProductShape } from '$lib/features/packaging/types.js';

	/** The plan of a product: rectangular, round, or the outline in a drawing of it. */
	let {
		shape,
		outline,
		onShape,
		onOutline
	}: {
		shape: ProductShape;
		outline: readonly Point[] | null;
		onShape: (shape: 'box' | 'round') => void;
		onOutline: (read: { outline: readonly Point[]; length: number; width: number }) => void;
	} = $props();

	const SHAPES = [
		{ id: 'box', label: 'Rectangular', title: 'Straight sides and square corners' },
		{ id: 'round', label: 'Round', title: 'A circle or oval from above' },
		{ id: 'outline', label: 'Outline', title: 'Any shape, from an SVG drawing of it at full size' }
	] as const;

	let picker = $state<HTMLInputElement>();
	let note = $state('');

	async function read(input: HTMLInputElement): Promise<void> {
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		try {
			const { ignored, ...found } = readProductOutline(await file.text(), file.name);
			onOutline(found);
			note = ignored ? `Took the largest of ${ignored + 1} outlines in ${file.name}.` : '';
		} catch (reason) {
			note = reason instanceof Error ? reason.message : `${file.name} could not be read.`;
		}
	}
</script>

<div class="shape">
	<div class="segmented" role="group" aria-label="Shape">
		{#each SHAPES as item (item.id)}
			<button
				type="button"
				aria-pressed={shape === item.id}
				title={item.title}
				onclick={() => (item.id === 'outline' ? picker?.click() : onShape(item.id))}
				>{item.label}{item.id === 'outline' && shape !== 'outline' ? '…' : ''}</button
			>
		{/each}
	</div>
	{#if shape === 'outline' && outline}
		<button
			type="button"
			class="drawn"
			title="Choose another drawing"
			aria-label="Choose another drawing"
			onclick={() => picker?.click()}
		>
			<svg viewBox="-0.06 -0.06 1.12 1.12" preserveAspectRatio="none" aria-hidden="true">
				<polygon points={outline.map((p) => `${p.x},${1 - p.y}`).join(' ')} />
			</svg>
		</button>
	{/if}
	<input
		bind:this={picker}
		hidden
		type="file"
		accept=".svg,image/svg+xml"
		aria-label="Outline drawing"
		onchange={(event) => read(event.currentTarget)}
	/>
</div>
{#if note}<p class="note" role="status">{note}</p>{/if}

<style>
	.shape {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.segmented {
		flex: 1;
	}

	.segmented button {
		padding: 0 4px;
	}

	.drawn {
		flex: none;
		width: 36px;
		height: 30px;
		padding: 4px;
		border: 0;
		border-radius: var(--radius);
		background: var(--field);
	}

	.drawn:hover {
		background: var(--field-hover);
	}

	svg {
		display: block;
		width: 100%;
		height: 100%;
	}

	polygon {
		fill: var(--ink-soft);
	}

	.note {
		margin: 8px 0 0;
		color: var(--ink-soft);
		font-size: 12px;
	}
</style>

<script lang="ts">
	import CollapsiblePanel from '$lib/components/editor/CollapsiblePanel.svelte';
	import { display, parseDisplay } from '$lib/core/units.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import { packagingActions } from '$lib/features/packaging/actions.js';
	import { productColor } from '$lib/features/packaging/products.js';
	import type { Product } from '$lib/features/packaging/types.js';
	import ProductShapeField from './ProductShapeField.svelte';

	/** What the inserts hold. Changing a plan changes every opening and tray that holds it. */
	let { editor }: { editor: EditorState } = $props();

	const actions = $derived(packagingActions(editor));
	const products = $derived(actions.view.products);
	const units = $derived(editor.design.stock.units);
	const status = $derived(
		products.length ? products.map((product) => product.name).join(', ') : 'none'
	);

	/** How many of a product are held, and in what. */
	function held({ id }: Product): string {
		const openings = actions.view.pockets.filter((pocket) => pocket.productId === id).length;
		const trays = actions.view.supports.filter((support) => support.productId === id).length;
		const said = [
			openings ? `${openings} ${openings === 1 ? 'opening' : 'openings'}` : '',
			trays ? `${trays} ${trays === 1 ? 'tray' : 'trays'}` : ''
		].filter(Boolean);
		return said.length ? `Held in ${said.join(' and ')}.` : 'Not in any opening or tray.';
	}

	const FIELDS = [
		{ key: 'length', label: 'Length' },
		{ key: 'width', label: 'Width' },
		{ key: 'height', label: 'Height' },
		{ key: 'ease', label: 'Ease each side' }
	] as const;

	function setSize(product: Product, key: (typeof FIELDS)[number]['key'], raw: string): void {
		const value = parseDisplay(raw, units);
		if (raw.trim() === '' || !Number.isFinite(value)) return;
		const { shape, length, width } = product;
		// A drawn outline keeps its proportions, whichever side is typed.
		if (shape === 'outline' && value > 0 && (key === 'length' || key === 'width')) {
			const factor = value / product[key];
			actions.updateProduct(product.id, { length: length * factor, width: width * factor });
		} else {
			actions.updateProduct(product.id, { [key]: value });
		}
	}
</script>

<CollapsiblePanel title="Products" {status}>
	{#each products as product, index (product.id)}
		<div class="product" role="group" aria-label={product.name}>
			<div class="product-head">
				<i style:background={productColor(index)}></i>
				<input
					aria-label="Product name"
					value={product.name}
					oninput={(event) =>
						actions.updateProduct(product.id, { name: event.currentTarget.value })}
				/>
				<button class="link danger" onclick={() => actions.removeProduct(product.id)}>Remove</button
				>
			</div>
			<ProductShapeField
				shape={product.shape}
				outline={product.outline}
				onShape={(shape) => actions.updateProduct(product.id, { shape, outline: null })}
				onOutline={({ outline, length, width }) =>
					actions.updateProduct(product.id, { shape: 'outline', outline, length, width })}
			/>
			<div class="form-grid">
				{#each FIELDS as field (field.key)}
					<label class="field">
						{field.label}
						<span class="measure" data-unit={units}
							><input
								type="number"
								min="0"
								step="0.001"
								value={display(product[field.key], units)}
								oninput={(event) => setSize(product, field.key, event.currentTarget.value)}
							/></span
						>
					</label>
				{/each}
			</div>
			<p class="note">{held(product)}</p>
		</div>
	{:else}
		<p class="note">
			Add what you are packing to see it in 3D, and to have its openings follow its size.
		</p>
	{/each}
	<button class="button" onclick={() => actions.addProduct()}>Add a product</button>
</CollapsiblePanel>

<style>
	.product {
		display: grid;
		gap: 12px;
		margin-bottom: 18px;
		padding-bottom: 6px;
		border-bottom: 1px solid var(--line);
	}

	.product-head {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
	}

	.product-head i {
		width: 10px;
		height: 10px;
		border-radius: 50%;
	}

	.note {
		margin: 0 0 12px;
		color: var(--ink-faint);
		font-size: 12px;
		line-height: 1.5;
	}
</style>

<script lang="ts">
	import { display, parseDisplay } from '$lib/core/units.js';
	import CollapsiblePanel from '$lib/components/editor/CollapsiblePanel.svelte';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import { packagingActions } from '$lib/features/packaging/actions.js';
	import type { Product } from '$lib/features/packaging/types.js';

	/** What the insert holds. Changing a size changes every opening that holds it. */
	let { editor }: { editor: EditorState } = $props();

	const actions = $derived(packagingActions(editor));
	const products = $derived(actions.view.products);
	const units = $derived(editor.design.stock.units);
	const held = (product: Product) =>
		actions.view.pockets.filter((pocket) => pocket.productId === product.id).length;
	const status = $derived(
		products.length ? products.map((product) => product.name).join(', ') : 'none'
	);

	const FIELDS = [
		{ key: 'length', label: 'Length' },
		{ key: 'width', label: 'Width' },
		{ key: 'height', label: 'Height' },
		{ key: 'ease', label: 'Ease each side' }
	] as const;

	function setSize(id: string, key: (typeof FIELDS)[number]['key'], raw: string): void {
		const value = parseDisplay(raw, units);
		if (raw.trim() !== '' && Number.isFinite(value)) actions.updateProduct(id, { [key]: value });
	}
</script>

<CollapsiblePanel title="Products" {status}>
	{#each products as product (product.id)}
		<div class="product">
			<div class="product-head">
				<input
					aria-label="Product name"
					value={product.name}
					oninput={(event) =>
						actions.updateProduct(product.id, { name: event.currentTarget.value })}
				/>
				<button class="link danger" onclick={() => actions.removeProduct(product.id)}>Remove</button
				>
			</div>
			<div class="form-grid">
				{#each FIELDS as field (field.key)}
					<label class="field">
						{field.label} ({units})
						<input
							type="number"
							min="0"
							step="0.001"
							value={display(product[field.key], units)}
							oninput={(event) => setSize(product.id, field.key, event.currentTarget.value)}
						/>
					</label>
				{/each}
			</div>
			<p class="note">
				{held(product)}
				{held(product) === 1 ? 'opening holds' : 'openings hold'} it.
			</p>
		</div>
	{:else}
		<p class="note">
			Add what you are packing to see it in 3D, and to have its openings follow its size.
		</p>
	{/each}
	<button class="button" onclick={() => actions.addProduct()}>Add a product</button>
</CollapsiblePanel>

<style>
	.product + .product {
		margin-top: 16px;
		padding-top: 16px;
		border-top: 1px solid var(--line);
	}

	.product-head {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
		margin-bottom: 10px;
	}

	.note {
		margin: 8px 0 12px;
		color: var(--ink-soft);
		font-size: 12px;
		line-height: 1.5;
	}
</style>

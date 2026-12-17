<script lang="ts">
	import { display, parseDisplay } from '$lib/core/units.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import { packagingActions } from '$lib/features/packaging/actions.js';
	import {
		BOARD_COLORS,
		BOARD_TYPE_IDS,
		BOARD_TYPES,
		boardColor,
		boardType
	} from '$lib/features/packaging/boards.js';
	import type { PackagingData } from '$lib/features/packaging/types.js';

	/** Packaging's part of the Material panel: how the board looks and how folds are allowed for. */
	let { editor }: { editor: EditorState } = $props();

	const actions = $derived(packagingActions(editor));
	const packaging = $derived(actions.view);
	const units = $derived(editor.design.stock.units);
	const unitLabel = $derived(units === 'in' ? 'in' : 'mm');
	const mm = (value: number) => display(value, units);

	const FAMILIES = [
		{ id: 'corrugated', label: 'Corrugated' },
		{ id: 'paperboard', label: 'Cardstock and chipboard' }
	] as const;
	const FACES = [
		{ key: 'outside', name: 'Outside', label: 'Outside, face up when cut' },
		{ key: 'inside', name: 'Inside', label: 'Inside' }
	] as const;

	function setColor(face: 'outside' | 'inside', raw: string): void {
		const color = boardColor(raw);
		if (color) actions.setBoardColor(face, color);
	}

	type NumericKey<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];

	function setPackaging(key: NumericKey<PackagingData>, raw: string): void {
		const value = parseDisplay(raw, units);
		if (Number.isFinite(value)) actions.setPackaging(key, value);
	}
</script>

<label class="field wide">
	Board type
	<select
		value={packaging.board.type}
		onchange={(e) => {
			const id = BOARD_TYPE_IDS.find((candidate) => candidate === e.currentTarget.value);
			if (id) actions.setBoardType(id);
		}}
	>
		{#each FAMILIES as family (family.id)}
			<optgroup label={family.label}>
				{#each BOARD_TYPES.filter((type) => type.family === family.id) as type (type.id)}
					<option value={type.id}>{type.label}</option>
				{/each}
			</optgroup>
		{/each}
	</select>
</label>
<p class="note">
	Picking a board sets the thickness to its nominal {display(
		boardType(packaging.board.type).thickness,
		units
	)}
	{unitLabel}. Measure yours and correct it above.
</p>
{#each FACES as face (face.key)}
	{@const color = packaging.board[face.key]}
	<div class="field wide">
		<label for="board-{face.key}">{face.label}</label>
		<div class="color-row">
			<select
				id="board-{face.key}"
				value={BOARD_COLORS.some((item) => item.value === color) ? color : ''}
				onchange={(e) => setColor(face.key, e.currentTarget.value)}
			>
				{#each BOARD_COLORS as item (item.value)}
					<option value={item.value}>{item.name}</option>
				{/each}
				<option value="" disabled>Custom</option>
			</select>
			<!-- Set on close rather than as the picker is dragged, so one pick is one undo step. -->
			<input
				type="color"
				aria-label="{face.name} color"
				title="Pick any color"
				value={color}
				onchange={(e) => setColor(face.key, e.currentTarget.value)}
			/>
		</div>
	</div>
{/each}
<label class="field wide">
	Fold allowance
	<select
		value={packaging.foldCompensation}
		onchange={(e) =>
			actions.setPackaging(
				'foldCompensation',
				e.currentTarget.value as PackagingData['foldCompensation']
			)}
	>
		<option value="none">None (cut to drawn size)</option>
		<option value="computed">Computed from radius and K factor</option>
		<option value="manual">Measured deduction</option>
	</select>
</label>
{#if packaging.foldCompensation === 'manual'}
	<label class="field wide">
		Deduction per fold
		<span class="measure" data-unit={unitLabel}
			><input
				type="number"
				step="0.001"
				value={mm(packaging.foldDeduction)}
				oninput={(e) => setPackaging('foldDeduction', e.currentTarget.value)}
			/></span
		>
	</label>
{/if}
{#if packaging.foldCompensation === 'computed'}
	<label class="field">
		Radius factor
		<input
			type="number"
			step="0.05"
			value={packaging.foldRadiusFactor}
			oninput={(e) => actions.setPackaging('foldRadiusFactor', Number(e.currentTarget.value))}
		/>
	</label>
	<label class="field">
		K factor
		<input
			type="number"
			step="0.05"
			value={packaging.foldKFactor}
			oninput={(e) => actions.setPackaging('foldKFactor', Number(e.currentTarget.value))}
		/>
	</label>
{/if}

<style>
	.note {
		grid-column: 1 / -1;
		margin: -4px 0 0;
		color: var(--ink-soft);
		font-size: 11px;
		line-height: 1.45;
	}

	.color-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 46px;
		gap: 6px;
	}

	.color-row input {
		padding: 3px;
		cursor: pointer;
	}
</style>

<script lang="ts">
	import { untrack } from 'svelte';
	import Icon from '$lib/components/icons/Icon.svelte';
	import { lengthText } from '$lib/core/design/dimensions.js';
	import type { Point } from '$lib/core/geometry/primitives.js';
	import { display, parseDisplay, type Units } from '$lib/core/units.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import { createDefaultDesign } from '$lib/features/document.js';
	import { DEFAULT_EASE } from '$lib/features/packaging/actions.js';
	import { BOARD_TYPE_IDS, BOARD_TYPES, withBoardType } from '$lib/features/packaging/boards.js';
	import { catalogBox } from '$lib/features/packaging/box-catalog.js';
	import { allGeometry } from '$lib/features/packaging/model.js';
	import {
		boxesForPack,
		DEFAULT_CUSHION,
		MAX_ITEMS,
		packInBox,
		packLayout,
		planPack,
		requestProblem,
		type Hold,
		type PackItem,
		type PackRequest
	} from '$lib/features/packaging/planner.js';
	import { productColor } from '$lib/features/packaging/products.js';
	import type { BoardTypeId, ProductShape } from '$lib/features/packaging/types.js';
	import { validateDocument } from '$lib/features/workspaces.js';
	import PackSideView from './PackSideView.svelte';
	import ProductShapeField from './ProductShapeField.svelte';

	/**
	 * A design begun from what it has to hold: the products, then a box for them,
	 * then the board. What will be cut is drawn as it is worked out, from the same
	 * planner that makes the design.
	 */
	let { editor, onDone }: { editor: EditorState; onDone: () => void } = $props();

	type Row = {
		readonly id: number;
		readonly name: string;
		readonly shape: ProductShape;
		readonly outline: readonly Point[] | null;
		readonly length: number;
		readonly width: number;
		readonly height: number;
		readonly count: number;
		readonly hold: PackItem['hold'];
	};

	// Asked once, as the dialog opens: the operator's own units and stock.
	const stock = untrack(() => ({ ...editor.design.stock }));
	let units = $state<Units>(stock.units);
	let nextId = 1;
	const newRow = (size: Pick<Row, 'length' | 'width' | 'height'>): Row => ({
		id: nextId++,
		name: '',
		shape: 'box',
		outline: null,
		...size,
		count: 1,
		hold: 'auto'
	});
	let rows = $state.raw<readonly Row[]>([newRow({ length: 110, width: 85, height: 95 })]);
	let ease = $state(DEFAULT_EASE);
	let cushion = $state(DEFAULT_CUSHION);
	let board = $state<BoardTypeId>('b-flute');
	let sheet = $state({ sheetWidth: stock.sheetWidth, sheetHeight: stock.sheetHeight });
	/** The box asked for: a model, none, or the smallest that fits, whichever that is. */
	let choice = $state<'smallest' | 'none' | (string & {})>('smallest');

	const nameOf = (row: Row, index: number) => row.name.trim() || `Product ${index + 1}`;
	const change = (id: number, values: Partial<Row>) =>
		(rows = rows.map((row) => (row.id === id ? { ...row, ...values } : row)));

	const base = $derived.by(() => {
		const design = createDefaultDesign('packaging');
		return withBoardType({ ...design, stock: { ...design.stock, ...sheet, units } }, board);
	});
	const thickness = $derived(base.stock.material);
	const asked = $derived<PackRequest>({
		items: rows.map((row, index) => {
			const { shape, outline, length, width, height, count, hold } = row;
			const name = nameOf(row, index);
			return { product: { name, shape, outline, length, width, height }, count, hold };
		}),
		ease,
		cushion,
		box: null
	});
	const problem = $derived(requestProblem(asked));
	const boxes = $derived(boxesForPack(asked, thickness));
	const chosen = $derived(
		choice === 'none'
			? null
			: ((boxes.some((box) => box.model === choice) ? catalogBox(choice) : boxes[0]) ?? null)
	);
	const request = $derived({
		...asked,
		box: chosen && !problem ? packInBox(chosen, asked, thickness) : null
	});
	const layout = $derived(problem ? null : packLayout(request, thickness));
	const plan = $derived.by(() => {
		if (problem) return null;
		let next = 0;
		return planPack(base, request, () => `preview-${++next}`);
	});
	const sheets = $derived(
		(plan?.sheets ?? base.sheets).map((item) => ({
			...item,
			paths: plan ? allGeometry(plan, item.id).paths : []
		}))
	);
	const found = $derived(plan ? validateDocument(plan) : []);

	const FIELDS = [
		{ key: 'length', label: 'Length' },
		{ key: 'width', label: 'Width' },
		{ key: 'height', label: 'Height' }
	] as const;
	const HOLDS = [
		{ id: 'auto', label: 'Work it out' },
		{ id: 'floor', label: 'On the floor' },
		{ id: 'riser', label: 'On a riser' },
		{ id: 'tray', label: 'In a tray' }
	] as const;
	const said = (hold: Hold, count: number) =>
		hold.kind === 'floor'
			? 'Tall enough to stand on the floor of the box'
			: hold.kind === 'riser'
				? `Lifted to the panel by a ${lengthText(hold.size, units)} riser`
				: `Hung in ${count === 1 ? 'a tray' : `${count} trays`}, ${lengthText(hold.size, units)} deep`;

	const mm = (raw: string) => (raw.trim() === '' ? NaN : parseDisplay(raw, units));
	const size = (box: { length: number; width: number; height: number }) =>
		[box.length, box.width, box.height].map((side) => display(side, units)).join(' × ');

	function setSize(row: Row, key: (typeof FIELDS)[number]['key'], raw: string): void {
		const value = mm(raw);
		// A drawn outline keeps its proportions, whichever side is typed.
		if (row.shape === 'outline' && key !== 'height' && value > 0 && row[key] > 0) {
			const factor = value / row[key];
			change(row.id, { length: row.length * factor, width: row.width * factor });
		} else {
			change(row.id, { [key]: value });
		}
	}

	function create(): void {
		if (problem) return;
		const design = planPack(base, request, () => crypto.randomUUID());
		const names = rows.map((row) => row.name.trim()).filter(Boolean);
		editor.setDesign({ ...design, name: names.slice(0, 3).join(', ') });
		onDone();
	}
</script>

<form
	class="starter"
	onsubmit={(event) => {
		event.preventDefault();
		create();
	}}
>
	<div class="ask">
		<fieldset>
			<legend>What goes in the box</legend>
			{#each rows as row, index (row.id)}
				<div class="item" role="group" aria-label={nameOf(row, index)}>
					<div class="item-head">
						<i style:background={productColor(index)}></i>
						<input
							class="name"
							aria-label="Name"
							placeholder="Product {index + 1}"
							maxlength="60"
							value={row.name}
							oninput={(event) => change(row.id, { name: event.currentTarget.value })}
						/>
						{#if rows.length > 1}
							<button
								type="button"
								class="button icon"
								aria-label="Remove {nameOf(row, index)}"
								title="Remove"
								onclick={() => (rows = rows.filter((item) => item.id !== row.id))}
							>
								<Icon name="close" size={16} />
							</button>
						{/if}
					</div>
					<div class="item-fields">
						<div class="field shape">
							Seen from above
							<ProductShapeField
								shape={row.shape}
								outline={row.outline}
								onShape={(shape) => change(row.id, { shape, outline: null })}
								onOutline={(read) => change(row.id, { shape: 'outline', ...read })}
							/>
						</div>
						{#each FIELDS as field (field.key)}
							<label class="field">
								{field.label}
								<span class="measure" data-unit={units}>
									<input
										type="number"
										min="0"
										step="0.001"
										value={Number.isFinite(row[field.key]) ? display(row[field.key], units) : ''}
										oninput={(event) => setSize(row, field.key, event.currentTarget.value)}
									/>
								</span>
							</label>
						{/each}
						<label class="field">
							How many
							<input
								type="number"
								min="1"
								max="60"
								step="1"
								value={row.count}
								oninput={(event) => change(row.id, { count: Number(event.currentTarget.value) })}
							/>
						</label>
						<label class="field held">
							Held
							<select
								value={row.hold}
								onchange={(event) => {
									const hold = HOLDS.find((item) => item.id === event.currentTarget.value);
									if (hold) change(row.id, { hold: hold.id });
								}}
							>
								{#each HOLDS as hold (hold.id)}
									<option value={hold.id}>{hold.label}</option>
								{/each}
							</select>
						</label>
					</div>
					{#if layout?.holds[index]}
						<p class="said">{said(layout.holds[index], row.count)}.</p>
					{/if}
				</div>
			{/each}
			{#if rows.length < MAX_ITEMS}
				<button
					type="button"
					class="button add"
					onclick={() => (rows = [...rows, newRow({ length: 75, width: 50, height: 30 })])}
				>
					<Icon name="add" size={16} />
					Add another product
				</button>
			{/if}
		</fieldset>

		<fieldset>
			<legend>What it ships in</legend>
			<div class="choices" role="radiogroup" aria-label="Box">
				{#each boxes as box (box.model)}
					<label class="choice" class:on={chosen?.model === box.model}>
						<input
							type="radio"
							name="box"
							checked={chosen?.model === box.model}
							onchange={() => (choice = box.model)}
						/>
						<span>{size(box)} <small>{units}</small></span>
						<small>Uline {box.model}, {box.color}</small>
					</label>
				{/each}
				<label class="choice" class:on={chosen === null}>
					<input
						type="radio"
						name="box"
						checked={chosen === null}
						onchange={() => (choice = 'none')}
					/>
					<span>No box yet</span>
					<small>{boxes.length ? 'Just the insert' : 'None in the catalog is big enough'}</small>
				</label>
			</div>
		</fieldset>

		<fieldset>
			<legend>What it is cut from</legend>
			<div class="thirds">
				<label class="field">
					Board
					<select
						value={board}
						onchange={(event) => {
							const id = BOARD_TYPE_IDS.find((item) => item === event.currentTarget.value);
							if (id) board = id;
						}}
					>
						{#each BOARD_TYPES as type (type.id)}
							<option value={type.id}>{type.label}</option>
						{/each}
					</select>
				</label>
				{#each [{ key: 'sheetWidth', label: 'Sheet width' }, { key: 'sheetHeight', label: 'Sheet height' }] as const as field (field.key)}
					<label class="field">
						{field.label}
						<span class="measure" data-unit={units}>
							<input
								type="number"
								min="0"
								step="0.001"
								value={display(sheet[field.key], units)}
								onchange={(event) => {
									const value = mm(event.currentTarget.value);
									if (value > 0) sheet = { ...sheet, [field.key]: value };
								}}
							/>
						</span>
					</label>
				{/each}
				<label class="field" title="Board left between products, and around them">
					Cushion
					<span class="measure" data-unit={units}>
						<input
							type="number"
							min="0"
							step="0.001"
							value={display(cushion, units)}
							oninput={(event) => (cushion = mm(event.currentTarget.value))}
						/>
					</span>
				</label>
				<label class="field" title="Room around each product in its opening">
					Ease
					<span class="measure" data-unit={units}>
						<input
							type="number"
							min="0"
							step="0.001"
							value={display(ease, units)}
							oninput={(event) => (ease = mm(event.currentTarget.value))}
						/>
					</span>
				</label>
				<label class="field">
					Units
					<select
						value={units}
						onchange={(event) => (units = event.currentTarget.value === 'mm' ? 'mm' : 'in')}
					>
						<option value="in">Inches</option>
						<option value="mm">Millimeters</option>
					</select>
				</label>
			</div>
		</fieldset>
	</div>

	<aside class="plan" aria-label="What will be made">
		{#if layout}
			<figure>
				<PackSideView
					{layout}
					items={asked.items}
					{thickness}
					boxHeight={request.box?.height ?? null}
				/>
				<figcaption>
					From the side. The panel stands {lengthText(layout.wall, units)} high.
				</figcaption>
			</figure>
		{/if}
		<figure>
			<div class="sheets" class:many={sheets.length > 1}>
				{#each sheets as item (item.id)}
					<svg
						viewBox="-2 -2 {sheet.sheetWidth + 4} {sheet.sheetHeight + 4}"
						role="img"
						aria-label="{item.name}, flat"
					>
						<g transform="translate(0 {sheet.sheetHeight}) scale(1 -1)">
							<rect class="sheet" width={sheet.sheetWidth} height={sheet.sheetHeight} rx="3" />
							{#each item.paths as path, index (index)}
								<polyline
									class={path.type}
									points={(path.closed ? [...path.points, path.points[0]!] : path.points)
										.map((p) => `${p.x},${p.y}`)
										.join(' ')}
								/>
							{/each}
						</g>
					</svg>
				{/each}
			</div>
			<figcaption>
				{#if layout}
					{sheets.length === 1 ? 'Cut from one sheet.' : `Cut from ${sheets.length} sheets.`}
					The panel is {lengthText(layout.panelW, units)} × {lengthText(layout.panelH, units)} at its
					smallest.
				{/if}
			</figcaption>
		</figure>
		{#if problem}
			<p class="say">{problem}.</p>
		{:else if found[0]}
			<p class="say warn">
				{found[0].message}. Use a bigger sheet or fewer products, or create it and adjust it there.
			</p>
		{/if}
		<button class="button primary large" type="submit" disabled={problem !== null}>
			Create design
		</button>
		<p class="fine">Everything here can be changed afterwards.</p>
	</aside>
</form>

<style>
	.starter {
		display: grid;
		grid-template-columns: minmax(0, 1.45fr) minmax(260px, 1fr);
		gap: 40px;
	}

	.ask {
		display: grid;
		align-content: start;
		gap: 32px;
		min-width: 0;
	}

	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	legend {
		margin-bottom: 12px;
		padding: 0;
		font-size: 14px;
		font-weight: 600;
	}

	.item {
		padding-bottom: 18px;
		margin-bottom: 18px;
		border-bottom: 1px solid var(--line);
	}

	.item-head {
		display: flex;
		align-items: center;
		gap: 9px;
		min-height: 32px;
		margin-bottom: 8px;
	}

	.item-head i {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 50%;
	}

	/* Reads as the product's heading until it is used, then as the field it is. */
	.name:not(:hover, :focus) {
		background: transparent;
	}

	.name {
		padding-left: 6px;
		font-weight: 600;
	}

	.item-fields {
		display: grid;
		grid-template-columns: repeat(12, minmax(0, 1fr));
		gap: 14px 12px;
	}

	.item-fields > * {
		grid-column: span 3;
	}

	.item-fields .shape {
		grid-column: span 8;
	}

	.item-fields .held {
		grid-row: 1;
		grid-column: 9 / -1;
	}

	.said {
		margin: 12px 0 0;
		color: var(--ink-faint);
		font-size: 12px;
	}

	.add {
		padding-left: 8px;
	}

	.thirds {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 14px 12px;
	}

	.choices {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
		gap: 8px;
	}

	.choice {
		position: relative;
		display: grid;
		gap: 2px;
		padding: 10px 12px;
		border: 1px solid transparent;
		border-radius: 8px;
		background: var(--field);
		font-variant-numeric: tabular-nums;
		cursor: pointer;
	}

	.choice:hover {
		background: var(--field-hover);
	}

	.choice.on {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.choice:has(:focus-visible) {
		outline: 3px solid color-mix(in srgb, var(--accent) 18%, transparent);
	}

	.choice input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}

	.choice small {
		color: var(--ink-faint);
		font-size: 11.5px;
	}

	.plan {
		position: sticky;
		top: 0;
		display: grid;
		align-self: start;
		gap: 20px;
	}

	figure {
		display: grid;
		gap: 10px;
		margin: 0;
	}

	figcaption {
		color: var(--ink-faint);
		font-size: 12px;
		line-height: 1.5;
	}

	.sheets {
		display: grid;
		gap: 10px;
		justify-items: center;
		padding: 14px;
		border-radius: var(--radius-large);
		background: var(--canvas);
	}

	.sheets.many {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}

	.sheets svg {
		width: 100%;
		max-height: 230px;
	}

	.sheet {
		fill: var(--surface);
	}

	polyline {
		fill: none;
		stroke-width: 1.1;
		vector-effect: non-scaling-stroke;
	}

	.cut {
		stroke: var(--cut);
	}

	.score {
		stroke: var(--score-down);
		stroke-dasharray: 3 2;
	}

	.say {
		margin: 0;
		line-height: 1.5;
	}

	.warn {
		padding: 10px 12px;
		border-radius: 8px;
		background: var(--warn-bg);
		color: var(--warn-ink);
		font-size: 12px;
	}

	.fine {
		margin: -10px 0 0;
		color: var(--ink-faint);
		font-size: 12px;
		text-align: center;
	}

	@media (max-width: 860px) {
		.starter {
			grid-template-columns: 1fr;
			gap: 32px;
		}

		.plan {
			position: static;
		}

		.item-fields > * {
			grid-column: span 6;
		}

		.item-fields .shape,
		.item-fields .held {
			grid-column: 1 / -1;
			grid-row: auto;
		}

		.thirds {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>

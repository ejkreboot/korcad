<script lang="ts">
	import { untrack } from 'svelte';
	import { lengthText } from '$lib/core/design/dimensions.js';
	import { display, parseDisplay, type Units } from '$lib/core/units.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import { createDefaultDesign } from '$lib/features/document.js';
	import { BOARD_TYPE_IDS, BOARD_TYPES, withBoardType } from '$lib/features/packaging/boards.js';
	import { catalogBox } from '$lib/features/packaging/box-catalog.js';
	import { allGeometry } from '$lib/features/packaging/model.js';
	import {
		blankSize,
		boxesForPack,
		DEFAULT_CUSHION,
		DEFAULT_EASE,
		packInBox,
		planPack,
		requestProblem,
		type PackRequest
	} from '$lib/features/packaging/planner.js';
	import type { BoardTypeId } from '$lib/features/packaging/types.js';
	import { packagingData } from '$lib/features/packaging/view.js';

	/**
	 * A design begun from what it has to hold: the product, then a box for it,
	 * then the board. What will be cut is drawn as it is worked out, from the same
	 * planner that makes the design.
	 */
	let { editor, onDone }: { editor: EditorState; onDone: () => void } = $props();

	// Asked once, as the dialog opens: the operator's own units and stock.
	const stock = untrack(() => ({ ...editor.design.stock }));
	let units = $state<Units>(stock.units);
	let name = $state('');
	let product = $state({ length: 110, width: 85, height: 95 });
	let count = $state(1);
	let ease = $state(DEFAULT_EASE);
	let cushion = $state(DEFAULT_CUSHION);
	let board = $state<BoardTypeId>('b-flute');
	let sheet = $state({ sheetWidth: stock.sheetWidth, sheetHeight: stock.sheetHeight });
	/** The box asked for: a model, none, or the smallest that fits, whichever that is. */
	let choice = $state<'smallest' | 'none' | (string & {})>('smallest');

	const base = $derived.by(() => {
		const design = createDefaultDesign('packaging');
		return withBoardType({ ...design, stock: { ...design.stock, ...sheet, units } }, board);
	});
	const thickness = $derived(base.stock.material);
	const asked = $derived<PackRequest>({
		product: { name: name.trim() || 'Product', ...product },
		count,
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
	const plan = $derived.by(() => {
		if (problem) return null;
		let next = 0;
		const request = { ...asked, box: chosen ? packInBox(chosen, asked, thickness) : null };
		return planPack(base, request, () => `preview-${++next}`);
	});
	const paths = $derived(plan ? allGeometry(plan).paths : []);
	const blank = $derived(plan ? blankSize(plan) : null);
	const fits = $derived(
		blank !== null && blank.w <= sheet.sheetWidth && blank.h <= sheet.sheetHeight
	);
	const data = $derived(plan ? packagingData(plan) : null);

	const FIELDS = [
		{ key: 'length', label: 'Length' },
		{ key: 'width', label: 'Width' },
		{ key: 'height', label: 'Height' }
	] as const;
	const mm = (raw: string) => (raw.trim() === '' ? NaN : parseDisplay(raw, units));
	const size = (box: { length: number; width: number; height: number }) =>
		`${[box.length, box.width, box.height].map((side) => display(side, units)).join(' × ')} ${units}`;

	function create(): void {
		if (problem) return;
		const request = { ...asked, box: chosen ? packInBox(chosen, asked, thickness) : null };
		const design = planPack(base, request, () => crypto.randomUUID());
		editor.setDesign({ ...design, name: name.trim() });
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
			<legend>What are you packing?</legend>
			<label class="field wide">
				Product
				<input bind:value={name} placeholder="Product" maxlength="60" />
			</label>
			<div class="thirds">
				{#each FIELDS as field (field.key)}
					<label class="field">
						{field.label} ({units})
						<input
							type="number"
							min="0"
							step="0.001"
							value={display(product[field.key], units)}
							oninput={(event) =>
								(product = { ...product, [field.key]: mm(event.currentTarget.value) })}
						/>
					</label>
				{/each}
				<label class="field">
					How many
					<input type="number" min="1" max="60" step="1" bind:value={count} />
				</label>
				<label class="field" title="Board left between products, and around them">
					Cushion ({units})
					<input
						type="number"
						min="0"
						step="0.001"
						value={display(cushion, units)}
						oninput={(event) => (cushion = mm(event.currentTarget.value))}
					/>
				</label>
				<label class="field" title="Room around each product in its opening">
					Ease ({units})
					<input
						type="number"
						min="0"
						step="0.001"
						value={display(ease, units)}
						oninput={(event) => (ease = mm(event.currentTarget.value))}
					/>
				</label>
			</div>
		</fieldset>

		<fieldset>
			<legend>What does it ship in?</legend>
			<div class="choices" role="radiogroup" aria-label="Box">
				{#each boxes as box (box.model)}
					<label class="choice" class:on={chosen?.model === box.model}>
						<input
							type="radio"
							name="box"
							checked={chosen?.model === box.model}
							onchange={() => (choice = box.model)}
						/>
						<span>{size(box)}</span>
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
			<legend>What is it cut from?</legend>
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
				<label class="field">
					Sheet width ({units})
					<input
						type="number"
						min="0"
						step="0.001"
						value={display(sheet.sheetWidth, units)}
						onchange={(event) => {
							const value = mm(event.currentTarget.value);
							if (value > 0) sheet = { ...sheet, sheetWidth: value };
						}}
					/>
				</label>
				<label class="field">
					Sheet height ({units})
					<input
						type="number"
						min="0"
						step="0.001"
						value={display(sheet.sheetHeight, units)}
						onchange={(event) => {
							const value = mm(event.currentTarget.value);
							if (value > 0) sheet = { ...sheet, sheetHeight: value };
						}}
					/>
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

	<aside class="plan" aria-label="What will be cut">
		<svg
			viewBox="-8 -8 {sheet.sheetWidth + 16} {sheet.sheetHeight + 16}"
			role="img"
			aria-label="Flat pattern on its sheet"
		>
			<g transform="translate(0 {sheet.sheetHeight}) scale(1 -1)">
				<rect class="sheet" width={sheet.sheetWidth} height={sheet.sheetHeight} rx="3" />
				{#each paths as path, index (index)}
					<polyline
						class={path.type}
						points={(path.closed ? [...path.points, path.points[0]!] : path.points)
							.map((p) => `${p.x},${p.y}`)
							.join(' ')}
					/>
				{/each}
			</g>
		</svg>
		{#if problem}
			<p class="say">{problem}.</p>
		{:else if data && blank}
			<dl>
				<div>
					<dt>Deck</dt>
					<dd>{lengthText(data.deckW, units)} × {lengthText(data.deckH, units)}</dd>
				</div>
				<div>
					<dt>Stands</dt>
					<dd>{lengthText(data.perimeterWall, units)} high</dd>
				</div>
				<div>
					<dt>Flat</dt>
					<dd>{lengthText(blank.w, units)} × {lengthText(blank.h, units)}</dd>
				</div>
			</dl>
			{#if !fits}
				<p class="say warn">
					That is bigger than your sheet. Use a bigger one, a smaller box, or fewer to a box.
				</p>
			{/if}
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
		grid-template-columns: minmax(0, 1.25fr) minmax(240px, 1fr);
		gap: 28px;
	}

	.ask {
		display: grid;
		align-content: start;
		gap: 24px;
		min-width: 0;
	}

	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	legend {
		margin-bottom: 10px;
		padding: 0;
		font-size: 14px;
		font-weight: 600;
	}

	.thirds {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 10px;
		margin-top: 10px;
	}

	.choices {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
		gap: 6px;
	}

	.choice {
		display: grid;
		gap: 1px;
		padding: 9px 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		font-size: 13px;
		font-variant-numeric: tabular-nums;
		cursor: pointer;
	}

	.choice:hover {
		border-color: var(--line-strong);
	}

	.choice.on {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.choice:has(:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.choice input {
		position: absolute;
		width: 1px;
		height: 1px;
		min-height: 0;
		opacity: 0;
	}

	.choice small {
		color: var(--ink-soft);
		font-size: 11px;
	}

	.plan {
		display: grid;
		align-content: start;
		gap: 14px;
	}

	.plan svg {
		width: 100%;
		max-height: 300px;
		padding: 10px;
		border-radius: var(--radius-large);
		background: var(--canvas);
	}

	.sheet {
		fill: var(--surface);
	}

	polyline {
		fill: none;
		stroke-width: 1.4;
		vector-effect: non-scaling-stroke;
	}

	.cut {
		stroke: var(--cut);
	}

	.score {
		stroke: var(--score-down);
		stroke-dasharray: 4 3;
	}

	dl {
		display: grid;
		gap: 6px;
		margin: 0;
		font-size: 13px;
	}

	dl div {
		display: flex;
		justify-content: space-between;
		gap: 12px;
	}

	dt {
		color: var(--ink-soft);
	}

	dd {
		margin: 0;
		font-variant-numeric: tabular-nums;
	}

	.say {
		margin: 0;
		font-size: 13px;
		line-height: 1.5;
	}

	.warn {
		padding: 9px 12px;
		border-radius: var(--radius);
		background: var(--warn-bg);
		color: var(--warn-ink);
	}

	.fine {
		margin: -6px 0 0;
		color: var(--ink-faint);
		font-size: 12px;
		text-align: center;
	}

	@media (max-width: 760px) {
		.starter {
			grid-template-columns: 1fr;
		}

		.thirds {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>

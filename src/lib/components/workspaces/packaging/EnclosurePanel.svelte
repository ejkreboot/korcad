<script lang="ts">
	import { lengthText } from '$lib/core/design/dimensions.js';
	import { display, parseDisplay } from '$lib/core/units.js';
	import CollapsiblePanel from '$lib/components/editor/CollapsiblePanel.svelte';
	import { packagingActions } from '$lib/features/packaging/actions.js';
	import {
		BOX_CATALOG,
		catalogBox,
		catalogUrl,
		type CatalogBox
	} from '$lib/features/packaging/box-catalog.js';
	import { DEFAULT_CLEARANCE } from '$lib/features/packaging/defaults.js';
	import {
		boxesThatFit,
		enclosureFromCatalog,
		enclosureName,
		fitInsert,
		packedBounds
	} from '$lib/features/packaging/enclosure.js';
	import type { Enclosure, EnclosureStyle } from '$lib/features/packaging/types.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';

	/** The box the insert goes in: picked from the catalog or typed in, and how well it fits. */
	let { editor }: { editor: EditorState } = $props();

	const CUSTOM = 'custom';

	const actions = $derived(packagingActions(editor));
	const box = $derived(actions.view.enclosure);
	const units = $derived(editor.design.stock.units);
	const unitLabel = $derived(units === 'in' ? 'in' : 'mm');

	/** The insert and what stands in it, since the box has to take both. */
	const insert = $derived(packedBounds(editor.design));
	const insertSize = $derived({
		x: insert.max.x - insert.min.x,
		y: insert.max.y - insert.min.y,
		z: insert.max.z - insert.min.z
	});
	const suggestions = $derived(boxesThatFit(insert, box?.clearance ?? DEFAULT_CLEARANCE));
	const fit = $derived(box ? fitInsert(insert, box) : null);

	const size = ({ length, width, height }: Pick<Enclosure, 'length' | 'width' | 'height'>) =>
		`${[length, width, height].map((value) => display(value, units)).join(' × ')} ${unitLabel}`;
	// Size first, so typing a length in the open list finds it.
	const optionText = (item: CatalogBox) => `${size(item)} · ${item.model}`;
	const status = $derived(box ? `${enclosureName(box)}, ${size(box)}` : 'none');
	const badge = $derived(
		fit?.state === 'blocked' ? 'does not fit' : fit?.state === 'tight' ? 'tight' : ''
	);

	const LISTS = [
		{ label: 'Uline kraft mailers', color: 'kraft' },
		{ label: 'Uline white mailers', color: 'white' }
	] as const;

	function choose(value: string): void {
		if (value === '') return actions.setEnclosure(null);
		const clearance = box?.clearance ?? DEFAULT_CLEARANCE;
		if (value === CUSTOM) {
			// A custom box starts as the one it replaces, or as one that just takes the insert.
			const room = clearance * 2;
			return actions.setEnclosure(
				box
					? { ...box, model: null }
					: {
							model: null,
							style: 'mailer',
							color: 'kraft',
							length: Math.max(insertSize.x, insertSize.y) + room,
							width: Math.min(insertSize.x, insertSize.y) + room,
							height: insertSize.z + room,
							clearance,
							lengthAxis: insertSize.x >= insertSize.y ? 'x' : 'y'
						}
			);
		}
		const item = catalogBox(value);
		if (item) actions.setEnclosure(enclosureFromCatalog(item, insertSize, clearance));
	}

	function change(values: Partial<Enclosure>): void {
		if (box) actions.setEnclosure({ ...box, ...values });
	}

	function setLength(key: 'length' | 'width' | 'height' | 'clearance', raw: string): void {
		if (raw.trim() !== '') change({ [key]: parseDisplay(raw, units) });
	}

	/** Spare room in words; what does not go in is said as how much is missing. */
	const room = (spare: number) =>
		spare < -0.01 ? `${lengthText(-spare, units)} short` : lengthText(Math.max(0, spare), units);
</script>

<CollapsiblePanel title="Box" {status} {badge} openRequest={actions.enclosureSelected ? 1 : 0}>
	<div class="form-grid">
		<label class="field wide">
			Ships in
			<select
				value={box ? (box.model ?? CUSTOM) : ''}
				onchange={(event) => choose(event.currentTarget.value)}
			>
				<option value="">No box</option>
				<option value={CUSTOM}>Custom size</option>
				{#if box?.model && !catalogBox(box.model)}
					<!-- From a design saved with a catalog this build does not have. -->
					<option value={box.model}>{size(box)} · {box.model}</option>
				{/if}
				{#each LISTS as list (list.color)}
					<optgroup label={list.label}>
						{#each BOX_CATALOG.filter((item) => item.color === list.color) as item (item.model)}
							<option value={item.model}>{optionText(item)}</option>
						{/each}
					</optgroup>
				{/each}
			</select>
		</label>
	</div>

	<p class="field-label">Smallest mailers that fit</p>
	{#if suggestions.length}
		<div class="suggestions">
			{#each suggestions as item (item.model)}
				<button
					class="button"
					class:active={box?.model === item.model}
					aria-pressed={box?.model === item.model}
					onclick={() => choose(item.model)}
				>
					<span>{size(item)}</span>
					<small>{item.model}, {item.color}</small>
				</button>
			{/each}
		</div>
	{:else}
		<p class="note">
			None in the catalog takes this insert, {lengthText(insertSize.x, units)} × {lengthText(
				insertSize.y,
				units
			)} × {lengthText(insertSize.z, units)} folded. Pick a box and size the panel to it, or enter a custom
			size.
		</p>
	{/if}

	{#if box && fit}
		{#if box.model === null}
			<div class="form-grid spaced">
				<label class="field">
					Inside length
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							min="0"
							value={display(box.length, units)}
							oninput={(event) => setLength('length', event.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Inside width
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							min="0"
							value={display(box.width, units)}
							oninput={(event) => setLength('width', event.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Inside height
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							min="0"
							value={display(box.height, units)}
							oninput={(event) => setLength('height', event.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Closes with
					<select
						value={box.style}
						onchange={(event) => change({ style: event.currentTarget.value as EnclosureStyle })}
					>
						<option value="mailer">Hinged lid</option>
						<option value="carton">Four flaps</option>
					</select>
				</label>
				<label class="field">
					Color
					<select
						value={box.color}
						onchange={(event) =>
							change({ color: event.currentTarget.value === 'white' ? 'white' : 'kraft' })}
					>
						<option value="kraft">Kraft</option>
						<option value="white">White</option>
					</select>
				</label>
			</div>
		{/if}

		<div class="form-grid spaced">
			<label class="field">
				Clearance each side
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						min="0"
						value={display(box.clearance, units)}
						oninput={(event) => setLength('clearance', event.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Length runs
				<select
					value={box.lengthAxis}
					onchange={(event) =>
						change({ lengthAxis: event.currentTarget.value === 'y' ? 'y' : 'x' })}
				>
					<option value="x">Across the panel</option>
					<option value="y">Up the panel</option>
				</select>
			</label>
		</div>

		<dl class="fit" class:blocked={fit.state === 'blocked'} class:tight={fit.state === 'tight'}>
			<div>
				<dt>Side to side</dt>
				<dd>{room(fit.spare.x)}</dd>
			</div>
			<div>
				<dt>Front to back</dt>
				<dd>{room(fit.spare.y)}</dd>
			</div>
			<div>
				<dt>Headroom</dt>
				<dd>{room(fit.spare.z)}</dd>
			</div>
		</dl>
		{#if fit.state === 'blocked'}
			<p class="note">The insert does not go in, so its programs are held until it does.</p>
		{:else if fit.state === 'tight'}
			<p class="note">The insert goes in, with less than the clearance you asked for.</p>
		{/if}

		<div class="actions">
			<button class="button" onclick={() => actions.sizePanelToEnclosure()}
				>Size panel to box</button
			>
			<button
				class="button"
				disabled={actions.view.fabricationMode === 'router'}
				title="Add the flat pattern of a box this size, to cut instead of buying it"
				onclick={() => box && actions.cutEnclosure(box)}>Cut this box yourself</button
			>
		</div>

		{#if box.model !== null}
			<p class="note">
				Inside dimensions as listed by Uline, made to ±1/8 in.
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- another site, not a route -->
				<a href={catalogUrl(box.model)} target="_blank" rel="noopener noreferrer"
					>See {box.model} at Uline</a
				>
			</p>
		{/if}
	{/if}
</CollapsiblePanel>

<style>
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.spaced {
		margin-top: 12px;
	}

	.suggestions {
		display: grid;
		gap: 5px;
	}

	.suggestions .button {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 2px 8px;
		text-align: left;
	}

	.suggestions small,
	.note {
		color: var(--ink-soft);
		font-size: 11px;
		font-weight: 400;
	}

	.note {
		margin: 8px 0;
		line-height: 1.5;
	}

	.fit {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 6px;
		margin: 12px 0;
		padding: 9px 10px;
		border-radius: var(--radius);
		background: var(--ok-bg);
		color: var(--ok-ink);
	}

	.fit.tight {
		background: var(--warn-bg);
		color: var(--warn-ink);
	}

	.fit.blocked {
		background: var(--error-bg);
		color: var(--error-ink);
	}

	.note a {
		white-space: nowrap;
	}

	.fit dt {
		font-size: 11px;
	}

	.fit dd {
		margin: 2px 0 0;
		font-weight: 500;
		font-variant-numeric: tabular-nums;
	}
</style>

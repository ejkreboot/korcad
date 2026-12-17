<script lang="ts">
	import { display, parseDisplay } from '$lib/core/units.js';
	import type { Side } from '$lib/core/design/types.js';
	import type {
		Insert,
		Pocket,
		Support,
		SupportAnchor,
		SupportMount
	} from '$lib/features/packaging/types.js';
	import { CUTOUT_PRESETS, SUPPORT_PRESETS } from '$lib/features/packaging/presets.js';
	import { canSpanToPanel } from '$lib/features/packaging/levels.js';
	import { supportHasAncestor } from '$lib/features/packaging/mounting.js';
	import { regionOf } from '$lib/features/packaging/regions.js';
	import { packagingActions } from '$lib/features/packaging/actions.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import EnclosurePanel from './EnclosurePanel.svelte';
	import GraphicPanel from './GraphicPanel.svelte';
	import GraphicsPanel from './GraphicsPanel.svelte';
	import PartPanel from './PartPanel.svelte';
	import ProductsPanel from './ProductsPanel.svelte';

	/**
	 * Packaging's selection panels: the selected opening or support, or the panel
	 * when nothing is selected. Mounted only for a packaging sheet.
	 */
	let { editor }: { editor: EditorState } = $props();

	const actions = $derived(packagingActions(editor));
	const design = $derived(editor.design);
	/** The active sheet as packaging sees it: panel, perimeter, pockets, supports. */
	const packaging = $derived(actions.view);
	const units = $derived(design.stock.units);
	const pocket = $derived(packaging.pockets.find((p) => p.id === actions.selectedPocketId));
	const graphic = $derived(
		packaging.graphics.find((item) => item.id === actions.selectedGraphicId)
	);
	const part = $derived(packaging.parts.find((p) => p.id === actions.selectedPartId));
	const support = $derived(packaging.supports.find((r) => r.id === actions.selectedSupportId));
	const pocketHostName = $derived(
		pocket ? (regionOf(packaging, pocket.host)?.name ?? 'a missing part') : ''
	);
	const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];

	const sheet = $derived(design.sheets.find((item) => item.id === design.activeSheetId));
	const sheetType = $derived(editor.workspace.sheetTypes.find((type) => type.id === sheet?.type));
	/** Whether the insert being looked at is cut from this sheet, rather than only supported by it. */
	const onInsert = $derived(packaging.insertId === design.activeSheetId);
	const insertName = $derived(
		design.sheets.find((item) => item.id === packaging.insertId)?.name ?? null
	);
	const aboutSheet = $derived(
		sheet?.type === 'box'
			? 'A box to cut and fold yourself. Add one from the Template tool, and 3D shows it on its own.'
			: insertName
				? `Trays, risers, and loose parts for the insert on ${insertName}, which is what 3D shows. Select one to edit it, or draw one with the Support tool.`
				: 'Trays, risers, and loose parts. Add a sheet of type Insert for them to go in.'
	);

	const unitLabel = $derived(units === 'in' ? 'in' : 'mm');
	const mm = (value: number) => display(value, units);

	type NumericKey<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];

	function setInsert(key: NumericKey<Insert>, raw: string): void {
		const value = parseDisplay(raw, units);
		if (Number.isFinite(value)) actions.setInsert(key, value);
	}
	function setPocket(key: keyof Pocket, raw: string): void {
		if (!pocket) return;
		const value = parseDisplay(raw, units);
		if (Number.isFinite(value)) actions.updatePocket(pocket.id, { [key]: value });
	}
	const pocketGroup = $derived(actions.selectedPocketGroup);

	function movePocketGroupTo(key: 'x' | 'y', raw: string): void {
		if (!pocketGroup) return;
		const value = parseDisplay(raw, units);
		if (!Number.isFinite(value)) return;
		const { x, y } = pocketGroup.box;
		actions.movePocketGroup(pocketGroup.group.id, key === 'x' ? value : x, key === 'y' ? value : y);
	}

	/** A group always keeps its proportions; applied when the field is committed. */
	function scalePocketGroupTo(key: 'w' | 'h', raw: string): void {
		if (!pocketGroup) return;
		const value = parseDisplay(raw, units);
		if (Number.isFinite(value) && value > 0) {
			actions.scalePocketGroup(pocketGroup.group.id, value / pocketGroup.box[key]);
		}
	}

	function setSupport(key: keyof Support, raw: string): void {
		if (!support) return;
		const value = parseDisplay(raw, units);
		if (Number.isFinite(value)) actions.resizeSupport(support.id, { [key]: value });
	}

	/**
	 * The anchors this support may use. A tray is always slung under the panel,
	 * and a support cannot stand on itself or on anything standing on it.
	 */
	const anchorOptions = $derived.by((): { value: string; label: string }[] => {
		if (!support) return [];
		if (support.kind === 'tray') return [{ value: 'panel-underside', label: 'Underside of panel' }];
		return [
			{ value: 'box-floor', label: 'Box floor' },
			{ value: 'panel-top', label: 'Top of panel' },
			{ value: 'panel-underside', label: 'Underside of panel' },
			...packaging.supports
				.filter(
					(candidate) =>
						candidate.id !== support.id &&
						candidate.kind !== 'tray' &&
						!supportHasAncestor(candidate, support.id, packaging.supports)
				)
				.map((candidate) => ({
					value: `support:${candidate.id}`,
					label: `Top of ${candidate.name}`
				}))
		];
	});

	/** The select's value for the mount this support actually has. */
	const anchorValue = $derived(
		!support
			? ''
			: support.mount.anchor === 'support-top'
				? `support:${support.mount.supportId}`
				: support.mount.anchor
	);

	function setAnchor(raw: string): void {
		if (!support) return;
		const { offset } = support.mount;
		const mount: SupportMount = raw.startsWith('support:')
			? { anchor: 'support-top', supportId: raw.slice('support:'.length), offset }
			: { anchor: raw as Exclude<SupportAnchor, 'support-top'>, offset };
		// A height that can no longer span falls back to the height it had, so
		// the part never silently collapses to nothing.
		const heightMode: Support['heightMode'] =
			support.heightMode === 'span' && !canSpanToPanel({ ...support, mount }, actions.view)
				? 'fixed'
				: support.heightMode;
		actions.updateSupport(support.id, { mount, heightMode });
	}

	function setMountOffset(raw: string): void {
		if (!support) return;
		const offset = parseDisplay(raw, units);
		if (!Number.isFinite(offset)) return;
		actions.updateSupport(support.id, { mount: { ...support.mount, offset } });
	}

	function setHeightMode(mode: Support['heightMode']): void {
		if (!support) return;
		// Switching to a fixed height keeps the height it is showing, so the
		// part does not jump when the operator takes manual control.
		actions.updateSupport(support.id, { heightMode: mode, h: support.h });
	}

	const purposeLabel = (value: Pocket['purpose']) =>
		value === 'product'
			? 'Product opening'
			: value === 'imported'
				? 'Imported profile'
				: (CUTOUT_PRESETS.find((preset) => preset.id === value)?.label ?? value);

	const supportLabel = (item: Support) =>
		item.kind === 'tray'
			? 'Recessed tray'
			: item.kind === 'platform'
				? 'Platform step'
				: item.cornerClosure === 'lock'
					? 'Locking riser box'
					: 'Glued riser box';
</script>

{#if graphic}
	<GraphicPanel {editor} {graphic} />
{:else if pocketGroup}
	<section class="panel">
		<div class="panel-head">
			<h2>{pocketGroup.group.name}</h2>
			<button class="link danger" onclick={() => actions.removePocketGroup(pocketGroup.group.id)}>
				Delete
			</button>
		</div>
		<p class="badge">
			Imported group · {pocketGroup.members.length}
			{pocketGroup.members.length === 1 ? 'opening' : 'openings'}
		</p>

		<div class="form-grid">
			<label class="field wide">
				Name
				<input
					value={pocketGroup.group.name}
					oninput={(e) => actions.renamePocketGroup(pocketGroup.group.id, e.currentTarget.value)}
				/>
			</label>
			<label class="field">
				X from left
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(pocketGroup.box.x)}
						onchange={(e) => movePocketGroupTo('x', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Y from bottom
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(pocketGroup.box.y)}
						onchange={(e) => movePocketGroupTo('y', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Width
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(pocketGroup.box.w)}
						onchange={(e) => scalePocketGroupTo('w', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Height
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(pocketGroup.box.h)}
						onchange={(e) => scalePocketGroupTo('h', e.currentTarget.value)}
					/></span
				>
			</label>
		</div>
		<p class="help">
			An imported drawing moves, scales, rotates, and is deleted as one. A new width or height
			scales every opening in it together, keeping its proportions, and a rotation turns it about
			the centre of its box.
		</p>
	</section>
{:else if pocket}
	<section class="panel">
		<div class="panel-head">
			<h2>{pocket.name}</h2>
			<button class="link danger" onclick={() => actions.removePocket(pocket.id)}>Delete</button>
		</div>
		<p class="badge">{purposeLabel(pocket.purpose)}</p>
		<p class="host-line">Cut into {pocketHostName}</p>

		<div class="form-grid">
			<label class="field wide">
				Name
				<input
					value={pocket.name}
					oninput={(e) => actions.updatePocket(pocket.id, { name: e.currentTarget.value })}
				/>
			</label>
			<label class="field wide">
				Opening type
				<select
					value={pocket.purpose}
					onchange={(e) =>
						actions.updatePocket(pocket.id, {
							purpose: e.currentTarget.value as Pocket['purpose']
						})}
				>
					<option value="product">Product opening</option>
					{#each CUTOUT_PRESETS.filter((p) => p.id !== 'rectangle' && p.id !== 'folded') as preset (preset.id)}
						<option value={preset.id}>{preset.label}</option>
					{/each}
					<option value="imported">Imported profile</option>
				</select>
			</label>
			<label class="field wide">
				Shape
				<select
					value={pocket.shape}
					onchange={(e) =>
						actions.updatePocket(pocket.id, { shape: e.currentTarget.value as Pocket['shape'] })}
				>
					<option value="rectangle">Rectangle</option>
					<option value="rounded">Rounded rectangle</option>
					<option value="ellipse">Ellipse</option>
					{#if pocket.shape === 'profile'}<option value="profile">Imported profile</option>{/if}
				</select>
			</label>

			<label class="field">
				X from left
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(pocket.x)}
						oninput={(e) => setPocket('x', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Y from bottom
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(pocket.y)}
						oninput={(e) => setPocket('y', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Width
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(pocket.w)}
						oninput={(e) => setPocket('w', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Height
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(pocket.h)}
						oninput={(e) => setPocket('h', e.currentTarget.value)}
					/></span
				>
			</label>
			{#if pocket.shape === 'rounded'}
				<label class="field">
					Corner radius
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(pocket.cornerRadius)}
							oninput={(e) => setPocket('cornerRadius', e.currentTarget.value)}
						/></span
					>
				</label>
			{/if}
		</div>

		{#if pocket.shape === 'rectangle'}
			<p class="field-label">Walls</p>
			<div class="checkrow">
				{#each SIDES as side (side)}
					<label class="check" class:on={pocket.sides[side]}>
						<input
							type="checkbox"
							checked={pocket.sides[side]}
							onchange={(e) =>
								actions.updatePocket(pocket.id, {
									sides: { ...pocket.sides, [side]: e.currentTarget.checked }
								})}
						/>
						{side}
					</label>
				{/each}
			</div>

			<div class="form-grid" style="margin-top: 10px">
				<label class="field">
					Wall depth
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(pocket.wallDepth)}
							oninput={(e) => setPocket('wallDepth', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Corner relief
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(pocket.relief)}
							oninput={(e) => setPocket('relief', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Glue flange
					<select
						value={pocket.flangeEnabled ? 'yes' : 'no'}
						onchange={(e) =>
							actions.updatePocket(pocket.id, { flangeEnabled: e.currentTarget.value === 'yes' })}
					>
						<option value="yes">Enabled</option>
						<option value="no">Disabled</option>
					</select>
				</label>
				{#if pocket.flangeEnabled}
					<label class="field">
						Flange
						<span class="measure" data-unit={unitLabel}
							><input
								type="number"
								step="0.001"
								value={mm(pocket.flange)}
								oninput={(e) => setPocket('flange', e.currentTarget.value)}
							/></span
						>
					</label>
				{/if}
			</div>

			<p class="field-label">Finger pulls</p>
			<div class="checkrow">
				{#each SIDES as side (side)}
					<label class="check" class:on={pocket.pulls[side]}>
						<input
							type="checkbox"
							checked={pocket.pulls[side]}
							onchange={(e) =>
								actions.updatePocket(pocket.id, {
									pulls: { ...pocket.pulls, [side]: e.currentTarget.checked }
								})}
						/>
						{side}
					</label>
				{/each}
			</div>
			{#if SIDES.some((side) => pocket.pulls[side])}
				<div class="form-grid" style="margin-top: 10px">
					<label class="field">
						Pull diameter
						<span class="measure" data-unit={unitLabel}
							><input
								type="number"
								step="0.001"
								value={mm(pocket.pullDiameter)}
								oninput={(e) => setPocket('pullDiameter', e.currentTarget.value)}
							/></span
						>
					</label>
					<label class="field">
						Wall reach
						<span class="measure" data-unit={unitLabel}
							><input
								type="number"
								step="0.001"
								value={mm(pocket.pullDepth)}
								oninput={(e) => setPocket('pullDepth', e.currentTarget.value)}
							/></span
						>
					</label>
				</div>
			{/if}

			<p class="help">
				Draw the finished top opening, then refine its dimensions here. Walls and flanges are
				generated inward. Corner relief slots let adjacent walls fold without colliding.
			</p>
		{/if}
		{#if pocket.host.kind === 'stock'}
			<p class="help">
				This opening does not lie wholly on a part, so it is cut straight out of the stock and stays
				where it is. Move it wholly onto a part and it becomes that part's opening, moving with it.
			</p>
		{:else if pocket.host.kind === 'support'}
			<p class="help">
				An opening may go anywhere on its part's net and moves with the part. The 3D view shows it
				in the top panel, floor, and walls, but not in flanges or tabs, and folds its walls only
				from the top panel or floor.
			</p>
		{/if}
	</section>
{:else if support}
	<section class="panel">
		<div class="panel-head">
			<h2>{support.name}</h2>
			<button class="link danger" onclick={() => actions.removeSupport(support.id)}>Delete</button>
		</div>
		<p class="badge">{supportLabel(support)}</p>

		<div class="form-grid">
			<label class="field wide">
				Name
				<input
					value={support.name}
					oninput={(e) => actions.updateSupport(support.id, { name: e.currentTarget.value })}
				/>
			</label>
			<label class="field wide">
				Support type
				<select
					value={support.kind}
					onchange={(e) =>
						actions.updateSupport(support.id, { kind: e.currentTarget.value as Support['kind'] })}
				>
					{#each SUPPORT_PRESETS as preset (preset.id)}
						{#if preset.id !== 'riser-lock'}
							<option value={preset.id === 'riser-glue' ? 'riser' : preset.id}>
								{preset.id === 'riser-glue' ? 'Riser box' : preset.label}
							</option>
						{/if}
					{/each}
				</select>
			</label>
			<label class="field">
				Width
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(support.w)}
						oninput={(e) => setSupport('w', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Depth
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(support.d)}
						oninput={(e) => setSupport('d', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Height
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(support.h)}
						readonly={support.heightMode === 'span'}
						title={support.heightMode === 'span'
							? 'Derived from the gap up to the panel underside'
							: undefined}
						oninput={(e) => setSupport('h', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Glue flange
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(support.flange)}
						oninput={(e) => setSupport('flange', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field wide">
				Cutting sheet
				<select
					value={support.sheetId}
					onchange={(e) => actions.resizeSupport(support.id, { sheetId: e.currentTarget.value })}
				>
					{#each design.sheets.filter((candidate) => candidate.workspace === 'packaging') as option (option.id)}
						<option value={option.id}>{option.name}</option>
					{/each}
				</select>
			</label>

			<label class="field wide">
				Assembly mount
				<select
					value={anchorValue}
					disabled={support.kind === 'tray'}
					title={support.kind === 'tray'
						? 'A recessed tray always hangs under the panel'
						: 'The surface this part is built from'}
					onchange={(e) => setAnchor(e.currentTarget.value)}
				>
					{#each anchorOptions as option (option.value)}
						<option value={option.value}>{option.label}</option>
					{/each}
				</select>
			</label>
			<label class="field">
				Mount offset
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(support.mount.offset)}
						title="Distance away from the mounting surface"
						oninput={(e) => setMountOffset(e.currentTarget.value)}
					/></span
				>
			</label>
			{#if support.kind !== 'tray'}
				<label class="field">
					Height from
					<select
						value={support.heightMode}
						onchange={(e) => setHeightMode(e.currentTarget.value as Support['heightMode'])}
					>
						<option value="fixed">Fixed height</option>
						<option value="span" disabled={!canSpanToPanel(support, actions.view)}>
							Spans to panel
						</option>
					</select>
				</label>
			{/if}

			{#if support.kind === 'tray'}
				<label class="field">
					Panel overlap
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(support.overlap)}
							oninput={(e) => setSupport('overlap', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Wall taper
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(support.taper)}
							oninput={(e) => setSupport('taper', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field wide">
					Open side
					<select
						value={support.openSide}
						onchange={(e) =>
							actions.updateSupport(support.id, {
								openSide: e.currentTarget.value as Support['openSide']
							})}
					>
						<option value="none">Closed on all sides</option>
						{#each SIDES as side (side)}<option value={side}>{side}</option>{/each}
					</select>
				</label>
			{:else}
				<label class="field">
					Corner seam
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(support.seam)}
							oninput={(e) => setSupport('seam', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Corner closure
					<select
						value={support.cornerClosure}
						onchange={(e) =>
							actions.updateSupport(support.id, {
								cornerClosure: e.currentTarget.value as Support['cornerClosure']
							})}
					>
						<option value="glue">Glue tabs</option>
						<option value="lock">Locking tabs</option>
					</select>
				</label>
				<label class="field wide">
					Bottom flange
					<select
						value={support.bottomFlange ? 'yes' : 'no'}
						onchange={(e) =>
							actions.updateSupport(support.id, {
								bottomFlange: e.currentTarget.value === 'yes'
							})}
					>
						<option value="yes">Enabled</option>
						<option value="no">Disabled</option>
					</select>
				</label>
			{/if}
		</div>

		<p class="field-label">Finger pulls</p>
		<div class="checkrow">
			{#each SIDES as side (side)}
				<label class="check" class:on={support.pulls[side]}>
					<input
						type="checkbox"
						checked={support.pulls[side]}
						onchange={(e) =>
							actions.updateSupport(support.id, {
								pulls: { ...support.pulls, [side]: e.currentTarget.checked }
							})}
					/>
					{side}
				</label>
			{/each}
		</div>
		{#if SIDES.some((side) => support.pulls[side])}
			<div class="form-grid" style="margin-top: 10px">
				<label class="field">
					Pull diameter
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(support.pullDiameter)}
							oninput={(e) => setSupport('pullDiameter', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Wall reach
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(support.pullDepth)}
							oninput={(e) => setSupport('pullDepth', e.currentTarget.value)}
						/></span
					>
				</label>
			</div>
		{/if}
	</section>
{:else if part}
	<PartPanel {editor} {part} />
{:else if onInsert}
	<section class="panel">
		<h2>Insert</h2>
		<div class="form-grid">
			<label class="field">
				Panel X
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(packaging.panelX)}
						oninput={(e) => setInsert('panelX', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Panel Y
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(packaging.panelY)}
						oninput={(e) => setInsert('panelY', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Panel width
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(packaging.panelW)}
						oninput={(e) => setInsert('panelW', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field">
				Panel height
				<span class="measure" data-unit={unitLabel}
					><input
						type="number"
						step="0.001"
						value={mm(packaging.panelH)}
						oninput={(e) => setInsert('panelH', e.currentTarget.value)}
					/></span
				>
			</label>
			<label class="field wide">
				Perimeter
				<select
					value={packaging.perimeterType}
					onchange={(e) =>
						actions.setInsert('perimeterType', e.currentTarget.value as Insert['perimeterType'])}
				>
					<option value="folded">Walls with inward glue flanges</option>
					<option value="joist">Rolled edge joists</option>
					<option value="plain">Plain through cut</option>
				</select>
			</label>
			{#if packaging.perimeterType === 'folded'}
				<label class="field">
					Wall
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(packaging.perimeterWall)}
							oninput={(e) => setInsert('perimeterWall', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Flange
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(packaging.perimeterFlange)}
							oninput={(e) => setInsert('perimeterFlange', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Corner relief
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(packaging.perimeterRelief)}
							oninput={(e) => setInsert('perimeterRelief', e.currentTarget.value)}
						/></span
					>
				</label>
			{/if}
			{#if packaging.perimeterType === 'joist'}
				<label class="field">
					Joist axis
					<select
						value={packaging.joistAxis}
						onchange={(e) =>
							actions.setInsert('joistAxis', e.currentTarget.value as Insert['joistAxis'])}
					>
						<option value="vertical">Left and right</option>
						<option value="horizontal">Top and bottom</option>
					</select>
				</label>
				<label class="field">
					Folds
					<input
						type="number"
						min="1"
						max="5"
						step="1"
						value={packaging.joistFolds}
						oninput={(e) => actions.setInsert('joistFolds', Number(e.currentTarget.value))}
					/>
				</label>
				<label class="field">
					Joist height
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(packaging.joistHeight)}
							oninput={(e) => setInsert('joistHeight', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Joist depth
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(packaging.joistDepth)}
							oninput={(e) => setInsert('joistDepth', e.currentTarget.value)}
						/></span
					>
				</label>
			{/if}
		</div>
		<p class="help">
			Drag the panel or its edge grips on the canvas, or type exact dimensions here. Select an
			opening or support to edit it.
		</p>
	</section>
{:else}
	<section class="panel">
		<h2>{sheetType?.label ?? 'Sheet'}</h2>
		<p class="help">{aboutSheet}</p>
	</section>
{/if}

<ProductsPanel {editor} />
{#if packaging.insertId}<EnclosurePanel {editor} />{/if}
<GraphicsPanel {editor} />

<style>
	.host-line {
		margin: 6px 0 12px;
		color: var(--ink-soft);
		font-size: 12px;
	}
</style>

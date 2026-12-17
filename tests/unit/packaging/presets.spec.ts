import { describe, expect, it } from 'vitest';
import { SHEET } from '$lib/core/constants.js';
import { DEFAULT_MACHINE_PROFILE_ID } from '$lib/core/design/defaults.js';
import { supportDefaults } from '$lib/features/packaging/defaults.js';
import type { DesignState } from '$lib/core/design/types.js';
import type { Support } from '$lib/features/packaging/types.js';
import {
	CUTOUT_PRESETS,
	SUPPORT_PRESETS,
	createPocketFromPreset,
	type CutoutPreset,
	createSupportFromPreset,
	presetDrawsOnPanel,
	supportKindForPreset
} from '$lib/features/packaging/presets.js';
import { constrainSupportFlat, placeSupport } from '$lib/features/packaging/placement.js';
import { riserFlatBounds } from '$lib/features/packaging/supports.js';
import { allGeometry } from '$lib/features/packaging/model.js';
import { baseDesign, view, patchDesign, flatData } from '../../support/designs.js';
import { validate } from '$lib/features/packaging/validation.js';

/** A preset drawn on the first insert's panel. */
const pocketFrom = (...args: readonly [CutoutPreset, typeof rect, string, number]) =>
	createPocketFromPreset(...args, { kind: 'panel', sheetId: 'deck' });
const rect = { x: 200, y: 200, w: 120, h: 90 };
const design = baseDesign();

describe('cutout presets', () => {
	it('offers a distinct semantic type for every preset', () => {
		expect(new Set(CUTOUT_PRESETS.map((p) => p.id)).size).toBe(CUTOUT_PRESETS.length);
	});

	it('gives a plain rectangle no walls and a folded pocket four', () => {
		const plain = pocketFrom('rectangle', rect, 'a', 1);
		expect(plain.purpose).toBe('product');
		expect(Object.values(plain.sides).every((on) => !on)).toBe(true);

		const folded = pocketFrom('folded', rect, 'b', 1);
		expect(folded.purpose).toBe('product');
		expect(Object.values(folded.sides).every((on) => on)).toBe(true);
		expect(folded.flangeEnabled).toBe(true);
	});

	it('keeps the preset identity as the purpose for functional openings', () => {
		for (const preset of ['slot', 'cable', 'registration', 'ellipse', 'rounded'] as const) {
			expect(pocketFrom(preset, rect, 'p', 1).purpose).toBe(preset);
		}
	});

	it('forces a registration hole square so it locates in both axes', () => {
		const hole = pocketFrom('registration', rect, 'p', 1);
		expect(hole.w).toBe(hole.h);
		expect(hole.w).toBe(Math.min(rect.w, rect.h));
		// It stays centred on what was drawn.
		expect(hole.x + hole.w / 2).toBeCloseTo(rect.x + rect.w / 2, 6);
	});

	it('maps presets onto drawable shapes', () => {
		expect(pocketFrom('ellipse', rect, 'p', 1).shape).toBe('ellipse');
		expect(pocketFrom('slot', rect, 'p', 1).shape).toBe('rounded');
		expect(pocketFrom('rectangle', rect, 'p', 1).shape).toBe('rectangle');
	});

	it('produces geometry that validates', () => {
		const withPocket: DesignState = patchDesign(design, {
			pockets: [pocketFrom('folded', { x: 200, y: 200, w: 200, h: 150 }, 'p', 1)]
		});
		expect(validate(withPocket)).toEqual([]);
		expect(allGeometry(withPocket).paths.some((path) => path.role === 'top-fold')).toBe(true);
	});
});

describe('support presets', () => {
	const context = view(design);

	it('offers a distinct semantic type for every preset', () => {
		expect(new Set(SUPPORT_PRESETS.map((p) => p.id)).size).toBe(SUPPORT_PRESETS.length);
	});

	it('maps presets onto support kinds and closures', () => {
		expect(supportKindForPreset('tray')).toBe('tray');
		expect(supportKindForPreset('platform')).toBe('platform');
		expect(supportKindForPreset('riser-glue')).toBe('riser');
		expect(createSupportFromPreset('riser-lock', rect, 'r', 1, context).cornerClosure).toBe('lock');
		expect(createSupportFromPreset('riser-glue', rect, 'r', 1, context).cornerClosure).toBe('glue');
	});

	it('only draws a tray on the panel, since it needs a panel opening', () => {
		expect(presetDrawsOnPanel('tray')).toBe(true);
		expect(presetDrawsOnPanel('riser-glue')).toBe(false);
	});

	it('positions a tray by where it was drawn on the panel', () => {
		const tray = createSupportFromPreset('tray', rect, 't', 1, context);
		expect(tray.kind).toBe('tray');
		expect(tray.assemblyX).toBe(rect.x - flatData(design).panelX);
		expect(tray.assemblyY).toBe(rect.y - flatData(design).panelY);
		expect(tray.mount).toEqual({ anchor: 'panel-underside', offset: 0 });
	});

	it('lays a riser out where it was drawn on its own sheet', () => {
		const riser = createSupportFromPreset('riser-glue', rect, 'r', 1, {
			...context,
			activeSheetId: 'parts'
		});
		expect(riser.sheetId).toBe('parts');
		expect(riser.flatX).toBe(rect.x);
		expect(riser.flatY).toBe(rect.y);
		expect(riser.mount.anchor).toBe('box-floor');
	});
});

describe('support placement', () => {
	const support = (overrides: Partial<Support> = {}): Support => ({
		...supportDefaults('deck'),
		kind: 'riser',
		id: 'r',
		name: 'Riser',
		w: 100,
		d: 80,
		h: 40,
		mount: { anchor: 'box-floor', offset: 0 },
		...overrides
	});

	it('places a net in free space clear of the insert blank', () => {
		const placed = placeSupport(support(), view(design), () => 'new-sheet');
		const bounds = riserFlatBounds(
			{ ...support(), flatX: placed.flatX, flatY: placed.flatY },
			view(design)
		);
		expect(bounds.left).toBeGreaterThanOrEqual(0);
		expect(bounds.bottom).toBeGreaterThanOrEqual(0);
		expect(bounds.right).toBeLessThanOrEqual(SHEET);
		expect(bounds.top).toBeLessThanOrEqual(SHEET);
	});

	it('proposes a new sheet when nothing has room', () => {
		// A net far larger than the stock cannot fit anywhere.
		const huge = support({ w: SHEET, d: SHEET });
		const placed = placeSupport(huge, view(design), () => 'new-sheet');
		// The new sheet is cut on the same machine as the one it was drawn from.
		expect(placed.newSheet).toEqual({
			id: 'new-sheet',
			name: 'Sheet 1',
			workspace: 'packaging',
			type: 'parts',
			machineProfileId: DEFAULT_MACHINE_PROFILE_ID
		});
		expect(placed.sheetId).toBe('new-sheet');
	});

	it('does not treat the support being placed as its own obstacle', () => {
		// A parts sheet carries no insert blank, so the only candidate obstacle is
		// the support itself; re-placing it must still find room.
		const existing = support({ sheetId: 'parts', flatX: 200, flatY: 200 });
		const withSelf: DesignState = patchDesign(design, {
			sheets: [
				...design.sheets,
				{
					id: 'parts',
					name: 'Parts 1',
					workspace: 'packaging',
					type: 'parts',
					machineProfileId: DEFAULT_MACHINE_PROFILE_ID
				}
			],
			supports: [existing],
			activeSheetId: 'parts'
		});
		const placed = placeSupport(existing, view(withSelf), () => 'new-sheet');
		expect(placed.newSheet).toBeUndefined();
		expect(placed.sheetId).toBe('parts');
	});

	it('keeps a second net clear of one already on the sheet', () => {
		const first = support({ id: 'a', sheetId: 'parts', flatX: 120, flatY: 120 });
		const withFirst: DesignState = patchDesign(design, {
			sheets: [
				...design.sheets,
				{
					id: 'parts',
					name: 'Parts 1',
					workspace: 'packaging',
					type: 'parts',
					machineProfileId: DEFAULT_MACHINE_PROFILE_ID
				}
			],
			supports: [first],
			activeSheetId: 'parts'
		});
		const second = support({ id: 'b', sheetId: 'parts' });
		const placed = placeSupport(second, view(withFirst), () => 'new-sheet');
		const a = riserFlatBounds(first, view(withFirst));
		const b = riserFlatBounds(
			{ ...second, flatX: placed.flatX, flatY: placed.flatY },
			view(withFirst)
		);
		const disjoint =
			b.right <= a.left || b.left >= a.right || b.top <= a.bottom || b.bottom >= a.top;
		expect(disjoint).toBe(true);
	});

	it('nudges a net that a resize pushed off the sheet back on', () => {
		const offSheet = support({ flatX: -80, flatY: SHEET - 10 });
		const fixed = constrainSupportFlat(offSheet, view(design));
		const bounds = riserFlatBounds({ ...offSheet, ...fixed }, view(design));
		expect(bounds.left).toBeGreaterThanOrEqual(-1e-6);
		expect(bounds.top).toBeLessThanOrEqual(SHEET + 1e-6);
	});
});

import { describe, expect, it } from 'vitest';
import { distinctDiagnostics, inPanel, onSheet } from '$lib/core/design/diagnostics.js';
import type { DesignState } from '$lib/core/design/types.js';
import { createDefaultDesign, parseDesign } from '$lib/features/document.js';
import { serializeDesign } from '$lib/core/export/design-file.js';
import { createPocket } from '$lib/features/packaging/defaults.js';
import { createSupportFromPreset } from '$lib/features/packaging/presets.js';
import { packagingView, withPackaging } from '$lib/features/packaging/view.js';
import { PACKAGING_WORKSPACE, validateDocument } from '$lib/features/workspaces.js';
import { flatPartsDesign, withMachine } from '../../support/designs.js';

/**
 * Where a diagnostic points. The operator follows it there, so one that names
 * the wrong sheet or part is worse than one that names none.
 */

/** A deck with an opening lying over a tray's, the tray's net on a sheet of its own. */
function overlapping(groupId: string | null = null): DesignState {
	const base = createDefaultDesign();
	const deck = base.sheets[0]!;
	const design = { ...base, sheets: [...base.sheets, { ...deck, id: 'parts', name: 'Parts 1' }] };
	const tray = createSupportFromPreset(
		'tray',
		{ x: 200, y: 200, w: 120, h: 120 },
		'tray',
		1,
		packagingView(design)
	);
	return withPackaging(design, (packaging) => ({
		...packaging,
		pockets: [createPocket({ id: 'a', name: 'A', x: 220, y: 220, w: 50, h: 50, groupId })],
		pocketGroups: groupId ? [{ id: groupId, name: 'Logo' }] : [],
		supports: [{ ...tray, sheetId: 'parts' }]
	}));
}

describe('a diagnostic points at', () => {
	it('both parts of an overlap, on the sheet they meet on', () => {
		expect(validateDocument(overlapping())).toContainEqual({
			message: 'Recessed tray 1 overlaps A',
			target: onSheet('deck', { kind: 'pocket', id: 'a' }, { kind: 'support', id: 'tray' })
		});
	});

	it('a whole imported drawing, which is picked as one', () => {
		const [found] = validateDocument(overlapping('logo'));
		expect(found?.target).toEqual(
			onSheet('deck', { kind: 'pocket-group', id: 'logo' }, { kind: 'support', id: 'tray' })
		);
	});

	it('parts that exist and are drawn on the sheet it names', () => {
		const design = overlapping();
		for (const { target } of validateDocument(design)) {
			if (target.at !== 'sheet') continue;
			for (const part of target.parts) {
				expect(PACKAGING_WORKSPACE.selectionExists(design, part)).toBe(true);
				expect(PACKAGING_WORKSPACE.selectionBounds(design, part, target.sheetId)).not.toBeNull();
			}
		}
	});

	it('a Flat Parts entity by its kind', () => {
		const design = flatPartsDesign();
		const data = design.workspaces.flatParts!;
		const [sheetId, sheet] = Object.entries(data.sheets)[0]!;
		const broken = {
			...design,
			workspaces: {
				...design.workspaces,
				flatParts: {
					sheets: {
						...data.sheets,
						[sheetId]: {
							...sheet,
							entities: sheet.entities.map((entity) =>
								entity.id === 'bore' ? { ...entity, w: 0.5 } : entity
							)
						}
					}
				}
			}
		};
		expect(validateDocument(broken)).toContainEqual({
			message: 'Bore: is too small to cut',
			target: onSheet(sheetId, { kind: 'hole', id: 'bore' })
		});
	});

	it('the panel that holds a setting, on a sheet that uses it', () => {
		const unsafe = withMachine(createDefaultDesign(), { safeZ: 0 });
		expect(validateDocument(unsafe).map(({ target }) => target)).toEqual([inPanel('tool', 'deck')]);
		const thin = createDefaultDesign();
		const found = validateDocument({ ...thin, stock: { ...thin.stock, material: 0 } });
		expect(found[0]).toEqual({
			message: 'Material thickness must be positive',
			target: inPanel('material')
		});
	});
});

describe('distinct diagnostics', () => {
	it('keep the same words about two places, and drop a true repeat', () => {
		const at = (id: string) => ({
			message: 'A pocket needs a name',
			target: onSheet('deck', { kind: 'pocket', id })
		});
		expect(distinctDiagnostics([at('a'), at('b'), at('a')])).toEqual([at('a'), at('b')]);
	});
});

describe('the project name', () => {
	it('is saved with the design, and empty in a file that has none', () => {
		const named = { ...createDefaultDesign(), name: 'Mug box' };
		expect(parseDesign(serializeDesign(named)).name).toBe('Mug box');
		const file = JSON.parse(serializeDesign(named));
		delete file.design.name;
		expect(parseDesign(JSON.stringify(file)).name).toBe('');
	});
});

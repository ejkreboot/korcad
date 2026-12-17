import { describe, expect, it } from 'vitest';
import { serializeDesign } from '$lib/core/export/design-file.js';
import type { DesignState } from '$lib/core/design/types.js';
import { parseDesign } from '$lib/features/document.js';
import {
	addPocket,
	addSupport,
	packagingActions,
	releaseSheet
} from '$lib/features/packaging/actions.js';
import { createPocket, supportDefaults } from '$lib/features/packaging/defaults.js';
import { allGeometry } from '$lib/features/packaging/model.js';
import { addPart } from '$lib/features/packaging/parts.js';
import { hostFor, regionAt } from '$lib/features/packaging/regions.js';
import { TEMPLATES } from '$lib/features/packaging/templates.js';
import type { Enclosure, Support } from '$lib/features/packaging/types.js';
import { packagingData, packagingSheetView, withInsert } from '$lib/features/packaging/view.js';
import { packagingAnnotations } from '$lib/features/packaging/enclosure.js';
import {
	PACKAGING_WORKSPACE,
	reconcileDocument,
	validateDocument
} from '$lib/features/workspaces.js';
import { makeDesign, packagingSheet } from '../../support/designs.js';
import { messages } from '../../support/diagnostics.js';

/** A design cut as two inserts, each with a tray, whose trays share a third sheet; and a box on a fourth. */

const box = (patch: Partial<Enclosure> = {}): Enclosure => ({
	model: null,
	style: 'mailer',
	color: 'kraft',
	length: 480,
	width: 480,
	height: 70,
	clearance: 3,
	lengthAxis: 'x',
	...patch
});
const tray = (insertId: string, flatX: number): Support => ({
	...supportDefaults(insertId),
	kind: 'tray',
	id: `tray-${insertId}`,
	name: `Tray ${insertId}`,
	sheetId: 'parts',
	w: 80,
	d: 60,
	h: 20,
	flatX,
	flatY: 60,
	assemblyX: 60,
	assemblyY: 60,
	mount: { anchor: 'panel-underside', offset: 0 }
});
const two = (): DesignState => {
	const sheets = [
		packagingSheet('deck', 'Sheet 1'),
		packagingSheet('lower', 'Sheet 2', 'insert'),
		packagingSheet('parts', 'Sheet 3'),
		packagingSheet('box', 'Sheet 4', 'box')
	];
	const design = reconcileDocument(
		makeDesign({ sheets, supports: [tray('deck', 60), tray('lower', 300)] })
	);
	return withInsert(design, 'lower', {
		panelW: 200,
		panelH: 400,
		perimeterWall: 58,
		enclosure: box()
	});
};
const on = (design: DesignState, activeSheetId: string) => ({ ...design, activeSheetId });
const shown = (design: DesignState, sheetId: string, selection: string | null = null) =>
	PACKAGING_WORKSPACE.assembly!(
		on(design, sheetId),
		selection ? { kind: 'support', id: selection } : null,
		{ enclosureOpen: false, folded: 1 }
	).groups.map((group) => group.id);

describe('a design of several inserts', () => {
	it('can be cut, and is saved whole', () => {
		expect(validateDocument(two())).toEqual([]);
		expect(parseDesign(serializeDesign(two()))).toEqual(two());
	});

	it('cuts on each sheet its own panel and the openings of its own trays', () => {
		const openings = (sheetId: string) =>
			allGeometry(two(), sheetId)
				.paths.filter((path) => path.role === 'tray-opening')
				.map((path) => path.owner?.id);
		expect(openings('deck')).toEqual(['tray-deck']);
		expect(openings('lower')).toEqual(['tray-lower']);
		expect(openings('parts')).toEqual([]);
		const owners = allGeometry(two(), 'parts').paths.map((path) => path.owner?.id);
		expect(new Set(owners)).toEqual(new Set(['tray-deck', 'tray-lower']));
	});

	it('gives an opening to the panel it is drawn on, on its own sheet', () => {
		const view = packagingSheetView(two(), 'lower');
		const outline = [
			{ x: 100, y: 100 },
			{ x: 120, y: 100 },
			{ x: 120, y: 120 }
		];
		expect(hostFor(view, 'lower', [outline])).toEqual({ kind: 'panel', sheetId: 'lower' });
		expect(regionAt(view, 'deck', { x: 400, y: 400 })?.ref).toEqual({
			kind: 'panel',
			sheetId: 'deck'
		});
		// The second panel is narrower, so the same place on its sheet is bare stock.
		expect(regionAt(view, 'lower', { x: 400, y: 400 })).toBeNull();
	});

	it('judges each insert by its own walls and its own box', () => {
		const tall = (insertId: string) => ({
			...two(),
			workspaces: {
				packaging: {
					...packagingData(two()),
					supports: [
						...packagingData(two()).supports,
						{
							...tray(insertId, 60),
							kind: 'riser' as const,
							id: 'riser',
							name: 'Riser',
							h: 50,
							flatX: 100,
							flatY: 350,
							mount: { anchor: 'box-floor' as const, offset: 0 }
						}
					]
				}
			}
		});
		expect(messages(validateDocument(tall('deck')))).toEqual([
			'Riser: stands taller than the space under the top panel'
		]);
		expect(validateDocument(tall('lower'))).toEqual([]);
		const small = withInsert(two(), 'lower', { enclosure: box({ length: 150 }) });
		expect(validateDocument(small).map((found) => found.target)).toEqual([
			{ at: 'sheet', sheetId: 'lower', parts: [{ kind: 'enclosure', id: 'lower' }] }
		]);
		expect(packagingAnnotations(two(), 'deck').guides).toEqual([]);
		expect(packagingAnnotations(two(), 'lower').guides).toHaveLength(1);
		expect(packagingAnnotations(two(), 'parts').dimensions).toEqual([]);
	});

	it('changes the insert the sheet, or the selected support, is about', () => {
		let design = on(two(), 'lower');
		let selection: { kind: string; id: string } | null = null;
		const host = {
			get design() {
				return design;
			},
			get selection() {
				return selection;
			},
			update: (change: (design: DesignState) => DesignState) => void (design = change(design)),
			preview: () => {},
			select: () => {}
		};
		packagingActions(host).setInsert('perimeterWall', 44);
		expect(packagingData(design).inserts.map((insert) => insert.perimeterWall)).toEqual([38.1, 44]);
		design = on(design, 'parts');
		expect(packagingActions(host).view.insertId).toBe('deck');
		selection = { kind: 'support', id: 'tray-lower' };
		expect(packagingActions(host).view.insertId).toBe('lower');
	});

	it('loses only what belonged to a sheet that is deleted', () => {
		const left = packagingData(releaseSheet(two(), 'lower'));
		expect(left.inserts.map((insert) => insert.sheetId)).toEqual(['deck']);
		expect(left.supports.map((support) => support.id)).toEqual(['tray-deck']);
	});
});

describe('what the 3D view makes up', () => {
	it('is the insert on an insert sheet, with its own trays wherever they are cut', () => {
		expect(shown(two(), 'deck')).toEqual(['panel', 'riser:tray-deck']);
		expect(shown(two(), 'lower')).toEqual(['panel', 'riser:tray-lower', 'enclosure']);
	});

	it('is the insert its trays go in on a sheet of parts, the selected one first', () => {
		expect(shown(two(), 'parts')).toContain('riser:tray-deck');
		expect(shown(two(), 'parts', 'tray-lower')).toContain('riser:tray-lower');
	});

	it('is the box alone on a box sheet', () => {
		expect(shown(two(), 'box')).toEqual([]);
		const mailer = TEMPLATES.find((template) => template.id === 'mailer')!;
		const added = addPart(on(two(), 'box'), mailer, () => 'mailer', { L: 120, W: 80, H: 30 });
		expect(added.part.sheetId).toBe('box');
		expect(shown(added.design, 'box')).toEqual(['part:mailer']);
		expect(shown(added.design, 'deck')).not.toContain('part:mailer');
	});

	it('never puts a tray on a box sheet, and adds a sheet of the right type when one is needed', () => {
		const alone = makeDesign({
			sheets: [packagingSheet('deck', 'Sheet 1'), packagingSheet('box', 'Sheet 2', 'box')]
		});
		const placed = addSupport(alone, tray('deck', 0), () => 'new');
		expect(packagingData(placed).supports[0]!.sheetId).toBe('new');
		expect(placed.sheets.at(-1)).toMatchObject({ name: 'Sheet 3', type: 'parts' });
		const carton = TEMPLATES.find((template) => template.id === 'carton')!;
		const boxed = addPart(makeDesign(), carton, () => 'c').design;
		expect(boxed.sheets.at(-1)).toMatchObject({ type: 'box' });
	});
});

describe('a document with no insert', () => {
	it('is a box and nothing else, and can be cut', () => {
		const empty = releaseSheet(
			makeDesign({ sheets: [packagingSheet('box', 'Sheet 1', 'box')], activeSheetId: 'box' }),
			'deck'
		);
		const mailer = TEMPLATES.find((template) => template.id === 'mailer')!;
		const design = addPart(empty, mailer, () => 'mailer', { L: 120, W: 80, H: 30 }).design;
		expect(validateDocument(design)).toEqual([]);
		expect(allGeometry(design).paths.length).toBeGreaterThan(10);
		expect(shown(design, 'box')).toEqual(['part:mailer']);
		expect(parseDesign(serializeDesign(design))).toEqual(design);
		const loose = addPocket(
			design,
			createPocket({
				id: 'slot',
				name: 'Slot',
				host: { kind: 'stock', sheetId: 'box' },
				x: 560,
				y: 560,
				w: 20,
				h: 20
			})
		);
		expect(validateDocument(loose)).toEqual([]);
	});
});

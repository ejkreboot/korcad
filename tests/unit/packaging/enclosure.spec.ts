import { describe, expect, it } from 'vitest';
import { MM_PER_IN, SHEET } from '$lib/core/constants.js';
import { assemblyBounds } from '$lib/core/assembly/model.js';
import { dimensionLines } from '$lib/core/design/dimensions.js';
import type { DesignState } from '$lib/core/design/types.js';
import { serializeDesign } from '$lib/core/export/design-file.js';
import { designSvg } from '$lib/core/export/svg.js';
import { packagingActions } from '$lib/features/packaging/actions.js';
import { BOX_CATALOG, catalogBox, inchesToMm } from '$lib/features/packaging/box-catalog.js';
import { buildBoxedAssembly, enclosureParts } from '$lib/features/packaging/enclosure-assembly.js';
import {
	boxesThatFit,
	enclosureSelection,
	enclosureFit,
	enclosureFromCatalog,
	insertBounds,
	packagingAnnotations,
	sizePanelToEnclosure,
	validateEnclosure
} from '$lib/features/packaging/enclosure.js';
import { packagingGcode } from '$lib/features/packaging/gcode.js';
import { allGeometry } from '$lib/features/packaging/model.js';
import { perimeterBounds } from '$lib/features/packaging/perimeter.js';
import type { Enclosure } from '$lib/features/packaging/types.js';
import { parseDesign } from '$lib/features/document.js';
import { createEditorState } from '$lib/editor/state.svelte.js';
import { PACKAGING_WORKSPACE, validateDocument } from '$lib/features/workspaces.js';
import { messages } from '../../support/diagnostics.js';
import {
	createPocket,
	makeDesign,
	view,
	type DesignPatch,
	flatData
} from '../../support/designs.js';

const inches = (value: number) => value * MM_PER_IN;

const box = (overrides: Partial<Enclosure> = {}): Enclosure => ({
	model: null,
	style: 'mailer',
	color: 'kraft',
	length: 300,
	width: 200,
	height: 80,
	clearance: 3,
	lengthAxis: 'x',
	...overrides
});

/** A folded panel 280 × 180 mm on 40 mm walls, of 3 mm board. */
const insert = (patch: DesignPatch = {}): DesignState =>
	makeDesign({ panelW: 280, panelH: 180, perimeterWall: 40, material: 3, ...patch });

describe('the box catalog', () => {
	it('holds every row of both lists, each a real box named once', () => {
		expect(BOX_CATALOG.filter((item) => item.color === 'kraft')).toHaveLength(48);
		expect(BOX_CATALOG.filter((item) => item.color === 'white')).toHaveLength(105);
		expect(new Set(BOX_CATALOG.map((item) => item.model)).size).toBe(153);
		for (const item of BOX_CATALOG) {
			expect(item.model).toMatch(/^S-\d+$/);
			// No list entry is under half an inch or over the longest, 30 in.
			for (const side of [item.length, item.width, item.height]) {
				expect(side, item.model).toBeGreaterThan(inches(0.4));
				expect(side, item.model).toBeLessThanOrEqual(inches(30));
			}
			expect(item.length, item.model).toBeGreaterThanOrEqual(item.width);
		}
	});

	it('reads the fractions the lists are written in', () => {
		expect(inchesToMm('12 1/8')).toBeCloseTo(inches(12.125), 9);
		expect(inchesToMm('11/16')).toBeCloseTo(inches(0.6875), 9);
		expect(catalogBox('S-2516')).toEqual({
			model: 'S-2516',
			color: 'kraft',
			length: inches(12.125),
			width: inches(9.25),
			height: inches(4)
		});
		expect(catalogBox('S-0')).toBeNull();
	});
});

describe('how the insert fits', () => {
	it('measures the folded insert, its walls’ board included', () => {
		const { min, max } = insertBounds(insert());
		// Walls are centred on the panel's edges, so they add half the board each side.
		expect(max.x - min.x).toBeCloseTo(283, 6);
		expect(max.y - min.y).toBeCloseTo(183, 6);
		expect(max.z).toBeCloseTo(43, 6);
	});

	it('centres the insert and shares the room out', () => {
		const fit = enclosureFit(insert({ enclosure: box() }))!;
		expect(fit.state).toBe('clear');
		expect(fit.spare.x).toBeCloseTo(17, 6);
		expect(fit.spare.y).toBeCloseTo(17, 6);
		expect(fit.insert.min.x - fit.corner.x).toBeCloseTo(8.5, 6);
		// The insert stands on the floor of the box.
		expect(fit.corner.z).toBe(fit.insert.min.z);
	});

	it('turns with the box', () => {
		const turned = insert({ enclosure: box({ lengthAxis: 'y' }) });
		expect(enclosureFit(turned)!.state).toBe('blocked');
		expect(messages(validateEnclosure(turned, 'deck'))).toEqual([
			'Custom box: the insert is 3.268 in too wide for the box'
		]);
	});

	it('lets a tight insert be cut, and holds one that does not go in', () => {
		const tight = insert({ enclosure: box({ length: 285 }) });
		expect(enclosureFit(tight)!.state).toBe('tight');
		expect(validateDocument(tight)).toEqual([]);

		const shallow = insert({ enclosure: box({ height: 30, model: 'S-1' }) });
		expect(validateDocument(shallow)).toHaveLength(1);
		const [found] = validateDocument(shallow);
		expect(found?.message).toMatch(/^S-1: the insert is .* in too tall for the box$/);
		expect(found?.target).toEqual({
			at: 'sheet',
			sheetId: 'deck',
			parts: [enclosureSelection('deck')]
		});
	});

	it('refuses a box with no inside, and a negative clearance', () => {
		expect(messages(validateEnclosure(insert({ enclosure: box({ width: 0 }) }), 'deck'))).toEqual([
			'Custom box: inside dimensions must be positive'
		]);
		expect(
			messages(validateEnclosure(insert({ enclosure: box({ clearance: -1 }) }), 'deck'))
		).toEqual(['Custom box: clearance must be zero or more']);
	});

	it('suggests catalog boxes that fit, smallest first, whichever way round', () => {
		const suggested = boxesThatFit(insertBounds(insert()), 3);
		expect(suggested.length).toBeGreaterThan(0);
		const volumes = suggested.map((item) => item.length * item.width * item.height);
		expect(volumes).toEqual([...volumes].sort((a, b) => a - b));
		const upright = boxesThatFit(insertBounds(insert({ panelW: 180, panelH: 280 })), 3);
		expect(upright).toEqual(suggested);
		for (const item of suggested) {
			const enclosure = enclosureFromCatalog(item, { x: 283, y: 183 }, 3);
			expect(enclosureFit(insert({ enclosure }))!.state).toBe('clear');
		}
		expect(boxesThatFit(insertBounds(insert({ panelW: 9000 })), 3)).toEqual([]);
	});
});

describe('sizing the panel to the box', () => {
	it('fills the box less the clearance, for every kind of perimeter', () => {
		for (const perimeterType of ['folded', 'joist', 'plain'] as const) {
			const sized = sizePanelToEnclosure(insert({ perimeterType, enclosure: box() }));
			const fit = enclosureFit(sized)!;
			expect(fit.spare.x, perimeterType).toBeCloseTo(6, 2);
			expect(fit.spare.y, perimeterType).toBeCloseTo(6, 2);
			expect(fit.state, perimeterType).toBe('clear');
		}
	});

	it('keeps the blank on the sheet, and the openings where they were on the panel', () => {
		const opening = createPocket({ id: 'a', name: 'A', x: 420, y: 420, w: 30, h: 30 });
		const before = insert({
			panelX: 400,
			panelY: 400,
			panelW: 100,
			panelH: 100,
			pockets: [opening],
			enclosure: box()
		});
		const after = sizePanelToEnclosure(before);
		const blank = perimeterBounds(view(after));
		expect(blank.right).toBeLessThanOrEqual(SHEET);
		expect(blank.top).toBeLessThanOrEqual(SHEET);
		expect(validateDocument(after)).toEqual([]);
		const { panelX, panelY, pockets } = flatData(after);
		expect(panelX).toBeLessThan(400);
		expect(pockets[0]!.x - panelX).toBeCloseTo(20, 6);
		expect(pockets[0]!.y - panelY).toBeCloseTo(20, 6);
	});

	it('is one undo step', () => {
		const editor = createEditorState(insert({ enclosure: box() }));
		const actions = packagingActions(editor);
		actions.sizePanelToEnclosure();
		expect(flatData(editor.design).panelW).not.toBe(280);
		editor.undo();
		expect(flatData(editor.design).panelW).toBe(280);
	});
});

describe('the box in the document', () => {
	it('is saved whole, and dropped when its size cannot be read', () => {
		const design = insert({ enclosure: box({ model: 'S-2516', color: 'white', lengthAxis: 'y' }) });
		expect(parseDesign(serializeDesign(design))).toEqual(design);
		const file = JSON.parse(serializeDesign(design));
		file.design.workspaces.packaging.inserts[0].enclosure.height = 'tall';
		expect(flatData(parseDesign(JSON.stringify(file))).enclosure).toBeNull();
		delete file.design.workspaces.packaging.inserts[0].enclosure;
		expect(flatData(parseDesign(JSON.stringify(file))).enclosure).toBeNull();
	});

	it('is selected, framed, and removed like a part, on the insert sheet', () => {
		const design = insert({ enclosure: box() });
		expect(PACKAGING_WORKSPACE.selectionExists(design, enclosureSelection('deck'))).toBe(true);
		const bounds = PACKAGING_WORKSPACE.selectionBounds(design, enclosureSelection('deck'), 'deck')!;
		expect(bounds.right - bounds.left).toBeCloseTo(300, 6);
		expect(
			PACKAGING_WORKSPACE.selectionBounds(design, enclosureSelection('deck'), 'parts')
		).toBeNull();
		const without = PACKAGING_WORKSPACE.removeSelection(design, enclosureSelection('deck'));
		expect(flatData(without).enclosure).toBeNull();
		expect(PACKAGING_WORKSPACE.selectionExists(without, enclosureSelection('deck'))).toBe(false);
	});

	it('never reaches a program', () => {
		const program = (design: DesignState) =>
			packagingGcode(allGeometry(design).paths, view(design), 'cut');
		expect(program(insert({ enclosure: box() }))).toBe(program(insert()));
	});
});

describe('plan measurements', () => {
	it('give the panel, and the box around it on the other two sides', () => {
		expect(packagingAnnotations(insert(), 'deck').dimensions.map((item) => item.text)).toEqual([
			'11.024 in',
			'7.087 in'
		]);
		const { dimensions, guides } = packagingAnnotations(
			insert({ units: 'mm', enclosure: box({ model: 'S-2516' }) }),
			'deck'
		);
		expect(dimensions.map((item) => item.text)).toEqual(['280 mm', '180 mm', '300 mm', '200 mm']);
		expect(guides.map((guide) => guide.name)).toEqual(['S-2516 inside, 80 mm high']);
		expect(packagingAnnotations(insert(), 'parts')).toEqual({ dimensions: [], guides: [] });
	});

	it('stand outside the edge they measure, or inside it when there is no sheet there', () => {
		const heights = (design: DesignState) =>
			packagingAnnotations(design, 'deck').dimensions.map((item) => dimensionLines(item)!.middle);
		const [below, left] = heights(insert({ panelX: 60, panelY: 60 }));
		expect(below!.y).toBeLessThan(60);
		expect(left!.x).toBeLessThan(60);
		const [inside, within] = heights(insert({ panelX: 0, panelY: 0, perimeterType: 'plain' }));
		expect(inside!.y).toBeGreaterThan(0);
		expect(within!.x).toBeGreaterThan(0);
	});

	it('go into an SVG in a group of their own, and leave a plain one alone', () => {
		const design = insert({ enclosure: box({ model: '<S&1>' }) });
		const geometry = allGeometry(design);
		const svg = designSvg(geometry, [], packagingAnnotations(design, 'deck'));
		expect(svg).toContain('<g id="dimensions"');
		expect(svg).toContain('&lt;S&amp;1&gt; inside');
		expect(svg.replace(/<g id="dimensions"[\s\S]*<\/g>\n/, '')).toBe(designSvg(geometry));
	});
});

describe('the box in 3D', () => {
	it('stands around the insert without touching it', () => {
		for (const style of ['mailer', 'carton'] as const) {
			for (const lengthAxis of ['x', 'y'] as const) {
				const [length, width] = [300, 290];
				const design = insert({ enclosure: box({ style, lengthAxis, length, width }) });
				const closed = buildBoxedAssembly(design, null, { enclosureOpen: false, folded: 1 });
				const group = closed.groups.find((item) => item.enclosure)!;
				const outer = assemblyBounds([group])!;
				const inner = insertBounds(design);
				for (const axis of ['x', 'y', 'z'] as const) {
					expect(outer.min[axis], `${style} ${axis}`).toBeLessThan(inner.min[axis]);
					expect(outer.max[axis], `${style} ${axis}`).toBeGreaterThan(inner.max[axis]);
				}
				// Closed, it is the inside and its board and nothing more.
				expect(outer.max.z - outer.min.z).toBeLessThan(80 + 12);
				const open = assemblyBounds(
					buildBoxedAssembly(design, null, { enclosureOpen: true, folded: 1 }).groups
				)!;
				expect(open.max.x - open.min.x + open.max.y - open.min.y + open.max.z).toBeGreaterThan(
					outer.max.x - outer.min.x + outer.max.y - outer.min.y + outer.max.z
				);
			}
		}
	});

	it('steps aside while the insert is unfolded, which would pass through it', () => {
		const half = buildBoxedAssembly(insert({ enclosure: box() }), null, {
			enclosureOpen: true,
			folded: 0.5
		});
		expect(half.enclosureBoard).toBeUndefined();
		expect(half.groups.some((group) => group.enclosure)).toBe(false);
		expect(half.extent.w).toBeGreaterThan(300);
	});

	it('closes a mailer with a lid and tuck, and a carton with four flaps', () => {
		const sheets = (style: Enclosure['style']) =>
			enclosureParts(box({ style }), 0, true).filter((part) => part.form === 'sheet');
		expect(sheets('mailer')).toHaveLength(2);
		expect(sheets('carton')).toHaveLength(4);
	});

	it('frames the insert alone when there is no box, or none with an inside', () => {
		const alone = buildBoxedAssembly(insert(), null, { enclosureOpen: true, folded: 1 });
		expect(alone.enclosureBoard).toBeUndefined();
		expect(
			buildBoxedAssembly(insert({ enclosure: box({ width: 0 }) }), null, {
				enclosureOpen: true,
				folded: 1
			})
		).toEqual(alone);
	});
});

import { describe, expect, it } from 'vitest';
import type { DecalPart, Point3 } from '$lib/core/assembly/model.js';
import { assemblyBounds, point3 } from '$lib/core/assembly/model.js';
import { mapPoint } from '$lib/core/design/art.js';
import { serializeDesign } from '$lib/core/export/design-file.js';
import type { DesignState } from '$lib/core/design/types.js';
import { parseDesign } from '$lib/features/document.js';
import { removeSupport } from '$lib/features/packaging/actions.js';
import { buildAssembly } from '$lib/features/packaging/assembly.js';
import { enclosureParts } from '$lib/features/packaging/enclosure-assembly.js';
import {
	addGraphic,
	brandingSurface,
	fillSurface,
	graphicsOnFace,
	graphicSurfaces,
	moveGraphicTo,
	placeGraphic,
	reorderGraphic,
	sheetGraphics,
	sheetPlacement,
	STICKER_PAPER,
	updateGraphic,
	type GraphicDraft
} from '$lib/features/packaging/graphics.js';
import { allGeometry } from '$lib/features/packaging/model.js';
import { addPart, reshapePart } from '$lib/features/packaging/parts.js';
import { TEMPLATES } from '$lib/features/packaging/templates.js';
import type { Enclosure, EnclosureFace, GraphicSurface } from '$lib/features/packaging/types.js';
import { packagingData, packagingSheetView, withInsert } from '$lib/features/packaging/view.js';
import {
	documentArtwork,
	PACKAGING_WORKSPACE,
	reconcileDocument,
	validateDocument
} from '$lib/features/workspaces.js';
import { createPocket, makeDesign, patchDesign, supportDesign } from '../../support/designs.js';

const PANEL: GraphicSurface = { kind: 'panel', sheetId: 'deck' };
const words: GraphicDraft = {
	name: 'Text',
	source: { kind: 'text', text: 'Hello', color: '#17293b', font: 'sans', bold: true },
	backing: null,
	aspect: 2
};
const dots: GraphicDraft = {
	name: 'Dots',
	source: { kind: 'pattern', pattern: 'dots', color: '#ffffff' },
	backing: null,
	aspect: 1,
	repeat: true
};
const box = (patch: Partial<Enclosure> = {}): Enclosure => ({
	model: null,
	style: 'mailer',
	color: 'kraft',
	length: 300,
	width: 200,
	height: 80,
	clearance: 3,
	lengthAxis: 'x',
	...patch
});
const graphic = (design: DesignState, id = 'g') =>
	packagingData(design).graphics.find((item) => item.id === id)!;
type Decal = DecalPart & { readonly panel?: string; readonly facing: Point3 };
const decals = (design: DesignState, progress = 1): Decal[] =>
	buildAssembly(design, null, progress).groups.flatMap((group) =>
		group.parts.flatMap((part) => (part.form === 'decal' ? [part] : []))
	);
/** A point of a decal in space, from a point of its frame. */
const inSpace = ({ frame: { origin, u, v } }: Decal, x: number, y: number) =>
	point3(origin.x + u.x * x + v.x * y, origin.y + u.y * x + v.y * y, origin.z + u.z * x + v.z * y);
/** Where the art's corners (0, 0), (1, 0), and (0, 1) are in space. */
function artAxes(decal: Decal) {
	const { a, b, c, d, e, f } = decal.map;
	const area = a * d - b * c;
	const at = (x: number, y: number) =>
		inSpace(decal, (d * (x - e) - c * (y - f)) / area, (a * (y - f) - b * (x - e)) / area);
	const [origin, right, up] = [at(0, 0), at(1, 0), at(0, 1)];
	const along = (p: Point3) => {
		const [x, y, z] = [p.x - origin.x, p.y - origin.y, p.z - origin.z];
		const size = Math.hypot(x, y, z);
		return point3(x / size, y / size, z / size);
	};
	return { right: along(right), up: along(up) };
}
const expectDirection = (found: Point3, x: number, y: number, z: number) => {
	expect(found.x).toBeCloseTo(x, 6);
	expect(found.y).toBeCloseTo(y, 6);
	expect(found.z).toBeCloseTo(z, 6);
};

describe('a graphic on a flat pattern', () => {
	it('goes in the middle of its board at a size that suits it, and is never cut', () => {
		const plain = makeDesign();
		const design = addGraphic(plain, PANEL, words, 'g');
		const { panelX, panelW } = packagingSheetView(design);
		const placed = sheetPlacement(packagingSheetView(design), graphic(design))!;
		expect(placed.x).toBeCloseTo(panelX + panelW / 2, 6);
		expect(placed.w / placed.h).toBeCloseTo(2, 2);
		expect(placed.w).toBeLessThan(panelW);
		expect(allGeometry(design)).toEqual(allGeometry(plain));
		expect(validateDocument(design)).toEqual([]);
	});

	it('carries on across a fold without a step', () => {
		const added = addGraphic(makeDesign(), PANEL, words, 'g');
		const { panelX, panelW, panelY } = packagingSheetView(added);
		const design = placeGraphic(added, 'g', 'deck', { x: panelX + panelW / 2, y: panelY });
		const across = decals(design);
		expect(across.map((decal) => decal.panel).sort()).toEqual([
			'flange-bottom',
			'panel',
			'wall-bottom'
		]);
		// The fold's ends are corners of both panels: the same place, and the same part of the art.
		const wall = across.find((decal) => decal.panel === 'wall-bottom')!;
		const panel = across.find((decal) => decal.panel === 'panel')!;
		const art = (decal: Decal, p: { x: number; y: number }) => mapPoint(decal.map, p);
		const [a, b] = [wall.outline[0]!, wall.outline[1]!];
		const bottom = panel.outline.slice(0, 2);
		expect(art(wall, a).y).toBeCloseTo(art(panel, bottom[0]!).y, 6);
		expect(art(wall, b).y).toBeCloseTo(art(panel, bottom[1]!).y, 6);
		// The wall's hinge stops short of the corner by the relief, so compare by distance along it.
		const width = graphic(design).w;
		expect(Math.abs(art(wall, b).x - art(wall, a).x) * width).toBeCloseTo(panelW - 3.5, 6);
	});

	it('faces out of the board, or into it, and reads the right way from there', () => {
		const out = decals(addGraphic(makeDesign(), PANEL, words, 'g'))[0]!;
		expectDirection(out.facing, 0, 0, 1);
		expectDirection(artAxes(out).right, 1, 0, 0);
		expectDirection(artAxes(out).up, 0, 1, 0);
		const under = updateGraphic(addGraphic(makeDesign(), PANEL, words, 'g'), 'g', {
			side: 'inside'
		});
		const inner = decals(under)[0]!;
		expectDirection(inner.facing, 0, 0, -1);
		// From below, what was left is right, so its right has to run the other way.
		expectDirection(artAxes(inner).right, -1, 0, 0);
		expect(Math.sign(inner.offset)).toBe(-Math.sign(out.offset));
		expect(sheetGraphics(under, 'deck')[0]).toMatchObject({ underneath: true });
	});

	it('is cut through by openings, and prints the flaps folded out of them', () => {
		const pocket = createPocket({
			id: 'p',
			name: 'P',
			x: 250,
			y: 250,
			w: 100,
			h: 100,
			wallDepth: 30,
			sides: { top: true, right: true, bottom: true, left: true }
		});
		const design = addGraphic(makeDesign({ pockets: [pocket] }), PANEL, dots, 'g');
		const printed = decals(design);
		expect(printed.find((decal) => decal.panel === 'panel')!.holes).toHaveLength(1);
		expect(printed.filter((decal) => decal.panel?.includes('/p/'))).toHaveLength(4);
	});

	it('moves with its board, stays centred as that is resized, and turns with it', () => {
		const roomy = makeDesign({ sheetWidth: 1200, sheetHeight: 1200, panelW: 100, panelH: 100 });
		const mailer = TEMPLATES.find((template) => template.id === 'mailer')!;
		const { design: boxed, part } = addPart(roomy, mailer, () => 'm', { L: 160, W: 100, H: 40 });
		const on: GraphicSurface = { kind: 'part', partId: part.id };
		const design = updateGraphic(addGraphic(boxed, on, words, 'g'), 'g', { x: 20 });
		const at = (of: DesignState) => sheetPlacement(packagingSheetView(of), graphic(of))!;
		const bigger = reshapePart(design, 'm', { values: { ...part.values, L: 200 } });
		expect(graphic(bigger)).toEqual(graphic(design));
		const turned = reshapePart(design, 'm', { turned: true });
		expect(at(turned).rotation).toBe(90);
		// The same panels are printed either way.
		const names = (of: DesignState) =>
			decals(of)
				.map((decal) => decal.panel)
				.sort();
		expect(names(turned)).toEqual(names(design));
	});

	it('goes to whatever board it is dropped on, and stays put on bare stock', () => {
		const design = addGraphic(
			makeDesign({
				sheetWidth: 1200,
				sheetHeight: 1200,
				supports: packagingData(supportDesign()).supports.map((support) => ({
					...support,
					sheetId: 'deck',
					flatX: support.flatX + 600,
					flatY: support.flatY + 600
				}))
			}),
			PANEL,
			words,
			'g'
		);
		const riser = packagingData(design).supports.find((support) => support.kind === 'riser')!;
		const middle = { x: riser.flatX + riser.w / 2, y: riser.flatY + riser.d / 2 };
		const dropped = placeGraphic(design, 'g', 'deck', middle);
		expect(graphic(dropped)).toMatchObject({
			surface: { kind: 'support', supportId: riser.id },
			x: 0,
			y: 0
		});
		const off = placeGraphic(design, 'g', 'deck', { x: 1190, y: 10 });
		expect(graphic(off).surface).toEqual(PANEL);
		expect(sheetPlacement(packagingSheetView(off), graphic(off))).toMatchObject({ x: 1190, y: 10 });
		// A riser's art goes with it.
		const gone = reconcileDocument(removeSupport(dropped, riser.id));
		expect(packagingData(gone).graphics).toEqual([]);
	});
});

describe('a graphic on a bought box', () => {
	const on = (face: EnclosureFace, of: Enclosure, open = false) => {
		const design = addGraphic(
			withInsert(makeDesign(), 'deck', { enclosure: of }),
			{ kind: 'enclosure', insertId: 'deck', face },
			words,
			'g'
		);
		const { graphics } = packagingData(design);
		return enclosureParts(of, 0, open, (asked) => graphicsOnFace(graphics, 'deck', asked)).flatMap(
			(part) => (part.form === 'decal' ? [part as Decal] : [])
		);
	};

	it('reads upright on every side, whichever way the box lies', () => {
		const outward = {
			x: { front: [0, -1], back: [0, 1], left: [-1, 0], right: [1, 0] },
			y: { front: [-1, 0], back: [1, 0], left: [0, 1], right: [0, -1] }
		} as const;
		for (const lengthAxis of ['x', 'y'] as const) {
			for (const face of ['front', 'back', 'left', 'right'] as const) {
				const [decal] = on(face, box({ lengthAxis }));
				const [x, y] = outward[lengthAxis][face];
				expectDirection(decal!.facing, x, y, 0);
				const { right, up } = artAxes(decal!);
				expectDirection(up, 0, 0, 1);
				// Looked at from outside, right is up turned clockwise about the way it faces.
				expectDirection(right, -y, x, 0);
			}
		}
	});

	it('reads from the front on the lid, and from the front inside it once open', () => {
		for (const [lengthAxis, right, away] of [
			['x', [1, 0], [0, 1]],
			['y', [0, -1], [1, 0]]
		] as const) {
			const lid = on('lid', box({ lengthAxis }))[0]!;
			expectDirection(lid.facing, 0, 0, 1);
			expectDirection(artAxes(lid).right, right[0], right[1], 0);
			expectDirection(artAxes(lid).up, away[0], away[1], 0);
			const inside = on('lid-inside', box({ lengthAxis }), true)[0]!;
			expectDirection(artAxes(inside).right, right[0], right[1], 0);
			expect(artAxes(inside).up.z).toBeGreaterThan(0.9);
			// It looks back at whoever opened the box.
			expect(inside.facing.x * away[0] + inside.facing.y * away[1]).toBeLessThan(0);
		}
	});

	it('meets itself across the two flaps of a carton', () => {
		const halves = on('lid', box({ style: 'carton' }));
		expect(halves).toHaveLength(2);
		const [front, back] = halves as [Decal, Decal];
		// The art's middle is on the line where the flaps meet, at the far edge of one and the near edge of the other.
		const middle = (decal: Decal, y: number) => mapPoint(decal.map, { x: 150, y });
		expect(middle(front, front.outline[2]!.y).y).toBeCloseTo(0.5, 1);
		expect(middle(back, 0).y).toBeCloseTo(0.5, 1);
		expectDirection(artAxes(front).up, 0, 1, 0);
		expectDirection(artAxes(back).up, 0, 1, 0);
		expect(on('lid-inside', box({ style: 'carton' }))).toEqual([]);
	});

	it('covers every outer face at once when it is asked to', () => {
		const start = withInsert(makeDesign(), 'deck', { enclosure: box() });
		const all = moveGraphicTo(addGraphic(start, PANEL, words, 'g'), 'g', {
			kind: 'enclosure',
			insertId: 'deck',
			face: 'all'
		});
		expect(graphic(all).repeat).toBe(true);
		const { graphics } = packagingData(all);
		const printed = enclosureParts(box(), 0, false, (face) =>
			graphicsOnFace(graphics, 'deck', face)
		);
		expect(printed.filter((part) => part.form === 'decal')).toHaveLength(5);
	});

	it('is where branding goes first, and outlasts the box being taken away', () => {
		const bare = makeDesign();
		expect(brandingSurface(bare, 'deck')).toEqual(PANEL);
		const boxed = withInsert(bare, 'deck', { enclosure: box() });
		const lid = brandingSurface(boxed, 'deck')!;
		expect(lid).toMatchObject({ kind: 'enclosure', face: 'lid' });
		const design = addGraphic(boxed, lid, words, 'g');
		const unboxed = reconcileDocument(withInsert(design, 'deck', { enclosure: null }));
		expect(packagingData(unboxed).graphics).toHaveLength(1);
		expect(graphicSurfaces(unboxed).map((item) => item.group)).toEqual(['Board']);
		expect(validateDocument(unboxed)).toEqual([]);
		// Art is no part of how big anything is.
		const size = (of: DesignState) => assemblyBounds(buildAssembly(of).groups);
		expect(size(design)).toEqual(size(boxed));
	});
});

describe('graphics in the document', () => {
	const picture: GraphicDraft = {
		name: 'Logo',
		source: { kind: 'image', artworkId: 'art-1', ink: '#17293b' },
		backing: STICKER_PAPER,
		aspect: 1
	};
	const two = () => addGraphic(addGraphic(makeDesign(), PANEL, words, 'a'), PANEL, picture, 'b');

	it('are saved and read back, and name the pictures they need', () => {
		expect(parseDesign(serializeDesign(two()))).toEqual(two());
		expect(documentArtwork(two())).toEqual(['art-1']);
		expect(documentArtwork(makeDesign())).toEqual([]);
	});

	it('are dropped when they show nothing, have no size, or are on nothing', () => {
		const [good] = packagingData(two()).graphics;
		const read = (entry: object) =>
			packagingData(
				parseDesign(serializeDesign(patchDesign(makeDesign(), { graphics: [entry as never] })))
			).graphics;
		expect(read(good!)).toHaveLength(1);
		expect(read({ ...good, source: { kind: 'script' } })).toEqual([]);
		expect(read({ ...good, w: 0 })).toEqual([]);
		expect(read({ ...good, surface: { kind: 'panel', sheetId: 'gone' } })).toEqual([]);
		// A colour goes into markup and canvases, so it can only be one.
		const [odd] = read({ ...good, source: { ...good!.source, color: 'url(x)' } });
		expect(odd!.source).toMatchObject({ color: '#18222d' });
	});

	it('change places, fill what they are on, and turn', () => {
		const ids = (design: DesignState) => packagingData(design).graphics.map((item) => item.id);
		expect(ids(reorderGraphic(two(), 'a', 1))).toEqual(['b', 'a']);
		expect(ids(reorderGraphic(two(), 'a', -1))).toEqual(['a', 'b']);
		const filled = graphic(fillSurface(two(), 'b'), 'b');
		expect(filled.w).toBeCloseTo(packagingSheetView(two()).panelW, 3);
		const selection = { kind: 'graphic', id: 'a' };
		expect(PACKAGING_WORKSPACE.canRotate(two(), selection)).toBe(true);
		const turned = PACKAGING_WORKSPACE.rotateSelection(two(), selection, -15);
		expect(graphic(turned, 'a').rotation).toBe(345);
		const removed = PACKAGING_WORKSPACE.removeSelection(two(), selection);
		expect(ids(removed)).toEqual(['b']);
		expect(PACKAGING_WORKSPACE.selectionExists(removed, selection)).toBe(false);
	});
});

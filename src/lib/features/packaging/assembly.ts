import { point, type Point } from '$lib/core/geometry/primitives.js';
import { pointInConvex } from '$lib/core/geometry/contour.js';
import { joinMaps, mapPoint, outlineMap, type Affine } from '$lib/core/design/art.js';
import {
	assemblyBounds,
	decalOn,
	point3,
	sheetShape,
	UP,
	type Assembly,
	type AssemblyGroup,
	type AssemblyMaterial,
	type AssemblyPart,
	type FoldLine,
	type Point3
} from '$lib/core/assembly/model.js';
import {
	compose,
	facingOf,
	foldNet,
	place,
	translation,
	type NetPanel,
	type Transform
} from '$lib/core/fold/net.js';
import type { DesignState } from '$lib/core/design/types.js';
import { boardLook } from './boards.js';
import { openingOutline, pocketPanels } from './geometry.js';
import { panelSurfaceZ, resolveSupportHeights } from './levels.js';
import { trayOpeningPath } from './model.js';
import { supportAssemblyOrigin } from './mounting.js';
import {
	panelRegion,
	foldAngle,
	foldedRegion,
	outlineOnFace,
	pocketSheetId,
	regionFaces,
	regionOwner,
	regionPockets,
	type RegionFace
} from './regions.js';
import { graphicArt, graphicsOnRegion, type LaidGraphic } from './graphics.js';
import { productColor, standingProducts } from './products.js';
import type { Pocket, RegionRef, Support } from './types.js';
import { insertForSheet, insertSupports, packagingView, type PackagingView } from './view.js';

/**
 * The design made up: every part's panels turned about the folds they are
 * scored with. Nothing here knows how a perimeter or a tray is built; that is
 * in the net each of them is cut from.
 *
 * Assembly reads nominal dimensions, not flat ones: a folded wall stands at
 * its design height even though its blank was cut short by the bend deduction.
 *
 * Pure and framework-free. The viewer turns these parts into meshes; nothing
 * in here knows how they will be drawn.
 */

/** Board thinner than this would be invisible, so it is drawn this thick. */
const MIN_BOARD = 0.5;

type Surface = {
	readonly material: AssemblyMaterial;
	readonly fades: boolean;
	readonly thickness: number;
};

/** Whether any of a graphic lands on an outline, by the side of the art they would both have to miss. */
function reaches(map: Affine, outline: readonly Point[]): boolean {
	const on = outline.map((p) => mapPoint(map, p));
	return !(
		on.every((p) => p.x <= 0) ||
		on.every((p) => p.x >= 1) ||
		on.every((p) => p.y <= 0) ||
		on.every((p) => p.y >= 1)
	);
}

/** What is printed on a panel or stuck to it, with the map from the panel as drawn to its sheet. */
type Printing = { readonly laid: readonly LaidGraphic[]; readonly toSheet: Affine | null };

/** A panel's board, in its folded place, with whatever is cut through it and printed on it. */
function panelParts(
	panel: NetPanel,
	transform: Transform,
	lift: number,
	holes: readonly (readonly Point3[])[],
	{ material, fades, thickness }: Surface,
	{ laid, toSheet }: Printing
): AssemblyPart[] {
	const facing = facingOf(transform);
	const raised = (p: Point3) =>
		point3(p.x + facing.x * lift, p.y + facing.y * lift, p.z + facing.z * lift);
	return (panel.solid ?? [panel.outline]).flatMap((piece) => {
		const shape = sheetShape(
			piece.map((p) => place(transform, p, lift)),
			holes.map((hole) => hole.map(raised)),
			thickness
		);
		if (!shape) return [];
		const board: AssemblyPart = { ...shape, material, fades, facing, panel: panel.id };
		const fromFrame = toSheet && outlineMap(shape.outline, piece);
		if (!fromFrame || !laid.length) return [board];
		const onSheet = joinMaps(toSheet, fromFrame);
		const back = point3(-facing.x, -facing.y, -facing.z);
		return [
			board,
			...laid.flatMap(({ graphic, map, layer }): AssemblyPart[] => {
				const onto = joinMaps(map, onSheet);
				if (!graphic.repeat && !reaches(onto, shape.outline)) return [];
				const toward = graphic.side === 'inside' ? back : facing;
				const { repeat } = graphic;
				const decal = decalOn(shape, toward, {
					art: graphicArt(graphic),
					map: onto,
					repeat,
					layer
				});
				return [{ ...decal, material, fades, facing: toward, panel: panel.id }];
			})
		];
	});
}

/** A flap lies on its sheet just where it is drawn. */
const UNMOVED: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

type Folded = { readonly parts: AssemblyPart[]; readonly folds: FoldLine[] };

/** Every panel of a net but those with no transform, and the lines they are folded on. */
function foldedParts(
	panels: readonly NetPanel[],
	transforms: ReadonlyMap<string, Transform>,
	angle: ReturnType<typeof foldAngle>,
	holesIn: (panel: NetPanel) => readonly (readonly Point3[])[],
	surfaceOf: (panel: NetPanel) => Surface,
	printedOn: (panel: NetPanel) => Printing,
	rootLift = 0
): Folded {
	const parts: AssemblyPart[] = [];
	const folds: FoldLine[] = [];
	for (const panel of panels) {
		const transform = transforms.get(panel.id);
		if (!transform) continue;
		const surface = surfaceOf(panel);
		const { hinge } = panel;
		// Folded down, a board goes to the inside of what it meets; folded up, the outside.
		const lift = hinge ? ((panel.lift ?? 0) * angle(hinge)) / hinge.bend : rootLift;
		parts.push(
			...panelParts(
				panel,
				transform,
				lift * surface.thickness,
				holesIn(panel),
				surface,
				printedOn(panel)
			)
		);
		if (hinge) folds.push([place(transform, hinge.a), place(transform, hinge.b)]);
	}
	return { parts, folds };
}

/** The flat sheet carried from where a panel is cut to where it is drawn without fold allowance. */
function asDrawnAt(p: Point, face: RegionFace, drawn: NetPanel | undefined): Point {
	const index = face.flat.length - 1;
	const from = [face.flat[0], face.flat[1], face.flat[index]];
	const to = [drawn?.outline[0], drawn?.outline[1], drawn?.outline[index]];
	const [f0, f1, f2] = from;
	const [t0, t1, t2] = to;
	if (!f0 || !f1 || !f2 || !t0 || !t1 || !t2) return p;
	const [ax, ay, bx, by] = [f1.x - f0.x, f1.y - f0.y, f2.x - f0.x, f2.y - f0.y];
	const area = ax * by - ay * bx || 1;
	const s = ((p.x - f0.x) * by - (p.y - f0.y) * bx) / area;
	const t = (ax * (p.y - f0.y) - ay * (p.x - f0.x)) / area;
	return point(
		t0.x + s * (t1.x - t0.x) + t * (t2.x - t0.x),
		t0.y + s * (t1.y - t0.y) + t * (t2.y - t0.y)
	);
}

/**
 * One region made up: its own panels with every opening that crosses them cut
 * through, and the flaps folded out of the openings that are its own.
 */
function regionParts(
	view: PackagingView,
	ref: RegionRef,
	progress: number,
	own: (panel: NetPanel) => Surface,
	flap: Surface,
	extraHoles: readonly (readonly Point[])[] = []
): Folded {
	const folded = foldedRegion(view, ref, progress);
	const faces = new Map(regionFaces(view, ref, folded).map((face) => [face.id, face]));
	const sheetId =
		ref.kind === 'support'
			? view.supports.find((support) => support.id === ref.supportId)?.sheetId
			: ref.kind === 'part'
				? view.parts.find((part) => part.id === ref.partId)?.sheetId
				: ref.sheetId;
	// Every cut on the sheet goes through whatever board it crosses, stock cuts included.
	const cuts = [
		...view.pockets.filter((pocket) => pocketSheetId(view, pocket) === sheetId).map(openingOutline),
		...extraHoles
	];
	const laid = graphicsOnRegion(view, ref);
	const { parts, folds } = foldedParts(
		folded.panels,
		folded.transforms,
		foldAngle(view, regionOwner(ref), progress),
		(panel) => {
			const face = faces.get(panel.id);
			return face
				? cuts.map((cut) => outlineOnFace(cut, face)).filter((hole) => hole.length >= 3)
				: [];
		},
		own,
		(panel) => {
			const face = faces.get(panel.id);
			return { laid, toSheet: face ? outlineMap(panel.outline, face.flat) : null };
		},
		// The panel's board stands on its walls; every other panel is centred on its folds.
		ref.kind === 'panel' ? 0.5 : 0
	);
	if (view.fabricationMode === 'router') return { parts, folds };

	for (const pocket of regionPockets(view, ref)) {
		const made = flapsOf(view, pocket, [...faces.values()], folded, progress, flap, laid);
		parts.push(...made.parts);
		folds.push(...made.folds);
	}
	return { parts, folds };
}

/** The flaps of one opening, folded from whichever face it is centred on. */
function flapsOf(
	view: PackagingView,
	pocket: Pocket,
	faces: readonly RegionFace[],
	{ panels, transforms }: ReturnType<typeof foldedRegion>,
	progress: number,
	surface: Surface,
	laid: readonly LaidGraphic[]
): Folded {
	const middle = point(pocket.x + pocket.w / 2, pocket.y + pocket.h / 2);
	const face = faces.find((candidate) => pointInConvex(middle, candidate.flat));
	const base = face && transforms.get(face.id);
	if (!face || !base) return { parts: [], folds: [] };
	const flaps = pocketPanels(pocket, face.id, { ...view, foldCompensation: 'none' });
	const drawn = asDrawnAt(
		middle,
		face,
		panels.find((panel) => panel.id === face.id)
	);
	const root = compose(base, translation(drawn.x - middle.x, drawn.y - middle.y, 0));
	const angle = foldAngle(view, `pocket:${pocket.id}`, progress);
	const host: NetPanel = { id: face.id, outline: face.flat, hinge: null };
	const placed = foldNet([host, ...flaps], root, angle);
	const made = foldedParts(
		flaps,
		placed,
		angle,
		() => [],
		() => surface,
		// A flap is drawn where it is cut, so what is printed there needs no carrying over.
		() => ({ laid, toSheet: UNMOVED })
	);
	// The board bends along the opening's whole side, corner reliefs included.
	const { x, y, w, h } = pocket;
	const corners = [point(x, y), point(x + w, y), point(x + w, y + h), point(x, y + h)];
	const sides = (['bottom', 'right', 'top', 'left'] as const).flatMap((side, index): FoldLine[] =>
		pocket.sides[side] && pocket.shape === 'rectangle'
			? [[place(root, corners[index]!), place(root, corners[(index + 1) % 4]!)]]
			: []
	);
	return { parts: made.parts, folds: [...made.folds, ...sides] };
}

/**
 * What a sheet is about, made up: its insert, when it has one, as the panel with
 * its openings and whatever holds it up, and one group per support placed at its
 * assembly position, whichever sheets those are cut from; and beside it the
 * template parts cut from this sheet. `progress` folds them all together, from
 * 0, flat, to 1, made.
 */
export function buildAssembly(
	source: DesignState,
	selectedSupportId: string | null = null,
	progress = 1,
	insertId: string | null = insertForSheet(source, source.activeSheetId)?.sheetId ?? null
): Assembly {
	// Spanning heights are resolved up front so that every part below reads a
	// concrete `h`, whoever handed us the design.
	const design = packagingView(resolveSupportHeights(source), insertId);
	const surface = panelSurfaceZ(design);
	const thickness = Math.max(MIN_BOARD, design.material);
	const supports = insertSupports(design);
	const groups: AssemblyGroup[] = [];
	if (insertId) {
		const panel = regionParts(
			design,
			panelRegion(insertId),
			progress,
			(panel) => ({ material: panel.hinge ? 'wall' : 'plate', fades: true, thickness }),
			{ material: 'recess', fades: true, thickness },
			supports
				.filter((support) => support.kind === 'tray')
				.map((tray) => trayOpeningPath(tray, design).points)
		);
		groups.push(
			{ id: 'panel', draggableId: null, origin: point(0, 0), selected: false, ...panel },
			...supports.map((support) =>
				supportGroup(support, design, surface, support.id === selectedSupportId, progress)
			)
		);
	}
	if (design.fabricationMode === 'knife') {
		groups.push(...partGroups(design, source.activeSheetId, groups, progress));
	}
	// Nothing is packed until the insert is made.
	if (progress === 1) groups.push(...productGroups(design, groups));
	// Flaps deeper than what holds the panel up reach below the surface it stands on.
	const lowest = assemblyBounds(groups)?.min.z ?? 0;
	const floor = lowest < -1e-6 ? lowest : 0;
	return {
		groups,
		extent: { x: 0, y: 0, z: floor, w: design.panelW, d: design.panelH, h: surface - floor },
		// Supports are dragged across the panel's top face.
		dragPlaneZ: surface,
		board: boardLook(design.board, design.grainDirection)
	};
}

/**
 * One support in its own local coordinates, so that dragging it in the viewer
 * only moves the group's origin.
 */
function supportGroup(
	support: Support,
	design: PackagingView,
	surface: number,
	selected: boolean,
	progress: number
): AssemblyGroup {
	const board: Surface = {
		material: 'part',
		fades: false,
		thickness: Math.max(MIN_BOARD, design.material)
	};
	const { parts, folds } = regionParts(
		design,
		{ kind: 'support', supportId: support.id },
		progress,
		() => board,
		board
	);
	parts.push({
		form: 'footprint',
		x: 0,
		y: 0,
		z: surface + 0.8,
		w: support.w,
		d: support.d,
		material: 'part',
		fades: false,
		facing: UP
	});
	return {
		id: `riser:${support.id}`,
		// A tray hangs from its panel opening, which is placed in 2D; dragging it
		// in 3D only ever moved it by accident.
		draggableId: support.kind === 'tray' ? null : support.id,
		origin: supportAssemblyOrigin(support, design.supports),
		selected,
		folds,
		parts
	};
}

/** Every product, standing where its opening or tray puts it. */
function productGroups(design: PackagingView, insert: readonly AssemblyGroup[]): AssemblyGroup[] {
	const made = insert.filter((group) => !group.id.startsWith('part:'));
	const floor = assemblyBounds(made)?.min.z ?? 0;
	return standingProducts(design, floor).map(({ holderId, product, plan, z }) => ({
		id: `product:${holderId}`,
		draggableId: null,
		origin: point(0, 0),
		selected: false,
		parts: [
			{
				form: 'sheet',
				outline: plan,
				holes: [],
				frame: {
					origin: point3(0, 0, z + product.height / 2),
					u: point3(1, 0, 0),
					v: point3(0, 1, 0)
				},
				thickness: product.height,
				material: 'product',
				color: productColor(design.products.indexOf(product)),
				fades: false,
				facing: UP
			}
		]
	}));
}

/** Clear floor left between the insert and the parts stood beside it, and between each of them. */
const PART_GAP = 40;

/**
 * The parts made from templates on one sheet, each made up and stood on the
 * floor in a row beside the insert, since nothing says where in it they go.
 */
function partGroups(
	design: PackagingView,
	sheetId: string,
	insert: readonly AssemblyGroup[],
	progress: number
): AssemblyGroup[] {
	const board: Surface = {
		material: 'part',
		fades: false,
		thickness: Math.max(MIN_BOARD, design.material)
	};
	const beside = assemblyBounds(insert);
	let edge = beside ? beside.max.x + PART_GAP : 0;
	const onSheet = design.parts.filter((part) => part.sheetId === sheetId);
	return onSheet.flatMap((part): AssemblyGroup[] => {
		const ref: RegionRef = { kind: 'part', partId: part.id };
		const group: AssemblyGroup = {
			id: `part:${part.id}`,
			draggableId: null,
			origin: point(0, 0),
			selected: false,
			...regionParts(design, ref, progress, () => board, board)
		};
		const bounds = assemblyBounds([group]);
		if (!bounds) return [];
		const { min, max } = bounds;
		const origin = point(edge - min.x, -min.y);
		edge += max.x - min.x + PART_GAP;
		return [{ ...group, origin, z: -min.z }];
	});
}

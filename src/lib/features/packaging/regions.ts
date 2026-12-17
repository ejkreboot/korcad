import { point, type Point } from '$lib/core/geometry/primitives.js';
import { point3, type Point3 } from '$lib/core/assembly/model.js';
import {
	compose,
	foldNet,
	place,
	translation,
	turnAbout,
	type Hinge,
	type NetPanel,
	type Transform
} from '$lib/core/fold/net.js';
import { clipToConvex, outlineBounds, pointInConvex } from '$lib/core/geometry/contour.js';
import { assemblyFoldSign } from './folds.js';
import { sameRegion } from './hosts.js';
import { partPanels } from './parts.js';
import { raisedPanelHeight, supportBuildDirection, supportMountPlane } from './levels.js';
import { panelNet } from './perimeter.js';
import { supportNet, trayMetrics } from './supports.js';
import { templateFor } from './templates.js';
import type { Pocket, RegionRef, Support, TemplatePart } from './types.js';
import { regionInsertId, viewOfInsert, type PackagingView } from './view.js';

/**
 * Stock regions: the pieces of board a packaging design is cut into.
 *
 * An insert's blank and every support net are, to the knife, the same thing — a
 * flat region cut free from a sheet, creased into faces. The builders that draw
 * each part's cuts say what faces they leave; openings, containment,
 * hit-testing, and the 3D model are then written against a region rather than
 * against a panel or a particular kind of support.
 *
 * A face is convex and in sheet coordinates, as cut. `placed` lists the same
 * vertices folded: panel-local for the panel, support-local for a support. The
 * folded part is made from the net drawn without fold allowance, because a
 * panel cut short by the allowance is drawn out to its drawn size by the bend.
 */

export type { RegionRef };
export { pocketSheetId, sameRegion } from './hosts.js';

export const panelRegion = (sheetId: string): RegionRef => ({ kind: 'panel', sheetId });

export type RegionFace = {
	/** Stable within its region: `panel`, `bottom`, `wall-left`, `flange-top`, `tab-3`. */
	readonly id: string;
	readonly flat: readonly Point[];
	/** The face folded into place, vertex for vertex. */
	readonly placed: readonly Point3[];
};

export type StockRegion = {
	readonly ref: RegionRef;
	readonly name: string;
	readonly sheetId: string;
	/** The face an opening's folded walls hang from, when it is drawn on it. */
	readonly mainFaceId: string;
	readonly faces: readonly RegionFace[];
};

export type RegionSettings = PackagingView;

const rect = (left: number, bottom: number, right: number, top: number): Point[] => [
	point(left, bottom),
	point(right, bottom),
	point(right, top),
	point(left, top)
];

// ---- tray shape ------------------------------------------------------------

type Rect = {
	readonly left: number;
	readonly right: number;
	readonly bottom: number;
	readonly top: number;
};

export type TrayAssemblyProfile = {
	readonly mouth: Rect;
	readonly bottom: Rect;
	readonly topZ: number;
	readonly bottomZ: number;
};

/**
 * The assembled shape of a tray, in tray-local coordinates. The mouth is wider
 * than the nominal opening by the flange overlap, and the floor is drawn in by
 * the wall taper.
 */
export function trayAssemblyProfile(tray: Support, settings: RegionSettings): TrayAssemblyProfile {
	const metrics = trayMetrics(tray);
	const mouth = {
		left: -metrics.overlap,
		right: tray.w + metrics.overlap,
		bottom: -metrics.overlap,
		top: tray.d + metrics.overlap
	};
	const topZ = supportMountPlane(tray, settings);
	return {
		mouth,
		bottom: {
			left: mouth.left + metrics.taper,
			right: mouth.right - metrics.taper,
			bottom: mouth.bottom + metrics.taper,
			top: mouth.top - metrics.taper
		},
		topZ,
		bottomZ:
			topZ +
			supportBuildDirection(tray) *
				assemblyFoldSign(`riser:${tray.id}`, 'tray-wall-fold', settings) *
				tray.h
	};
}

/** Z of a riser or platform's top panel: the top of its walls, or their foot when they fold up. */
function riserPanelZ(support: Support, settings: RegionSettings): number {
	const down = assemblyFoldSign(`riser:${support.id}`, 'riser-top-fold', settings) < 0;
	return supportMountPlane(support, settings) + (down ? support.h : 0);
}

// ---- folding ---------------------------------------------------------------

/** Measured as drawn rather than as cut, which is what a folded part measures. */
const asDrawn = (view: RegionSettings): RegionSettings => ({ ...view, foldCompensation: 'none' });

/** How a fold's owner is named where its direction is kept. */
export const regionOwner = (ref: RegionRef): string =>
	ref.kind === 'support'
		? `riser:${ref.supportId}`
		: ref.kind === 'part'
			? `part:${ref.partId}`
			: `sheet:${ref.sheetId}`;

/**
 * How far each of an owner's hinges is turned: its bend, up or down as the
 * design has it, and `progress` of the way there. A rolled edge's folds are
 * part of one construction and only ever turn down.
 */
export const foldAngle =
	(view: RegionSettings, owner: string, progress = 1) =>
	({ role, bend, up }: Hinge): number => {
		if (role.startsWith('joist-fold-')) return -bend * progress;
		// A template's flaps say which way they go, unless the design has turned one over.
		const set = view.foldDirections[`${owner}:${role}`];
		const sign = up === undefined || set ? assemblyFoldSign(owner, role, view) : up ? 1 : -1;
		return sign * bend * progress;
	};

/** The design seen from the insert a region is part of, which sets how high it stands. */
const ownView = (view: RegionSettings, ref: RegionRef): RegionSettings => {
	const insertId = regionInsertId(view, ref);
	return insertId ? viewOfInsert(view, insertId) : view;
};

/** A region's panels as drawn, and where folding carries each of them. */
export type FoldedRegion = {
	readonly panels: readonly NetPanel[];
	readonly transforms: ReadonlyMap<string, Transform>;
};

function regionPanels(view: RegionSettings, ref: RegionRef): readonly NetPanel[] {
	if (ref.kind === 'support') {
		const support = view.supports.find((item) => item.id === ref.supportId);
		return support ? supportNet(support, view).panels : [];
	}
	if (ref.kind === 'part') {
		const part = view.parts.find((item) => item.id === ref.partId);
		return part ? partPanels(view, part) : [];
	}
	const { panels } = panelNet(view);
	// A routed panel is cut flat, whatever edge it would have been folded to.
	return view.fabricationMode === 'knife' ? panels : panels.filter((panel) => !panel.hinge);
}

/** Where a region's unhinged panel stands: flat, at its height, in the region's own frame. */
function regionRoot(view: RegionSettings, ref: RegionRef): Transform {
	const support =
		ref.kind === 'support' ? view.supports.find((item) => item.id === ref.supportId) : null;
	if (ref.kind === 'part') {
		const part = view.parts.find((item) => item.id === ref.partId);
		const stands = part && templateFor(view.templates, part.templateId)?.stands;
		const origin = { x: part?.flatX ?? 0, y: part?.flatY ?? 0 };
		const [length, depth] = part?.turned
			? [point(origin.x, origin.y + 1), point(origin.x - 1, origin.y)]
			: [point(origin.x + 1, origin.y), point(origin.x, origin.y + 1)];
		const home = translation(-origin.x, -origin.y, 0);
		// A base is rolled over end for end, which keeps a lid hinged at its back
		// at the back; a front is tipped up onto its lower edge.
		if (stands === 'base') return compose(home, turnAbout(origin, depth, length, Math.PI));
		if (stands === 'front') return compose(home, turnAbout(origin, length, depth, Math.PI / 2));
		return home;
	}
	if (!support) return translation(-view.panelX, -view.panelY, raisedPanelHeight(view));
	if (support.kind === 'tray') {
		const { bottom, bottomZ } = trayAssemblyProfile(support, view);
		return translation(bottom.left - support.flatX, bottom.bottom - support.flatY, bottomZ);
	}
	return translation(-support.flatX, -support.flatY, riserPanelZ(support, view));
}

/** A region folded `progress` of the way, from 0, flat, to 1, made. */
export function foldedRegion(design: RegionSettings, ref: RegionRef, progress = 1): FoldedRegion {
	const view = ownView(design, ref);
	const panels = regionPanels(asDrawn(view), ref);
	const angle = foldAngle(view, regionOwner(ref), progress);
	return { panels, transforms: foldNet(panels, regionRoot(view, ref), angle) };
}

/** A region's faces as cut, each with where it is folded to. */
export function regionFaces(
	view: RegionSettings,
	ref: RegionRef,
	{ panels, transforms }: FoldedRegion = foldedRegion(view, ref)
): RegionFace[] {
	const drawn = new Map(panels.map((panel) => [panel.id, panel]));
	return regionPanels(ownView(view, ref), ref).flatMap((panel) => {
		const outline = drawn.get(panel.id)?.outline;
		const transform = transforms.get(panel.id);
		return outline && transform
			? [{ id: panel.id, flat: panel.outline, placed: outline.map((p) => place(transform, p)) }]
			: [];
	});
}

function insertRegion(sheetId: string, view: RegionSettings): StockRegion {
	const ref = panelRegion(sheetId);
	return {
		ref,
		name: 'the top panel',
		sheetId,
		mainFaceId: 'panel',
		faces: regionFaces(view, ref)
	};
}

function supportRegion(support: Support, view: RegionSettings): StockRegion {
	const ref: RegionRef = { kind: 'support', supportId: support.id };
	return {
		ref,
		name: support.name,
		sheetId: support.sheetId,
		mainFaceId: support.kind === 'tray' ? 'bottom' : 'panel',
		faces: regionFaces(view, ref)
	};
}

/** A part from a template, when it can be laid out. */
function templateRegion(part: TemplatePart, view: RegionSettings): StockRegion | null {
	const ref: RegionRef = { kind: 'part', partId: part.id };
	const faces = regionFaces(view, ref);
	const [first] = faces;
	return first
		? { ref, name: part.name, sheetId: part.sheetId, mainFaceId: first.id, faces }
		: null;
}

// ---- queries ---------------------------------------------------------------

/** Every region of the design: each insert's panel, then each support that is folded from a net. */
export function stockRegions(view: RegionSettings): StockRegion[] {
	const panels = view.inserts.map((insert) => insertRegion(insert.sheetId, view));
	// Supports are folded parts; a routed design has none to cut openings into.
	if (view.fabricationMode !== 'knife') return panels;
	return [
		...panels,
		...view.supports.map((support) => supportRegion(support, view)),
		...view.parts.flatMap((part) => templateRegion(part, view) ?? [])
	];
}

/** A sheet's bare stock, as a region: one face, the whole sheet, never folded. */
function sheetRegion(view: RegionSettings, sheetId: string): StockRegion | null {
	const sheet = view.sheets.find((candidate) => candidate.id === sheetId);
	if (!sheet) return null;
	const stock = rect(0, 0, view.sheetWidth, view.sheetHeight);
	return {
		ref: { kind: 'stock', sheetId },
		name: `the ${sheet.name} stock`,
		sheetId,
		mainFaceId: 'sheet',
		faces: [{ id: 'sheet', flat: stock, placed: stock.map((p) => point3(p.x, p.y, 0)) }]
	};
}

export function regionOf(view: RegionSettings, ref: RegionRef): StockRegion | null {
	if (ref.kind === 'panel') {
		return view.inserts.some((insert) => insert.sheetId === ref.sheetId)
			? insertRegion(ref.sheetId, view)
			: null;
	}
	if (ref.kind === 'stock') return sheetRegion(view, ref.sheetId);
	if (ref.kind === 'part') {
		const part = view.parts.find((item) => item.id === ref.partId);
		return part && view.fabricationMode === 'knife' ? templateRegion(part, view) : null;
	}
	const support = view.supports.find((item) => item.id === ref.supportId);
	return support && view.fabricationMode === 'knife' ? supportRegion(support, view) : null;
}

/** The region of a sheet whose net covers `p`; supports win over the panel they sit on. */
export function regionAt(view: RegionSettings, sheetId: string, p: Point): StockRegion | null {
	const candidates = stockRegions(view)
		.filter((region) => region.sheetId === sheetId)
		.reverse();
	return (
		candidates.find((region) => region.faces.some((face) => pointInConvex(p, face.flat))) ?? null
	);
}

/**
 * What outlines drawn on a sheet are cut into: the part whose net they all lie
 * on — a support before the panel it may sit over — or else the sheet's stock.
 */
export function hostFor(
	view: RegionSettings,
	sheetId: string,
	outlines: readonly (readonly Point[])[]
): RegionRef {
	const part = stockRegions(view)
		.filter((region) => region.sheetId === sheetId)
		.reverse()
		.find((region) => outlines.every((outline) => onRegion(region, outline)));
	return part?.ref ?? { kind: 'stock', sheetId };
}

/** Axis-aligned bounds of a region's whole net. */
export function regionBounds(region: StockRegion) {
	return outlineBounds(region.faces.flatMap((face) => face.flat));
}

/**
 * Whether an outline lies on a region's net. Every vertex, and points along
 * every edge, must land on some face, so an opening bridging the empty corner
 * between two walls is caught even though its box is inside the net's box.
 */
export function onRegion(region: StockRegion, outline: readonly Point[]): boolean {
	const samples: Point[] = [];
	outline.forEach((a, index) => {
		const b = outline[(index + 1) % outline.length]!;
		const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
		for (let i = 0; i < steps; i++) {
			samples.push(point(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps));
		}
	});
	return (
		samples.length > 0 &&
		samples.every((p) => region.faces.some((face) => pointInConvex(p, face.flat, 1e-3)))
	);
}

/** The pockets cut into a region. */
export function regionPockets(view: Pick<PackagingView, 'pockets'>, ref: RegionRef): Pocket[] {
	return view.pockets.filter((pocket) => sameRegion(pocket.host, ref));
}

/**
 * A flat outline carried onto a face in 3D: clipped to the face, then mapped
 * through the affine that takes the face's first, second, and last flat
 * vertices onto their placed positions. Empty when the outline misses the face.
 */
export function outlineOnFace(outline: readonly Point[], face: RegionFace): Point3[] {
	const inside = outline.every((p) => pointInConvex(p, face.flat));
	const clipped = inside ? [...outline] : clipToConvex(outline, face.flat);
	return clipped.map((p) => placeOnFace(p, face));
}

export function placeOnFace(p: Point, face: RegionFace): Point3 {
	const placed = face.placed;
	const f0 = face.flat[0];
	const f1 = face.flat[1];
	const fl = face.flat.at(-1);
	const q0 = placed[0];
	const q1 = placed[1];
	const ql = placed.at(-1);
	if (!f0 || !f1 || !fl || !q0 || !q1 || !ql) return point3(p.x, p.y, 0);
	const e1 = point(f1.x - f0.x, f1.y - f0.y);
	const e2 = point(fl.x - f0.x, fl.y - f0.y);
	const determinant = e1.x * e2.y - e1.y * e2.x || 1;
	const dx = p.x - f0.x;
	const dy = p.y - f0.y;
	const s = (dx * e2.y - dy * e2.x) / determinant;
	const t = (e1.x * dy - e1.y * dx) / determinant;
	return point3(
		q0.x + s * (q1.x - q0.x) + t * (ql.x - q0.x),
		q0.y + s * (q1.y - q0.y) + t * (ql.y - q0.y),
		q0.z + s * (q1.z - q0.z) + t * (ql.z - q0.z)
	);
}

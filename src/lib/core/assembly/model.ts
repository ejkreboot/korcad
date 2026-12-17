import type { Affine, Art } from '$lib/core/design/art.js';
import type { Point } from '$lib/core/geometry/primitives.js';

/**
 * Plain-data description of an assembled design, ready to be turned into
 * meshes by a renderer. Nothing here knows about Three.js, the DOM, or Svelte:
 * the viewer walks these parts and builds geometry from them.
 *
 * Coordinate convention matches the 2D editor and the machine: X right,
 * Y away from the operator, Z up out of the sheet. The origin is the
 * lower-left corner of the assembled piece, so a part's Z is its height above
 * the surface it stands on.
 *
 * The model names no workspace's parts. A workspace maps its own vocabulary
 * onto these forms and materials: packaging's panel is `plate` board, its supports
 * are draggable groups of `part` material.
 */
export type Point3 = { readonly x: number; readonly y: number; readonly z: number };

export const point3 = (x: number, y: number, z: number): Point3 => ({ x, y, z });

/**
 * Which surface a part represents, for the viewer's choice of board shade: the
 * main `plate`, a standing or folded `wall`, a `recess` let into the plate,
 * a movable `part`, the `enclosure` it all goes in, and a `product` it holds,
 * which is not board at all.
 */
export type AssemblyMaterial = 'plate' | 'wall' | 'recess' | 'part' | 'enclosure' | 'product';

export const UP = point3(0, 0, 1);
export const DOWN = point3(0, 0, -1);

/** A rectangular block, such as a wall segment or a standing panel. */
export type BoxPart = {
	readonly form: 'box';
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly w: number;
	readonly d: number;
	readonly h: number;
};

/**
 * The translucent placement pad drawn under a support. It is an interaction
 * affordance rather than board, so it carries no thickness and casts no shadow.
 */
export type FootprintPart = {
	readonly form: 'footprint';
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly w: number;
	readonly d: number;
};

/**
 * A flat piece of board lying in any plane, with openings through it. The
 * outline and holes are 2D in the sheet's own frame: `origin` is its (0, 0),
 * and `u` and `v` are unit axes along its face. The board is centred on that
 * plane, so a wall stands on its fold line.
 */
export type SheetPart = {
	readonly form: 'sheet';
	readonly outline: readonly Point[];
	readonly holes: readonly (readonly Point[])[];
	readonly frame: { readonly origin: Point3; readonly u: Point3; readonly v: Point3 };
	readonly thickness: number;
};

/**
 * Art lying on a board's face. It is the face's own shape, with the same
 * openings through it, and `map` says what of the art falls where, so it stops
 * at cuts and carries on round folds as ink does.
 */
export type DecalPart = Omit<SheetPart, 'form' | 'thickness'> & {
	readonly form: 'decal';
	/** How far it stands off the frame's plane along its normal. Negative is behind, and faces that way. */
	readonly offset: number;
	readonly art: Art;
	/** Carries the frame's coordinates to the art's, which run from 0 to 1. */
	readonly map: Affine;
	readonly repeat: boolean;
	/** Art with a higher layer covers art with a lower one. */
	readonly layer: number;
};

export type PartShape = BoxPart | FootprintPart | SheetPart | DecalPart;

export type AssemblyPart = PartShape & {
	readonly material: AssemblyMaterial;
	/**
	 * The unit direction the board's outside face points once folded: up for a
	 * part that lies as it was cut, sideways for a wall folded from it. A wall
	 * that leans is given the level direction nearest its own.
	 */
	readonly facing: Point3;
	/** What colour a `product` is, as `#rrggbb`; board is coloured by its `BoardLook`. */
	readonly color?: string;
	/** The panel of its net this is the board of, for parts folded from one. */
	readonly panel?: string;
	/**
	 * Whether this part belongs to the enclosing piece. The viewer fades
	 * exactly these when that piece is made translucent, so what sits inside
	 * it stays visible.
	 */
	readonly fades: boolean;
};

export type FoldLine = readonly [Point3, Point3];

/** What a board looks like. Colours are `#rrggbb`. */
export type BoardLook = {
	/** The face that is up while the sheet is cut. */
	readonly outside: string;
	readonly inside: string;
	/** Where it is cut through. */
	readonly edge: string;
	/**
	 * The corrugations seen at edges cut across them, or `null` for solid board:
	 * the axis of the sheet they run along, the distance from one to the next in
	 * millimetres, and how many layers of them there are.
	 */
	readonly flutes: {
		readonly axis: 'x' | 'y';
		readonly pitch: number;
		readonly layers: number;
	} | null;
};

/**
 * Parts that move together. A draggable group's parts are modelled around its
 * own origin and positioned by `origin`, so dragging it in the viewer is a
 * group translation rather than a rebuild.
 */
export type AssemblyGroup = {
	readonly id: string;
	/** The id the workspace drags this group by, or null for fixed geometry. */
	readonly draggableId: string | null;
	readonly origin: Point;
	/** How far the group is raised, for one stood on the floor wherever its own lies. */
	readonly z?: number;
	readonly selected: boolean;
	/**
	 * Whether this group is a container around the work rather than part of it.
	 * The viewer fades it by a control of its own.
	 */
	readonly enclosure?: boolean;
	/**
	 * Where the board is bent rather than cut, in the group's frame. An edge
	 * lying along one is covered by the outside face carrying on round it, so it
	 * shows none of the board's core.
	 */
	readonly folds?: readonly FoldLine[];
	readonly parts: readonly AssemblyPart[];
};

export type Assembly = {
	readonly groups: readonly AssemblyGroup[];
	/**
	 * A box from its lower corner: what the camera frames, and what the ground
	 * plane lies under. The fixed piece's, or its enclosure's when it has one.
	 */
	readonly extent: {
		readonly x: number;
		readonly y: number;
		readonly z: number;
		readonly w: number;
		readonly d: number;
		readonly h: number;
	};
	/** Z of the plane a dragged group slides across. */
	readonly dragPlaneZ: number;
	/** What the work is made of, so the viewer does not need to read design settings. */
	readonly board: BoardLook;
	/** What the enclosure is made of, when there is one. */
	readonly enclosureBoard?: BoardLook;
};

const minus = (a: Point3, b: Point3) => point3(a.x - b.x, a.y - b.y, a.z - b.z);
const dot = (a: Point3, b: Point3) => a.x * b.x + a.y * b.y + a.z * b.z;
const crossed = (a: Point3, b: Point3) =>
	point3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const normalized = (a: Point3): Point3 | null => {
	const length = Math.hypot(a.x, a.y, a.z);
	return length > 1e-9 ? point3(a.x / length, a.y / length, a.z / length) : null;
};

/** How far art is drawn off the board, so that the two do not fight to be seen. */
const DECAL_GAP = 0.12;

/** Art on the face of a board that looks along `toward`, where `map` is from the board's own frame. */
export function decalOn(
	board: SheetPart,
	toward: Point3,
	{ art, map, repeat, layer }: Pick<DecalPart, 'art' | 'map' | 'repeat' | 'layer'>
): DecalPart {
	const { outline, holes, frame } = board;
	const side = dot(crossed(frame.u, frame.v), toward) < 0 ? -1 : 1;
	const offset = side * (board.thickness / 2 + DECAL_GAP);
	return { form: 'decal', outline, holes, frame, offset, art, map, repeat, layer };
}

/**
 * A `sheet` shape from a planar outline and holes given in 3D. The frame is
 * fixed by the outline's first, second, and last vertices; `null` when those
 * do not span a plane, which is how a collapsed face is skipped.
 */
export function sheetShape(
	outline: readonly Point3[],
	holes: readonly (readonly Point3[])[],
	thickness: number
): SheetPart | null {
	const origin = outline[0];
	const second = outline[1];
	const last = outline.at(-1);
	if (!origin || !second || !last || outline.length < 3) return null;
	const u = normalized(minus(second, origin));
	const normal = u && normalized(crossed(u, minus(last, origin)));
	if (!u || !normal) return null;
	const v = crossed(normal, u);
	const flatten = (p: Point3): Point => ({
		x: dot(minus(p, origin), u),
		y: dot(minus(p, origin), v)
	});
	return {
		form: 'sheet',
		outline: outline.map(flatten),
		holes: holes.filter((hole) => hole.length >= 3).map((hole) => hole.map(flatten)),
		frame: { origin, u, v },
		thickness
	};
}

export type Bounds3 = { readonly min: Point3; readonly max: Point3 };

/** Corners enough to bound a part, thickness included, in its group's frame. */
function partCorners(part: AssemblyPart): Point3[] {
	switch (part.form) {
		case 'box':
			return [
				point3(part.x, part.y, part.z),
				point3(part.x + part.w, part.y + part.d, part.z + part.h)
			];
		case 'sheet': {
			const { origin, u, v } = part.frame;
			const face = part.outline.map((p) =>
				point3(
					origin.x + u.x * p.x + v.x * p.y,
					origin.y + u.y * p.x + v.y * p.y,
					origin.z + u.z * p.x + v.z * p.y
				)
			);
			return thickened(face, crossed(u, v), part.thickness);
		}
		// A placement pad is drawn over the work, and art on it; neither is board.
		case 'decal':
		case 'footprint':
			return [];
	}
}

/** Both faces of a board `thickness` thick, centred on the plane of `face`. */
const thickened = (face: readonly Point3[], normal: Point3, thickness: number): Point3[] =>
	face.flatMap((p) =>
		[-thickness / 2, thickness / 2].map((by) =>
			point3(p.x + normal.x * by, p.y + normal.y * by, p.z + normal.z * by)
		)
	);

/** The bounds of everything the groups are made of, or `null` when that is nothing. */
export function assemblyBounds(groups: readonly AssemblyGroup[]): Bounds3 | null {
	const min = { x: Infinity, y: Infinity, z: Infinity };
	const max = { x: -Infinity, y: -Infinity, z: -Infinity };
	for (const { origin, parts, z = 0 } of groups) {
		for (const corner of parts.flatMap(partCorners)) {
			const p = point3(corner.x + origin.x, corner.y + origin.y, corner.z + z);
			for (const axis of ['x', 'y', 'z'] as const) {
				min[axis] = Math.min(min[axis], p[axis]);
				max[axis] = Math.max(max[axis], p[axis]);
			}
		}
	}
	return Number.isFinite(min.x) ? { min, max } : null;
}

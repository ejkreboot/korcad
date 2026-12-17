import { point3, type Point3 } from '$lib/core/assembly/model.js';
import type { Point } from '$lib/core/geometry/primitives.js';

/**
 * A part as flat board joined at folds.
 *
 * This is the one description of a folded part: its outline on the sheet is
 * its panels laid flat, and its shape once made is the same panels turned
 * about their hinges. Nothing about the folded part is worked out apart from
 * the flat one, so the two cannot disagree.
 *
 * Panels are drawn in sheet coordinates with the outside face up. A fold is
 * `up` when it brings two outside faces together, and `down` when it brings the
 * insides together, wherever in the part it is.
 */
export type Hinge = {
	/** The panel this one is joined to. */
	readonly parent: string;
	readonly a: Point;
	readonly b: Point;
	/** Names the fold, as the path scored along it does. */
	readonly role: string;
	/** How far it turns when made, in radians. Which way is asked of the design. */
	readonly bend: number;
	/** Which way it goes, for a part that says so itself. */
	readonly up?: boolean;
};

export type NetPanel = {
	readonly id: string;
	/** Convex, in sheet coordinates; its first side is the hinge, when it has one. */
	readonly outline: readonly Point[];
	readonly hinge: Hinge | null;
	/** The board itself, when notches or gaps leave less of it than the outline. */
	readonly solid?: readonly (readonly Point[])[];
	/**
	 * Boards lie against each other by a thickness or half of one once folded.
	 * This moves the panel along its own outside face, in board thicknesses.
	 */
	readonly lift?: number;
};

/** Row-major 3 × 4: a rotation, then a translation in the last column. */
export type Transform = readonly [
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number
];

export const translation = (x: number, y: number, z: number): Transform => [
	1,
	0,
	0,
	x,
	0,
	1,
	0,
	y,
	0,
	0,
	1,
	z
];

/** The transform that applies `inner`, then `outer`. */
export function compose(outer: Transform, inner: Transform): Transform {
	const cell = (row: number, column: number) => {
		const at = (m: Transform, r: number, c: number) => m[r * 4 + c]!;
		const sum =
			at(outer, row, 0) * at(inner, 0, column) +
			at(outer, row, 1) * at(inner, 1, column) +
			at(outer, row, 2) * at(inner, 2, column);
		return column === 3 ? sum + at(outer, row, 3) : sum;
	};
	return [
		cell(0, 0),
		cell(0, 1),
		cell(0, 2),
		cell(0, 3),
		cell(1, 0),
		cell(1, 1),
		cell(1, 2),
		cell(1, 3),
		cell(2, 0),
		cell(2, 1),
		cell(2, 2),
		cell(2, 3)
	];
}

/** Where a point of the flat sheet, or `z` above it, is carried. */
export const place = (m: Transform, p: Point, z = 0): Point3 =>
	point3(
		m[0] * p.x + m[1] * p.y + m[2] * z + m[3],
		m[4] * p.x + m[5] * p.y + m[6] * z + m[7],
		m[8] * p.x + m[9] * p.y + m[10] * z + m[11]
	);

/** The way the outside face points after a transform. */
export const facingOf = (m: Transform): Point3 => point3(m[2], m[6], m[10]);

/**
 * A turn by `angle` about the line `a`–`b` in the sheet's plane that carries
 * the side `toward` lies on upward for a positive angle.
 */
export function turnAbout(a: Point, b: Point, toward: Point, angle: number): Transform {
	const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
	let ux = (b.x - a.x) / length;
	let uy = (b.y - a.y) / length;
	// Turning about an axis lifts what is on its left.
	if (ux * (toward.y - a.y) - uy * (toward.x - a.x) < 0) {
		ux = -ux;
		uy = -uy;
	}
	const c = Math.cos(angle);
	const s = Math.sin(angle);
	const k = 1 - c;
	const r = [
		[c + ux * ux * k, ux * uy * k, uy * s],
		[ux * uy * k, c + uy * uy * k, -ux * s],
		[-uy * s, ux * s, c]
	] as const;
	const shift = (row: 0 | 1 | 2, own: number) => own - r[row][0] * a.x - r[row][1] * a.y;
	return [
		r[0][0],
		r[0][1],
		r[0][2],
		shift(0, a.x),
		r[1][0],
		r[1][1],
		r[1][2],
		shift(1, a.y),
		r[2][0],
		r[2][1],
		r[2][2],
		shift(2, 0)
	];
}

const centre = (outline: readonly Point[]): Point => ({
	x: outline.reduce((sum, p) => sum + p.x, 0) / (outline.length || 1),
	y: outline.reduce((sum, p) => sum + p.y, 0) / (outline.length || 1)
});

/**
 * Where every panel is carried when the net is folded. `root` places the
 * panels that hang from none, and `angle` says how far each hinge is turned,
 * in radians, up being positive. A panel whose parent is missing, or is its own
 * descendant, is left out.
 */
export function foldNet(
	panels: readonly NetPanel[],
	root: Transform,
	angle: (hinge: Hinge, panel: NetPanel) => number
): ReadonlyMap<string, Transform> {
	const byId = new Map(panels.map((panel) => [panel.id, panel]));
	const placed = new Map<string, Transform>();
	const visiting = new Set<string>();
	const visit = (panel: NetPanel): Transform | null => {
		const done = placed.get(panel.id);
		if (done) return done;
		if (visiting.has(panel.id)) return null;
		visiting.add(panel.id);
		let transform: Transform | null = root;
		if (panel.hinge) {
			const parent = byId.get(panel.hinge.parent);
			const base = parent ? visit(parent) : null;
			const { a, b } = panel.hinge;
			transform =
				base && compose(base, turnAbout(a, b, centre(panel.outline), angle(panel.hinge, panel)));
		}
		if (transform) placed.set(panel.id, transform);
		return transform;
	};
	panels.forEach(visit);
	return placed;
}

import { normalizeAngle, point, type Point } from '$lib/core/geometry/primitives.js';
import type { Curve } from '$lib/core/design/types.js';
import { round } from '$lib/core/units.js';

/**
 * Cutting curves as arcs (G2 and G3) rather than as the short chords they are
 * drawn and planned with.
 *
 * A path says which circles its curves truly lie on (`DesignPath.curves`).
 * Compensation moves a curve in or out but never off its centre, and neither
 * routing nor holding tabs move points at all, so the planned points of a
 * curve can still be told by that centre. Points that merely happen to lie on a
 * circle, such as the corners of a hexagon, name none and stay straight.
 */

/** How far planned points may stray from one circle and still be its arc, in mm. */
const ARC_TOLERANCE = 0.02;
/** A curve is drawn in steps of 15° at most; a longer chord is a straight side. */
const MAX_STEP = (20 * Math.PI) / 180;
/** An arc never reaches half a turn, so that neither end nor centre is in doubt. */
const MAX_SWEEP = (170 * Math.PI) / 180;
/** The shortest run of chords worth an arc. */
const MIN_CHORDS = 2;
/** How far an arc's chords may stray from it when it is turned back into lines, in mm. */
const CHORD_ERROR = 0.01;

export type ArcMove =
	| { readonly kind: 'line'; readonly to: Point }
	| {
			readonly kind: 'arc';
			readonly to: Point;
			readonly center: Point;
			readonly clockwise: boolean;
	  };

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const angleAbout = (center: Point, p: Point) => Math.atan2(p.y - center.y, p.x - center.x);

/** The turn one move makes about a curve it lies on, or `null` when it lies on none of them. */
function stepOn(curve: Curve, a: Point, b: Point): number | null {
	const { center } = curve;
	const radius = distance(center, a);
	if (radius < ARC_TOLERANCE * 10 || Math.abs(distance(center, b) - radius) > ARC_TOLERANCE) {
		return null;
	}
	const turn = normalizeAngle(angleAbout(center, b) - angleAbout(center, a));
	return turn !== 0 && Math.abs(turn) <= MAX_STEP ? turn : null;
}

/**
 * Moves along `points` at one depth, with every run of chords on one of
 * `curves` gathered into arcs. The first point is where the tool already is.
 */
export function arcMoves(points: readonly Point[], curves: readonly Curve[]): ArcMove[] {
	const moves: ArcMove[] = [];
	let index = 0;
	while (index < points.length - 1) {
		const start = points[index]!;
		let best: { curve: Curve; end: number; clockwise: boolean } | null = null;
		for (const curve of curves) {
			const radius = distance(curve.center, start);
			let end = index;
			let sweep = 0;
			while (end < points.length - 1) {
				const turn = stepOn(curve, points[end]!, points[end + 1]!);
				if (turn === null || (sweep !== 0 && Math.sign(turn) !== Math.sign(sweep))) break;
				if (Math.abs(sweep + turn) > MAX_SWEEP) break;
				if (Math.abs(distance(curve.center, points[end + 1]!) - radius) > ARC_TOLERANCE) break;
				sweep += turn;
				end++;
			}
			if (end - index >= MIN_CHORDS && (!best || end > best.end)) {
				best = { curve, end, clockwise: sweep < 0 };
			}
		}
		if (!best) {
			moves.push({ kind: 'line', to: points[++index]! });
			continue;
		}
		const to = points[best.end]!;
		moves.push({
			kind: 'arc',
			to,
			center: centredBetween(start, to, best.curve.center),
			clockwise: best.clockwise
		});
		index = best.end;
	}
	return moves;
}

/**
 * The point nearest `center` that is as far from one end as the other.
 * Controllers refuse an arc whose ends differ in radius, and compensation and
 * rounding leave them a hair apart.
 */
function centredBetween(a: Point, b: Point, center: Point): Point {
	const from = point(round(a.x), round(a.y));
	const to = point(round(b.x), round(b.y));
	const middle = point((from.x + to.x) / 2, (from.y + to.y) / 2);
	const length = distance(from, to) || 1;
	const normal = point(-(to.y - from.y) / length, (to.x - from.x) / length);
	const along = (center.x - middle.x) * normal.x + (center.y - middle.y) * normal.y;
	return point(middle.x + normal.x * along, middle.y + normal.y * along);
}

/** An arc as a program states it: where it ends, and its centre from where it starts. */
export function arcWords(
	from: Point,
	{ to, center, clockwise }: ArcMove & { kind: 'arc' }
): string {
	const i = round(center.x - round(from.x));
	const j = round(center.y - round(from.y));
	return `${clockwise ? 'G2' : 'G3'} X${round(to.x)} Y${round(to.y)} I${i} J${j}`;
}

/** Points along an arc after its start, close enough that the chords between them will do for it. */
export function arcChords(from: Point, to: Point, center: Point, clockwise: boolean): Point[] {
	const radius = distance(center, from);
	let sweep = normalizeAngle(angleAbout(center, to) - angleAbout(center, from));
	if (clockwise && sweep >= 0) sweep -= Math.PI * 2;
	if (!clockwise && sweep <= 0) sweep += Math.PI * 2;
	const step = 2 * Math.acos(Math.max(0, 1 - CHORD_ERROR / Math.max(radius, CHORD_ERROR)));
	const count = Math.max(1, Math.ceil(Math.abs(sweep) / step));
	const start = angleAbout(center, from);
	return Array.from({ length: count }, (_, index) => {
		if (index === count - 1) return to;
		const angle = start + (sweep * (index + 1)) / count;
		return point(center.x + Math.cos(angle) * radius, center.y + Math.sin(angle) * radius);
	});
}

/** A program with its arcs turned back into lines, for a step that can only follow those. */
export function withoutArcs(program: string): string {
	let at = point(0, 0);
	return program
		.split('\n')
		.flatMap((line) => {
			const code = line.split(';')[0]!;
			const word = (letter: string) => {
				const found = new RegExp(`${letter}(-?\\d+(?:\\.\\d+)?)`).exec(code);
				return found ? Number(found[1]) : undefined;
			};
			const command = /^G([0-3])\b/.exec(code)?.[1];
			if (command === undefined) return [line];
			const from = at;
			at = point(word('X') ?? at.x, word('Y') ?? at.y);
			if (command !== '2' && command !== '3') return [line];
			const center = point(from.x + (word('I') ?? 0), from.y + (word('J') ?? 0));
			const feed = word('F');
			return arcChords(from, at, center, command === '2').map(
				(p) => `G1 X${round(p.x)} Y${round(p.y)}${feed === undefined ? '' : ` F${feed}`}`
			);
		})
		.join('\n');
}

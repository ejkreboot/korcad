import { display, type Units } from '../units.js';
import type { Point } from '../geometry/primitives.js';

/**
 * What a plan says beside what is cut: measurements, and the outlines of things
 * that are not on the sheet, such as a box the work has to fit. None of it is
 * geometry, so no program ever contains it.
 */

/** A measurement between two points, drawn on a line set off from them. */
export type Dimension = {
	readonly from: Point;
	readonly to: Point;
	/** How far to the left of the way from `from` to `to` the line stands; negative is right. */
	readonly offset: number;
	readonly text: string;
};

/** An outline drawn for reference only. */
export type Guide = {
	readonly name: string;
	readonly outline: readonly Point[];
};

export type Annotations = {
	readonly dimensions: readonly Dimension[];
	readonly guides: readonly Guide[];
};

export const NO_ANNOTATIONS: Annotations = { dimensions: [], guides: [] };

/** A length as a plan states it: `12.125 in`. */
export const lengthText = (mm: number, units: Units) => `${display(mm, units)} ${units}`;

export type DimensionLines = {
	/** The measured line, parallel to the points and set off from them. */
	readonly line: readonly [Point, Point];
	/** From each point to just past the measured line. */
	readonly extensions: readonly (readonly [Point, Point])[];
	readonly middle: Point;
	/** Whether the line runs up the sheet, so its text should be turned to read along it. */
	readonly upright: boolean;
};

/** Where a dimension's lines go; `null` when its points are in one place. */
export function dimensionLines({ from, to, offset }: Dimension): DimensionLines | null {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	const length = Math.hypot(dx, dy);
	if (!(length > 1e-9)) return null;
	const normal = { x: -dy / length, y: dx / length };
	const moved = (p: Point, distance: number): Point => ({
		x: p.x + normal.x * distance,
		y: p.y + normal.y * distance
	});
	const past = offset + Math.sign(offset) * 2;
	const line: [Point, Point] = [moved(from, offset), moved(to, offset)];
	return {
		line,
		extensions: [
			[from, moved(from, past)],
			[to, moved(to, past)]
		],
		middle: { x: (line[0].x + line[1].x) / 2, y: (line[0].y + line[1].y) / 2 },
		upright: Math.abs(dy) > Math.abs(dx)
	};
}

/** Where a guide's name is written from: its highest corner, the leftmost if two share that. */
export function guideCorner({ outline }: Guide): Point | null {
	return outline.reduce<Point | null>(
		(best, p) => (!best || p.y > best.y || (p.y === best.y && p.x < best.x) ? p : best),
		null
	);
}

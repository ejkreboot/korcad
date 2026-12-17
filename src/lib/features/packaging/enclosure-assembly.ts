import {
	assemblyBounds,
	decalOn,
	point3,
	sheetShape,
	type Assembly,
	type AssemblyGroup,
	type AssemblyPart,
	type BoardLook,
	type Bounds3,
	DOWN,
	type PartShape,
	type Point3
} from '$lib/core/assembly/model.js';
import { joinMaps } from '$lib/core/design/art.js';
import type { DesignState, Side } from '$lib/core/design/types.js';
import { buildAssembly } from './assembly.js';
import { enclosureInside, fitInsert, insertGroups, type EnclosureFit } from './enclosure.js';
import type { AssemblyView } from '../workspaces.js';
import { graphicArt, graphicsOnFace, type LaidGraphic } from './graphics.js';
import type { Enclosure, EnclosureFace } from './types.js';
import { insertForSheet, insertOn, packagingData } from './view.js';

/** The box around the insert, in the 3D preview. */

/**
 * How thick the box's board is drawn. Suppliers list inside dimensions and not
 * the board, so this is only for looks: nothing is measured from it.
 */
const BOX_WALL = 3;
/** How far a mailer's lid swings back from closed, and a carton's flaps, in degrees. */
const LID_OPEN = 108;
const FLAP_OPEN = 205;

const part = (shape: PartShape, facing: Point3): AssemblyPart => ({
	...shape,
	material: 'enclosure',
	fades: false,
	facing
});

/**
 * A box's faces and edges are drawn one colour: its supplier says what colour
 * it is, not whether its inside differs or how it is corrugated.
 */
const BOX_COLORS: Readonly<Record<Enclosure['color'], string>> = {
	kraft: '#a5855a',
	white: '#eeeeea'
};
const boxLook = (color: Enclosure['color']): BoardLook => ({
	outside: BOX_COLORS[color],
	inside: BOX_COLORS[color],
	edge: BOX_COLORS[color],
	flutes: null
});

const minus = (a: Point3) => point3(-a.x, -a.y, -a.z);
const crossed = (a: Point3, b: Point3) =>
	point3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const along = (from: Point3, direction: Point3, distance: number): Point3 =>
	point3(
		from.x + direction.x * distance,
		from.y + direction.y * distance,
		from.z + direction.z * distance
	);

/**
 * The direction a panel hinged on the top edge of `side` points, turned
 * `degrees` up and back from lying flat across the box.
 */
function swing(side: Side, degrees: number): Point3 {
	const inward = {
		bottom: { x: 0, y: 1 },
		top: { x: 0, y: -1 },
		left: { x: 1, y: 0 },
		right: { x: -1, y: 0 }
	}[side];
	const angle = (degrees * Math.PI) / 180;
	return point3(inward.x * Math.cos(angle), inward.y * Math.cos(angle), Math.sin(angle));
}

/**
 * The box's parts in its own frame: the inside's lower corner at (0, 0) in plan,
 * and `floor` the height of its inside floor.
 *
 * A mailer's lid is hinged along the box's length, and a carton's four flaps
 * are half its width deep, so that the outer pair meet in the middle.
 */
export function enclosureParts(
	box: Enclosure,
	floor: number,
	open: boolean,
	graphicsOn: (face: EnclosureFace) => readonly LaidGraphic[] = () => []
): AssemblyPart[] {
	const inside = enclosureInside(box);
	const t = BOX_WALL;
	const top = floor + inside.z;
	const block = (
		x: number,
		y: number,
		z: number,
		w: number,
		d: number,
		h: number,
		facing: Point3
	) => part({ form: 'box', x, y, z, w, d, h }, facing);
	const parts = [
		block(-t, -t, floor - t, inside.x + t * 2, inside.y + t * 2, t, DOWN),
		block(-t, -t, floor, inside.x + t * 2, t, inside.z, point3(0, -1, 0)),
		block(-t, inside.y, floor, inside.x + t * 2, t, inside.z, point3(0, 1, 0)),
		block(-t, 0, floor, t, inside.y, inside.z, point3(-1, 0, 0)),
		block(inside.x, 0, floor, t, inside.y, inside.z, point3(1, 0, 0))
	];

	// Looked at from its front, a box's length runs to the right and its width away.
	const across = box.lengthAxis === 'x';
	const right = across ? point3(1, 0, 0) : point3(0, -1, 0);
	const away = across ? point3(0, 1, 0) : point3(1, 0, 0);
	const up = point3(0, 0, 1);
	/** A point by its distance along the front, back from it, and above the floor. */
	const at = (l: number, d: number, h: number) =>
		point3(right.x * l + away.x * d, (across ? 0 : inside.y) + right.y * l + away.y * d, floor + h);
	/**
	 * Lays a face's graphics on a board `w` by `h`, whose lower-left corner as it is
	 * looked at is `corner`. `dx` and `dy` are from there to the middle of the face,
	 * of which the board may be only part.
	 */
	const print = (
		face: EnclosureFace,
		corner: Point3,
		u: Point3,
		v: Point3,
		[w, h]: readonly [number, number],
		[dx, dy]: readonly [number, number] = [w / 2, h / 2],
		thickness = 0
	) => {
		const outline = [
			{ x: 0, y: 0 },
			{ x: w, y: 0 },
			{ x: w, y: h },
			{ x: 0, y: h }
		];
		const facing = crossed(u, v);
		const board = {
			form: 'sheet',
			outline,
			holes: [],
			frame: { origin: corner, u, v },
			thickness
		} as const;
		for (const { graphic, map, layer } of graphicsOn(face)) {
			const onto = joinMaps(map, { a: 1, b: 0, c: 0, d: 1, e: -dx, f: -dy });
			const { repeat } = graphic;
			const art = graphicArt(graphic);
			parts.push(part(decalOn(board, facing, { art, map: onto, repeat, layer }), facing));
		}
	};
	const [long, deep, high] = [box.length + t * 2, box.width + t * 2, inside.z + t];
	const [left, back] = [minus(right), minus(away)];
	print('front', at(-t, -t, -t), right, up, [long, high]);
	print('back', at(box.length + t, box.width + t, -t), left, up, [long, high]);
	print('left', at(-t, box.width + t, -t), back, up, [deep, high]);
	print('right', at(box.length + t, -t, -t), away, up, [deep, high]);

	/** The top edge of each wall, along the middle of its board. */
	const edges = (z: number): Readonly<Record<Side, readonly [Point3, Point3]>> => ({
		bottom: [point3(0, -t / 2, z), point3(inside.x, -t / 2, z)],
		top: [point3(0, inside.y + t / 2, z), point3(inside.x, inside.y + t / 2, z)],
		left: [point3(-t / 2, 0, z), point3(-t / 2, inside.y, z)],
		right: [point3(inside.x + t / 2, 0, z), point3(inside.x + t / 2, inside.y, z)]
	});
	/** Adds a panel `length` deep from the edge `a`–`b`, swung to `degrees`, and returns its far edge. */
	const panel = (
		[a, b]: readonly [Point3, Point3],
		side: Side,
		degrees: number,
		length: number
	): readonly [Point3, Point3] => {
		const direction = swing(side, degrees);
		const far = [along(a, direction, length), along(b, direction, length)] as const;
		const shape = sheetShape([a, b, far[1], far[0]], [], t);
		if (shape) parts.push(part(shape, swing(side, degrees + 90)));
		return far;
	};

	if (box.style === 'mailer') {
		// Hinged on the side away from where the camera starts, so an open lid hides nothing.
		const hinge: Side = box.lengthAxis === 'x' ? 'top' : 'right';
		const degrees = open ? LID_OPEN : 0;
		const front = panel(edges(top + t / 2)[hinge], hinge, degrees, box.width + t / 2);
		// The tuck flap hangs inside the front wall, and follows the lid up half relaxed.
		panel(front, hinge, open ? degrees - 45 : -90, Math.min(box.height, box.width / 2));
		const toFront = swing(hinge, degrees);
		const reach = box.width + t / 2;
		const hinged = at(0, box.width + t / 2, inside.z + t / 2);
		const lid = [box.length, reach] as const;
		const middle = [box.length / 2, box.width / 2] as const;
		print('lid', along(hinged, toFront, reach), right, minus(toFront), lid, middle, t);
		print('lid-inside', hinged, right, toFront, lid, [middle[0], reach - middle[1]], t);
		return parts;
	}

	const major: readonly Side[] = box.lengthAxis === 'x' ? ['bottom', 'top'] : ['left', 'right'];
	const minor: readonly Side[] = box.lengthAxis === 'x' ? ['left', 'right'] : ['bottom', 'top'];
	const degrees = open ? FLAP_OPEN : 0;
	// The minor flaps fold first, so the major pair closes over them.
	for (const side of minor) panel(edges(top + t / 2)[side], side, degrees, box.width / 2);
	for (const side of major) {
		const lift = open ? t / 2 : t * 1.5;
		panel(edges(top + lift)[side], side, degrees, box.width / 2);
		// The outer pair meet in the middle of the lid, each with its own half of what is on it.
		const direction = swing(side, degrees);
		const half = [box.length, box.width / 2] as const;
		if (side === major[0]) {
			const edge = at(0, -t / 2, inside.z + lift);
			print('lid', edge, right, direction, half, [box.length / 2, (box.width + t) / 2], t);
		} else {
			const edge = along(at(0, box.width + t / 2, inside.z + lift), direction, box.width / 2);
			print('lid', edge, right, minus(direction), half, [box.length / 2, -t / 2], t);
		}
	}
	return parts;
}

function enclosureGroup(
	box: Enclosure,
	fit: EnclosureFit,
	open: boolean,
	graphicsOn: (face: EnclosureFace) => readonly LaidGraphic[]
): AssemblyGroup {
	return {
		id: 'enclosure',
		draggableId: null,
		origin: { x: fit.corner.x, y: fit.corner.y },
		selected: false,
		enclosure: true,
		parts: enclosureParts(box, fit.corner.z, open, graphicsOn)
	};
}

/**
 * What the active sheet is about, folded as far as asked, and an insert inside
 * its box when it has one and is made up. `insertId` names the insert, or is
 * `null` for a sheet whose parts stand alone.
 */
export function buildBoxedAssembly(
	design: DesignState,
	selectedSupportId: string | null,
	{ enclosureOpen, folded }: AssemblyView,
	insertId: string | null = insertForSheet(design, design.activeSheetId)?.sheetId ?? null
): Assembly {
	const insert = buildAssembly(design, selectedSupportId, folded, insertId);
	const data = packagingData(design);
	const box = insertOn(data, insertId)?.enclosure;
	const bounds = assemblyBounds(insert.groups);
	if (!bounds) return insert;
	// Half unfolded, the insert spreads past its panel, and would pass through its box.
	if (folded < 1) return { ...insert, extent: extentOf(bounds) };
	// A box with no inside is reported by validation, and has nothing to draw.
	const inner = assemblyBounds(insertGroups(insert));
	if (!box || !inner || !(Math.min(box.length, box.width, box.height) > 0)) {
		return {
			...insert,
			extent:
				insertId && !data.parts.some((item) => item.sheetId === design.activeSheetId)
					? insert.extent
					: extentOf(bounds)
		};
	}
	const boxed = enclosureGroup(box, fitInsert(inner, box), enclosureOpen, (face) =>
		insertId ? graphicsOnFace(data.graphics, insertId, face) : []
	);
	// Parts beside the insert move over for the box around it.
	const shift = Math.max(0, (assemblyBounds([boxed])?.max.x ?? 0) - inner.max.x);
	const groups = [
		...insert.groups.map((group) =>
			group.id.startsWith('part:')
				? { ...group, origin: { x: group.origin.x + shift, y: group.origin.y } }
				: group
		),
		boxed
	];
	return {
		...insert,
		groups,
		extent: extentOf(assemblyBounds(groups) ?? bounds),
		enclosureBoard: boxLook(box.color)
	};
}

const extentOf = ({ min, max }: Bounds3): Assembly['extent'] => ({
	x: min.x,
	y: min.y,
	z: min.z,
	w: max.x - min.x,
	d: max.y - min.y,
	h: max.z - min.z
});

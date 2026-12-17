import { MM_PER_IN } from '$lib/core/constants.js';
import type { BoardLook } from '$lib/core/assembly/model.js';
import type { DesignState, GrainDirection } from '$lib/core/design/types.js';
import type { Board, BoardTypeId } from './types.js';
import { withPackaging } from './view.js';

/**
 * The boards an insert is made from, and what they look like.
 *
 * A type gives a nominal thickness to start from. Real board varies, so the
 * stock's own thickness stays the operator's to measure, and it alone decides
 * how deep anything is cut.
 */

const inch = (value: number) => value * MM_PER_IN;
/** Paperboard is sold by the point, a thousandth of an inch. */
const points = (value: number) => inch(value / 1000);
const perFoot = (flutes: number) => inch(12) / flutes;

export type BoardType = {
	readonly id: BoardTypeId;
	readonly label: string;
	readonly family: 'corrugated' | 'paperboard';
	/** Nominal thickness in millimetres. */
	readonly thickness: number;
	/** What its two faces are until the operator says otherwise. */
	readonly face: string;
	/** The colour of a cut edge, or `null` for stock dyed right through. */
	readonly core: string | null;
	/** How the edge is corrugated, or `null` for solid board. */
	readonly flutes: { readonly pitch: number; readonly layers: number } | null;
};

const KRAFT = '#b99b70';
const WHITE = '#f2f1ec';
const CHIPBOARD = '#9c9080';

const corrugated = (
	id: BoardTypeId,
	label: string,
	thickness: number,
	pitch: number,
	layers = 1
): BoardType => ({
	id,
	label,
	family: 'corrugated',
	thickness,
	face: KRAFT,
	core: KRAFT,
	flutes: { pitch, layers }
});

const paperboard = (
	id: BoardTypeId,
	label: string,
	thickness: number,
	face: string,
	core: string | null
): BoardType => ({ id, label, family: 'paperboard', thickness, face, core, flutes: null });

/**
 * Flute thicknesses and counts are the standard US figures. Double wall has no
 * standard inch caliper and is sold as 6 to 7 mm; its edge is drawn with the
 * wider of its two flutes. Cover weights are typical calipers, which differ
 * from mill to mill.
 */
export const BOARD_TYPES: readonly BoardType[] = [
	corrugated('f-flute', 'F flute', inch(1 / 32), perFoot(125)),
	corrugated('e-flute', 'E flute', inch(1 / 16), perFoot(90)),
	corrugated('b-flute', 'B flute', inch(1 / 8), perFoot(47)),
	corrugated('c-flute', 'C flute', inch(5 / 32), perFoot(39)),
	corrugated('a-flute', 'A flute', inch(3 / 16), perFoot(33)),
	corrugated('bc-flute', 'BC double wall', 6.5, perFoot(39), 2),
	paperboard('cardstock-65', 'Cardstock, 65 lb cover', points(8), WHITE, null),
	paperboard('cardstock-80', 'Cardstock, 80 lb cover', points(10), WHITE, null),
	paperboard('cardstock-110', 'Cardstock, 110 lb cover', points(15), WHITE, null),
	paperboard('chipboard-30', 'Chipboard, 30 pt', points(30), CHIPBOARD, CHIPBOARD),
	paperboard('chipboard-50', 'Chipboard, 50 pt', points(50), CHIPBOARD, CHIPBOARD)
];

export const BOARD_TYPE_IDS: readonly BoardTypeId[] = BOARD_TYPES.map((type) => type.id);

export function boardType(id: BoardTypeId): BoardType {
	const type = BOARD_TYPES.find((candidate) => candidate.id === id);
	if (!type) throw new Error(`Unknown board: ${id}`);
	return type;
}

/** The board a new design starts with. */
export const DEFAULT_BOARD: Board = { type: 'b-flute', outside: KRAFT, inside: KRAFT };

/** Face colours offered by name; any other can be picked. */
export const BOARD_COLORS: readonly { readonly name: string; readonly value: string }[] = [
	{ name: 'Kraft', value: KRAFT },
	{ name: 'White', value: WHITE },
	{ name: 'Black', value: '#2c2a29' },
	{ name: 'Chipboard gray', value: CHIPBOARD },
	{ name: 'Red', value: '#b3372f' },
	{ name: 'Orange', value: '#d8772f' },
	{ name: 'Yellow', value: '#e2b53f' },
	{ name: 'Green', value: '#417a4f' },
	{ name: 'Blue', value: '#2f5f9e' },
	{ name: 'Purple', value: '#6c4f8f' },
	{ name: 'Pink', value: '#dc93aa' }
];

/** A colour as the document keeps it, `#rrggbb` in lower case, or `null` for anything else. */
export function boardColor(value: unknown): string | null {
	return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

/**
 * The design cut from another type of board: its nominal thickness, and its
 * own face colours where a face still had the old type's. One change, because
 * a board's name and thickness at odds would cut to the wrong depth.
 */
export function withBoardType(design: DesignState, id: BoardTypeId): DesignState {
	const next = boardType(id);
	return withPackaging(
		{ ...design, stock: { ...design.stock, material: next.thickness } },
		(data) => {
			const last = boardType(data.board.type);
			const face = (color: string) => (color === last.face ? next.face : color);
			return {
				...data,
				board: { type: id, outside: face(data.board.outside), inside: face(data.board.inside) }
			};
		}
	);
}

/** How the 3D preview draws a board whose flutes run along `grain` on the sheet. */
export function boardLook(board: Board, grain: GrainDirection): BoardLook {
	const type = boardType(board.type);
	return {
		outside: board.outside,
		inside: board.inside,
		edge: type.core ?? board.outside,
		// Without a direction there is no telling which edges show their flutes.
		flutes: type.flutes && grain !== 'unknown' ? { ...type.flutes, axis: grain } : null
	};
}

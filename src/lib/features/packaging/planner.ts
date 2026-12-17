import type { DesignState } from '$lib/core/design/types.js';
import { clamp, round } from '$lib/core/units.js';
import { BOX_CATALOG, type CatalogBox } from './box-catalog.js';
import { createPocket, DEFAULT_CLEARANCE, supportDefaults } from './defaults.js';
import { enclosureFromCatalog, sizePanelToEnclosure } from './enclosure.js';
import { perimeterExtents } from './perimeter.js';
import { placeSupport } from './placement.js';
import { productOpening, type ProductForm } from './products.js';
import { riserFlatBounds } from './supports.js';
import type { Enclosure, Pocket, Product, Support } from './types.js';
import { packagingSheetView, packagingView, withInsert, withPackaging } from './view.js';

/**
 * An insert worked out from what it has to hold.
 *
 * One panel holds everything, so one height has to suit it all. A product tall
 * enough stands on the floor of the box and comes up through its opening; one
 * that would be lost below the panel is lifted to it by a riser, or hung from it
 * in a tray. Those choices set how high the panel stands; the openings and the
 * cushion between them set how big it is; that sets the box; and the panel is
 * then let out to fill it. Every number chosen is an ordinary setting
 * afterwards, to be changed like any other.
 */

/** How a product is held: standing on the floor, on a riser, or in a tray. */
export type HoldKind = 'floor' | 'riser' | 'tray';

export type PackItem = {
	readonly product: ProductForm & Pick<Product, 'name'>;
	readonly count: number;
	/** How it is to be held, or `auto` to have that worked out. */
	readonly hold: HoldKind | 'auto';
};

export type PackRequest = {
	readonly items: readonly PackItem[];
	/** Room around each product in its opening. */
	readonly ease: number;
	/** Board left between openings, and between them and the panel's edge. */
	readonly cushion: number;
	/** What it ships in: a size, or `null` for the insert alone. */
	readonly box: Enclosure | null;
};

export const DEFAULT_CUSHION = 19.05;
/** The most of one product, and of different ones, that are planned at once. */
const MAX_COUNT = 60;
export const MAX_ITEMS = 12;

/** How far up a product its panel holds it, as near as may be, and the least that still does. */
const HOLD = 0.6;
const MIN_HOLD = 0.35;
const MIN_WALL = 12.7;
const MAX_WALL = 76.2;
/** A riser's or tray's walls shorter than these are more trouble to fold than they hold. */
const MIN_RISER = 12.7;
const MIN_TRAY = 10;
/** Opening flaps shorter than this are more trouble to fold than they hold. */
const MIN_FLAP = 8;
/** Board or air left in the middle of an opening between its flaps. */
const FLAP_GAP = 5;

/** A hanging tray's lip under the panel, which nothing else may have: overlap, then glue flange. */
const TRAY_OVERLAP = 6.35;
const TRAY_FLANGE = 12.7;
const TRAY_LIP = TRAY_OVERLAP + TRAY_FLANGE + 1;

/** How much of a product has to come up past the panel for a hand to find it. */
const showing = (height: number) => Math.max(3, height * 0.1);

export const requestProblem = ({ items, ease, cushion }: PackRequest): string | null => {
	if (!items.length) return 'Add something to pack';
	if (items.length > MAX_ITEMS) return `Pack at most ${MAX_ITEMS} different products at once`;
	for (const { product, count } of items) {
		const which = items.length > 1 ? ` for ${product.name}` : '';
		if (!(product.length > 0 && product.width > 0 && product.height > 0)) {
			return `Enter a length, width, and height${which}`;
		}
		if (!(Number.isInteger(count) && count >= 1 && count <= MAX_COUNT)) {
			const noun = items.length > 1 ? product.name : 'products';
			return `Enter a whole number of ${noun}, from 1 to ${MAX_COUNT}`;
		}
	}
	return ease >= 0 && cushion > 0
		? null
		: 'Ease cannot be negative, and the cushion must be more than zero';
};

// ---- heights ---------------------------------------------------------------

/** How one product is held. */
export type Hold = {
	readonly kind: HoldKind;
	/** A riser's height or a tray's depth; zero for the floor. */
	readonly size: number;
	/** How high the product's foot and its top are above the floor. */
	readonly foot: number;
	readonly top: number;
};

const floorHold = (height: number): Hold => ({ kind: 'floor', size: 0, foot: 0, top: height });

/** A riser that brings a product up to a panel `wall` high, as near as one can be folded. */
function riserHold(height: number, wall: number, thickness: number): Hold {
	const size = Math.max(MIN_RISER, wall + thickness / 2 - height * HOLD);
	const foot = size + thickness / 2;
	return { kind: 'riser', size: round(size, 1), foot, top: foot + height };
}

/** A tray as deep as holds a product, and as the space under the panel allows. */
function trayHold(height: number, wall: number, thickness: number): Hold {
	const size = Math.max(1, Math.min(Math.max(MIN_TRAY, height * HOLD), wall - thickness));
	const foot = wall - size + thickness / 2;
	return { kind: 'tray', size: round(size, 1), foot, top: foot + height };
}

/** How well a hold does, zero being ideal, or `null` when it does not hold the product. */
function holdFault(hold: Hold, height: number, wall: number, thickness: number): number | null {
	const face = wall + thickness;
	const held = face - hold.foot;
	if (hold.top - face < showing(height) - 1e-6 || held < height * MIN_HOLD) return null;
	if (hold.kind === 'riser' && hold.size > wall + 1e-6) return null;
	if (hold.kind === 'tray' && hold.size < MIN_TRAY - 1e-6) return null;
	// On the floor, what is measured is the wall, so one product alone gets exactly its share.
	const share = (hold.kind === 'floor' ? wall : held) / height;
	return Math.abs(share - HOLD) * 1.5;
}

/** Roughly the board a riser under `w` by `d`, or a tray in it, is cut from. */
const supportBoard = (w: number, d: number, size: number, flange: number) =>
	w * d + 2 * (size + flange) * (w + d);

/**
 * How a product is best held under a panel `wall` high, and what that costs:
 * nothing for the floor, one for a part to cut and fold, and more for a hold that
 * was asked for and does not work.
 */
function chooseHold(
	{ product, count, hold }: PackItem,
	wall: number,
	thickness: number
): { readonly hold: Hold; readonly cost: number } {
	const { height, length, width } = product;
	const options = {
		floor: floorHold(height),
		riser: riserHold(height, wall, thickness),
		tray: trayHold(height, wall, thickness)
	};
	const fault = (kind: HoldKind) => holdFault(options[kind], height, wall, thickness);
	if (hold !== 'auto') {
		const bad = fault(hold);
		return { hold: options[hold], cost: bad ?? 5 };
	}
	const floor = fault('floor');
	const riser = fault('riser');
	// A tray has square corners, which would let anything rounder slide about.
	const tray = product.shape === 'box' ? fault('tray') : null;
	const part = (kind: 'riser' | 'tray', bad: number) => ({ hold: options[kind], cost: 1 + bad });
	const raised =
		riser !== null && tray !== null
			? // One riser goes under any number side by side; each tray takes one, and its lip takes room.
				supportBoard(length * count, width, options.riser.size, MIN_RISER) <=
				count * supportBoard(length + TRAY_LIP, width + TRAY_LIP, options.tray.size, TRAY_FLANGE)
				? part('riser', riser)
				: part('tray', tray)
			: riser !== null
				? part('riser', riser)
				: tray !== null
					? part('tray', tray)
					: null;
	if (floor !== null && (!raised || floor <= raised.cost))
		return { hold: options.floor, cost: floor };
	return raised ?? { hold: options.floor, cost: 5 };
}

/**
 * How high the panel stands and how each product is held: the height at which
 * the fewest parts are needed and the products are held nearest to well. It may
 * stand a little lower than the tallest would like, to save a riser.
 */
function chooseHolds(
	items: readonly PackItem[],
	thickness: number,
	ceiling: number
): { readonly wall: number; readonly holds: readonly Hold[] } {
	const highest = Math.max(MIN_WALL, Math.min(MAX_WALL, ceiling));
	const heights = items.map(({ product }) => product.height);
	const candidates = [
		...heights.flatMap((height) => [
			height * HOLD,
			height - showing(height) - thickness,
			MIN_RISER + height * HOLD - thickness / 2,
			Math.max(MIN_TRAY, height * HOLD) + thickness
		]),
		...Array.from({ length: 20 }, (_, step) => MIN_WALL + (step * (highest - MIN_WALL)) / 19)
	].map((wall) => Math.round(clamp(wall, MIN_WALL, highest) * 10) / 10);
	const tallest = Math.max(...heights) * HOLD;
	let best: { wall: number; holds: Hold[]; cost: number } | null = null;
	for (const wall of candidates) {
		const chosen = items.map((item) => chooseHold(item, wall, thickness));
		const cost = chosen.reduce((sum, item) => sum + item.cost, 0) + Math.abs(wall - tallest) * 1e-4;
		if (!best || cost < best.cost - 1e-9) {
			best = { wall, holds: chosen.map((item) => item.hold), cost };
		}
	}
	return best!;
}

// ---- plan ------------------------------------------------------------------

/** One product's openings in rows and columns, and where that block lies on the panel. */
export type PackBlock = {
	readonly columns: number;
	readonly rows: number;
	/** Whether the product lies with its length up the panel. */
	readonly turned: boolean;
	/** One opening, and the board between two of them. */
	readonly w: number;
	readonly h: number;
	readonly gap: number;
	/** The middle of the block, from the panel's lower-left corner. */
	readonly x: number;
	readonly y: number;
};

export type PackLayout = {
	/** One to a product, in the order they were asked for. */
	readonly blocks: readonly PackBlock[];
	readonly holds: readonly Hold[];
	/** The smallest panel that takes them. */
	readonly panelW: number;
	readonly panelH: number;
	/** How high the panel stands, and how much height the packed insert needs. */
	readonly wall: number;
	readonly height: number;
};

type Shape = Omit<PackBlock, 'x' | 'y'> & {
	/** The block with its share of the board round it. */
	readonly spanW: number;
	readonly spanH: number;
};

type Arrangement = Pick<PackLayout, 'blocks' | 'panelW' | 'panelH'>;

/** Every way of setting one product's openings out in a block. */
function blockShapes(item: PackItem, hold: Hold, ease: number, cushion: number): Shape[] {
	const { product, count } = item;
	const tray = hold.kind === 'tray';
	const gap = tray ? Math.max(cushion, TRAY_LIP * 2) : cushion;
	return [false, true].flatMap((turned) => {
		const { w, h } = productOpening(
			{ ...product, shape: tray ? 'box' : product.shape, ease },
			turned
		);
		return Array.from({ length: count }, (_, index): Shape => {
			const columns = index + 1;
			const rows = Math.ceil(count / columns);
			return {
				columns,
				rows,
				turned,
				w,
				h,
				gap,
				spanW: columns * w + columns * gap,
				spanH: rows * h + rows * gap
			};
		}).filter(
			(shape, index, all) => !all.slice(0, index).some((earlier) => earlier.rows === shape.rows)
		);
	});
}

/** Sets blocks down one after another, each in the shape and place that reaches least far up. */
function stack(
	order: readonly (readonly Shape[])[],
	width: number,
	border: number
): Arrangement | null {
	/** How high the blocks already down reach, from left to right. */
	let skyline = [{ from: 0, to: width, top: 0 }];
	const placed: PackBlock[] = [];
	for (const shapes of order) {
		let best: { shape: Shape; x: number; y: number } | null = null;
		for (const shape of shapes) {
			for (const { from: x } of skyline) {
				if (x + shape.spanW > width + 1e-6) continue;
				const under = skyline.filter(
					(part) => part.to > x + 1e-6 && part.from < x + shape.spanW - 1e-6
				);
				const y = Math.max(...under.map((part) => part.top));
				const [reach, least] = [y + shape.spanH, best ? best.y + best.shape.spanH : Infinity];
				if (reach < least - 1e-6 || (best && reach < least + 1e-6 && x < best.x - 1e-6)) {
					best = { shape, x, y };
				}
			}
		}
		if (!best) return null;
		const { shape, x, y } = best;
		const right = x + shape.spanW;
		skyline = [
			...skyline.flatMap((part) => [
				{ ...part, to: Math.min(part.to, x) },
				{ ...part, from: Math.max(part.from, right) }
			]),
			{ from: x, to: right, top: y + shape.spanH }
		]
			.filter((part) => part.to - part.from > 1e-6)
			.sort((a, b) => a.from - b.from);
		const { spanW, spanH, ...block } = shape;
		placed.push({ ...block, x: x + spanW / 2 + border, y: y + spanH / 2 + border });
	}
	const size = (axis: 'x' | 'y', count: 'columns' | 'rows', side: 'w' | 'h') =>
		Math.max(
			...placed.map(
				(block) => block[axis] + (block[count] * (block[side] + block.gap)) / 2 + border
			)
		);
	return { blocks: placed, panelW: size('x', 'columns', 'w'), panelH: size('y', 'rows', 'h') };
}

function permutations<T>(items: readonly T[]): T[][] {
	if (items.length < 2) return [[...items]];
	return items.flatMap((item, index) =>
		permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [
			item,
			...rest
		])
	);
}

const area = ({ panelW, panelH }: Pick<PackLayout, 'panelW' | 'panelH'>) =>
	panelW * panelH + Math.abs(panelW - panelH) * 0.01;

/**
 * Ways to set the blocks out, the smallest panel first. Several are kept,
 * because the smallest may be too long for a box that takes another. Few
 * products are tried in every order and many in a few sensible ones; either way
 * the same request always gets the same answer.
 */
function arrangements(shapes: readonly (readonly Shape[])[], cushion: number): Arrangement[] {
	const border = cushion / 2;
	const reach = (of: readonly Shape[], side: 'spanW' | 'spanH') =>
		Math.max(...of.map((shape) => shape[side]));
	const size = (of: readonly Shape[]) => Math.min(...of.map((shape) => shape.spanW * shape.spanH));
	const indexes = shapes.map((_, index) => index);
	const by = (score: (of: readonly Shape[]) => number) =>
		[...indexes].sort((a, b) => score(shapes[b]!) - score(shapes[a]!) || a - b);
	const orders =
		shapes.length <= 4
			? permutations(indexes)
			: [by(size), by((of) => reach(of, 'spanH')), by((of) => Math.min(...of.map((s) => s.spanW)))];
	const narrowest = Math.max(...shapes.map((of) => Math.min(...of.map((shape) => shape.spanW))));
	const total = shapes.reduce((sum, of) => sum + size(of), 0);
	const widest = Math.max(narrowest, Math.sqrt(total) * 2.5);
	const widths =
		shapes.length === 1
			? shapes[0]!.map((shape) => shape.spanW)
			: [
					...shapes.flatMap((of) => of.map((shape) => shape.spanW)).filter((w) => w >= narrowest),
					...Array.from({ length: 24 }, (_, step) => narrowest + (step * (widest - narrowest)) / 23)
				];
	const found: Arrangement[] = [];
	const seen = new Set<string>();
	for (const order of orders) {
		for (const width of widths) {
			const of = order.map((index) =>
				shapes.length === 1
					? shapes[index]!.filter((shape) => Math.abs(shape.spanW - width) < 1e-6)
					: shapes[index]!
			);
			const made = stack(of, width, border);
			const key = made ? `${made.panelW.toFixed(2)} ${made.panelH.toFixed(2)}` : '';
			if (!made || seen.has(key)) continue;
			seen.add(key);
			const blocks: PackBlock[] = [];
			order.forEach((index, place) => (blocks[index] = made.blocks[place]!));
			found.push({ ...made, blocks });
		}
	}
	return found.sort((a, b) => area(a) - area(b));
}

/** Room a box needs beyond the panel: a folded wall stands half a board outside it on each side. */
const boxRoom = (thickness: number) => thickness + DEFAULT_CLEARANCE * 2;

const goesIn = (
	{ panelW, panelH }: Arrangement,
	box: Pick<Enclosure, 'length' | 'width'>,
	thickness: number
) => {
	const room = boxRoom(thickness);
	return (
		Math.max(panelW, panelH) + room <= Math.max(box.length, box.width) + 1e-6 &&
		Math.min(panelW, panelH) + room <= Math.min(box.length, box.width) + 1e-6
	);
};

/** Everything about the request but which of its arrangements is used. */
function workOut({ items, ease, cushion, box }: PackRequest, thickness: number) {
	const { wall, holds } = chooseHolds(
		items,
		thickness,
		box ? box.height - thickness * 2 : Infinity
	);
	const ways = arrangements(
		items.map((item, index) => blockShapes(item, holds[index]!, ease, cushion)),
		cushion
	);
	const height = Math.max(wall + thickness, ...holds.map((hold) => hold.top));
	return { wall, holds, height, ways };
}

/** The arrangement with the smallest panel, the squarer of two alike, or the smallest that its box takes. */
export function packLayout(request: PackRequest, thickness: number): PackLayout {
	const { ways, ...rest } = workOut(request, thickness);
	const { box } = request;
	const way = (box && ways.find((item) => goesIn(item, box, thickness))) || ways[0]!;
	return { ...way, ...rest };
}

/** The catalog's boxes the packed insert goes in, the one wasting least space first. */
export function boxesForPack(request: PackRequest, thickness: number, limit = 6): CatalogBox[] {
	if (requestProblem(request)) return [];
	const { ways, height } = workOut({ ...request, box: null }, thickness);
	return BOX_CATALOG.filter(
		(box) => box.height >= height && ways.some((way) => goesIn(way, box, thickness))
	)
		.sort((a, b) => a.length * a.width * a.height - b.length * b.width * b.height)
		.slice(0, limit);
}

/** A catalog box turned to suit the packed insert. */
export function packInBox(box: CatalogBox, request: PackRequest, thickness: number): Enclosure {
	const flat = enclosureFromCatalog(box, { x: 1, y: 0 });
	const { panelW, panelH } = packLayout({ ...request, box: flat }, thickness);
	return enclosureFromCatalog(box, { x: panelW, y: panelH });
}

// ---- the design ------------------------------------------------------------

/**
 * The design `base`, its first insert replaced by one that packs the request.
 * Its stock, board, and tools are kept, so those are chosen before this is
 * asked. Risers and trays go on the insert's own sheet where there is room, and
 * on sheets added for them where there is not.
 */
export function planPack(
	base: DesignState,
	request: PackRequest,
	newId: () => string
): DesignState {
	const thickness = base.stock.material;
	const layout = packLayout(request, thickness);
	const { insertId } = packagingView(base);
	if (!insertId) return base;
	const products = request.items.map(({ product }): Product => {
		const { name, shape, outline, length, width, height } = product;
		return { id: newId(), name, shape, outline, length, width, height, ease: request.ease };
	});
	const started = withPackaging(
		withInsert(base, insertId, {
			perimeterType: 'folded',
			perimeterWall: round(layout.wall, 1),
			panelW: round(layout.panelW),
			panelH: round(layout.panelH),
			enclosure: request.box
		}),
		(data) => ({ ...data, pockets: [], pocketGroups: [], supports: [], products })
	);
	const sized = centred(request.box ? sizePanelToEnclosure(started, insertId) : started, insertId);
	const view = packagingView(sized, insertId);

	const pockets: Pocket[] = [];
	const supports: Support[] = [];
	request.items.forEach((item, index) => {
		const product = products[index]!;
		const hold = layout.holds[index]!;
		const spots = openingSpots(layout, index, item.count, view.panelW, view.panelH);
		const named = (at: number) => (item.count === 1 ? product.name : `${product.name} ${at + 1}`);
		const { turned, w, h } = layout.blocks[index]!;
		if (hold.kind === 'tray') {
			spots.forEach((spot, at) =>
				supports.push(trayFor(insertId, newId(), `${named(at)} tray`, product.id, spot, w, h, hold))
			);
			return;
		}
		const under = hold.kind === 'riser' ? hold.foot : 0;
		// Flaps fold down out of the opening itself, so they can be no deeper than
		// leaves them clear of each other, nor than the room there is below the panel.
		const depth = round(Math.min(layout.wall - under, (Math.min(w, h) - FLAP_GAP) / 2), 1);
		const folded = product.shape === 'box' && depth >= MIN_FLAP;
		spots.forEach((spot, at) =>
			pockets.push({
				...createPocket({
					id: newId(),
					name: named(at),
					host: { kind: 'panel', sheetId: insertId },
					...productOpening(product, turned),
					x: round(view.panelX + spot.x - w / 2),
					y: round(view.panelY + spot.y - h / 2)
				}),
				wallDepth: folded ? depth : 0,
				sides: { top: folded, right: folded, bottom: folded, left: folded },
				productId: product.id
			})
		);
		if (hold.kind === 'riser') {
			supports.push(...risersFor(sized, insertId, newId, product.name, spots, w, h, hold));
		}
	});
	return supports.reduce(
		(design, support) => {
			const placement = placeSupport(support, packagingSheetView(design, insertId), newId);
			const { sheetId, flatX, flatY, newSheet } = placement;
			const next = withPackaging(design, (data) => ({
				...data,
				supports: [...data.supports, { ...support, sheetId, flatX, flatY }]
			}));
			return newSheet ? { ...next, sheets: [...next.sheets, newSheet] } : next;
		},
		withPackaging(sized, (data) => ({ ...data, pockets }))
	);
}

type Spot = { readonly x: number; readonly y: number };

/**
 * The middles of one product's openings on a panel that may be bigger than it
 * had to be. Whatever room is over goes between the blocks, or for one product
 * alone, between its openings and round them.
 */
function openingSpots(
	layout: PackLayout,
	index: number,
	count: number,
	panelW: number,
	panelH: number
): Spot[] {
	const { columns, rows, w, h, gap, x, y } = layout.blocks[index]!;
	const alone = layout.blocks.length === 1;
	const gapX = alone ? (panelW - columns * w) / (columns + 1) : gap;
	const gapY = alone ? (panelH - rows * h) / (rows + 1) : gap;
	const [middleX, middleY] = [(x * panelW) / layout.panelW, (y * panelH) / layout.panelH];
	return Array.from({ length: count }, (_, at): Spot => {
		const row = Math.floor(at / columns);
		// A last row that is not full is centred.
		const inRow = Math.min(columns, count - row * columns);
		return {
			x: middleX + ((at % columns) - (inRow - 1) / 2) * (w + gapX),
			y: middleY + ((rows - 1) / 2 - row) * (h + gapY)
		};
	});
}

/** A tray hung in the panel with its middle at `spot`. */
function trayFor(
	insertId: string,
	id: string,
	name: string,
	productId: string,
	spot: Spot,
	w: number,
	d: number,
	hold: Hold
): Support {
	return {
		...supportDefaults(insertId),
		kind: 'tray',
		id,
		name,
		productId,
		w: round(w),
		d: round(d),
		h: hold.size,
		overlap: TRAY_OVERLAP,
		// The walls lean in by as much as the mouth is wider, so the bottom is the opening's size.
		taper: TRAY_OVERLAP,
		flange: TRAY_FLANGE,
		assemblyX: round(spot.x - w / 2),
		assemblyY: round(spot.y - d / 2),
		mount: { anchor: 'panel-underside', offset: 0 }
	};
}

/** One riser under all of a product's openings, or one under each when that would not fit a sheet. */
function risersFor(
	design: DesignState,
	insertId: string,
	newId: () => string,
	name: string,
	spots: readonly Spot[],
	w: number,
	h: number,
	hold: Hold
): Support[] {
	const view = packagingView(design, insertId);
	const under = (of: readonly Spot[], label: string): Support => {
		const left = Math.min(...of.map((spot) => spot.x)) - w / 2;
		const bottom = Math.min(...of.map((spot) => spot.y)) - h / 2;
		const wide = Math.max(...of.map((spot) => spot.x)) + w / 2 - left;
		const deep = Math.max(...of.map((spot) => spot.y)) + h / 2 - bottom;
		const narrow = Math.min(wide, deep);
		// Its flanges and corner tabs fold in under it, where two must not meet.
		const flange = Math.min(MIN_RISER, narrow / 2 - 1);
		return {
			...supportDefaults(insertId),
			kind: 'riser',
			id: newId(),
			name: label,
			w: round(wide),
			d: round(deep),
			h: hold.size,
			bottomFlange: flange >= 5,
			flange: round(Math.max(5, flange), 1),
			seam: round(Math.max(3, Math.min(15, narrow / 2 - 1)), 1),
			assemblyX: round(left),
			assemblyY: round(bottom),
			mount: { anchor: 'box-floor', offset: 0 }
		};
	};
	const whole = under(spots, `${name} riser`);
	const { left, right, bottom, top } = riserFlatBounds(whole, view);
	if (spots.length === 1 || (right - left <= view.sheetWidth && top - bottom <= view.sheetHeight)) {
		return [whole];
	}
	return spots.map((spot, index) => under([spot], `${name} riser ${index + 1}`));
}

/** The design with an insert's blank in the middle of the sheet, or as near as it goes. */
function centred(design: DesignState, insertId: string): DesignState {
	const view = packagingView(design, insertId);
	const extents = perimeterExtents(view);
	const middle = (sheet: number, size: number, before: number, after: number) =>
		round((sheet - size - before - after) / 2 + before);
	return withInsert(design, insertId, {
		panelX: middle(view.sheetWidth, view.panelW, extents.left, extents.right),
		panelY: middle(view.sheetHeight, view.panelH, extents.bottom, extents.top)
	});
}

/** How big a sheet the panel of a planned design needs, flat. */
export function blankSize(design: DesignState): { readonly w: number; readonly h: number } {
	const view = packagingView(design);
	const { left, right, bottom, top } = perimeterExtents(view);
	return { w: view.panelW + left + right, h: view.panelH + bottom + top };
}

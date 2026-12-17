import type { DesignState } from '$lib/core/design/types.js';
import { clamp, round } from '$lib/core/units.js';
import { BOX_CATALOG, type CatalogBox } from './box-catalog.js';
import { createPocket, DEFAULT_CLEARANCE } from './defaults.js';
import { enclosureFromCatalog, sizeDeckToEnclosure } from './enclosure.js';
import { perimeterExtents } from './perimeter.js';
import type { Enclosure, Pocket, Product } from './types.js';
import { packagingView, withPackaging } from './view.js';

/**
 * An insert worked out from what it has to hold.
 *
 * The products stand on the floor of the box, each in an opening of a deck that
 * holds it part way up. So the products set the openings, the openings and the
 * cushion between them set the deck, the deck sets the box, and the deck is
 * then let out to fill that. Every number it chooses is an ordinary setting
 * afterwards, to be changed like any other.
 */
export type PackRequest = {
	readonly product: Pick<Product, 'name' | 'length' | 'width' | 'height'>;
	readonly count: number;
	/** Room around each product in its opening. */
	readonly ease: number;
	/** Board left between openings, and between them and the deck's edge. */
	readonly cushion: number;
	/** What it ships in: a size, or `null` for the insert alone. */
	readonly box: Enclosure | null;
};

export const DEFAULT_EASE = 1;
export const DEFAULT_CUSHION = 19.05;
/** How far up a product its deck holds it, and the least and most that may be. */
const HOLD = 0.6;
const MIN_WALL = 12.7;
const MAX_WALL = 76.2;
/** Opening flaps shorter than this are more trouble to fold than they hold. */
const MIN_FLAP = 8;
/** Board or air left in the middle of an opening between its flaps. */
const FLAP_GAP = 5;

export type PackLayout = {
	readonly columns: number;
	readonly rows: number;
	/** One opening, as it lies on the deck. */
	readonly w: number;
	readonly h: number;
	/** The smallest deck that takes them. */
	readonly deckW: number;
	readonly deckH: number;
	/** How high the deck stands, and how much height the packed insert needs. */
	readonly wall: number;
	readonly height: number;
};

export const requestProblem = ({ product, count, ease, cushion }: PackRequest): string | null =>
	!(product.length > 0 && product.width > 0 && product.height > 0)
		? 'Enter the product’s length, width, and height'
		: !(Number.isInteger(count) && count >= 1 && count <= 60)
			? 'Enter a whole number of products, from 1 to 60'
			: !(ease >= 0 && cushion > 0)
				? 'Ease cannot be negative, and the cushion must be more than zero'
				: null;

/** The arrangement with the smallest deck, the squarer of two alike. */
export function packLayout(
	{ product, count, ease, cushion }: PackRequest,
	thickness: number
): PackLayout {
	const sides = [product.length + ease * 2, product.width + ease * 2] as const;
	let best: { columns: number; rows: number; w: number; h: number } | null = null;
	const deck = (item: { columns: number; rows: number; w: number; h: number }) => ({
		deckW: item.columns * item.w + (item.columns + 1) * cushion,
		deckH: item.rows * item.h + (item.rows + 1) * cushion
	});
	const cost = (item: { columns: number; rows: number; w: number; h: number }) => {
		const { deckW, deckH } = deck(item);
		return deckW * deckH + Math.abs(deckW - deckH) * 0.01;
	};
	for (const [w, h] of [sides, [sides[1], sides[0]] as const]) {
		for (let columns = 1; columns <= count; columns++) {
			const item = { columns, rows: Math.ceil(count / columns), w, h };
			if (!best || cost(item) < cost(best) - 1e-9) best = item;
		}
	}
	const chosen = best!;
	const wall = round(clamp(product.height * HOLD, MIN_WALL, MAX_WALL), 1);
	return {
		...chosen,
		...deck(chosen),
		wall,
		height: Math.max(product.height, wall + thickness)
	};
}

/** The catalog's boxes the packed insert goes in, the one wasting least space first. */
export function boxesForPack(request: PackRequest, thickness: number, limit = 6): CatalogBox[] {
	if (requestProblem(request)) return [];
	const { deckW, deckH, height } = packLayout(request, thickness);
	// A folded wall stands half a board outside the deck on each side.
	const room = thickness + DEFAULT_CLEARANCE * 2;
	const [long, short] = [Math.max(deckW, deckH) + room, Math.min(deckW, deckH) + room];
	return BOX_CATALOG.filter(
		(box) => box.length >= long && box.width >= short && box.height >= height
	)
		.sort((a, b) => a.length * a.width * a.height - b.length * b.width * b.height)
		.slice(0, limit);
}

/** A catalog box turned to suit the packed insert. */
export function packInBox(box: CatalogBox, request: PackRequest, thickness: number): Enclosure {
	const { deckW, deckH } = packLayout(request, thickness);
	return enclosureFromCatalog(box, { x: deckW, y: deckH });
}

/**
 * The design `base`, its deck replaced by one that packs the request. Its stock,
 * board, and tools are kept, so those are chosen before this is asked.
 */
export function planPack(
	base: DesignState,
	request: PackRequest,
	newId: () => string
): DesignState {
	const thickness = base.stock.material;
	const layout = packLayout(request, thickness);
	const { columns, rows, w, h } = layout;
	const wall = request.box
		? Math.max(MIN_WALL, Math.min(layout.wall, request.box.height - thickness * 2))
		: layout.wall;
	const product: Product = { ...request.product, id: newId(), ease: request.ease };
	const started = withPackaging(base, (data) => ({
		...data,
		perimeterType: 'folded',
		perimeterWall: round(wall, 1),
		deckW: round(layout.deckW),
		deckH: round(layout.deckH),
		pockets: [],
		pocketGroups: [],
		supports: [],
		products: [product],
		enclosure: request.box
	}));
	const sized = centred(request.box ? sizeDeckToEnclosure(started) : started);
	const { deckX, deckY, deckW, deckH } = packagingView(sized);

	// Flaps fold down out of the opening itself, so they can be no deeper than
	// leaves them clear of each other, nor than the deck is high.
	const depth = round(Math.min(wall, (Math.min(w, h) - FLAP_GAP) / 2), 1);
	const folded = depth >= MIN_FLAP;
	const side = { top: folded, right: folded, bottom: folded, left: folded };
	// Whatever room is over is shared out between the openings and round them.
	const gapX = (deckW - columns * w) / (columns + 1);
	const gapY = (deckH - rows * h) / (rows + 1);
	const pockets = Array.from({ length: request.count }, (_, index): Pocket => {
		const row = Math.floor(index / columns);
		const inRow = Math.min(columns, request.count - row * columns);
		// A last row that is not full is centred.
		const shift = ((columns - inRow) * (w + gapX)) / 2;
		return {
			...createPocket({
				id: newId(),
				name: request.count === 1 ? product.name : `${product.name} ${index + 1}`,
				x: round(deckX + gapX + shift + (index % columns) * (w + gapX)),
				y: round(deckY + deckH - (row + 1) * (h + gapY)),
				w: round(w),
				h: round(h)
			}),
			wallDepth: folded ? depth : 0,
			sides: side,
			productId: product.id
		};
	});
	return withPackaging(sized, (data) => ({ ...data, pockets }));
}

/** The design with its deck blank in the middle of the sheet, or as near as it goes. */
function centred(design: DesignState): DesignState {
	const view = packagingView(design);
	const extents = perimeterExtents(view);
	const middle = (sheet: number, size: number, before: number, after: number) =>
		round((sheet - size - before - after) / 2 + before);
	return withPackaging(design, (data) => ({
		...data,
		deckX: middle(view.sheetWidth, view.deckW, extents.left, extents.right),
		deckY: middle(view.sheetHeight, view.deckH, extents.bottom, extents.top)
	}));
}

/** How big a sheet the deck of a planned design needs, flat. */
export function blankSize(design: DesignState): { readonly w: number; readonly h: number } {
	const view = packagingView(design);
	const { left, right, bottom, top } = perimeterExtents(view);
	return { w: view.deckW + left + right, h: view.deckH + bottom + top };
}

/** An opening resized about its middle to hold a product, lying the way it already does. */
export function openingFor(
	product: Product,
	pocket: Pick<Pocket, 'x' | 'y' | 'w' | 'h'>
): Pick<Pocket, 'x' | 'y' | 'w' | 'h'> {
	const long = Math.max(product.length, product.width) + product.ease * 2;
	const short = Math.min(product.length, product.width) + product.ease * 2;
	const [w, h] = pocket.w >= pocket.h ? [long, short] : [short, long];
	return {
		x: round(pocket.x + (pocket.w - w) / 2),
		y: round(pocket.y + (pocket.h - h) / 2),
		w: round(w),
		h: round(h)
	};
}

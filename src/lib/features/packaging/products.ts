import { offsetClosedPath } from '$lib/core/cam/compensation.js';
import { selfIntersects } from '$lib/core/geometry/contour.js';
import { shapeOutline } from '$lib/core/geometry/outline.js';
import { point, type Point } from '$lib/core/geometry/primitives.js';
import { boxedOutline, importSvgOutlines, signedArea } from '$lib/core/import/outlines.js';
import { round } from '$lib/core/units.js';
import { cutoutPoints } from './geometry.js';
import { sitsInsideBox, supportTopZ } from './levels.js';
import { supportAssemblyOrigin } from './mounting.js';
import { trayAssemblyProfile } from './regions.js';
import type { Pocket, Product } from './types.js';
import { insertSupports, type PackagingView } from './view.js';

/** What is packed: its plan, the opening that takes it, and where it stands in an insert. */

/** A product's size and plan, without its name or the room round it. */
export type ProductForm = Pick<Product, 'shape' | 'outline' | 'length' | 'width' | 'height'>;

/** How products are told apart in the plan and in 3D, by their place in the list. */
const COLORS = ['#6f93a8', '#c08a6b', '#7d9a78', '#9a86ad', '#c2a35d', '#a77480'] as const;
export const productColor = (index: number): string => COLORS[Math.max(0, index) % COLORS.length]!;

const quarterTurn = (points: readonly Point[], width: number): Point[] =>
	points.map((p) => point(width - p.y, p.x));

/**
 * A product's plan with its lower-left corner at the origin, counter-clockwise:
 * as it was measured, its length along X, or given a quarter turn.
 */
export function productPlan(
	{ shape, outline, length, width }: ProductForm,
	turned = false
): Point[] {
	const plan =
		shape === 'outline' && outline
			? outline.map((p) => point(p.x * length, p.y * width))
			: shapeOutline(shape === 'round' ? 'ellipse' : 'rectangle', {
					x: 0,
					y: 0,
					w: length,
					h: width
				});
	return turned ? quarterTurn(plan, width) : plan;
}

/** The shape and size of an opening that takes a product with its ease all round. */
export function productOpening(
	product: ProductForm & Pick<Product, 'ease'>,
	turned = false
): Pick<Pocket, 'w' | 'h' | 'shape' | 'profile' | 'purpose'> {
	const { ease } = product;
	const [w, h] = turned ? [product.width, product.length] : [product.length, product.width];
	const boxed = { w: round(w + ease * 2), h: round(h + ease * 2), profile: null };
	if (product.shape === 'round') return { ...boxed, shape: 'ellipse', purpose: 'ellipse' };
	if (product.shape === 'box' || !product.outline) {
		return { ...boxed, shape: 'rectangle', purpose: 'product' };
	}
	const plan = productPlan(product, turned);
	const eased = offsetClosedPath(plan, ease);
	// Room let into a notch narrower than itself folds the line over; scaling never does.
	const sound = eased.length >= 3 && !selfIntersects(eased);
	const line = sound
		? eased
		: plan.map((p) => point((p.x * boxed.w) / w - ease, (p.y * boxed.h) / h - ease));
	const { fractions, ...box } = boxedOutline(line);
	return { w: box.w, h: box.h, shape: 'profile', profile: fractions, purpose: 'imported' };
}

/**
 * An opening reshaped about its middle to hold a product, lying the way it
 * already does. One turned by some other angle is set square again.
 */
export function openingFor(
	product: ProductForm & Pick<Product, 'ease'>,
	pocket: Pick<Pocket, 'x' | 'y' | 'w' | 'h'>
): Partial<Pocket> {
	const turned = pocket.w >= pocket.h !== product.length >= product.width;
	const opening = productOpening(product, turned);
	return {
		...opening,
		x: round(pocket.x + (pocket.w - opening.w) / 2),
		y: round(pocket.y + (pocket.h - opening.h) / 2),
		// Only a straight side has a flap to fold.
		...(opening.shape === 'rectangle'
			? {}
			: { sides: { top: false, right: false, bottom: false, left: false } })
	};
}

/** Whether a product goes through an opening. */
export function goesThrough(product: Product, pocket: Pocket): boolean {
	if (product.shape === 'outline' && pocket.shape === 'profile') {
		// The opening may have been turned to any angle, which its area does not mind.
		const room = Math.abs(signedArea(cutoutPoints(pocket)));
		return room >= Math.abs(signedArea(productPlan(product))) - 0.1;
	}
	const long = Math.max(product.length, product.width);
	const short = Math.min(product.length, product.width);
	return (
		long <= Math.max(pocket.w, pocket.h) + 0.01 && short <= Math.min(pocket.w, pocket.h) + 0.01
	);
}

/** A product where it stands: its plan on the panel, and the height of its foot. */
export type StandingProduct = {
	/** The opening or tray that holds it. */
	readonly holderId: string;
	readonly product: Product;
	readonly plan: readonly Point[];
	readonly z: number;
};

const centredPlan = (product: Product, landscape: boolean, middle: Point): Point[] => {
	const turned = landscape !== product.length >= product.width;
	const [w, h] = turned ? [product.width, product.length] : [product.length, product.width];
	return productPlan(product, turned).map((p) =>
		point(p.x + middle.x - w / 2, p.y + middle.y - h / 2)
	);
};

/**
 * Every product of an insert, from its panel's corner. One in an opening stands
 * on the highest riser under its middle, or else on `floor`; one in a tray
 * stands on the tray's bottom.
 */
export function standingProducts(view: PackagingView, floor: number): StandingProduct[] {
	const find = (id: string | null) => view.products.find((product) => product.id === id);
	const supports = insertSupports(view);
	const risers = supports.filter(
		(support) => support.kind !== 'tray' && sitsInsideBox(support, supports)
	);
	const board = view.material / 2;
	const inOpenings = view.pockets.flatMap((pocket): StandingProduct[] => {
		const product = find(pocket.productId);
		if (!product || pocket.host.kind !== 'panel' || pocket.host.sheetId !== view.insertId) {
			return [];
		}
		const middle = point(
			pocket.x + pocket.w / 2 - view.panelX,
			pocket.y + pocket.h / 2 - view.panelY
		);
		const tops = risers
			.filter((riser) => {
				const { x, y } = supportAssemblyOrigin(riser, supports);
				return middle.x >= x && middle.x <= x + riser.w && middle.y >= y && middle.y <= y + riser.d;
			})
			.map((riser) => supportTopZ(riser, view) + board);
		const plan =
			product.shape === 'outline' && pocket.shape === 'profile'
				? offsetClosedPath(cutoutPoints(pocket), -product.ease).map((p) =>
						point(p.x - view.panelX, p.y - view.panelY)
					)
				: centredPlan(product, pocket.w >= pocket.h, middle);
		return [{ holderId: pocket.id, product, plan, z: tops.length ? Math.max(...tops) : floor }];
	});
	const inTrays = supports.flatMap((tray): StandingProduct[] => {
		const product = tray.kind === 'tray' ? find(tray.productId) : undefined;
		if (!product) return [];
		const middle = point(tray.assemblyX + tray.w / 2, tray.assemblyY + tray.d / 2);
		return [
			{
				holderId: tray.id,
				product,
				plan: centredPlan(product, tray.w >= tray.d, middle),
				z: trayAssemblyProfile(tray, view).bottomZ + board
			}
		];
	});
	return [...inOpenings, ...inTrays];
}

/** Smallest product outline, in mm, taken from a drawing. */
const MIN_OUTLINE = 3;

/**
 * A product's plan read from an SVG drawing: its largest outline, at the size it
 * is drawn. Throws with a message for the operator when there is none.
 */
export function readProductOutline(
	text: string,
	fileName: string
): {
	readonly outline: readonly Point[];
	readonly length: number;
	readonly width: number;
	/** Outlines in the drawing that are not the product's edge. */
	readonly ignored: number;
} {
	const { outlines } = importSvgOutlines(text, fileName, MIN_OUTLINE, 'products');
	const [largest] = [...outlines].sort(
		(a, b) => Math.abs(signedArea(b.points)) - Math.abs(signedArea(a.points))
	);
	const { fractions, w, h } = boxedOutline(largest!.points);
	return { outline: fractions, length: w, width: h, ignored: outlines.length - 1 };
}

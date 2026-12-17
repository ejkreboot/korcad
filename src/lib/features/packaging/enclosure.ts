import { assemblyBounds, type Assembly, type Bounds3 } from '$lib/core/assembly/model.js';
import {
	lengthText,
	NO_ANNOTATIONS,
	type Annotations,
	type Dimension
} from '$lib/core/design/dimensions.js';
import { onSheet, type Diagnostic } from '$lib/core/design/diagnostics.js';
import type { DesignState } from '$lib/core/design/types.js';
import type { Selection } from '$lib/core/design/workspace.js';
import { clamp, round } from '$lib/core/units.js';
import { buildAssembly } from './assembly.js';
import { BOX_CATALOG, type CatalogBox } from './box-catalog.js';
import { DEFAULT_CLEARANCE } from './defaults.js';
import { perimeterExtents } from './perimeter.js';
import { standingProducts } from './products.js';
import type { Enclosure } from './types.js';
import { insertOn, packagingView, withInsert, withPackaging } from './view.js';

/**
 * The box the insert ships in: whether it fits, how the plan shows it, and the
 * panel cut to suit it. The box is bought, not cut, so none of this reaches a
 * program.
 */

/** Differences smaller than this are rounding rather than a misfit. */
const FIT_TOLERANCE = 0.01;

/** What selects an insert's box, so a diagnostic can lead to it. */
export const enclosureSelection = (insertId: string): Selection => ({
	kind: 'enclosure',
	id: insertId
});

/** The insert a question is about when none is named: the one the active sheet is. */
const activeInsertId = (design: DesignState): string | null => packagingView(design).insertId;

/** The box's inside as it stands around the insert: X across the plan, Y up it. */
export function enclosureInside(
	box: Pick<Enclosure, 'length' | 'width' | 'height' | 'lengthAxis'>
): { readonly x: number; readonly y: number; readonly z: number } {
	return box.lengthAxis === 'x'
		? { x: box.length, y: box.width, z: box.height }
		: { x: box.width, y: box.length, z: box.height };
}

type Size = { readonly x: number; readonly y: number; readonly z: number };

const sizeOf = (bounds: Bounds3): Size => ({
	x: bounds.max.x - bounds.min.x,
	y: bounds.max.y - bounds.min.y,
	z: bounds.max.z - bounds.min.z
});

export type EnclosureFit = {
	/** The folded insert's bounds, in assembly coordinates (its panel's corner is the origin). */
	readonly insert: Bounds3;
	readonly size: Size;
	/** Room left over: across both sides together in X and Y, and above the insert in Z. */
	readonly spare: Size;
	/** The box's lower inside corner, in assembly coordinates, with the insert centred in it. */
	readonly corner: Size;
	/**
	 * `blocked` when the insert is bigger than the box, `tight` when it goes in
	 * with less than the clearance asked for.
	 */
	readonly state: 'clear' | 'tight' | 'blocked';
};

/** The insert itself: neither the parts stood beside it nor what it holds. */
export const insertGroups = ({ groups }: Assembly) =>
	groups.filter((group) => !/^(part|product):/.test(group.id));

/** A folded insert's bounds: its panel, its walls, and every support. */
export function insertBounds(design: DesignState, insertId = activeInsertId(design)): Bounds3 {
	return (
		assemblyBounds(insertGroups(buildAssembly(design, null, 1, insertId))) ?? {
			min: { x: 0, y: 0, z: 0 },
			max: { x: 0, y: 0, z: 0 }
		}
	);
}

/**
 * Everything that has to go in the box: the insert, and as high as the product
 * that reaches highest, standing wherever the insert holds it.
 */
export function packedBounds(design: DesignState, insertId = activeInsertId(design)): Bounds3 {
	const { min, max } = insertBounds(design, insertId);
	const tops = standingProducts(packagingView(design, insertId), min.z).map(
		({ product, z }) => z + product.height
	);
	return { min, max: { ...max, z: Math.max(max.z, ...tops) } };
}

export function fitInsert(insert: Bounds3, box: Enclosure): EnclosureFit {
	const size = sizeOf(insert);
	const inside = enclosureInside(box);
	const spare = { x: inside.x - size.x, y: inside.y - size.y, z: inside.z - size.z };
	const blocked = Math.min(spare.x, spare.y, spare.z) < -FIT_TOLERANCE;
	const tight = Math.min(spare.x, spare.y) < box.clearance * 2 - FIT_TOLERANCE;
	return {
		insert,
		size,
		spare,
		corner: {
			x: insert.min.x - spare.x / 2,
			y: insert.min.y - spare.y / 2,
			z: insert.min.z
		},
		state: blocked ? 'blocked' : tight ? 'tight' : 'clear'
	};
}

/** How an insert sits in its box, or `null` when it has none. */
export function enclosureFit(
	design: DesignState,
	insertId = activeInsertId(design)
): EnclosureFit | null {
	const { enclosure } = packagingView(design, insertId);
	return enclosure ? fitInsert(insertBounds(design, insertId), enclosure) : null;
}

/** The catalog's box as the document holds it, turned whichever way suits the insert. */
export function enclosureFromCatalog(
	{ model, color, length, width, height }: CatalogBox,
	size: Pick<Size, 'x' | 'y'>,
	clearance = DEFAULT_CLEARANCE
): Enclosure {
	return {
		model,
		style: 'mailer',
		color,
		length,
		width,
		height,
		clearance,
		lengthAxis: size.x >= size.y ? 'x' : 'y'
	};
}

/**
 * The catalog's boxes that take the insert with clearance to spare, the one
 * wasting least space first.
 */
export function boxesThatFit(insert: Bounds3, clearance: number, limit = 5): CatalogBox[] {
	const size = sizeOf(insert);
	return BOX_CATALOG.filter(
		(box) =>
			fitInsert(insert, enclosureFromCatalog(box, size, Math.max(0, clearance))).state === 'clear'
	)
		.sort(
			(a, b) =>
				a.length * a.width * a.height - b.length * b.width * b.height ||
				a.model.localeCompare(b.model, 'en', { numeric: true })
		)
		.slice(0, limit);
}

/**
 * The design with an insert's panel resized to fill its box, less the clearance. Walls
 * and flanges keep their size, so only the panel's own width and depth change.
 * The blank is kept on the sheet where it can be, carrying the openings.
 */
export function sizePanelToEnclosure(
	design: DesignState,
	insertId = activeInsertId(design)
): DesignState {
	const view = packagingView(design, insertId);
	const box = view.enclosure;
	const fit = enclosureFit(design, insertId);
	if (!box || !fit) return design;
	const panelW = round(view.panelW + fit.spare.x - box.clearance * 2);
	const panelH = round(view.panelH + fit.spare.y - box.clearance * 2);
	if (panelW <= 0 || panelH <= 0) return design;
	const extents = perimeterExtents(view);
	// Rounded inward to a micron, so a blank set against an edge is never a hair past it.
	const placed = (at: number, size: number, before: number, after: number, sheet: number) => {
		const first = Math.ceil(before * 1000) / 1000;
		const last = Math.floor((sheet - after - size) * 1000) / 1000;
		return last < first ? round((first + last) / 2) : clamp(at, first, last);
	};
	const panelX = placed(view.panelX, panelW, extents.left, extents.right, view.sheetWidth);
	const panelY = placed(view.panelY, panelH, extents.bottom, extents.top, view.sheetHeight);
	const dx = panelX - view.panelX;
	const dy = panelY - view.panelY;
	return withPackaging(
		withInsert(design, insertId, { panelX, panelY, panelW, panelH }),
		(data) => ({
			...data,
			pockets: data.pockets.map((pocket) =>
				pocket.host.kind === 'panel' && pocket.host.sheetId === insertId
					? { ...pocket, x: pocket.x + dx, y: pocket.y + dy }
					: pocket
			)
		})
	);
}

/** What the operator calls the box: its model number, or that it is their own size. */
export const enclosureName = (box: Enclosure) => box.model ?? 'Custom box';

/**
 * Why an insert cannot go in its box. Less clearance than was asked for is not
 * here: it still goes in, so the box's panel says so and cutting may go on.
 */
export function validateEnclosure(design: DesignState, insertId: string): Diagnostic[] {
	const view = packagingView(design, insertId);
	const box = view.enclosure;
	if (!box) return [];
	const target = onSheet(insertId, enclosureSelection(insertId));
	const name = enclosureName(box);
	if (!(box.length > 0 && box.width > 0 && box.height > 0)) {
		return [{ message: `${name}: inside dimensions must be positive`, target }];
	}
	const errors: string[] = [];
	if (box.clearance < 0) errors.push('clearance must be zero or more');
	// Board without a thickness is reported as such, and measures nothing here.
	if (design.stock.material > 0) {
		const insert = insertBounds(design, insertId);
		const { spare } = fitInsert(insert, box);
		const over = (by: number, words: string, what = 'the insert') => {
			if (by < -FIT_TOLERANCE) {
				errors.push(`${what} is ${lengthText(-by, design.stock.units)} too ${words}`);
			}
		};
		over(spare.x, 'wide for the box');
		over(spare.y, 'deep for the box');
		over(spare.z, 'tall for the box');
		const reach = new Map<string, number>();
		for (const { product, z } of standingProducts(view, insert.min.z)) {
			const top = z - insert.min.z + product.height;
			reach.set(product.name, Math.max(top, reach.get(product.name) ?? 0));
		}
		for (const [product, top] of reach) {
			over(box.height - top, 'tall for the box', product);
		}
	}
	return errors.map((message) => ({ message: `${name}: ${message}`, target }));
}

/** An insert's box, by its inside, on the insert's sheet, in stock coordinates. */
export function enclosurePlanBounds(
	design: DesignState,
	insertId: string
): { left: number; right: number; bottom: number; top: number } | null {
	const view = packagingView(design, insertId);
	const box = view.enclosure;
	const fit = enclosureFit(design, insertId);
	if (!box || !fit) return null;
	const inside = enclosureInside(box);
	const left = view.panelX + fit.corner.x;
	const bottom = view.panelY + fit.corner.y;
	return { left, right: left + inside.x, bottom, top: bottom + inside.y };
}

/** How far a panel dimension stands off the panel, clear of a box around it, and a box's off the box. */
const PANEL_OFFSET = 15;
const BOX_OFFSET = 16;

/**
 * An insert sheet's measurements: the panel along its bottom and left, and the
 * box around it along the top and right, so the two never share an edge. A
 * line with no room outside its edge is drawn inside it.
 */
export function packagingAnnotations(design: DesignState, sheetId: string): Annotations {
	const data = design.workspaces.packaging;
	const insert = data && insertOn(data, sheetId);
	if (!insert) return NO_ANNOTATIONS;
	const { units, sheetWidth, sheetHeight } = design.stock;
	const { panelX, panelY, panelW, panelH, enclosure } = insert;
	const across = (left: number, right: number, y: number, offset: number): Dimension => ({
		from: { x: left, y },
		to: { x: right, y },
		offset,
		text: lengthText(right - left, units)
	});
	const up = (x: number, bottom: number, top: number, offset: number): Dimension => ({
		from: { x, y: bottom },
		to: { x, y: top },
		offset,
		text: lengthText(top - bottom, units)
	});
	const dimensions = [
		across(panelX, panelX + panelW, panelY, panelY > PANEL_OFFSET ? -PANEL_OFFSET : PANEL_OFFSET),
		up(panelX, panelY, panelY + panelH, panelX > PANEL_OFFSET ? PANEL_OFFSET : -PANEL_OFFSET)
	];
	const bounds = enclosurePlanBounds(design, sheetId);
	if (!enclosure || !bounds) return { dimensions, guides: [] };
	const { left, right, bottom, top } = bounds;
	return {
		dimensions: [
			...dimensions,
			across(left, right, top, top + BOX_OFFSET < sheetHeight ? BOX_OFFSET : -BOX_OFFSET),
			up(right, bottom, top, right + BOX_OFFSET < sheetWidth ? -BOX_OFFSET : BOX_OFFSET)
		],
		guides: [
			{
				name: `${enclosureName(enclosure)} inside, ${lengthText(enclosure.height, units)} high`,
				outline: [
					{ x: left, y: bottom },
					{ x: right, y: bottom },
					{ x: right, y: top },
					{ x: left, y: top }
				]
			}
		]
	};
}

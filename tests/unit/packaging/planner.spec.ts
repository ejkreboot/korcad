import { describe, expect, it } from 'vitest';
import { assemblyBounds } from '$lib/core/assembly/model.js';
import { MM_PER_IN } from '$lib/core/constants.js';
import { serializeDesign } from '$lib/core/export/design-file.js';
import { parseDesign } from '$lib/features/document.js';
import {
	addProduct,
	removePocket,
	removeProduct,
	updatePocket,
	updateProduct
} from '$lib/features/packaging/actions.js';
import { buildAssembly } from '$lib/features/packaging/assembly.js';
import { withBoardType } from '$lib/features/packaging/boards.js';
import { BOX_CATALOG } from '$lib/features/packaging/box-catalog.js';
import {
	boxesThatFit,
	enclosureFit,
	insertBounds,
	packedBounds
} from '$lib/features/packaging/enclosure.js';
import {
	blankSize,
	boxesForPack,
	packInBox,
	packLayout,
	planPack,
	requestProblem,
	type PackRequest
} from '$lib/features/packaging/planner.js';
import { packagingData } from '$lib/features/packaging/view.js';
import { validateDocument } from '$lib/features/workspaces.js';
import { messages } from '../../support/diagnostics.js';
import { makeDesign } from '../../support/designs.js';

let ids = 0;
const newId = () => `id-${++ids}`;
const request = (patch: Partial<PackRequest> = {}): PackRequest => ({
	product: { name: 'Mug', length: 110, width: 85, height: 95 },
	count: 1,
	ease: 1,
	cushion: 19,
	box: null,
	...patch
});

describe('laying products out', () => {
	it('takes the smallest deck, squarer if two are alike', () => {
		expect(packLayout(request({ count: 4 }), 3)).toMatchObject({ columns: 2, rows: 2 });
		const long = request({
			product: { name: 'Pen', length: 150, width: 12, height: 12 },
			count: 6
		});
		const layout = packLayout(long, 3);
		// Pens go side by side, not end to end.
		expect(Math.max(layout.columns, layout.rows)).toBe(6);
		expect(layout.deckW * layout.deckH).toBeLessThan(6 * 2 * 150 * 12 * 3);
	});

	it('leaves the cushion between openings and round them', () => {
		const layout = packLayout(request({ count: 4 }), 3);
		expect(layout.deckW).toBeCloseTo(2 * layout.w + 3 * 19, 6);
	});

	it('says what is missing before it plans', () => {
		expect(requestProblem(request())).toBeNull();
		expect(requestProblem(request({ count: 1.5 }))).toContain('whole number');
		expect(requestProblem(request({ cushion: 0 }))).toContain('cushion');
		const flat = request({ product: { name: '', length: 10, width: 10, height: 0 } });
		expect(requestProblem(flat)).toContain('height');
		expect(boxesForPack(flat, 3)).toEqual([]);
	});
});

describe('a planned pack', () => {
	it('can be cut, fits its box, and holds every product, whatever is packed', () => {
		const products = [
			{ name: 'Mug', length: 110, width: 85, height: 95 },
			{ name: 'Soap', length: 80, width: 50, height: 25 },
			{ name: 'Bottle', length: 60, width: 60, height: 150 },
			{ name: 'Phone', length: 160, width: 80, height: 10 }
		];
		for (const board of ['e-flute', 'b-flute', 'c-flute'] as const) {
			const base = withBoardType(makeDesign({ sheetWidth: 1200, sheetHeight: 1200 }), board);
			const { material } = base.stock;
			for (const product of products) {
				for (const count of [1, 2, 3, 6]) {
					const asked = request({ product, count });
					const [smallest] = boxesForPack(asked, material);
					const box = smallest ? packInBox(smallest, asked, material) : null;
					const design = planPack(base, { ...asked, box }, newId);
					const what = `${count} × ${product.name} in ${board}, ${box?.model ?? 'no box'}`;
					expect(messages(validateDocument(design)), what).toEqual([]);
					const { pockets } = packagingData(design);
					expect(pockets, what).toHaveLength(count);
					for (const pocket of pockets) {
						expect(Math.max(pocket.w, pocket.h)).toBeGreaterThan(
							Math.max(product.length, product.width)
						);
					}
					if (box) expect(enclosureFit(design)!.state, what).toBe('clear');
				}
			}
		}
	});

	it('offers boxes smallest first, each big enough', () => {
		const boxes = boxesForPack(request(), 3, 50);
		expect(boxes.length).toBeGreaterThan(3);
		const volume = (box: (typeof boxes)[number]) => box.length * box.width * box.height;
		expect(boxes.map(volume)).toEqual([...boxes.map(volume)].sort((a, b) => a - b));
		expect(boxes.every((box) => box.height >= 95)).toBe(true);
		expect(boxes.length).toBeLessThan(BOX_CATALOG.length);
	});

	it('shares spare room out evenly, and centres a short last row', () => {
		const asked = request({
			count: 3,
			product: { name: 'Cube', length: 60, width: 60, height: 40 }
		});
		const box = {
			...packInBox(
				BOX_CATALOG.find((item) => item.model === 'S-16655')!,
				asked,
				3
			),
			height: 80
		};
		const { deckX, deckW, pockets } = packagingData(
			planPack(makeDesign(), { ...asked, box }, newId)
		);
		const middle = deckX + deckW / 2;
		const last = pockets.at(-1)!;
		if (packLayout(asked, 3).rows === 2) expect(last.x + last.w / 2).toBeCloseTo(middle, 2);
		const left = Math.min(...pockets.map((pocket) => pocket.x)) - deckX;
		const right = deckX + deckW - Math.max(...pockets.map((pocket) => pocket.x + pocket.w));
		expect(left).toBeCloseTo(right, 2);
	});

	it('leaves plain openings where flaps would be too short to fold', () => {
		const thin = request({ product: { name: 'Pen', length: 150, width: 12, height: 12 } });
		const [pocket] = packagingData(planPack(makeDesign(), thin, newId)).pockets;
		expect(Object.values(pocket!.sides)).toEqual([false, false, false, false]);
		const [folded] = packagingData(planPack(makeDesign(), request(), newId)).pockets;
		expect(folded!.sides.top).toBe(true);
		expect(folded!.wallDepth).toBeGreaterThan(20);
	});

	it('says how big a sheet its blank needs', () => {
		const big = planPack(makeDesign(), request({ count: 30 }), newId);
		expect(blankSize(big).w).toBeGreaterThan(24 * MM_PER_IN);
		expect(messages(validateDocument(big))).toContain(
			'The unfolded perimeter does not fit the stock sheet'
		);
	});
});

describe('products in the document', () => {
	const planned = () => planPack(makeDesign(), request({ count: 2 }), newId);

	it('are saved with the openings they stand in', () => {
		const design = planned();
		expect(parseDesign(serializeDesign(design))).toEqual(design);
		const file = JSON.parse(serializeDesign(design));
		file.design.workspaces.packaging.products = [];
		const { pockets } = packagingData(parseDesign(JSON.stringify(file)));
		expect(pockets.every((pocket) => pocket.productId === null)).toBe(true);
	});

	it('resize their openings about the middle, whichever way each lies', () => {
		const design = planned();
		const { products, pockets } = packagingData(design);
		const bigger = updateProduct(design, products[0]!.id, { length: 130 });
		packagingData(bigger).pockets.forEach((pocket, index) => {
			const before = pockets[index]!;
			expect(Math.max(pocket.w, pocket.h)).toBeCloseTo(132, 6);
			expect(pocket.x + pocket.w / 2).toBeCloseTo(before.x + before.w / 2, 2);
			expect(pocket.w > pocket.h).toBe(before.w > before.h);
		});
		const gone = packagingData(removeProduct(design, products[0]!.id));
		expect(gone.pockets).toHaveLength(2);
		expect(gone.pockets.every((pocket) => pocket.productId === null)).toBe(true);
	});

	it('stand in their openings in 3D, and are no part of the insert', () => {
		const design = planned();
		const blocks = buildAssembly(design).groups.filter((group) => group.id.startsWith('product:'));
		expect(blocks).toHaveLength(2);
		const { min, max } = assemblyBounds([blocks[0]!])!;
		expect(max.z - min.z).toBeCloseTo(95, 6);
		expect(min.z).toBeCloseTo(0, 6);
		expect(insertBounds(design).max.z).toBeLessThan(95);
		expect(buildAssembly(design, null, 0.5).groups.some((g) => g.id.startsWith('product:'))).toBe(
			false
		);
	});

	it('are checked against their opening and their box', () => {
		const design = planned();
		const [pocket] = packagingData(design).pockets;
		const narrow = updatePocket(design, pocket!.id, { w: 70 });
		expect(messages(validateDocument(narrow))).toContain(
			'Mug 1: Mug does not go through its opening'
		);
		const asked = request();
		const tall = planPack(
			makeDesign(),
			{ ...asked, box: { ...packInBox(BOX_CATALOG[40]!, asked, 3), height: 80 } },
			newId
		);
		expect(messages(validateDocument(tall)).some((text) => text.includes('Mug is'))).toBe(true);
	});

	it('count towards the box they need, however low the insert', () => {
		const design = planned();
		const height = (box: { max: { z: number }; min: { z: number } }) => box.max.z - box.min.z;
		expect(height(insertBounds(design))).toBeLessThan(95);
		expect(height(packedBounds(design))).toBeCloseTo(95, 6);
		expect(boxesThatFit(packedBounds(design), 3).every((box) => box.height >= 95)).toBe(true);
		// A product in no opening is not packed.
		const loose = addProduct(
			makeDesign(),
			{ id: 'p', name: 'P', length: 9, width: 9, height: 900, ease: 0 },
			'o'
		);
		expect(height(packedBounds(loose))).toBeCloseTo(900, 6);
		expect(height(packedBounds(removePocket(loose, 'o')))).toBeLessThan(50);
	});

	it('can be added to a design already begun, with an opening of their own', () => {
		const product = { id: 'p', name: 'Cable', length: 90, width: 40, height: 20, ease: 2 };
		const design = addProduct(makeDesign(), product, 'opening');
		const { pockets, deckX, deckW } = packagingData(design);
		expect(pockets[0]).toMatchObject({ id: 'opening', productId: 'p', w: 94, h: 44 });
		expect(pockets[0]!.x + 47).toBeCloseTo(deckX + deckW / 2, 2);
		expect(validateDocument(design)).toEqual([]);
	});
});

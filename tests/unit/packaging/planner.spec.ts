import { describe, expect, it } from 'vitest';
import { assemblyBounds } from '$lib/core/assembly/model.js';
import { MM_PER_IN } from '$lib/core/constants.js';
import { serializeDesign } from '$lib/core/export/design-file.js';
import { pointInOutline } from '$lib/core/geometry/contour.js';
import { parseDesign } from '$lib/features/document.js';
import {
	addProduct,
	removePocket,
	removeProduct,
	rotatePocket,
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
import { cutoutPoints } from '$lib/features/packaging/geometry.js';
import {
	blankSize,
	boxesForPack,
	packInBox,
	packLayout,
	planPack,
	requestProblem,
	type HoldKind,
	type PackItem,
	type PackRequest
} from '$lib/features/packaging/planner.js';
import { productPlan, readProductOutline } from '$lib/features/packaging/products.js';
import type { Product } from '$lib/features/packaging/types.js';
import { validateDocument } from '$lib/features/workspaces.js';
import { flatData, makeDesign } from '../../support/designs.js';
import { messages } from '../../support/diagnostics.js';

let ids = 0;
const newId = () => `id-${++ids}`;

const item = (
	name: string,
	[length, width, height]: readonly [number, number, number],
	count = 1,
	patch: Partial<PackItem['product']> & { hold?: PackItem['hold'] } = {}
): PackItem => {
	const { hold = 'auto', ...shape } = patch;
	return {
		product: { name, shape: 'box', outline: null, length, width, height, ...shape },
		count,
		hold
	};
};
const request = (
	items: readonly PackItem[] = [item('Mug', [110, 85, 95])],
	patch: Partial<PackRequest> = {}
): PackRequest => ({ items, ease: 1, cushion: 19, box: null, ...patch });
const mugs = (count: number) => request([item('Mug', [110, 85, 95], count)]);

const ell = [
	{ x: 0, y: 0 },
	{ x: 1, y: 0 },
	{ x: 1, y: 0.4 },
	{ x: 0.35, y: 0.4 },
	{ x: 0.35, y: 1 },
	{ x: 0, y: 1 }
];
const kinds = (asked: PackRequest, thickness = 3): HoldKind[] =>
	packLayout(asked, thickness).holds.map((hold) => hold.kind);

describe('laying products out', () => {
	it('takes the smallest panel, squarer if two are alike', () => {
		expect(packLayout(mugs(4), 3).blocks).toMatchObject([{ columns: 2, rows: 2 }]);
		const layout = packLayout(request([item('Pen', [150, 12, 12], 6)]), 3);
		// Pens go side by side, not end to end.
		expect(Math.max(layout.blocks[0]!.columns, layout.blocks[0]!.rows)).toBe(6);
		expect(layout.panelW * layout.panelH).toBeLessThan(6 * 2 * 150 * 12 * 3);
	});

	it('leaves the cushion between openings and round them', () => {
		const layout = packLayout(mugs(4), 3);
		expect(layout.panelW).toBeCloseTo(2 * layout.blocks[0]!.w + 3 * 19, 6);
	});

	it('nests different products closer than rows of them would', () => {
		const mixed = request([
			item('Board', [300, 100, 60]),
			item('Cube', [90, 90, 60], 3),
			item('Bar', [200, 40, 60])
		]);
		const { panelW, panelH, blocks } = packLayout(mixed, 3);
		const used = 302 * 102 + 3 * 92 * 92 + 202 * 42;
		expect(used / (panelW * panelH)).toBeGreaterThan(0.45);
		// No block reaches into another, nor within a cushion of it.
		const boxes = blocks.map(({ x, y, columns, rows, w, h, gap }) => ({
			x,
			y,
			w: columns * (w + gap),
			h: rows * (h + gap)
		}));
		boxes.forEach((a, index) =>
			boxes
				.slice(index + 1)
				.forEach((b) =>
					expect(
						Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - 1e-6 ||
							Math.abs(a.y - b.y) >= (a.h + b.h) / 2 - 1e-6
					).toBe(true)
				)
		);
	});

	it('gives the same answer every time', () => {
		const many = request(
			Array.from({ length: 7 }, (_, n) => item(`P${n}`, [40 + n * 17, 30 + n * 9, 50], 1 + (n % 3)))
		);
		expect(packLayout(many, 3)).toEqual(packLayout(many, 3));
	});

	it('says what is missing before it plans', () => {
		expect(requestProblem(request())).toBeNull();
		expect(requestProblem(request([]))).toContain('something to pack');
		expect(requestProblem(mugs(1.5))).toContain('whole number');
		expect(requestProblem(request(undefined, { cushion: 0 }))).toContain('cushion');
		const flat = request([item('Mug', [10, 10, 10]), item('Lid', [10, 10, 0])]);
		expect(requestProblem(flat)).toContain('for Lid');
		expect(boxesForPack(flat, 3)).toEqual([]);
	});
});

describe('holding products of different heights', () => {
	const bottle = item('Bottle', [60, 60, 150]);

	it('stands what is tall enough on the floor', () => {
		expect(kinds(mugs(2))).toEqual(['floor']);
		expect(kinds(request([bottle, item('Jar', [70, 70, 120])]))).toEqual(['floor', 'floor']);
	});

	it('lifts what would be lost below the panel, on whichever takes less board', () => {
		// Far below the panel, a shallow tray hung from it is smaller than a tall riser.
		expect(kinds(request([bottle, item('Soap', [90, 60, 30])]))).toEqual(['floor', 'tray']);
		// One riser goes under any number; each would need a tray of its own.
		expect(kinds(request([bottle, item('Vial', [20, 20, 45], 12)]))).toEqual(['floor', 'riser']);
		// A tray's square corners hold nothing round.
		const puck = item('Puck', [70, 70, 25], 1, { shape: 'round' });
		expect(kinds(request([bottle, puck]))).toEqual(['floor', 'riser']);
	});

	it('lowers the panel a little when that saves a riser', () => {
		const pair = request([item('Tall', [60, 60, 95]), item('Short', [60, 60, 62])]);
		const layout = packLayout(pair, 3);
		expect(layout.holds.map((hold) => hold.kind)).toEqual(['floor', 'floor']);
		expect(layout.wall).toBeLessThan(95 * 0.6);
		expect(layout.wall).toBeGreaterThan(95 * 0.35);
	});

	it('holds a product the way it is told to', () => {
		for (const hold of ['floor', 'riser', 'tray'] as const) {
			const asked = request([bottle, item('Soap', [90, 60, 30], 1, { hold })]);
			expect(kinds(asked)[1]).toBe(hold);
		}
	});

	it('leaves every product showing above the panel, and held by it', () => {
		const heights = [8, 15, 25, 40, 70, 120, 200];
		for (const tall of heights) {
			for (const short of heights) {
				const asked = request([item('A', [80, 60, tall]), item('B', [70, 50, short])]);
				const { wall, holds, height } = packLayout(asked, 3);
				holds.forEach((hold, index) => {
					const what = `${[tall, short][index]} of ${tall} and ${short}`;
					expect(hold.top, what).toBeGreaterThanOrEqual(wall + 3 + 2.9);
					expect(wall + 3 - hold.foot, what).toBeGreaterThan([tall, short][index]! * 0.3);
					expect(hold.top, what).toBeLessThanOrEqual(height);
				});
			}
		}
	});
});

describe('a planned pack', () => {
	const roomy = () => makeDesign({ sheetWidth: 1200, sheetHeight: 1200 });

	it('can be cut, fits its box, and holds every product, whatever is packed', () => {
		const products = [
			item('Mug', [110, 85, 95]),
			item('Soap', [80, 50, 25]),
			item('Bottle', [60, 60, 150], 1, { shape: 'round' }),
			item('Phone', [160, 80, 10]),
			item('Tool', [140, 90, 35], 1, { shape: 'outline', outline: ell })
		];
		const packs = [
			...products.flatMap((only) => [1, 2, 3, 6].map((count) => [{ ...only, count }])),
			...products.flatMap((a, index) => products.slice(index + 1).map((b) => [a, b])),
			[products[0]!, { ...products[1]!, count: 4 }, products[3]!],
			products
		];
		for (const board of ['e-flute', 'b-flute', 'c-flute'] as const) {
			const base = withBoardType(roomy(), board);
			const { material } = base.stock;
			for (const items of packs) {
				const asked = request(items);
				const [smallest] = boxesForPack(asked, material);
				const box = smallest ? packInBox(smallest, asked, material) : null;
				const design = planPack(base, { ...asked, box }, newId);
				const names = items.map(({ count, product }) => `${count} × ${product.name}`).join(', ');
				const what = `${names} in ${board}, ${box?.model ?? 'no box'}`;
				expect(messages(validateDocument(design)), what).toEqual([]);
				const { pockets, supports } = flatData(design);
				const total = items.reduce((sum, { count }) => sum + count, 0);
				const trays = supports.filter((support) => support.kind === 'tray');
				expect(pockets.length + trays.length, what).toBe(total);
				const standing = buildAssembly(design).groups.filter((g) => g.id.startsWith('product:'));
				expect(standing, what).toHaveLength(total);
				if (box) expect(enclosureFit(design)!.state, what).toBe('clear');
				expect(parseDesign(serializeDesign(design)), what).toEqual(design);
			}
		}
	});

	it('stands each product on its riser or in its tray in 3D, not through it', () => {
		const asked = request([
			item('Bottle', [60, 60, 150]),
			item('Soap', [90, 60, 30]),
			item('Vial', [20, 20, 45], 6)
		]);
		const design = planPack(roomy(), asked, newId);
		const layout = packLayout(asked, design.stock.material);
		const { groups } = buildAssembly(design);
		const feet = groups
			.filter((group) => group.id.startsWith('product:'))
			.map((group) => assemblyBounds([group])!.min.z);
		const floor = assemblyBounds(groups)!.min.z;
		const riser = flatData(design).supports.find((support) => support.kind === 'riser')!;
		expect(riser.h).toBeCloseTo(layout.holds[2]!.size, 6);
		expect(Math.min(...feet)).toBeCloseTo(floor, 6);
		expect(feet.filter((foot) => Math.abs(foot - layout.holds[2]!.foot) < 0.2)).toHaveLength(6);
		expect(feet.filter((foot) => Math.abs(foot - layout.holds[1]!.foot) < 0.2)).toHaveLength(1);
	});

	it('cuts what does not fit beside the panel from sheets of parts', () => {
		const asked = request([item('Bottle', [60, 60, 150], 4), item('Soap', [90, 60, 30], 4)]);
		const design = planPack(makeDesign(), asked, newId);
		expect(validateDocument(design)).toEqual([]);
		const { supports } = flatData(design);
		expect(design.sheets.length).toBeGreaterThan(1);
		expect(design.sheets.slice(1).map(({ name, type }) => [name, type])[0]).toEqual([
			'Sheet 1',
			'parts'
		]);
		expect(supports.every((support) => support.insertId === 'deck')).toBe(true);
		expect(design.activeSheetId).toBe('deck');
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
		const asked = request([item('Cube', [60, 60, 40], 3)]);
		const model = BOX_CATALOG.find((box) => box.model === 'S-16655')!;
		const box = { ...packInBox(model, asked, 3), height: 80 };
		const { panelX, panelW, pockets } = flatData(planPack(makeDesign(), { ...asked, box }, newId));
		const last = pockets.at(-1)!;
		if (packLayout({ ...asked, box }, 3).blocks[0]!.rows === 2) {
			expect(last.x + last.w / 2).toBeCloseTo(panelX + panelW / 2, 2);
		}
		const left = Math.min(...pockets.map((pocket) => pocket.x)) - panelX;
		const right = panelX + panelW - Math.max(...pockets.map((pocket) => pocket.x + pocket.w));
		expect(left).toBeCloseTo(right, 2);
	});

	it('leaves plain openings where flaps would be too short to fold', () => {
		const thin = request([item('Pen', [150, 12, 12])]);
		const [pocket] = flatData(planPack(makeDesign(), thin, newId)).pockets;
		expect(Object.values(pocket!.sides)).toEqual([false, false, false, false]);
		const [folded] = flatData(planPack(makeDesign(), request(), newId)).pockets;
		expect(folded!.sides.top).toBe(true);
		expect(folded!.wallDepth).toBeGreaterThan(20);
	});

	it('says how big a sheet its blank needs', () => {
		const big = planPack(makeDesign(), mugs(30), newId);
		expect(blankSize(big).w).toBeGreaterThan(24 * MM_PER_IN);
		expect(messages(validateDocument(big))).toContain(
			'The unfolded perimeter does not fit the stock sheet'
		);
	});
});

describe('products of their own shape', () => {
	const tool = item('Tool', [140, 90, 60], 1, { shape: 'outline', outline: ell });

	it('get an opening of that shape, with the ease all round it', () => {
		const design = planPack(makeDesign(), request([tool], { ease: 2 }), newId);
		const { pockets, products } = flatData(design);
		const opening = cutoutPoints(pockets[0]!);
		expect(pockets[0]!.shape).toBe('profile');
		const lying = pockets[0]!.w >= pockets[0]!.h;
		const plan = productPlan(products[0]!, !lying).map((p) => ({
			x: p.x + pockets[0]!.x + 2,
			y: p.y + pockets[0]!.y + 2
		}));
		expect(plan.every((p) => pointInOutline(p, opening))).toBe(true);
		expect(Math.max(pockets[0]!.w, pockets[0]!.h)).toBeCloseTo(144, 3);
		// The notch of the L is left as board, which a rectangle would have cut away.
		expect(pointInOutline({ x: plan[2]!.x - 5, y: plan[2]!.y + 20 }, opening)).toBe(false);
	});

	it('follow their size, and stand turned as their opening is', () => {
		const design = planPack(makeDesign(), request([tool]), newId);
		const { pockets, products } = flatData(design);
		const bigger = updateProduct(design, products[0]!.id, { length: 160 });
		expect(validateDocument(bigger)).toEqual([]);
		expect(Math.max(flatData(bigger).pockets[0]!.w, flatData(bigger).pockets[0]!.h)).toBeCloseTo(
			162,
			3
		);
		const turned = rotatePocket(design, pockets[0]!.id, 30);
		expect(validateDocument(turned)).toEqual([]);
		const size = (of: typeof design) => {
			const block = buildAssembly(of).groups.find((group) => group.id.startsWith('product:'))!;
			const { min, max } = assemblyBounds([block])!;
			return [max.x - min.x, max.y - min.y];
		};
		expect(size(turned)[0]).not.toBeCloseTo(size(design)[0]!, 0);
		const squashed = updatePocket(design, pockets[0]!.id, { w: 60 });
		expect(messages(validateDocument(squashed))).toContain(
			'Tool: Tool does not go through its opening'
		);
	});

	it('are read from the largest outline of a drawing', () => {
		const svg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="50mm" viewBox="0 0 80 50">' +
			'<circle cx="20" cy="20" r="5"/><path d="M0 0H80V50H40V30H0Z"/></svg>';
		const read = readProductOutline(svg, 'bracket.svg');
		expect([read.length, read.width, read.ignored]).toEqual([80, 50, 1]);
		expect(read.outline).toHaveLength(6);
		expect(() => readProductOutline('<svg xmlns="http://www.w3.org/2000/svg"/>', 'x.svg')).toThrow(
			'No closed outlines'
		);
	});
});

describe('products in the document', () => {
	const planned = () => planPack(makeDesign(), mugs(2), newId);
	const product = (patch: Partial<Product> = {}): Product => ({
		id: 'p',
		name: 'P',
		shape: 'box',
		outline: null,
		length: 90,
		width: 40,
		height: 20,
		ease: 2,
		...patch
	});

	it('are saved with the openings they stand in', () => {
		const design = planned();
		expect(parseDesign(serializeDesign(design))).toEqual(design);
		const file = JSON.parse(serializeDesign(design));
		file.design.workspaces.packaging.products = [];
		const { pockets } = flatData(parseDesign(JSON.stringify(file)));
		expect(pockets.every((pocket) => pocket.productId === null)).toBe(true);
	});

	it('resize their openings about the middle, whichever way each lies', () => {
		const design = planned();
		const { products, pockets } = flatData(design);
		const bigger = updateProduct(design, products[0]!.id, { length: 130 });
		flatData(bigger).pockets.forEach((pocket, index) => {
			const before = pockets[index]!;
			expect(Math.max(pocket.w, pocket.h)).toBeCloseTo(132, 6);
			expect(pocket.x + pocket.w / 2).toBeCloseTo(before.x + before.w / 2, 2);
			expect(pocket.w > pocket.h).toBe(before.w > before.h);
		});
		const gone = flatData(removeProduct(design, products[0]!.id));
		expect(gone.pockets).toHaveLength(2);
		expect(gone.pockets.every((pocket) => pocket.productId === null)).toBe(true);
	});

	it('resize the tray that holds them, about its middle', () => {
		const asked = request([item('Bottle', [60, 60, 150]), item('Soap', [90, 60, 30])]);
		const design = planPack(makeDesign(), asked, newId);
		const { products, supports } = flatData(design);
		const [before] = supports;
		const [after] = flatData(updateProduct(design, products[1]!.id, { length: 94 })).supports;
		expect(Math.max(after!.w, after!.d)).toBeCloseTo(96, 6);
		expect(after!.assemblyX + after!.w / 2).toBeCloseTo(before!.assemblyX + before!.w / 2, 2);
		const gone = flatData(removeProduct(design, products[1]!.id));
		expect(gone.supports[0]!.productId).toBeNull();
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
		const [pocket] = flatData(design).pockets;
		const narrow = updatePocket(design, pocket!.id, { w: 70 });
		expect(messages(validateDocument(narrow))).toContain(
			'Mug 1: Mug does not go through its opening'
		);
		const box = { ...packInBox(BOX_CATALOG[40]!, request(), 3), height: 80 };
		const tall = planPack(makeDesign(), request(undefined, { box }), newId);
		expect(messages(validateDocument(tall)).some((text) => text.includes('Mug is'))).toBe(true);
	});

	it('count towards the box they need, however low the insert', () => {
		const design = planned();
		const height = (box: { max: { z: number }; min: { z: number } }) => box.max.z - box.min.z;
		expect(height(insertBounds(design))).toBeLessThan(95);
		expect(height(packedBounds(design))).toBeCloseTo(95, 6);
		expect(boxesThatFit(packedBounds(design), 3).every((box) => box.height >= 95)).toBe(true);
		// A product in no opening is not packed.
		const loose = addProduct(makeDesign(), product({ height: 900 }), 'o');
		expect(height(packedBounds(loose))).toBeCloseTo(900, 6);
		expect(height(packedBounds(removePocket(loose, 'o')))).toBeLessThan(50);
	});

	it('can be added to a design already begun, with an opening of their own', () => {
		const design = addProduct(makeDesign(), product(), 'opening');
		const { pockets, panelX, panelW } = flatData(design);
		expect(pockets[0]).toMatchObject({ id: 'opening', productId: 'p', w: 94, h: 44 });
		expect(pockets[0]!.x + 47).toBeCloseTo(panelX + panelW / 2, 2);
		expect(validateDocument(design)).toEqual([]);
	});
});

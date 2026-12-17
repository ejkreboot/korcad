import { describe, expect, it } from 'vitest';
import {
	compose,
	facingOf,
	foldNet,
	place,
	translation,
	turnAbout,
	type NetPanel
} from '$lib/core/fold/net.js';

const square = (x: number): NetPanel['outline'] => [
	{ x, y: 0 },
	{ x: x + 10, y: 0 },
	{ x: x + 10, y: 10 },
	{ x, y: 10 }
];
/** `count` squares in a row, each hinged on the last one's right side. */
const strip = (count: number): NetPanel[] =>
	Array.from({ length: count }, (_, index) => ({
		id: String(index),
		outline: square(index * 10),
		hinge: index
			? {
					parent: String(index - 1),
					a: { x: index * 10, y: 0 },
					b: { x: index * 10, y: 10 },
					role: 'fold',
					bend: Math.PI / 2
				}
			: null
	}));

describe('turning about a hinge', () => {
	it('lifts a panel for a positive angle, whichever way its hinge is written', () => {
		const [a, b] = [
			{ x: 10, y: 0 },
			{ x: 10, y: 10 }
		];
		for (const [from, to] of [
			[a, b],
			[b, a]
		] as const) {
			const right = turnAbout(from, to, { x: 15, y: 5 }, Math.PI / 2);
			expect(place(right, { x: 20, y: 5 })).toMatchObject({
				x: expect.closeTo(10, 9),
				z: expect.closeTo(10, 9)
			});
			const left = turnAbout(from, to, { x: 5, y: 5 }, Math.PI / 2);
			expect(place(left, { x: 0, y: 5 }).z).toBeCloseTo(10, 9);
		}
	});

	it('leaves the hinge where it was', () => {
		const turn = turnAbout({ x: 3, y: 4 }, { x: 9, y: 12 }, { x: 0, y: 20 }, 1.1);
		for (const p of [
			{ x: 3, y: 4 },
			{ x: 9, y: 12 }
		]) {
			const q = place(turn, p);
			expect([q.x, q.y, q.z]).toEqual([
				expect.closeTo(p.x, 9),
				expect.closeTo(p.y, 9),
				expect.closeTo(0, 9)
			]);
		}
	});
});

describe('folding a net', () => {
	it('rolls a strip of four into a closed square', () => {
		const placed = foldNet(strip(5), translation(0, 0, 0), ({ bend }) => bend);
		// Four right angles bring the fifth square back onto the first.
		const start = place(placed.get('0')!, { x: 0, y: 0 });
		const end = place(placed.get('4')!, { x: 40, y: 0 });
		expect(Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z)).toBeLessThan(1e-9);
		expect(facingOf(placed.get('2')!).z).toBeCloseTo(-1, 9);
	});

	it('is the flat net, wherever it is put, when nothing is turned', () => {
		const placed = foldNet(strip(3), translation(5, 6, 7), () => 0);
		const p = place(placed.get('2')!, { x: 25, y: 5 });
		expect([p.x, p.y, p.z]).toEqual([30, 11, 7]);
	});

	it('leaves out panels hung from nothing, or from each other', () => {
		const [first, second, third] = strip(3) as [NetPanel, NetPanel, NetPanel];
		const loop: NetPanel[] = [
			first,
			{ ...second, hinge: { ...second.hinge!, parent: '2' } },
			third
		];
		expect([...foldNet(loop, translation(0, 0, 0), () => 1).keys()]).toEqual(['0']);
		expect([...foldNet([third], translation(0, 0, 0), () => 1).keys()]).toEqual([]);
	});

	it('applies the inner transform first', () => {
		const turn = turnAbout({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }, Math.PI / 2);
		expect(place(compose(translation(0, 0, 5), turn), { x: 1, y: 0 }).z).toBeCloseTo(6, 9);
	});
});

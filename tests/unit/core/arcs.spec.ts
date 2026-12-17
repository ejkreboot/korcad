import { describe, expect, it } from 'vitest';
import { arcChords, arcMoves, withoutArcs } from '$lib/core/cam/arcs.js';
import { generateGcode } from '$lib/core/cam/gcode.js';
import { simulationMoves } from '$lib/core/cam/simulation.js';
import { applySurfaceMap, createSurfaceMap } from '$lib/core/cam/surface.js';
import { streamLines } from '$lib/core/grbl/protocol.js';
import { shapeCurves, shapeOutline } from '$lib/core/geometry/outline.js';
import { sheetView } from '$lib/core/design/machine.js';
import type { DesignState } from '$lib/core/design/types.js';
import { flatPartsGeometry } from '$lib/features/flat-parts/geometry.js';
import { flatPartsDesign, withMachine } from '../../support/designs.js';

const program = (design: DesignState, operation: 'cut' = 'cut') =>
	generateGcode(flatPartsGeometry(design, 'sheet').paths, sheetView(design, 'sheet'), operation);
const arced = () => withMachine(flatPartsDesign('router'), { arcMoves: true });
const arcsOf = (text: string) => text.split('\n').filter((line) => /^G[23] /.test(line));

describe('finding arcs', () => {
	it('makes a circle of three, none reaching half a turn', () => {
		const box = { x: 0, y: 0, w: 50, h: 50 };
		const moves = arcMoves(shapeOutline('ellipse', box), shapeCurves('ellipse', box));
		expect(moves).toHaveLength(3);
		for (const move of moves) {
			expect(move).toMatchObject({ kind: 'arc', clockwise: false });
			if (move.kind === 'arc') expect(move.center.x).toBeCloseTo(25, 3);
		}
	});

	it('keeps a slot’s sides straight', () => {
		const slot = { x: 0, y: 0, w: 80, h: 20 };
		const outline = shapeOutline('rounded', slot, 0);
		const moves = arcMoves(outline, shapeCurves('rounded', slot, 0));
		const straight = moves.filter((move) => move.kind === 'line');
		expect(straight).toHaveLength(2);
	});

	it('never takes a polygon for a circle, whose corners also lie on one', () => {
		const hexagon = Array.from({ length: 24 }, (_, i) => ({
			x: Math.cos((i * Math.PI) / 12) * 30,
			y: Math.sin((i * Math.PI) / 12) * 30
		}));
		expect(arcMoves(hexagon, []).every((move) => move.kind === 'line')).toBe(true);
		const ellipse = { x: 0, y: 0, w: 50, h: 40 };
		expect(shapeCurves('ellipse', ellipse)).toEqual([]);
	});
});

describe('a program with arcs', () => {
	it('is asked for: without it, a program is what it always was', () => {
		expect(arcsOf(program(flatPartsDesign('router')))).toEqual([]);
		expect(arcsOf(program(arced())).length).toBeGreaterThan(0);
		// A knife trails its axis, so it is always cut in lines.
		const knife = withMachine(flatPartsDesign('knife'), { arcMoves: true });
		expect(program(knife)).toBe(program(flatPartsDesign('knife')));
	});

	it('gives every arc ends the same distance from its centre, as GRBL requires', () => {
		let at = { x: 0, y: 0 };
		let checked = 0;
		for (const line of program(arced()).split('\n')) {
			const word = (letter: string) => {
				const found = new RegExp(`${letter}(-?[\\d.]+)`).exec(line.split(';')[0]!);
				return found ? Number(found[1]) : undefined;
			};
			const to = { x: word('X') ?? at.x, y: word('Y') ?? at.y };
			if (/^G[23] /.test(line)) {
				const centre = { x: at.x + word('I')!, y: at.y + word('J')! };
				const radii = [at, to].map((p) => Math.hypot(p.x - centre.x, p.y - centre.y));
				// GRBL takes a difference of 0.005 mm outright.
				expect(Math.abs(radii[0]! - radii[1]!), line).toBeLessThan(0.004);
				checked++;
			}
			at = to;
		}
		expect(checked).toBeGreaterThan(3);
		expect(() => streamLines(program(arced()))).not.toThrow();
	});

	it('cuts where the lines did, only rounder', () => {
		const path = (design: DesignState) =>
			simulationMoves(program(design), sheetView(design, 'sheet')).filter(
				(move) => move.type === 'cut' && move.a.z === move.b.z
			);
		const lines = path(flatPartsDesign('router'));
		const length = (moves: typeof lines) =>
			moves.reduce((sum, { a, b }) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
		const round = path(arced());
		expect(length(round) / length(lines)).toBeGreaterThan(1);
		expect(length(round) / length(lines)).toBeLessThan(1.002);
		// Every corner of the lines is passed through, or very nearly.
		for (const { b } of lines) {
			const near = Math.min(
				...round.map(({ a, b: c }) => {
					const [dx, dy] = [c.x - a.x, c.y - a.y];
					const along = ((b.x - a.x) * dx + (b.y - a.y) * dy) / (dx * dx + dy * dy || 1);
					const t = Math.max(0, Math.min(1, along));
					return Math.hypot(a.x + dx * t - b.x, a.y + dy * t - b.y);
				})
			);
			expect(near).toBeLessThan(0.03);
		}
	});

	it('is cut in lines again over a table that is not flat', () => {
		const map = { ...createSurfaceMap(2, 2), enabled: true, heights: [0, 0.2, 0.1, 0.3] };
		const bent = applySurfaceMap(program(arced()), map);
		expect(arcsOf(bent)).toEqual([]);
		expect(bent).toContain('; Surface map');
	});
});

describe('turning an arc back into lines', () => {
	it('goes the way it says, and ends exactly where it did', () => {
		const [from, to, centre] = [
			{ x: 10, y: 0 },
			{ x: 0, y: 10 },
			{ x: 0, y: 0 }
		];
		const short = arcChords(from, to, centre, false);
		const long = arcChords(from, to, centre, true);
		expect(short.at(-1)).toBe(to);
		expect(short.every((p) => p.x >= -1e-9 && p.y >= -1e-9)).toBe(true);
		expect(long.length).toBeGreaterThan(short.length * 2);
		for (const p of long) expect(Math.hypot(p.x, p.y)).toBeCloseTo(10, 9);
	});

	it('leaves the rest of a program alone', () => {
		const text = 'G0 X10 Y0\nG1 Z-1 F100\nG3 X0 Y10 I-10 J0 F600\nM5';
		const lines = withoutArcs(text).split('\n');
		expect(lines.slice(0, 2)).toEqual(['G0 X10 Y0', 'G1 Z-1 F100']);
		expect(lines.at(-2)).toBe('G1 X0 Y10 F600');
		expect(lines.at(-1)).toBe('M5');
	});
});

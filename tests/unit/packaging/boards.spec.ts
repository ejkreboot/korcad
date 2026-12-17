import { describe, expect, it } from 'vitest';
import { MM_PER_IN } from '$lib/core/constants.js';
import { point3, type AssemblyPart, type Point3 } from '$lib/core/assembly/model.js';
import type { DesignState } from '$lib/core/design/types.js';
import { serializeDesign } from '$lib/core/export/design-file.js';
import { buildAssembly } from '$lib/features/packaging/assembly.js';
import {
	BOARD_COLORS,
	BOARD_TYPES,
	boardColor,
	boardLook,
	DEFAULT_BOARD,
	withBoardType
} from '$lib/features/packaging/boards.js';
import { supportDefaults } from '$lib/features/packaging/defaults.js';
import { packagingGcode } from '$lib/features/packaging/gcode.js';
import { allGeometry } from '$lib/features/packaging/model.js';
import type { Support } from '$lib/features/packaging/types.js';
import { packagingData } from '$lib/features/packaging/view.js';
import { parseDesign } from '$lib/features/document.js';
import { createPocket, makeDesign, view } from '../../support/designs.js';

describe('the board library', () => {
	it('gives every board a thickness it could be, named once', () => {
		expect(new Set(BOARD_TYPES.map((type) => type.id)).size).toBe(BOARD_TYPES.length);
		for (const type of BOARD_TYPES) {
			expect(type.thickness, type.id).toBeGreaterThan(0.1);
			expect(type.thickness, type.id).toBeLessThan(10);
			expect(boardColor(type.face), type.id).toBe(type.face);
			expect(type.flutes !== null, type.id).toBe(type.family === 'corrugated');
		}
		for (const color of BOARD_COLORS) expect(boardColor(color.value), color.name).toBe(color.value);
	});

	it('shows flutes only when it knows which way they run', () => {
		expect(boardLook(DEFAULT_BOARD, 'y').flutes).toMatchObject({ axis: 'y', layers: 1 });
		expect(boardLook(DEFAULT_BOARD, 'unknown').flutes).toBeNull();
		const dyed = { type: 'cardstock-65', outside: '#b3372f', inside: '#f2f1ec' } as const;
		expect(boardLook(dyed, 'y')).toMatchObject({ edge: '#b3372f', flutes: null });
	});
});

describe('choosing a board', () => {
	it('sets the thickness cut to, and keeps a colour the operator chose', () => {
		const design = makeDesign({
			board: { type: 'b-flute', outside: '#2f5f9e', inside: DEFAULT_BOARD.inside }
		});
		const next = withBoardType(design, 'chipboard-50');
		expect(next.stock.material).toBeCloseTo(0.05 * MM_PER_IN, 9);
		expect(packagingData(next).board).toEqual({
			type: 'chipboard-50',
			outside: '#2f5f9e',
			inside: '#9c9080'
		});
		expect(view(next).cutDepth).toBeLessThan(view(design).cutDepth);
	});

	it('changes nothing that is cut by changing a colour', () => {
		const program = (design: DesignState) =>
			packagingGcode(allGeometry(design).paths, view(design), 'cut');
		const red = { ...DEFAULT_BOARD, outside: '#b3372f' };
		expect(program(makeDesign({ board: red }))).toBe(program(makeDesign()));
	});

	it('is saved, and falls back to plain kraft when it cannot be read', () => {
		const design = makeDesign({
			board: { type: 'e-flute', outside: '#112233', inside: '#f2f1ec' }
		});
		expect(parseDesign(serializeDesign(design))).toEqual(design);
		const file = JSON.parse(serializeDesign(design));
		file.design.workspaces.packaging.board = { type: 'steel', outside: 'red', inside: 7 };
		expect(packagingData(parseDesign(JSON.stringify(file))).board).toEqual(DEFAULT_BOARD);
	});
});

describe('which way a folded face points', () => {
	const group = (design: DesignState, id: string) =>
		buildAssembly(design).groups.find((item) => item.id === id)!;
	const facing = (parts: readonly AssemblyPart[], want: Point3) =>
		parts.filter(
			({ facing: f }) =>
				Math.abs(f.x - want.x) + Math.abs(f.y - want.y) + Math.abs(f.z - want.z) < 1e-6
		);
	const support = (values: Partial<Support>): Support => ({
		...supportDefaults('deck'),
		kind: 'riser',
		id: 's',
		name: 'S',
		w: 80,
		d: 60,
		h: 30,
		mount: { anchor: 'panel-top', offset: 0 },
		...values
	});

	it('is up for the panel, out for its walls, and down for flanges rolled under', () => {
		const { parts } = group(makeDesign(), 'panel');
		expect(facing(parts, point3(0, 0, 1)).map((part) => part.panel)).toEqual(['panel']);
		for (const [side, out] of [
			['right', point3(1, 0, 0)],
			['left', point3(-1, 0, 0)],
			['top', point3(0, 1, 0)],
			['bottom', point3(0, -1, 0)]
		] as const) {
			expect(facing(parts, out).map((part) => part.panel)).toEqual([`wall-${side}`]);
		}
		expect(facing(parts, point3(0, 0, -1))).toHaveLength(4);
	});

	it('is in for walls folded the other way', () => {
		const up = makeDesign({ foldDirections: { 'sheet:deck:perimeter-fold': 'up' } });
		const wall = group(up, 'panel').parts.find((part) => part.panel === 'wall-top');
		expect(wall?.facing.y).toBeCloseTo(-1, 9);
	});

	it('is in towards an opening for the walls folded from its sides', () => {
		const pocket = {
			...createPocket({ id: 'p', name: 'P', x: 200, y: 200, w: 120, h: 120 }),
			wallDepth: 20,
			sides: { top: true, right: true, bottom: true, left: true }
		};
		const { parts } = group(makeDesign({ pockets: [pocket] }), 'panel');
		const left = parts.find((part) => part.panel === 'panel/p/left');
		expect(left?.facing.x).toBeCloseTo(1, 9);
		expect(parts.find((part) => part.panel === 'panel/p/top')?.facing.y).toBeCloseTo(-1, 9);
	});

	it('is inside a tray, whose walls rise, and outside a riser', () => {
		const wall = (values: Partial<Support>) =>
			group(makeDesign({ supports: [support(values)] }), 'riser:s').parts.find(
				(part) => part.panel === 'wall-left'
			)!.facing;
		const tray = wall({ kind: 'tray', mount: { anchor: 'panel-underside', offset: 0 } });
		// Its walls lean, so its face tips up a little too.
		expect(tray.x).toBeGreaterThan(0.9);
		expect(wall({ kind: 'riser' }).x).toBeCloseTo(-1, 9);
	});

	it('names the folds round the panel, its openings, and each support', () => {
		const folded = makeDesign({ supports: [support({ kind: 'riser' })] });
		// Four sides at the panel and at the flanges.
		expect(group(folded, 'panel').folds).toHaveLength(8);
		expect(group(folded, 'riser:s').folds!.length).toBeGreaterThanOrEqual(8);
		expect(group(makeDesign({ perimeterType: 'plain' }), 'panel').folds).toEqual([]);
	});
});

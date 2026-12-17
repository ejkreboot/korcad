import { describe, expect, it } from 'vitest';
import { supportDefaults } from '$lib/features/packaging/defaults.js';
import type { Assembly, AssemblyPart } from '$lib/core/assembly/model.js';
import { assemblyBounds, type Point3 } from '$lib/core/assembly/model.js';
import { place } from '$lib/core/fold/net.js';
import type { DesignState } from '$lib/core/design/types.js';
import type { Support } from '$lib/features/packaging/types.js';
import {
	baseDesign,
	createPocket,
	view,
	withMachine,
	patchDesign,
	type DesignPatch
} from '../../support/designs.js';
import { buildAssembly } from '$lib/features/packaging/assembly.js';
import { foldedRegion, trayAssemblyProfile } from '$lib/features/packaging/regions.js';
import {
	panelSurfaceZ,
	raisedPanelHeight,
	supportMountPlane,
	supportTopZ
} from '$lib/features/packaging/levels.js';

const riser = (overrides: Partial<Support> = {}): Support => ({
	...supportDefaults('deck'),
	kind: 'riser',
	id: 'riser-1',
	name: 'Riser',
	w: 80,
	d: 60,
	h: 30,
	heightMode: 'fixed',
	mount: { anchor: 'panel-top', offset: 0 },
	...overrides
});

const design = (overrides: DesignPatch = {}): DesignState => patchDesign(baseDesign(), overrides);

const parts = (assembly: Assembly, groupId: string): readonly AssemblyPart[] =>
	assembly.groups.find((group) => group.id === groupId)?.parts ?? [];

/** The boards made of panels whose ids match, such as every flange. */
const boards = (list: readonly AssemblyPart[], id: RegExp) =>
	list.filter((part) => part.panel !== undefined && id.test(part.panel));

/** Where a board's corners are, in its group. */
function corners(part: AssemblyPart | undefined): Point3[] {
	if (part?.form !== 'sheet') throw new Error('Expected a board');
	const { origin, u, v } = part.frame;
	return part.outline.map((p) => ({
		x: origin.x + u.x * p.x + v.x * p.y,
		y: origin.y + u.y * p.x + v.y * p.y,
		z: origin.z + u.z * p.x + v.z * p.y
	}));
}
const span = (points: readonly Point3[], axis: 'x' | 'y' | 'z') => [
	Math.min(...points.map((p) => p[axis])),
	Math.max(...points.map((p) => p[axis]))
];

describe('panel height', () => {
	it('stands the panel on the perimeter wall when the perimeter is folded', () => {
		const folded = design({ perimeterType: 'folded', perimeterWall: 40, material: 2 });
		expect(raisedPanelHeight(view(folded))).toBe(40);
		expect(panelSurfaceZ(view(folded))).toBe(42);
	});

	it('stands the panel on the joist height when the perimeter is a joist', () => {
		expect(raisedPanelHeight(view(design({ perimeterType: 'joist', joistHeight: 22 })))).toBe(22);
	});

	it('uses a nominal height for plain and routed work, which has no perimeter', () => {
		expect(raisedPanelHeight(view(design({ perimeterType: 'plain' })))).toBe(8);
		expect(
			raisedPanelHeight(
				view(withMachine(design({ perimeterType: 'folded' }), { fabricationMode: 'router' }))
			)
		).toBe(8);
	});
});

describe('mount planes', () => {
	const base = design({ perimeterType: 'folded', perimeterWall: 40, material: 2 });

	it('mounts a panel-top support on the panel surface', () => {
		expect(supportMountPlane(riser(), view(base))).toBe(42);
	});

	it('mounts a panel-underside support on the panel underside, offset downward', () => {
		const hanging = riser({ mount: { anchor: 'panel-underside', offset: 5 } });
		expect(supportMountPlane(hanging, view(base))).toBe(40 - 5);
	});

	it('mounts a box-floor support at its own offset', () => {
		const floor = riser({ mount: { anchor: 'box-floor', offset: 3 } });
		expect(supportMountPlane(floor, view(base))).toBe(3);
	});

	it('stacks a support on top of its parent', () => {
		const parent = riser({ id: 'parent', h: 20 });
		const child = riser({
			id: 'child',
			mount: { anchor: 'support-top', supportId: 'parent', offset: 1 }
		});
		const stacked = patchDesign(base, { supports: [parent, child] });
		expect(supportTopZ(parent, view(stacked))).toBe(62);
		expect(supportMountPlane(child, view(stacked))).toBe(63);
	});

	it('does not recurse forever on a mount cycle in a saved file', () => {
		const a = riser({ id: 'a', mount: { anchor: 'support-top', supportId: 'b', offset: 0 } });
		const b = riser({ id: 'b', mount: { anchor: 'support-top', supportId: 'a', offset: 0 } });
		expect(
			Number.isFinite(supportMountPlane(a, view(patchDesign(base, { supports: [a, b] }))))
		).toBe(true);
	});

	it('reads a tray mount plane as its mouth, not its floor', () => {
		const tray = riser({ kind: 'tray', h: 25 });
		const withTray = patchDesign(base, { supports: [tray] });
		expect(supportTopZ(tray, view(withTray))).toBe(supportMountPlane(tray, view(withTray)));
	});
});

describe('tray profile', () => {
	const tray = riser({
		kind: 'tray',
		h: 25,
		overlap: 6,
		taper: 8,
		mount: { anchor: 'panel-underside', offset: 0 }
	});
	const base = design({
		perimeterType: 'folded',
		perimeterWall: 40,
		material: 2,
		supports: [tray]
	});

	it('widens the mouth by the overlap and draws the floor in by the taper', () => {
		const profile = trayAssemblyProfile(tray, view(base));
		expect(profile.mouth).toEqual({ left: -6, right: 86, bottom: -6, top: 66 });
		expect(profile.bottom).toEqual({ left: 2, right: 78, bottom: 2, top: 58 });
	});

	it('hangs the floor below the mouth by the tray height', () => {
		const profile = trayAssemblyProfile(tray, view(base));
		// A tray mounted under the panel drops its floor away from the mouth.
		expect(profile.topZ - profile.bottomZ).toBe(25);
	});
});

describe('support flanges', () => {
	const flange = (support: Support, overrides: DesignPatch = {}) =>
		boards(
			parts(buildAssembly(design({ supports: [support], ...overrides })), 'riser:riser-1'),
			/^flange-bottom$/
		)[0];

	it('folds a platform flange inward so it can be glued without widening it', () => {
		const [low, high] = span(corners(flange(riser({ kind: 'platform', flange: 10 }))), 'y');
		expect(low).toBeCloseTo(0, 6);
		expect(high).toBeCloseTo(10, 6);
	});

	// Walls and flanges both fold away from the printed face by default, so the
	// second fold keeps curling the net and turns the flange under the footprint.
	it('folds a riser flange inward by default, as the walls fold', () => {
		expect(span(corners(flange(riser({ flange: 10 }))), 'y')[1]).toBeCloseTo(10, 6);
	});

	it('folds a riser flange outward when it folds against the walls', () => {
		const out = flange(riser({ flange: 10 }), {
			foldDirections: { 'riser:riser-1:riser-bottom-flange-fold': 'up' }
		});
		expect(span(corners(out), 'y')[0]).toBeCloseTo(-10, 6);
	});

	it('lies on what the support stands on, not through it', () => {
		const assembly = buildAssembly(design({ supports: [riser({ flange: 10 })], material: 4 }));
		const group = assembly.groups.find((item) => item.id === 'riser:riser-1')!;
		const board = { ...group, parts: boards(group.parts, /./) };
		expect(assemblyBounds([board])!.min.z).toBeCloseTo(assembly.dragPlaneZ, 6);
	});
});

describe('a rolled joist edge', () => {
	const joist = (patch: DesignPatch = {}) =>
		design({
			perimeterType: 'joist',
			joistAxis: 'vertical',
			joistFolds: 5,
			joistHeight: 20,
			joistDepth: 12,
			joistLockWidth: 60,
			...patch
		});
	const left = (source: DesignState) =>
		boards(parts(buildAssembly(source), 'panel'), /^joist-left/);

	it('is on the two sides that carry it', () => {
		const panel = parts(buildAssembly(joist()), 'panel');
		expect(boards(panel, /^joist-right/)).toHaveLength(5);
		expect(boards(panel, /^joist-(top|bottom)/)).toEqual([]);
	});

	it('has a panel per fold, up to the locking return', () => {
		expect(left(joist()).map((part) => part.panel)).toEqual([
			'joist-left-1',
			'joist-left-2',
			'joist-left-3',
			'joist-left-4',
			'joist-left-lock'
		]);
		expect(left(joist({ joistFolds: 2 }))).toHaveLength(2);
	});

	it('rolls into a closed box under the panel', () => {
		const [outer, floor, inner, closing] = left(joist()).map(corners);
		expect(span(outer!, 'z')[0]).toBeCloseTo(0, 6);
		expect(span(outer!, 'z')[1]).toBeCloseTo(20, 6);
		expect(span(floor!, 'x')[1]).toBeCloseTo(12, 6);
		expect(span(inner!, 'x')[0]).toBeCloseTo(12, 6);
		expect(span(inner!, 'z')[1]).toBeCloseTo(20, 6);
		expect(span(closing!, 'x')[0]).toBeCloseTo(0, 6);
		// Flat against the underside, its board below the panel's.
		expect(span(closing!, 'z')[1]).toBeLessThan(20);
	});

	it('is not there on a routed design, which is cut rather than folded', () => {
		expect(left(withMachine(joist(), { fabricationMode: 'router' }))).toEqual([]);
	});
});

describe('folding', () => {
	it('carries every panel without stretching it, however far it is folded', () => {
		const tray = riser({
			kind: 'tray',
			taper: 8,
			overlap: 6,
			mount: { anchor: 'panel-underside', offset: 0 }
		});
		const source = view(design({ supports: [tray], perimeterType: 'joist' }));
		for (const ref of [
			{ kind: 'panel', sheetId: 'deck' },
			{ kind: 'support', supportId: 'riser-1' }
		] as const) {
			for (const progress of [0, 0.3, 1]) {
				const { panels, transforms } = foldedRegion(source, ref, progress);
				for (const panel of panels) {
					const to = transforms.get(panel.id)!;
					panel.outline.forEach((p, index) => {
						const q = panel.outline[(index + 1) % panel.outline.length]!;
						const [a, b] = [place(to, p), place(to, q)];
						expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeCloseTo(
							Math.hypot(q.x - p.x, q.y - p.y),
							6
						);
					});
				}
			}
		}
	});

	it('is flat at nothing, with every outside face up', () => {
		const flat = buildAssembly(design({ perimeterType: 'folded' }), null, 0);
		for (const part of parts(flat, 'panel')) expect(part.facing.z).toBeCloseTo(1, 9);
		const { min, max } = assemblyBounds(flat.groups)!;
		// The whole blank, laid out: 18 in of panel with 2 in of wall and flange either side.
		expect(max.x - min.x).toBeCloseTo(22 * 25.4, 4);
	});

	it('meets a tray’s walls at a mouth as wide as its opening is made for', () => {
		const tray = riser({
			kind: 'tray',
			h: 25,
			overlap: 6,
			taper: 8,
			mount: { anchor: 'panel-underside', offset: 0 }
		});
		const source = design({ supports: [tray] });
		const { mouth, topZ } = trayAssemblyProfile(tray, view(source));
		const walls = boards(parts(buildAssembly(source), 'riser:riser-1'), /^wall-/).flatMap(corners);
		expect(span(walls, 'x')).toEqual([
			expect.closeTo(mouth.left, 6),
			expect.closeTo(mouth.right, 6)
		]);
		expect(span(walls, 'z')[1]).toBeCloseTo(topZ, 6);
	});

	it('stands at its drawn size whatever the blank is cut short by', () => {
		const height = (patch: DesignPatch) =>
			assemblyBounds(buildAssembly(design({ perimeterType: 'folded', ...patch })).groups)!.max.z;
		expect(height({ foldCompensation: 'manual', foldDeduction: 3 })).toBeCloseTo(height({}), 6);
	});
});

describe('buildAssembly', () => {
	it('always emits one panel panel, extruded to the material thickness', () => {
		const assembly = buildAssembly(design({ material: 2.5 }));
		const panel = parts(assembly, 'panel').filter((part) => part.material === 'plate');
		expect(panel).toHaveLength(1);
		expect(panel[0]).toMatchObject({ thickness: 2.5, fades: true, material: 'plate' });
	});

	it('punches every pocket through the panel, in panel-local coordinates', () => {
		const pocket = createPocket({ id: 'p1', name: 'Pocket', x: 60, y: 70, w: 40, h: 30 });
		const assembly = buildAssembly(design({ panelX: 50, panelY: 50, pockets: [pocket] }));
		const panel = parts(assembly, 'panel').find((part) => part.material === 'plate');
		expect(panel?.form === 'sheet' && panel.holes).toHaveLength(1);
		const hole = panel?.form === 'sheet' ? (panel.holes[0] ?? []) : [];
		// The pocket sits 10mm inside the panel origin on both axes.
		expect(Math.min(...hole.map((p) => p.x))).toBeCloseTo(10, 6);
		expect(Math.min(...hole.map((p) => p.y))).toBeCloseTo(20, 6);
	});

	it('punches a tray opening through the panel', () => {
		const tray = riser({ kind: 'tray', assemblyX: 30, assemblyY: 20 });
		const assembly = buildAssembly(design({ supports: [tray] }));
		const panel = parts(assembly, 'panel').find((part) => part.material === 'plate');
		expect(panel?.form === 'sheet' && panel.holes).toHaveLength(1);
	});

	it('folds a wall and a flange out of each enabled pocket side', () => {
		const pocket = createPocket({
			id: 'p1',
			name: 'Pocket',
			x: 60,
			y: 60,
			w: 60,
			h: 60,
			flange: 8,
			flangeEnabled: true,
			sides: { top: true, right: false, bottom: true, left: false }
		});
		const flaps = parts(buildAssembly(design({ pockets: [pocket] })), 'panel').filter(
			(part) => part.material === 'recess'
		);
		expect(flaps.map((part) => part.panel)).toEqual([
			'panel/p1/top',
			'panel/p1/top/flange',
			'panel/p1/bottom',
			'panel/p1/bottom/flange'
		]);
		// Both folds go the same way, so a flange is rolled on under the panel, out of the opening.
		const panelLocal = 60 + 60 - 76.2;
		expect(span(corners(flaps[1]), 'y')[0]).toBeCloseTo(panelLocal, 6);
		expect(span(corners(flaps[1]), 'y')[1]).toBeCloseTo(panelLocal + 8, 6);
	});

	it('omits pocket walls in router mode, where openings are cut not folded', () => {
		const pocket = createPocket({
			id: 'p1',
			name: 'Pocket',
			x: 60,
			y: 60,
			w: 60,
			h: 60,
			sides: { top: true, right: true, bottom: true, left: true }
		});
		const routed = buildAssembly(
			withMachine(design({ pockets: [pocket] }), { fabricationMode: 'router' })
		);
		expect(parts(routed, 'panel').filter((part) => part.material === 'recess')).toEqual([]);
	});

	it('marks every part of the panel piece as panel geometry, and no support part', () => {
		const support = riser();
		const assembly = buildAssembly(design({ perimeterType: 'folded', supports: [support] }));
		expect(parts(assembly, 'panel').every((part) => part.fades)).toBe(true);
		expect(parts(assembly, 'riser:riser-1').some((part) => part.fades)).toBe(false);
	});

	it('gives a support its own draggable group at its assembly origin', () => {
		const support = riser({ assemblyX: 40, assemblyY: 25 });
		const group = buildAssembly(design({ supports: [support] })).groups.find(
			(candidate) => candidate.draggableId === 'riser-1'
		);
		expect(group?.origin).toEqual({ x: 40, y: 25 });
		expect(group?.id).toBe('riser:riser-1');
	});

	it('leaves a tray fixed in the viewer, since its panel opening places it', () => {
		const tray = riser({ kind: 'tray' });
		const group = buildAssembly(design({ supports: [tray] })).groups.find(
			(candidate) => candidate.id === 'riser:riser-1'
		);
		expect(group).toBeDefined();
		expect(group?.draggableId).toBeNull();
	});

	it('accumulates a stacked support origin through its parent', () => {
		const parent = riser({ id: 'parent', assemblyX: 40, assemblyY: 25 });
		const child = riser({
			id: 'child',
			assemblyX: 5,
			assemblyY: 5,
			mount: { anchor: 'support-top', supportId: 'parent', offset: 0 }
		});
		const groups = buildAssembly(design({ supports: [parent, child] })).groups;
		expect(groups.find((group) => group.draggableId === 'child')?.origin).toEqual({ x: 45, y: 30 });
	});

	it('marks the selected support so the viewer can highlight it', () => {
		const support = riser();
		const assembly = buildAssembly(design({ supports: [support] }), 'riser-1');
		expect(assembly.groups.find((group) => group.draggableId === 'riser-1')?.selected).toBe(true);
	});

	it('closes a riser with four walls, a top panel, and four corner tabs', () => {
		const support = riser({ bottomFlange: false });
		const group = parts(buildAssembly(design({ supports: [support] })), 'riser:riser-1');
		expect(boards(group, /^(panel|wall-)/)).toHaveLength(5);
		expect(boards(group, /^tab-/)).toHaveLength(4);
		expect(boards(group, /^flange-/)).toHaveLength(0);
		expect(group.filter((part) => part.form === 'footprint')).toHaveLength(1);
	});

	it('adds a bottom flange panel per side when the riser has one', () => {
		const support = riser({ bottomFlange: true, flange: 10 });
		const group = parts(buildAssembly(design({ supports: [support] })), 'riser:riser-1');
		expect(boards(group, /^flange-/)).toHaveLength(4);
	});

	it('leaves the open side of a tray without a wall', () => {
		const tray = riser({ kind: 'tray', openSide: 'left', flange: 0 });
		const group = parts(buildAssembly(design({ supports: [tray] })), 'riser:riser-1');
		expect(boards(group, /^wall-/).map((part) => part.panel)).toEqual([
			'wall-bottom',
			'wall-right',
			'wall-top'
		]);
	});

	it('cuts a tray’s finger pull through the wall and flange that carry it', () => {
		const tray = riser({
			kind: 'tray',
			flange: 10,
			openSide: 'none',
			pullDiameter: 30,
			overlap: 6,
			pulls: { top: false, right: false, bottom: true, left: false }
		});
		const group = parts(buildAssembly(design({ supports: [tray] })), 'riser:riser-1');
		// Three whole flanges, plus two pieces either side of the pull.
		expect(boards(group, /^flange-/)).toHaveLength(5);
		const outline = (id: RegExp) => corners(boards(group, id)[0]).length;
		expect(outline(/^wall-bottom$/)).toBeGreaterThan(8);
		expect(outline(/^wall-top$/)).toBe(4);
	});

	it('reports the extent, drag plane, and board the viewer needs', () => {
		const source = design({
			perimeterType: 'folded',
			perimeterWall: 40,
			material: 2,
			board: { type: 'e-flute', outside: '#ffffff', inside: '#b99b70' }
		});
		const assembly = buildAssembly(source);
		// The panel underside stands on the 40 mm wall, and supports slide across its top face.
		expect(assembly.extent).toEqual({
			x: 0,
			y: 0,
			z: 0,
			w: view(source).panelW,
			d: view(source).panelH,
			h: 42
		});
		expect(assembly.dragPlaneZ).toBe(42);
		expect(assembly.board).toMatchObject({
			outside: '#ffffff',
			inside: '#b99b70',
			flutes: { axis: 'y', layers: 1 }
		});
	});

	it('does not mutate the design it describes', () => {
		const support = riser({ assemblyX: 10 });
		const source = design({ supports: [support], pockets: [] });
		const snapshot = JSON.stringify(source);
		buildAssembly(source);
		expect(JSON.stringify(source)).toBe(snapshot);
	});
});

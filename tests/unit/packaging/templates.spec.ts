import { describe, expect, it } from 'vitest';
import { assemblyBounds, type AssemblyPart } from '$lib/core/assembly/model.js';
import type { DesignState } from '$lib/core/design/types.js';
import { serializeDesign } from '$lib/core/export/design-file.js';
import { evaluate } from '$lib/core/fold/formula.js';
import { parseDesign } from '$lib/features/document.js';
import { packagingActions, removePart } from '$lib/features/packaging/actions.js';
import { buildAssembly } from '$lib/features/packaging/assembly.js';
import { insertBounds } from '$lib/features/packaging/enclosure.js';
import { packagingGcode } from '$lib/features/packaging/gcode.js';
import { allGeometry } from '$lib/features/packaging/model.js';
import { addPart, partBounds, reshapePart, updatePart } from '$lib/features/packaging/parts.js';
import { hostFor } from '$lib/features/packaging/regions.js';
import {
	parseTemplateFile,
	readTemplate,
	serializeTemplate,
	TEMPLATES,
	type Template
} from '$lib/features/packaging/templates.js';
import { packagingData, withPackaging } from '$lib/features/packaging/view.js';
import { PACKAGING_WORKSPACE, validateDocument } from '$lib/features/workspaces.js';
import { createEditorState } from '$lib/editor/state.svelte.js';
import { messages } from '../../support/diagnostics.js';
import { createPocket, makeDesign, view } from '../../support/designs.js';

let ids = 0;
const newId = () => `id-${++ids}`;
const template = (id: string) => TEMPLATES.find((item) => item.id === id)!;
/** A big sheet, so that a template is judged on its shape and not on the stock. */
const roomy = (patch = {}) => makeDesign({ sheetWidth: 2000, sheetHeight: 2000, ...patch });
const withPart = (id: string, values = {}, patch = {}) =>
	addPart(roomy(patch), template(id), newId, values);

/** The boards of the one template part, stood up. */
function made(design: DesignState) {
	const group = buildAssembly(design).groups.find((item) => item.id.startsWith('part:'))!;
	return (panel: RegExp) => {
		const parts = group.parts.filter((part: AssemblyPart) => panel.test(part.panel ?? ''));
		return assemblyBounds([{ ...group, parts }])!;
	};
}

describe('formulas', () => {
	it('are worked in the usual order', () => {
		const scope = { L: 200, W: 140, t: 3 };
		expect(evaluate('L + 2 * t', scope)).toBe(206);
		expect(evaluate('(L - W) / 2 - -t', scope)).toBe(33);
		expect(evaluate('min(L, W / 2, 90)', scope)).toBe(70);
		expect(evaluate('max(1, .5) * 2', scope)).toBe(2);
		expect(evaluate(12, scope)).toBe(12);
	});

	it('are refused when they cannot be read, and never run', () => {
		for (const bad of ['L +', 'L M', '2 ** 3', 'Q', '(L', 'min(L', '1 / 0', 'constructor', '']) {
			expect(() => evaluate(bad, { L: 1, M: 2 }), bad).toThrow();
		}
		expect(() => evaluate('alert(1)', {})).toThrow();
	});
});

describe('every template', () => {
	it('is one that could have come from a file', () => {
		for (const item of TEMPLATES) {
			expect(readTemplate(JSON.parse(JSON.stringify(item))), item.id).toMatchObject({
				id: item.id,
				parameters: item.parameters
			});
			expect(parseTemplateFile(serializeTemplate(item)).name).toBe(item.name);
		}
	});

	it('cuts and creases cleanly, across sizes, boards, and fold allowances', () => {
		const sizes = [
			{},
			{ L: 90, W: 60, H: 30 },
			{ L: 400, W: 120, H: 60 },
			{ L: 150, W: 150, H: 150 }
		];
		for (const item of TEMPLATES) {
			for (const values of sizes) {
				for (const material of [0.4, 3, 6.5]) {
					for (const foldCompensation of ['none', 'computed'] as const) {
						const { design } = addPart(roomy({ material, foldCompensation }), item, newId, values);
						const what = `${item.id} ${JSON.stringify(values)} ${material} ${foldCompensation}`;
						const found = messages(validateDocument(design)).filter((text) =>
							text.startsWith(item.name)
						);
						expect(found, what).toEqual([]);
					}
				}
			}
		}
	});

	it('reaches a program: creases first, then one outline that frees it', () => {
		const { design } = withPart('mailer');
		const paths = allGeometry(design).paths.filter((path) => path.owner?.kind === 'part');
		expect(paths.filter((path) => path.role === 'template-outline')).toHaveLength(1);
		expect(paths.filter((path) => path.type === 'score').length).toBe(
			template('mailer').panel.flaps!.length + 4 + 2
		);
		const program = packagingGcode(allGeometry(design).paths, view(design), 'cut');
		expect(program).toContain('template-outline (Mailer with tuck lid)');
		expect(program.indexOf('template-fold')).toBeLessThan(program.indexOf('template-outline'));
	});
});

describe('made up', () => {
	const t = 3;

	it('glues its tabs and seams inside the panels they meet, not in the same place as them', () => {
		for (const id of ['mailer', 'tray', 'lid', 'carton', 'sleeve']) {
			const template = TEMPLATES.find((item) => item.id === id)!;
			const { design } = addPart(roomy(), template, () => id);
			const group = buildAssembly(design).groups.find((item) => item.id === `part:${id}`)!;
			const tabs = group.parts.filter((part) => /tab|seam/.test(part.panel ?? ''));
			expect(tabs.length, id).toBeGreaterThan(0);
			for (const tab of tabs) {
				const out = (part: AssemblyPart) => {
					const { min, max } = assemblyBounds([{ ...group, parts: [part] }])!;
					const { x, y, z } = tab.facing;
					const far = (low: number, high: number, way: number) =>
						Math.abs(way) < 0.5 ? 0 : way > 0 ? high : -low;
					return far(min.x, max.x, x) + far(min.y, max.y, y) + far(min.z, max.z, z);
				};
				// The board it is glued to is the outermost of those that face the same way.
				const { x, y, z } = tab.facing;
				const beside = group.parts.filter(
					(part) => part !== tab && part.facing.x * x + part.facing.y * y + part.facing.z * z > 0.99
				);
				const outermost = Math.max(...beside.map(out));
				expect(outermost - out(tab), `${id} ${tab.panel}`).toBeCloseTo(design.stock.material, 6);
			}
		}
	});

	it('a mailer has the inside it was asked for, and its lid closes it', () => {
		const at = made(withPart('mailer', { L: 220, W: 150, H: 60 }).design);
		const inside = {
			x: Math.abs(at(/^end-right$/).min.x - at(/^end-left$/).min.x) - t,
			y: Math.abs(at(/^back$/).min.y - at(/^front$/).min.y) - t,
			z: at(/^lid$/).min.z - at(/^base$/).max.z
		};
		expect(inside.x).toBeCloseTo(220, 6);
		expect(inside.y).toBeCloseTo(150, 6);
		// It stands on its base, with the lid above.
		expect(inside.z).toBeCloseTo(60, 6);
		expect(at(/./).min.z).toBeCloseTo(0, 6);
		// The lid reaches the front, and tucks in behind it.
		expect(at(/^lid$/).max.y - at(/^lid$/).min.y).toBeGreaterThan(150);
		expect(at(/^tuck$/).max.z).toBeGreaterThan(at(/^front$/).max.z - 60);
	});

	it('a carton closes on itself, its flaps meeting in the middle', () => {
		const at = made(withPart('carton', { L: 200, W: 120, H: 90 }).design);
		const all = at(/./);
		expect(all.max.x - all.min.x).toBeCloseTo(200 + 2 * t, 6);
		// The seam laps inside the first panel.
		const [front, left] = [at(/^front$/), at(/^left$/)];
		expect(Math.abs(front.min.x - left.min.x)).toBeLessThan(t);
		const flaps = [at(/^front-top$/), at(/^back-top$/)];
		const reach = (box: (typeof flaps)[number]) => box.max.y - box.min.y;
		expect(reach(flaps[0]!) + reach(flaps[1]!)).toBeGreaterThanOrEqual(120 + t);
	});

	it('a bridge stands level on its feet at its height', () => {
		const at = made(withPart('bridge', { H: 40 }).design);
		const all = at(/./);
		expect(all.min.z).toBeCloseTo(0, 6);
		expect(at(/^foot-top$/).max.z - at(/^foot-top$/).min.z).toBeCloseTo(t, 6);
		expect(at(/^foot-top$/).min.z).toBeCloseTo(at(/^foot-bottom$/).min.z, 9);
	});

	it('stands beside the insert, and is no part of what must fit the box', () => {
		const { design } = withPart('tray');
		const { groups } = buildAssembly(design);
		const part = groups.find((group) => group.id.startsWith('part:'))!;
		const insert = groups.filter((group) => group !== part);
		expect(assemblyBounds([part])!.min.x).toBeGreaterThan(assemblyBounds(insert)!.max.x);
		expect(assemblyBounds([part])!.min.z).toBeCloseTo(0, 6);
		expect(insertBounds(design)).toEqual(insertBounds(roomy()));
	});
});

describe('a part in the document', () => {
	it('goes on a sheet with room for it, turning or adding one when it must', () => {
		const small = addPart(makeDesign({ panelW: 100, panelH: 100 }), template('pad'), newId);
		expect(small.part.sheetId).toBe('deck');
		expect(validateDocument(small.design)).toEqual([]);
		const crowded = addPart(makeDesign(), template('pad'), newId);
		expect(crowded.design.sheets).toHaveLength(2);
		expect(crowded.part.sheetId).toBe(crowded.design.sheets[1]!.id);
		const long = addPart(
			makeDesign({
				panelW: 60,
				panelH: 60,
				perimeterType: 'plain',
				sheetWidth: 400,
				sheetHeight: 700
			}),
			template('pad'),
			newId,
			{ L: 600, W: 100 }
		);
		expect(long.part).toMatchObject({ sheetId: 'deck', turned: true });
	});

	it('says why it cannot be cut', () => {
		const { design, part } = withPart('mailer');
		const reasons = (values: Record<string, number>) =>
			messages(
				validateDocument(reshapePart(design, part.id, { values: { ...part.values, ...values } }))
			);
		expect(reasons({ L: 0 })[0]).toContain('has no size');
		expect(reasons({ L: 5000 })[0]).toContain('does not fit its sheet');
		const onPanel = updatePart(design, part.id, { flatX: 200, flatY: 200 });
		expect(messages(validateDocument(onPanel))[0]).toContain('overlaps the top panel');
	});

	it('keeps its corner when its size changes, and stays on the sheet', () => {
		const { design, part } = withPart('pad');
		const before = partBounds(view(design), part)!;
		const wider = reshapePart(design, part.id, { values: { L: 300, W: 140 } });
		const after = partBounds(view(wider), packagingData(wider).parts[0]!)!;
		expect(after.left).toBeCloseTo(before.left, 3);
		expect(after.right - after.left).toBeCloseTo(300, 3);
	});

	it('carries an opening cut into it, and takes it along when deleted', () => {
		const { design, part } = withPart('carton');
		const panel = partBounds(view(design), part)!;
		const hole = createPocket({
			id: 'handle',
			name: 'Handle',
			x: part.flatX + 60,
			y: part.flatY + 40,
			w: 60,
			h: 20
		});
		const host = hostFor(view(design), part.sheetId, [
			[
				{ x: hole.x, y: hole.y },
				{ x: hole.x + 60, y: hole.y },
				{ x: hole.x + 60, y: hole.y + 20 },
				{ x: hole.x, y: hole.y + 20 }
			]
		]);
		expect(host).toEqual({ kind: 'part', partId: part.id });
		expect(panel.left).toBeLessThan(hole.x);
		const cut = withPackaging(design, (data) => ({ ...data, pockets: [{ ...hole, host }] }));
		expect(validateDocument(cut)).toEqual([]);
		expect(parseDesign(serializeDesign(cut))).toEqual(cut);
		const moved = updatePart(cut, part.id, { flatX: part.flatX + 10 });
		expect(packagingData(moved).pockets[0]!.x).toBe(hole.x + 10);
		const front = buildAssembly(cut)
			.groups.find((group) => group.id === `part:${part.id}`)!
			.parts.find((item) => item.panel === 'front')!;
		expect(front.form === 'sheet' && front.holes).toHaveLength(1);
		expect(packagingData(removePart(cut, part.id)).pockets).toEqual([]);
	});

	it('can be the enclosing box, cut instead of bought', () => {
		const editor = createEditorState(roomy());
		const actions = packagingActions(editor);
		const box = {
			model: null,
			style: 'carton',
			color: 'kraft',
			length: 300,
			width: 200,
			height: 120,
			clearance: 3,
			lengthAxis: 'x'
		} as const;
		actions.cutEnclosure(box);
		const [part] = packagingData(editor.design).parts;
		expect(part).toMatchObject({ templateId: 'carton', values: { L: 300, W: 200, H: 120 } });
		expect(editor.selection).toEqual({ kind: 'part', id: part!.id });
		editor.undo();
		expect(packagingData(editor.design).parts).toEqual([]);
	});
});

describe('a template from a file', () => {
	const own: Template = {
		id: 'mine',
		name: 'Phone stand',
		description: '',
		category: 'insert',
		parameters: [{ key: 'L', label: 'Length', value: 80 }],
		panel: {
			id: 'base',
			width: 'L',
			height: 60,
			slots: [{ x: 10, y: 10, width: 20, height: 't + 0.4' }],
			flaps: [{ id: 'lip', on: 'top', depth: 15, fold: 'up', angle: 60 }]
		}
	};

	it('comes into the design with its part, and leaves with it', () => {
		const entry = PACKAGING_WORKSPACE.imports.find((item) => item.id === 'template')!;
		if (!('read' in entry)) throw new Error('A template is read as text');
		const opened = entry.read(roomy(), 'deck', serializeTemplate(own), 'stand.json');
		expect(packagingData(opened.design).templates).toEqual([readTemplate(own)]);
		expect(validateDocument(opened.design)).toEqual([]);
		// The file is whole: nothing has to be opened with it.
		expect(parseDesign(serializeDesign(opened.design))).toEqual(opened.design);
		const paths = allGeometry(opened.design).paths;
		expect(paths.filter((path) => path.role === 'template-slot')).toHaveLength(1);
		expect(paths.find((path) => path.role === 'template-fold-lip')?.foldDirection).toBe('up');
		const gone = removePart(opened.design, opened.selection!.id);
		expect(packagingData(gone).templates).toEqual([]);
	});

	it('is refused with a reason when it is not one', () => {
		const file = JSON.parse(serializeTemplate(own));
		/** The file with one value, found by its path in the template, changed. */
		const changed = (value: unknown, ...path: readonly (string | number)[]) => {
			const set = (node: unknown, [key, ...rest]: readonly (string | number)[]): unknown => {
				if (key === undefined) return value;
				if (Array.isArray(node)) {
					return node.map((item, index) => (index === key ? set(item, rest) : item));
				}
				const record: Record<string, unknown> = { ...Object(node) };
				return { ...record, [key]: set(record[key], rest) };
			};
			const text = JSON.stringify({ ...file, template: set(file.template, path) });
			return () => parseTemplateFile(text);
		};
		expect(() => parseTemplateFile('nope')).toThrow(/not a KorCad template/);
		expect(() => parseTemplateFile(JSON.stringify({ ...file, version: 9 }))).toThrow(/version 9/);
		expect(changed('Q * 2', 'panel', 'width')).toThrow(/names Q/);
		expect(changed('up', 'panel', 'flaps', 0, 'on')).toThrow(/must be one of/);
		expect(changed('base', 'panel', 'flaps', 0, 'id')).toThrow(/named twice/);
		expect(changed('t', 'parameters', 0, 'key')).toThrow(/cannot be a parameter/);
		expect(changed(270, 'panel', 'flaps', 0, 'angle')).toThrow(/angle of lip/);
	});
});

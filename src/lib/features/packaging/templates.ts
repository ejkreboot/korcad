import { evaluate, type Formula, type Scope } from '$lib/core/fold/formula.js';

/**
 * Folded parts described by data.
 *
 * A template is a tree of panels. The first is a plain rectangle; every other
 * is a flap on one side of the panel before it, as deep as it says, set in from
 * the ends of that side and tapered toward its own far one. Sizes are formulas
 * over the template's parameters and `t`, the board's thickness. The cuts, the
 * creases, and the folded shape all follow from that tree, so a new style of
 * box is a file rather than a feature.
 *
 * Folds are 90° down, away from the outside face, unless a flap says otherwise.
 */

export const TEMPLATE_FORMAT = 'korcad-template';
export const TEMPLATE_VERSION = 1;

export type TemplateParameter = {
	/** The name formulas use. */
	readonly key: string;
	readonly label: string;
	/** In millimeters. */
	readonly value: number;
};

/** The sides of a first panel, as drawn; a flap has only `left`, `far`, and `right`, seen from its fold. */
export type RootSide = 'bottom' | 'right' | 'top' | 'left';
export type FlapSide = 'left' | 'far' | 'right';

export type TemplateSlot = {
	/** Its lower-left corner, from the panel's own: the left end of its fold, for a flap. */
	readonly x: Formula;
	readonly y: Formula;
	readonly width: Formula;
	readonly height: Formula;
};

export type TemplateFlap<Side extends string = FlapSide> = {
	readonly id: string;
	readonly on: Side;
	readonly depth: Formula;
	/** How far in from each end of the side the flap starts. */
	readonly inset?: Formula;
	/** How much narrower its far side is at each end. */
	readonly taper?: Formula;
	readonly fold?: 'up' | 'down';
	/** How far it folds, in degrees. */
	readonly angle?: number;
	/** Whether it is glued inside the panel it meets once folded, and so lies a board's thickness in from it. */
	readonly glued?: boolean;
	readonly slots?: readonly TemplateSlot[];
	readonly flaps?: readonly TemplateFlap[];
};

export type TemplateStance = 'top' | 'base' | 'front';

export type Template = {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	/** What it is: something to ship in, or something that goes inside. */
	readonly category: 'box' | 'insert';
	/** What its first panel is once it is made up and stood: its top, unless it says otherwise. */
	readonly stands?: TemplateStance;
	readonly parameters: readonly TemplateParameter[];
	readonly panel: {
		readonly id: string;
		readonly width: Formula;
		readonly height: Formula;
		readonly slots?: readonly TemplateSlot[];
		readonly flaps?: readonly TemplateFlap<RootSide>[];
	};
};

const parameter = (key: string, label: string, value: number): TemplateParameter => ({
	key,
	label,
	value
});
const SIZE = [
	parameter('L', 'Inside length', 200),
	parameter('W', 'Inside width', 140),
	parameter('H', 'Inside height', 50)
];

/** A wall with a glue tab at each end, which wraps inside the wall it meets. */
const tabbed = (id: string, on: RootSide, depth: Formula): TemplateFlap<RootSide> => ({
	id,
	on,
	depth,
	flaps: (['left', 'right'] as const).map((side) => ({
		id: `${id}-tab-${side}`,
		on: side,
		depth: 'min(tab, L / 2 - t, W / 2 - t)',
		inset: 't / 2',
		taper: 'min(4, H / 4)',
		glued: true
	}))
});

/** Top and bottom flaps of one wall of a carton. Both pairs are half the width deep. */
const closures = (id: string): TemplateFlap[] =>
	(['left', 'right'] as const).map((side) => ({
		id: `${id}-${side === 'left' ? 'top' : 'bottom'}`,
		on: side,
		depth: 'W / 2 + t / 2',
		inset: 'gap / 2'
	}));

export const TEMPLATES: readonly Template[] = [
	{
		id: 'mailer',
		name: 'Mailer with tuck lid',
		description: 'Hinged lid that tucks in at the front; glued corners',
		category: 'box',
		stands: 'base',
		parameters: [...SIZE, parameter('tab', 'Glue tab', 20), parameter('gap', 'Lid clearance', 1)],
		panel: {
			id: 'base',
			width: 'L + t',
			height: 'W + t',
			flaps: [
				tabbed('end-left', 'left', 'H + t / 2'),
				tabbed('end-right', 'right', 'H + t / 2'),
				{ id: 'front', on: 'bottom', depth: 'H + t / 2' },
				{
					id: 'back',
					on: 'top',
					depth: 'H + t',
					flaps: [
						{
							id: 'lid',
							on: 'far',
							depth: 'W + t / 2',
							flaps: [
								{
									id: 'tuck',
									on: 'far',
									depth: 'min(H - t, 45)',
									inset: 't + gap',
									taper: 'min(H / 4, 8)'
								}
							]
						}
					]
				}
			]
		}
	},
	{
		id: 'carton',
		name: 'Shipping carton',
		description: 'Four flaps top and bottom that meet in the middle; one glued seam',
		category: 'box',
		stands: 'front',
		parameters: [
			...SIZE.slice(0, 2),
			parameter('H', 'Inside height', 100),
			parameter('seam', 'Glue seam', 32),
			parameter('gap', 'Slot between flaps', 5)
		],
		panel: {
			id: 'front',
			width: 'L + t',
			height: 'H + 2 * t',
			flaps: [
				{ id: 'front-bottom', on: 'bottom', depth: 'W / 2 + t / 2', inset: 'gap / 2' },
				{ id: 'front-top', on: 'top', depth: 'W / 2 + t / 2', inset: 'gap / 2' },
				{
					id: 'right',
					on: 'right',
					depth: 'W + t',
					flaps: [
						...closures('right'),
						{
							id: 'back',
							on: 'far',
							depth: 'L + t',
							flaps: [
								...closures('back'),
								{
									id: 'left',
									on: 'far',
									depth: 'W + t',
									flaps: [
										...closures('left'),
										{
											id: 'seam',
											on: 'far',
											depth: 'seam',
											inset: 't',
											taper: 'min(10, H / 4)',
											glued: true
										}
									]
								}
							]
						}
					]
				}
			]
		}
	},
	{
		id: 'tray',
		name: 'Open tray',
		description: 'A base with four walls and glued corners',
		category: 'insert',
		stands: 'base',
		parameters: [...SIZE, parameter('tab', 'Glue tab', 20)],
		panel: {
			id: 'base',
			width: 'L + t',
			height: 'W + t',
			flaps: [
				tabbed('end-left', 'left', 'H + t / 2'),
				tabbed('end-right', 'right', 'H + t / 2'),
				{ id: 'front', on: 'bottom', depth: 'H + t / 2' },
				{ id: 'back', on: 'top', depth: 'H + t / 2' }
			]
		}
	},
	{
		id: 'lid',
		name: 'Lift-off lid',
		description: 'A lid to fit over a tray of the inside size given',
		category: 'box',
		parameters: [
			...SIZE.slice(0, 2),
			parameter('H', 'Lid depth', 25),
			parameter('tab', 'Glue tab', 20),
			parameter('ease', 'Ease over the tray', 1.5)
		],
		panel: {
			id: 'top',
			width: 'L + 3 * t + 2 * ease',
			height: 'W + 3 * t + 2 * ease',
			flaps: [
				tabbed('end-left', 'left', 'H + t / 2'),
				tabbed('end-right', 'right', 'H + t / 2'),
				{ id: 'front', on: 'bottom', depth: 'H + t / 2' },
				{ id: 'back', on: 'top', depth: 'H + t / 2' }
			]
		}
	},
	{
		id: 'sleeve',
		name: 'Sleeve',
		description: 'An open-ended wrap with one glued seam',
		category: 'box',
		parameters: [...SIZE, parameter('seam', 'Glue seam', 20)],
		panel: {
			id: 'top',
			width: 'L',
			height: 'W + t',
			flaps: [
				{
					id: 'back',
					on: 'top',
					depth: 'H + t',
					flaps: [
						{
							id: 'base',
							on: 'far',
							depth: 'W + t',
							flaps: [
								{
									id: 'front',
									on: 'far',
									depth: 'H + t',
									flaps: [
										{ id: 'seam', on: 'far', depth: 'seam', taper: 'min(6, L / 4)', glued: true }
									]
								}
							]
						}
					]
				}
			]
		}
	},
	{
		id: 'bridge',
		name: 'Bridge',
		description: 'A raised platform on two legs with glued feet',
		category: 'insert',
		parameters: [
			parameter('L', 'Length', 160),
			parameter('W', 'Top width', 80),
			parameter('H', 'Height', 40),
			parameter('foot', 'Foot', 20)
		],
		panel: {
			id: 'top',
			width: 'L',
			height: 'W',
			flaps: (['bottom', 'top'] as const).map((on) => ({
				id: `leg-${on}`,
				on,
				depth: 'H - t / 2',
				flaps: [{ id: `foot-${on}`, on: 'far', depth: 'foot', taper: 'min(6, L / 4)', fold: 'up' }]
			}))
		}
	},
	{
		id: 'pad',
		name: 'Pad',
		description: 'A flat rectangle: a divider, a liner, or a spacer',
		category: 'insert',
		parameters: [parameter('L', 'Length', 200), parameter('W', 'Width', 140)],
		panel: { id: 'pad', width: 'L', height: 'W' }
	}
];

/** A template by id: one of `own`, a design's, before one of KorCad's. */
export const templateFor = (own: readonly Template[], id: string): Template | null =>
	[...own, ...TEMPLATES].find((template) => template.id === id) ?? null;

// ---- reading a template file ----------------------------------------------

type Fields = Readonly<Record<string, unknown>>;

const fail = (what: string): never => {
	throw new Error(`Template: ${what}.`);
};
const fields = (value: unknown, what: string): Fields =>
	typeof value === 'object' && value !== null && !Array.isArray(value)
		? { ...value }
		: fail(`${what} must be an object`);
const list = (value: unknown, what: string): readonly unknown[] =>
	value === undefined ? [] : Array.isArray(value) ? value : fail(`${what} must be a list`);
const words = (value: unknown, what: string): string =>
	typeof value === 'string' && value.trim() !== '' && value.length <= 200
		? value
		: fail(`${what} must be text`);
const formula = (value: unknown, what: string): Formula =>
	typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
		? value
		: fail(`${what} must be a number or a formula`);
const choice = <T extends string>(value: unknown, choices: readonly T[], what: string): T =>
	choices.find((item) => item === value) ?? fail(`${what} must be one of ${choices.join(', ')}`);

const ROOT_SIDES: readonly RootSide[] = ['bottom', 'right', 'top', 'left'];
const FLAP_SIDES: readonly FlapSide[] = ['left', 'far', 'right'];
/** Deep enough for any real box, and shallow enough that a bad file cannot run away. */
const MAX_DEPTH = 12;

const readSlot = (value: unknown): TemplateSlot => {
	const slot = fields(value, 'a slot');
	return {
		x: formula(slot.x, 'a slot’s x'),
		y: formula(slot.y, 'a slot’s y'),
		width: formula(slot.width, 'a slot’s width'),
		height: formula(slot.height, 'a slot’s height')
	};
};

/** The parts a flap may leave out, left out. */
const optional = <K extends string, V>(key: K, value: V | undefined) =>
	(value === undefined ? {} : { [key]: value }) as { readonly [P in K]?: V };

function readFlaps<Side extends string>(
	value: unknown,
	sides: readonly Side[],
	ids: Set<string>,
	depth: number
): TemplateFlap<Side>[] {
	if (depth > MAX_DEPTH) fail(`flaps may be at most ${MAX_DEPTH} deep`);
	const used = new Set<Side>();
	return list(value, 'flaps').map((entry) => {
		const flap = fields(entry, 'a flap');
		const id = words(flap.id, 'a flap’s id');
		if (ids.has(id) || ids.size > 200) fail(`${id} is named twice, or there are too many flaps`);
		ids.add(id);
		const on = choice(flap.on, sides, `where ${id} is`);
		if (used.has(on)) fail(`two flaps are on the ${on} side beside ${id}`);
		used.add(on);
		if (flap.angle !== undefined && !(Number(flap.angle) > 0 && Number(flap.angle) <= 180)) {
			fail(`the angle of ${id} must be more than 0 and at most 180`);
		}
		return {
			id,
			on,
			depth: formula(flap.depth, `the depth of ${id}`),
			...optional(
				'inset',
				flap.inset === undefined ? undefined : formula(flap.inset, `${id} inset`)
			),
			...optional(
				'taper',
				flap.taper === undefined ? undefined : formula(flap.taper, `${id} taper`)
			),
			...optional(
				'fold',
				flap.fold === undefined
					? undefined
					: choice(flap.fold, ['up', 'down'] as const, `${id} fold`)
			),
			...optional('angle', flap.angle === undefined ? undefined : Number(flap.angle)),
			...optional('glued', flap.glued === true ? true : undefined),
			...optional(
				'slots',
				flap.slots === undefined ? undefined : list(flap.slots, 'slots').map(readSlot)
			),
			...optional(
				'flaps',
				flap.flaps === undefined ? undefined : readFlaps(flap.flaps, FLAP_SIDES, ids, depth + 1)
			)
		};
	});
}

/** Narrows a template, and works every formula once so that a bad one is refused here. */
export function readTemplate(value: unknown): Template {
	const source = fields(value, 'the template');
	const parameters = list(source.parameters, 'parameters').map((entry): TemplateParameter => {
		const item = fields(entry, 'a parameter');
		const key = words(item.key, 'a parameter’s key');
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || ['t', 'min', 'max'].includes(key)) {
			fail(`${key} cannot be a parameter’s key`);
		}
		const size = item.value;
		return {
			key,
			label: words(item.label, `the label of ${key}`),
			value:
				typeof size === 'number' && Number.isFinite(size)
					? size
					: fail(`the value of ${key} must be a number`)
		};
	});
	if (new Set(parameters.map((item) => item.key)).size < parameters.length) {
		fail('two parameters share a key');
	}
	const panel = fields(source.panel, 'the panel');
	const ids = new Set<string>();
	const rootId = words(panel.id, 'the panel’s id');
	ids.add(rootId);
	const template: Template = {
		id: words(source.id, 'the id'),
		name: words(source.name, 'the name'),
		description: typeof source.description === 'string' ? source.description.slice(0, 200) : '',
		category: choice(source.category, ['box', 'insert'] as const, 'the category'),
		...optional(
			'stands',
			source.stands === undefined
				? undefined
				: choice(source.stands, ['top', 'base', 'front'] as const, 'how it stands')
		),
		parameters,
		panel: {
			id: rootId,
			width: formula(panel.width, 'the panel’s width'),
			height: formula(panel.height, 'the panel’s height'),
			...optional(
				'slots',
				panel.slots === undefined ? undefined : list(panel.slots, 'slots').map(readSlot)
			),
			flaps: readFlaps(panel.flaps, ROOT_SIDES, ids, 1)
		}
	};
	const scope = templateScope(template, {}, 3);
	const check = (item: TemplateSlot) =>
		[item.x, item.y, item.width, item.height].forEach((text) => evaluate(text, scope));
	const walk = (flaps: readonly TemplateFlap<string>[]): void =>
		flaps.forEach((flap) => {
			for (const text of [flap.depth, flap.inset ?? 0, flap.taper ?? 0]) evaluate(text, scope);
			flap.slots?.forEach(check);
			walk(flap.flaps ?? []);
		});
	evaluate(template.panel.width, scope);
	evaluate(template.panel.height, scope);
	template.panel.slots?.forEach(check);
	walk(template.panel.flaps ?? []);
	return template;
}

/** The values a template's formulas are worked with. */
export function templateScope(
	template: Template,
	values: Readonly<Record<string, number>>,
	thickness: number
): Scope {
	return {
		...Object.fromEntries(
			template.parameters.map(({ key, value }) => [key, values[key] ?? value] as const)
		),
		t: thickness
	};
}

export function parseTemplateFile(text: string): Template {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return fail('this is not a KorCad template file');
	}
	const file = fields(parsed, 'the file');
	if (file.format !== TEMPLATE_FORMAT) fail('this is not a KorCad template file');
	if (file.version !== TEMPLATE_VERSION) {
		fail(
			`the file is version ${String(file.version)}; this build reads version ${TEMPLATE_VERSION}`
		);
	}
	return readTemplate(file.template);
}

export const serializeTemplate = (template: Template): string =>
	JSON.stringify({ format: TEMPLATE_FORMAT, version: TEMPLATE_VERSION, template }, null, 2);

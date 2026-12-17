import type { NetPanel } from '$lib/core/fold/net.js';
import { evaluate, type Scope } from '$lib/core/fold/formula.js';
import type { DesignPath } from '$lib/core/design/types.js';
import { outlineBounds, selfIntersects } from '$lib/core/geometry/contour.js';
import { point, type Point } from '$lib/core/geometry/primitives.js';
import { flatPanel, type FoldSettings } from './fold.js';
import {
	closedPath,
	foldIntent,
	INTERIOR_HOLE,
	line,
	ownerGroup,
	partOwner,
	type PartNet
} from './paths.js';
import {
	templateScope,
	type FlapSide,
	type RootSide,
	type Template,
	type TemplateFlap,
	type TemplateSlot
} from './templates.js';
import type { TemplatePart } from './types.js';

/**
 * A template laid out on a sheet.
 *
 * The tree is walked once, counter-clockwise, and leaves behind the outline
 * that frees the part, a crease at every flap, and the panel each flap is.
 */

const ROOT_SIDES: readonly RootSide[] = ['bottom', 'right', 'top', 'left'];
/** Going round a flap counter-clockwise from its fold meets its sides in this order. */
const FLAP_SIDES: readonly FlapSide[] = ['right', 'far', 'left'];

/** The name a template's folds are scored and kept by. */
export const templateFold = (id: string) => `template-fold-${id}`;

export function templateNet(
	part: TemplatePart,
	template: Template,
	settings: FoldSettings
): PartNet {
	const owner = partOwner(part);
	const scope: Scope = templateScope(template, part.values, settings.material);
	const size = (formula: string | number | undefined) =>
		formula === undefined ? 0 : evaluate(formula, scope);
	const outline: Point[] = [];
	const panels: NetPanel[] = [];
	const creases: DesignPath[] = [];
	const slots: DesignPath[] = [];
	// Turned a quarter, the part is drawn with its length up the sheet.
	const at = (x: number, y: number): Point =>
		part.turned ? point(part.flatX - y, part.flatY + x) : point(part.flatX + x, part.flatY + y);

	/** Points of a panel's own frame: `u` along its base, `v` away from it. */
	type Frame = (u: number, v: number) => Point;

	const cutSlots = (entries: readonly TemplateSlot[] | undefined, frame: Frame) => {
		for (const slot of entries ?? []) {
			const [x, y, w, h] = [size(slot.x), size(slot.y), size(slot.width), size(slot.height)];
			slots.push(
				closedPath([frame(x, y), frame(x + w, y), frame(x + w, y + h), frame(x, y + h)], 'cut', {
					cam: INTERIOR_HOLE,
					role: 'template-slot',
					owner
				})
			);
		}
	};

	/**
	 * One side of a panel, from `a` to `b` with the panel on its left: its flap,
	 * if it has one, and bare edge either side of that.
	 */
	const side = (a: Point, b: Point, flap: TemplateFlap<string> | undefined, parent: string) => {
		outline.push(a);
		if (!flap) return;
		const length = Math.hypot(b.x - a.x, b.y - a.y);
		const inset = size(flap.inset);
		const depth = flatPanel(size(flap.depth), settings);
		const taper = size(flap.taper);
		const base = length - inset * 2;
		if (!(depth > 0) || !(base > 0) || inset < 0 || taper < 0 || base - taper * 2 < 0) {
			throw new Error(`${flap.id} has no size`);
		}
		const along = point((b.x - a.x) / length, (b.y - a.y) / length);
		// Seen from the fold, looking out, a flap's right is where the walk arrives from.
		const frame: Frame = (u, v) =>
			point(a.x + along.x * (inset + u) + along.y * v, a.y + along.y * (inset + u) - along.x * v);
		const [from, farFrom, farTo, to] = [
			frame(0, 0),
			frame(taper, depth),
			frame(base - taper, depth),
			frame(base, 0)
		];
		const role = templateFold(flap.id);
		creases.push({
			...line(from, to, 'score', { cam: foldIntent(ownerGroup(owner), role), role, owner }),
			foldDirection: flap.fold ?? 'down'
		});
		panels.push({
			id: flap.id,
			outline: [from, to, farTo, farFrom],
			hinge: {
				parent,
				a: from,
				b: to,
				role,
				bend: ((flap.angle ?? 90) * Math.PI) / 180,
				up: flap.fold === 'up'
			},
			...(flap.glued ? { lift: 1 } : {})
		});
		cutSlots(flap.slots, (x, y) => frame(base - x, y));
		const ends = { right: [from, farFrom], far: [farFrom, farTo], left: [farTo, to] } as const;
		for (const name of FLAP_SIDES) {
			const [start, end] = ends[name];
			side(
				start,
				end,
				flap.flaps?.find((child) => child.on === name),
				flap.id
			);
		}
		outline.push(to);
	};

	const { panel } = template;
	const [w, h] = [size(panel.width), size(panel.height)];
	if (!(w > 0 && h > 0)) throw new Error(`${panel.id} has no size`);
	const corners = [at(0, 0), at(w, 0), at(w, h), at(0, h)] as const;
	panels.push({ id: panel.id, outline: [...corners], hinge: null });
	cutSlots(panel.slots, at);
	ROOT_SIDES.forEach((name, index) =>
		side(
			corners[index]!,
			corners[(index + 1) % 4]!,
			panel.flaps?.find((flap) => flap.on === name),
			panel.id
		)
	);

	const free = outline.filter((p, index) => {
		const last = outline[(index - 1 + outline.length) % outline.length]!;
		return Math.hypot(p.x - last.x, p.y - last.y) > 1e-6;
	});
	return {
		paths: [
			...creases,
			...slots,
			closedPath(free, 'cut', {
				cam: { offsetSide: 'inside', stage: 'part-release', chainKey: null },
				role: 'template-outline',
				owner
			})
		],
		panels
	};
}

export type TemplateLayout =
	| { readonly ok: true; readonly net: PartNet; readonly bounds: ReturnType<typeof outlineBounds> }
	| { readonly ok: false; readonly reason: string };

/** A part laid out, or why it cannot be at these sizes. */
export function layOutPart(
	part: TemplatePart,
	template: Template | null,
	settings: FoldSettings
): TemplateLayout {
	if (!template) return { ok: false, reason: 'its template is missing' };
	try {
		const net = templateNet(part, template, settings);
		const outline = net.paths.at(-1)!.points;
		if (selfIntersects(outline)) return { ok: false, reason: 'its flaps overlap at these sizes' };
		return { ok: true, net, bounds: outlineBounds(outline) };
	} catch (error) {
		return { ok: false, reason: error instanceof Error ? error.message : 'it cannot be laid out' };
	}
}

import type { DesignState, Sheet } from '$lib/core/design/types.js';
import type { NetPanel } from '$lib/core/fold/net.js';
import { nextSheetName } from '$lib/core/design/sheets.js';
import { round } from '$lib/core/units.js';
import type { FoldSettings } from './fold.js';
import { freeSpot, PLACEMENT_MARGIN } from './placement.js';
import { layOutPart, type TemplateLayout } from './template-net.js';
import { templateFor, TEMPLATES, type Template } from './templates.js';
import type { Enclosure, PackagingData, PackagingSheetType, TemplatePart } from './types.js';
import { packagingSheetView, withPackaging, type PackagingView } from './view.js';

/** Parts made from templates: finding, placing, and changing them in the document. */

export const layOut = (
	view: FoldSettings & Pick<PackagingData, 'templates'>,
	part: TemplatePart
): TemplateLayout => layOutPart(part, templateFor(view.templates, part.templateId), view);

/** Where a part's net lies on its sheet, or `null` when it cannot be laid out. */
export function partBounds(
	view: FoldSettings & Pick<PackagingData, 'templates'>,
	part: TemplatePart
) {
	const layout = layOut(view, part);
	return layout.ok ? layout.bounds : null;
}

export const partPanels = (view: PackagingView, part: TemplatePart): readonly NetPanel[] => {
	const layout = layOut(view, part);
	return layout.ok ? layout.net.panels : [];
};

/**
 * Adds a part from a template, on the first sheet with room for it, or a new
 * one: of type `box` for a box, so that it is made up on its own. A template the design does not have is brought into it, so that the file
 * is whole wherever it is opened.
 */
export function addPart(
	design: DesignState,
	template: Template,
	newId: () => string,
	values: Readonly<Record<string, number>> = {}
): { readonly design: DesignState; readonly part: TemplatePart } {
	const own = TEMPLATES.some((item) => item.id === template.id);
	const base = withPackaging(design, (data) =>
		own || data.templates.some((item) => item.id === template.id)
			? data
			: { ...data, templates: [...data.templates, template] }
	);
	const view = packagingSheetView(base);
	const taken = view.parts.filter((part) => part.name.startsWith(template.name)).length;
	const draft: TemplatePart = {
		id: newId(),
		name: taken ? `${template.name} ${taken + 1}` : template.name,
		templateId: template.id,
		values: Object.fromEntries(
			template.parameters.map(({ key, value }) => [key, values[key] ?? value])
		),
		sheetId: view.activeSheetId,
		flatX: 0,
		flatY: 0,
		turned: false
	};
	const placed = settle(base, draft, newId, template.category === 'box' ? 'box' : 'parts');
	return {
		part: placed.part,
		design: withPackaging(
			placed.sheet ? { ...base, sheets: [...base.sheets, placed.sheet] } : base,
			(data) => ({ ...data, parts: [...data.parts, placed.part] })
		)
	};
}

/** A part put where there is room for it, turned if that is the only way it fits a sheet. */
function settle(
	design: DesignState,
	draft: TemplatePart,
	newId: () => string,
	type: PackagingSheetType
): { readonly part: TemplatePart; readonly sheet?: Sheet } {
	const view = packagingSheetView(design);
	for (const turned of [draft.turned, !draft.turned]) {
		const part = { ...draft, turned };
		const bounds = partBounds(view, part);
		const spot = bounds && freeSpot(bounds, view, part.id);
		if (spot) {
			return {
				part: {
					...part,
					sheetId: spot.sheetId,
					flatX: round(part.flatX + spot.left - bounds.left),
					flatY: round(part.flatY + spot.bottom - bounds.bottom)
				}
			};
		}
	}
	const bounds = partBounds(view, draft) ?? { left: 0, bottom: 0 };
	const sheet: Sheet = {
		id: newId(),
		name: nextSheetName(design.sheets),
		workspace: 'packaging',
		type,
		machineProfileId: design.sheets.find((item) => item.id === design.activeSheetId)!
			.machineProfileId
	};
	return {
		sheet,
		part: {
			...draft,
			sheetId: sheet.id,
			flatX: round(PLACEMENT_MARGIN - bounds.left),
			flatY: round(PLACEMENT_MARGIN - bounds.bottom)
		}
	};
}

/** Changes a part, carrying the openings cut into it by however far it moved. */
export function updatePart(
	design: DesignState,
	id: string,
	values: Partial<Omit<TemplatePart, 'id' | 'templateId'>>
): DesignState {
	return withPackaging(design, (data) => {
		const before = data.parts.find((part) => part.id === id);
		if (!before) return data;
		const next = { ...before, ...values };
		const dx = next.flatX - before.flatX;
		const dy = next.flatY - before.flatY;
		return {
			...data,
			parts: data.parts.map((part) => (part.id === id ? next : part)),
			pockets:
				dx || dy
					? data.pockets.map((pocket) =>
							pocket.host.kind === 'part' && pocket.host.partId === id
								? { ...pocket, x: round(pocket.x + dx), y: round(pocket.y + dy) }
								: pocket
						)
					: data.pockets
		};
	});
}

/**
 * Changes a part's sizes or turn, keeping its net where it was by its lower-left
 * corner, and on the sheet when it can be.
 */
export function reshapePart(
	design: DesignState,
	id: string,
	values: Partial<Pick<TemplatePart, 'values' | 'turned'>>
): DesignState {
	const view = packagingSheetView(design);
	const part = view.parts.find((item) => item.id === id);
	if (!part) return design;
	const next = { ...part, ...values };
	const [was, now] = [partBounds(view, part), partBounds(view, next)];
	if (!was || !now) return updatePart(design, id, values);
	const within = (low: number, size: number, sheet: number) =>
		Math.max(0, Math.min(low, sheet - size));
	return updatePart(design, id, {
		...values,
		flatX: round(next.flatX + within(was.left, now.right - now.left, view.sheetWidth) - now.left),
		flatY: round(
			next.flatY + within(was.bottom, now.top - now.bottom, view.sheetHeight) - now.bottom
		)
	});
}

/** Packaging data without the parts `gone` names, the openings cut into them, or templates nothing uses. */
export function dropParts(
	data: PackagingData,
	gone: (part: TemplatePart) => boolean
): PackagingData {
	const removed = new Set(data.parts.filter(gone).map((part) => part.id));
	if (!removed.size) return data;
	const parts = data.parts.filter((part) => !removed.has(part.id));
	return {
		...data,
		parts,
		templates: data.templates.filter((template) =>
			parts.some((part) => part.templateId === template.id)
		),
		pockets: data.pockets.filter(({ host }) => host.kind !== 'part' || !removed.has(host.partId))
	};
}

/** The template that makes a box like the enclosure, and the sizes that make it that one. */
export function enclosureTemplate(box: Enclosure): {
	readonly template: Template;
	readonly values: Readonly<Record<string, number>>;
} {
	const id = box.style === 'carton' ? 'carton' : 'mailer';
	return {
		template: TEMPLATES.find((template) => template.id === id)!,
		values: { L: box.length, W: box.width, H: box.height }
	};
}

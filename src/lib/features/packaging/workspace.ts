import { ARTWORK_TYPES } from '$lib/core/design/art.js';
import type { DesignState } from '$lib/core/design/types.js';
import type { Selection } from '$lib/core/design/workspace.js';
import type { SvgLabel } from '$lib/core/export/svg.js';
import type { SheetType, ToolPreset, Workspace } from '../workspaces.js';
import {
	pocketGroupBox,
	releaseSheet,
	removePocket,
	removePart,
	removePocketGroup,
	removeSupport,
	rotatePocket,
	rotatePocketGroup,
	setSheetType
} from './actions.js';
import { buildBoxedAssembly } from './enclosure-assembly.js';
import { enclosurePlanBounds, packagingAnnotations } from './enclosure.js';
import { createDefaultPackaging } from './defaults.js';
import { packagingHeaderNotes } from './gcode.js';
import { resolveSupportHeights } from './levels.js';
import { allGeometry } from './model.js';
import { importSvgOpenings } from './import.js';
import { PACKAGING_MATERIAL } from './material.js';
import { addPart, partBounds } from './parts.js';
import { parseTemplateFile, templateFor, TEMPLATES } from './templates.js';
import {
	addGraphic,
	graphicBounds,
	pruneGraphics,
	removeGraphic,
	sheetGraphics,
	sheetSurface,
	STICKER_PAPER,
	updateGraphic,
	usedArtwork,
	type GraphicDraft
} from './graphics.js';
import { matchInsertsToSheets, normalizePackaging } from './normalize.js';
import { CUTOUT_PRESETS, SUPPORT_PRESETS } from './presets.js';
import type { PackagingSheetType } from './types.js';
import { pocketSheetId } from './regions.js';
import { riserFlatBounds } from './supports.js';
import { validate } from './validation.js';
import { insertForSheet, insertOn, packagingData, packagingSheetView, withInsert } from './view.js';

/**
 * Openings are labelled at their top-left corner. An imported group is labelled
 * once, as a whole, rather than letter by letter.
 */
export function pocketLabels(design: DesignState, sheetId: string): (SvgLabel & { key: string })[] {
	const view = packagingSheetView(design, sheetId);
	const onSheet = view.pockets.filter((pocket) => pocketSheetId(view, pocket) === sheetId);
	const single = onSheet
		.filter((pocket) => !pocket.groupId)
		.map((pocket) => ({
			key: `pocket-${pocket.id}`,
			name: pocket.name,
			x: pocket.x + 5 + (pocket.labelOffset?.x ?? 0),
			y: pocket.y + pocket.h - 9 - (pocket.labelOffset?.y ?? 0)
		}));
	const groupsOnSheet = new Set(onSheet.map((pocket) => pocket.groupId));
	const groups = view.pocketGroups.flatMap((group) => {
		const box = groupsOnSheet.has(group.id) ? pocketGroupBox(design, group.id) : null;
		return box
			? [{ key: `group-${group.id}`, name: group.name, x: box.x + 5, y: box.y + box.h - 9 }]
			: [];
	});
	return [...single, ...groups];
}

/** A tray is named at the corner of its opening in the panel, as any other opening is. */
export function trayLabels(design: DesignState, sheetId: string): (SvgLabel & { key: string })[] {
	const view = packagingSheetView(design, sheetId);
	return view.supports
		.filter((support) => support.kind === 'tray' && support.insertId === sheetId)
		.map((tray) => ({
			key: `tray-${tray.id}`,
			name: tray.name,
			x: view.panelX + tray.assemblyX + 5,
			y: view.panelY + tray.assemblyY + tray.d - 9
		}));
}

/** Parts from templates are labelled inside the lower-left of their first panel, which is always board. */
export function partLabels(design: DesignState, sheetId: string): (SvgLabel & { key: string })[] {
	return packagingSheetView(design, sheetId)
		.parts.filter((part) => part.sheetId === sheetId)
		.map((part) => ({
			key: `part-${part.id}`,
			name: part.name,
			x: part.flatX + 5 + (part.turned ? -30 : 0) + (part.labelOffset?.x ?? 0),
			y: part.flatY + 6 - (part.labelOffset?.y ?? 0)
		}));
}

function labels(design: DesignState, sheetId: string): SvgLabel[] {
	const view = packagingSheetView(design, sheetId);
	return [
		...[...pocketLabels(design, sheetId), ...trayLabels(design, sheetId)].map(({ name, x, y }) => ({
			name,
			x,
			y
		})),
		...view.supports
			.filter((support) => support.sheetId === sheetId)
			.map((support) => {
				const bounds = riserFlatBounds(support, view);
				return {
					name: support.name,
					x: bounds.left + 5 + (support.labelOffset?.x ?? 0),
					y: bounds.top - 9 - (support.labelOffset?.y ?? 0)
				};
			}),
		...partLabels(design, sheetId).map(({ name, x, y }) => ({ name, x, y }))
	];
}

function selectionExists(design: DesignState, selection: Selection): boolean {
	const data = design.workspaces.packaging;
	if (!data) return false;
	if (selection.kind === 'pocket') return data.pockets.some((pocket) => pocket.id === selection.id);
	if (selection.kind === 'pocket-group') return pocketGroupBox(design, selection.id) !== null;
	if (selection.kind === 'enclosure') return insertOn(data, selection.id)?.enclosure != null;
	if (selection.kind === 'part') return data.parts.some((part) => part.id === selection.id);
	if (selection.kind === 'graphic') return data.graphics.some((item) => item.id === selection.id);
	if (selection.kind === 'support') {
		return data.supports.some((support) => support.id === selection.id);
	}
	return false;
}

/** Graphics turn, and imported openings and groups of them; a drawn opening keeps its shape. */
function canRotate(design: DesignState, selection: Selection): boolean {
	if (selection.kind === 'graphic') return true;
	if (selection.kind === 'pocket-group') return pocketGroupBox(design, selection.id) !== null;
	if (selection.kind !== 'pocket') return false;
	const pocket = design.workspaces.packaging?.pockets.find((item) => item.id === selection.id);
	return pocket?.shape === 'profile';
}

function rotateSelection(design: DesignState, selection: Selection, degrees: number): DesignState {
	if (selection.kind === 'pocket-group') return rotatePocketGroup(design, selection.id, degrees);
	if (selection.kind === 'pocket') return rotatePocket(design, selection.id, degrees);
	if (selection.kind === 'graphic') {
		const graphic = packagingData(design).graphics.find((item) => item.id === selection.id);
		const turned = ((graphic?.rotation ?? 0) + degrees + 360) % 360;
		return updateGraphic(design, selection.id, { rotation: turned });
	}
	return design;
}

function removeSelection(design: DesignState, selection: Selection): DesignState {
	if (selection.kind === 'pocket-group') return removePocketGroup(design, selection.id);
	if (selection.kind === 'pocket') return removePocket(design, selection.id);
	if (selection.kind === 'support') return removeSupport(design, selection.id);
	if (selection.kind === 'part') return removePart(design, selection.id);
	if (selection.kind === 'graphic') return removeGraphic(design, selection.id);
	if (selection.kind === 'enclosure') {
		return withInsert(design, selection.id, { enclosure: null });
	}
	return design;
}

/**
 * An opening is framed where it is drawn; a support on the sheet its net is cut
 * from, and a tray on its insert's panel too, by the opening it hangs in.
 */
function selectionBounds(design: DesignState, selection: Selection, sheetId: string) {
	const view = packagingSheetView(design, sheetId);
	if (selection.kind === 'graphic') {
		const graphic = view.graphics.find((item) => item.id === selection.id);
		return graphic ? graphicBounds(view, graphic, sheetId) : null;
	}
	if (selection.kind === 'enclosure') {
		return sheetId === selection.id ? enclosurePlanBounds(design, sheetId) : null;
	}
	if (selection.kind === 'pocket-group') {
		const member = view.pockets.find((pocket) => pocket.groupId === selection.id);
		const box =
			member && pocketSheetId(view, member) === sheetId
				? pocketGroupBox(design, selection.id)
				: null;
		return box ? { left: box.x, right: box.x + box.w, bottom: box.y, top: box.y + box.h } : null;
	}
	if (selection.kind === 'pocket') {
		const pocket = view.pockets.find((candidate) => candidate.id === selection.id);
		return pocket && pocketSheetId(view, pocket) === sheetId
			? { left: pocket.x, right: pocket.x + pocket.w, bottom: pocket.y, top: pocket.y + pocket.h }
			: null;
	}
	if (selection.kind === 'part') {
		const part = view.parts.find((candidate) => candidate.id === selection.id);
		return part?.sheetId === sheetId ? partBounds(view, part) : null;
	}
	const support = view.supports.find((candidate) => candidate.id === selection.id);
	if (!support) return null;
	if (support.sheetId === sheetId) return riserFlatBounds(support, view);
	if (support.kind !== 'tray' || sheetId !== support.insertId) return null;
	const left = view.panelX + support.assemblyX;
	const bottom = view.panelY + support.assemblyY;
	return { left, right: left + support.w, bottom, top: bottom + support.d };
}

const PACKAGING_SHEET_TYPES: readonly (SheetType & { readonly id: PackagingSheetType })[] = [
	{
		id: 'insert',
		label: 'Insert',
		description: 'A panel with openings. 3D shows it made up, with its trays and risers',
		icon: 'move_to_inbox'
	},
	{
		id: 'parts',
		label: 'Parts',
		description: 'Trays, risers, and loose parts. 3D shows the insert they go in',
		icon: 'stairs_2'
	},
	{
		id: 'box',
		label: 'Box',
		description: 'A box to cut and fold. 3D shows it on its own',
		icon: 'inventory_2'
	}
];

/** Graphics that need no file. */
export const GRAPHIC_PRESETS: readonly (ToolPreset & { readonly draft: GraphicDraft })[] = [
	{
		id: 'sticker',
		label: 'Sticker',
		description: 'A label on paper of its own',
		icon: 'circle',
		draft: {
			name: 'Sticker',
			source: { kind: 'text', text: 'Thank\nyou', color: '#17293b', font: 'rounded', bold: true },
			backing: STICKER_PAPER,
			aspect: 1
		}
	},
	{
		id: 'words',
		label: 'Printed text',
		description: 'A name or a message in one ink',
		icon: 'title',
		draft: {
			name: 'Text',
			source: { kind: 'text', text: 'Your brand', color: '#17293b', font: 'sans', bold: true },
			backing: null,
			aspect: 4
		}
	},
	{
		id: 'pattern',
		label: 'All-over print',
		description: 'A pattern or solid ink across the whole board',
		icon: 'grid_4x4',
		draft: {
			name: 'Pattern',
			source: { kind: 'pattern', pattern: 'dots', color: '#ffffff' },
			backing: null,
			aspect: 1,
			repeat: true
		}
	}
];

/** A graphic added to what a sheet is for, or `null` when the sheet has nothing to put it on. */
function placedGraphic(design: DesignState, sheetId: string, draft: GraphicDraft) {
	const surface = sheetSurface(design, sheetId);
	if (!surface) return null;
	const id = crypto.randomUUID();
	return {
		design: addGraphic(design, surface, draft, id),
		selection: { kind: 'graphic', id },
		notice: `Added ${draft.name}.`
	};
}

/** What adding a part hands back: the document showing the sheet it landed on, and the part selected. */
const placedPart = ({ design, part }: ReturnType<typeof addPart>) => ({
	design: { ...design, activeSheetId: part.sheetId },
	selection: { kind: 'part', id: part.id },
	notice: `Added ${part.name}.`
});

export const PACKAGING_WORKSPACE: Workspace<'packaging'> = {
	id: 'packaging',
	label: 'Folded Packaging',
	icon: 'inventory_2',
	sheetTypes: PACKAGING_SHEET_TYPES,
	dataScope: 'document',
	capabilities: { folding: true, assembly: true },
	// Board is creased and cut with a drag knife; supports cannot be routed.
	fabricationMode: 'knife',
	material: PACKAGING_MATERIAL,
	imports: [
		{
			id: 'svg',
			toolId: 'cutout',
			label: 'Import SVG',
			description: 'Opening shaped like a drawn outline',
			icon: 'upload_file',
			accept: '.svg,image/svg+xml',
			read: importSvgOpenings
		},
		{
			id: 'template',
			toolId: 'template',
			label: 'Open template',
			description: 'A box or insert style from a file',
			icon: 'upload_file',
			accept: '.json,.korcad-template.json,application/json',
			read(design, _sheetId, text) {
				const added = addPart(design, parseTemplateFile(text), () => crypto.randomUUID());
				return placedPart(added);
			}
		},
		{
			id: 'picture',
			toolId: 'graphic',
			label: 'Logo or picture',
			description: 'Artwork from a PNG, JPEG, WebP, or SVG file',
			icon: 'image',
			accept: ARTWORK_TYPES.join(','),
			readPicture(design, sheetId, artwork) {
				const draft: GraphicDraft = {
					name: artwork.name,
					source: { kind: 'image', artworkId: artwork.id, ink: null },
					backing: null,
					aspect: artwork.width / artwork.height
				};
				return (
					placedGraphic(design, sheetId, draft) ?? {
						design,
						selection: null,
						notice: 'Add something to this sheet first, for the artwork to go on.'
					}
				);
			}
		}
	],
	tools: [
		{
			id: 'cutout',
			label: 'Cutout',
			title: 'Draw a cutout',
			icon: 'activity_zone',
			presets: CUTOUT_PRESETS,
			unavailable: () => null
		},
		{
			id: 'support',
			label: 'Support',
			title: 'Draw a support',
			icon: 'brick',
			presets: SUPPORT_PRESETS,
			unavailable: (machine) =>
				machine.fabricationMode === 'router'
					? 'Supports are folded parts; switch to drag knife to add them'
					: null
		},
		{
			id: 'template',
			label: 'Template',
			title: 'Add a box or insert from a template',
			icon: 'inventory_2',
			presets: TEMPLATES.map((template) => ({
				id: template.id,
				label: template.name,
				description: template.description,
				icon: template.category === 'box' ? ('inventory_2' as const) : ('stairs_2' as const),
				gesture: 'place' as const
			})),
			unavailable: (machine) =>
				machine.fabricationMode === 'router'
					? 'Templates are folded parts; switch to drag knife to add them'
					: null
		},
		{
			id: 'graphic',
			label: 'Graphic',
			title: 'Add a sticker, print, or artwork',
			icon: 'image',
			presets: GRAPHIC_PRESETS.map(({ id, label, description, icon }) => ({
				id,
				label,
				description,
				icon,
				gesture: 'place' as const
			})),
			unavailable: () => null
		}
	],
	place(design, presetId) {
		const graphic = GRAPHIC_PRESETS.find((preset) => preset.id === presetId);
		if (graphic) return placedGraphic(design, design.activeSheetId, graphic.draft);
		const template = templateFor([], presetId);
		return template && placedPart(addPart(design, template, () => crypto.randomUUID()));
	},
	normalize: normalizePackaging,
	defaults: createDefaultPackaging,
	setSheetType,
	reconcile: (design) => pruneGraphics(resolveSupportHeights(matchInsertsToSheets(design))),
	geometry: allGeometry,
	validate,
	assembly(design, selection, view) {
		const support =
			selection?.kind === 'support'
				? packagingData(design).supports.find((item) => item.id === selection.id)
				: undefined;
		const insertId =
			support?.insertId ?? insertForSheet(design, design.activeSheetId)?.sheetId ?? null;
		return buildBoxedAssembly(design, support?.id ?? null, view, insertId);
	},
	gcodeOptions: (design, sheetId) => ({
		headerNotes: packagingHeaderNotes(packagingSheetView(design, sheetId))
	}),
	labels,
	annotations: packagingAnnotations,
	graphics: sheetGraphics,
	artwork: usedArtwork,
	selectionExists,
	canRotate,
	rotateSelection,
	removeSelection,
	selectionBounds,
	releaseSheet
};

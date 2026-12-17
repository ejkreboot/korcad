import { boxAround, rotatePoints, scaleBox, type ShapeBox } from '$lib/core/geometry/outline.js';
import { point, type Point } from '$lib/core/geometry/primitives.js';
import { boxedOutline } from '$lib/core/import/outlines.js';
import { round } from '$lib/core/units.js';
import type { DesignState, EntityGroup } from '$lib/core/design/types.js';
import type { DocumentHost } from '../workspaces.js';

export type { DocumentHost };
import { constrainSupportFlat, placeSupport } from './placement.js';
import type {
	Product,
	BoardTypeId,
	Enclosure,
	GraphicSurface,
	Insert,
	PackagingData,
	Pocket,
	RegionRef,
	Support
} from './types.js';
import { withBoardType } from './boards.js';
import { createPocket } from './defaults.js';
import { sizePanelToEnclosure } from './enclosure.js';
import { openingFor, productOpening } from './products.js';
import type { PanelChange } from './manipulation.js';
import { pocketSheetId, sameRegion } from './hosts.js';
import { addPart, dropParts, enclosureTemplate, reshapePart, updatePart } from './parts.js';
import {
	addGraphic,
	fillSurface,
	moveGraphicTo,
	placeGraphic,
	removeGraphic,
	reorderGraphic,
	updateGraphic,
	type GraphicDraft
} from './graphics.js';
import { hostFor } from './regions.js';
import { cutoutPoints, openingOutline } from './geometry.js';
import {
	packagingData,
	packagingSheetView,
	packagingView,
	withInsert,
	withPackaging,
	type PackagingView
} from './view.js';

/**
 * Packaging's verbs. Each is a pure change to the document; `packagingActions`
 * binds them to the editor's one update primitive so a component can call
 * `actions.addPocket(pocket)` and get one undo step.
 */

/** Room left round a product unless asked for otherwise, in millimetres. */
export const DEFAULT_EASE = 1;

/** The selection kinds packaging gives its entities. */
export type PackagingSelectionKind =
	'pocket' | 'pocket-group' | 'support' | 'part' | 'enclosure' | 'graphic';

// Group membership is fixed when an opening is made.
const mapPockets = (design: DesignState, id: string, values: Partial<Pocket>) =>
	withPackaging(design, (data) => ({
		...data,
		pockets: data.pockets.map((pocket) =>
			pocket.id === id ? { ...pocket, ...values, groupId: pocket.groupId } : pocket
		)
	}));

/** Fields that decide where an opening's outline lies on its sheet. */
const PLACEMENT_KEYS: readonly (keyof Pocket)[] = [
	'x',
	'y',
	'w',
	'h',
	'shape',
	'profile',
	'cornerRadius',
	'pulls',
	'pullDiameter'
];

/**
 * The openings `ids` name, each given to what it now lies on: a part when it
 * lies wholly on that part's net, the sheet's stock otherwise. An imported
 * group is one drawing, so it goes to one owner as a whole.
 */
function rehost(design: DesignState, ids: ReadonlySet<string>): DesignState {
	const view = packagingView(design);
	const moved = view.pockets.filter((pocket) => ids.has(pocket.id));
	const hosts = new Map<string, RegionRef>();
	const units = new Map<string, Pocket[]>();
	for (const pocket of moved) {
		const unit = pocket.groupId ? `group:${pocket.groupId}` : `pocket:${pocket.id}`;
		units.set(unit, [...(units.get(unit) ?? []), pocket]);
	}
	for (const members of units.values()) {
		const sheetId = pocketSheetId(view, members[0]!);
		if (!sheetId) continue;
		const group = members[0]!.groupId;
		const all = group ? view.pockets.filter((pocket) => pocket.groupId === group) : members;
		const host = hostFor(view, sheetId, all.map(openingOutline));
		for (const pocket of all) hosts.set(pocket.id, host);
	}
	return withPackaging(design, (data) => ({
		...data,
		pockets: data.pockets.map((pocket) => {
			const host = hosts.get(pocket.id);
			return host && !sameRegion(host, pocket.host) ? { ...pocket, host } : pocket;
		})
	}));
}

const movesOutline = (values: Partial<Pocket>) => PLACEMENT_KEYS.some((key) => key in values);

/** Packaging data without the groups that no longer have a member. */
const pruneGroups = (data: PackagingData): PackagingData => {
	const used = new Set(data.pockets.map((pocket) => pocket.groupId));
	return { ...data, pocketGroups: data.pocketGroups.filter((group) => used.has(group.id)) };
};

/**
 * Supports changed by `update`, with the openings cut into each carried by
 * however far its net moved on the sheet, so an opening stays where it was
 * drawn on the part.
 */
const mapSupports = (design: DesignState, update: (support: Support) => Support) =>
	withPackaging(design, (data) => {
		const supports = data.supports.map(update);
		const shifts = new Map<string, Point>();
		supports.forEach((next, index) => {
			const before = data.supports[index]!;
			const dx = next.flatX - before.flatX;
			const dy = next.flatY - before.flatY;
			if (dx || dy) shifts.set(next.id, point(dx, dy));
		});
		if (!shifts.size) return { ...data, supports };
		return {
			...data,
			supports,
			pockets: data.pockets.map((pocket) => {
				const shift = pocket.host.kind === 'support' ? shifts.get(pocket.host.supportId) : null;
				return shift
					? { ...pocket, x: round(pocket.x + shift.x), y: round(pocket.y + shift.y) }
					: pocket;
			})
		};
	});

/** Packaging data without the supports `gone` names, or the openings cut into them. */
const dropSupports = (data: PackagingData, gone: (support: Support) => boolean): PackagingData => {
	const removed = new Set(data.supports.filter(gone).map((support) => support.id));
	return pruneGroups({
		...data,
		supports: data.supports.filter((support) => !removed.has(support.id)),
		pockets: data.pockets.filter(
			({ host }) => host.kind !== 'support' || !removed.has(host.supportId)
		)
	});
};

export function setPackagingValues(
	design: DesignState,
	values: Partial<PackagingData>
): DesignState {
	return withPackaging(design, (data) => ({ ...data, ...values }));
}

export function addPocket(design: DesignState, pocket: Pocket): DesignState {
	return withPackaging(design, (data) => ({ ...data, pockets: [...data.pockets, pocket] }));
}

export function updatePocket(
	design: DesignState,
	id: string,
	values: Partial<Pocket>
): DesignState {
	const next = mapPockets(design, id, values);
	return movesOutline(values) ? rehost(next, new Set([id])) : next;
}

export function removePocket(design: DesignState, id: string): DesignState {
	return withPackaging(design, (data) =>
		pruneGroups({ ...data, pockets: data.pockets.filter((pocket) => pocket.id !== id) })
	);
}

// ---- imported groups ------------------------------------------------------

export type PocketChange = { readonly id: string; readonly values: Partial<Pocket> };

export function updatePockets(design: DesignState, changes: readonly PocketChange[]): DesignState {
	const next = changes.reduce((current, { id, values }) => mapPockets(current, id, values), design);
	const moved = changes.filter(({ values }) => movesOutline(values)).map(({ id }) => id);
	return moved.length ? rehost(next, new Set(moved)) : next;
}

export function findPocketGroup(design: DesignState, id: string): EntityGroup | null {
	return design.workspaces.packaging?.pocketGroups.find((group) => group.id === id) ?? null;
}

/** The openings imported as a group. */
export function pocketGroupMembers(design: DesignState, id: string): Pocket[] {
	return (design.workspaces.packaging?.pockets ?? []).filter((pocket) => pocket.groupId === id);
}

/** The box around a group's openings, or `null` when it has none. */
export function pocketGroupBox(design: DesignState, id: string): ShapeBox | null {
	return boxAround(pocketGroupMembers(design, id));
}

/**
 * Where each opening goes when its group is scaled by `factor` about `anchor`
 * and then moved by `offset`, from the openings as they were when a gesture
 * began, so a drag never compounds.
 */
export function pocketGroupChanges(
	members: readonly Pocket[],
	anchor: Point,
	factor: number,
	offset: Point = { x: 0, y: 0 }
): PocketChange[] {
	return members.map((pocket) => {
		const box = scaleBox(pocket, anchor, factor);
		return {
			id: pocket.id,
			values: {
				x: round(box.x + offset.x),
				y: round(box.y + offset.y),
				w: box.w,
				h: box.h,
				cornerRadius: round(pocket.cornerRadius * factor)
			}
		};
	});
}

/** Scales a group of openings by `factor` about its lower-left corner. */
export function scalePocketGroup(design: DesignState, id: string, factor: number): DesignState {
	const box = pocketGroupBox(design, id);
	if (!box || !Number.isFinite(factor) || factor <= 0) return design;
	return updatePockets(design, pocketGroupChanges(pocketGroupMembers(design, id), box, factor));
}

/** Moves a group of openings so its lower-left corner is at `x`, `y`. */
export function movePocketGroup(
	design: DesignState,
	id: string,
	x: number,
	y: number
): DesignState {
	const box = pocketGroupBox(design, id);
	if (!box || !Number.isFinite(x) || !Number.isFinite(y)) return design;
	return updatePockets(
		design,
		pocketGroupChanges(pocketGroupMembers(design, id), box, 1, { x: x - box.x, y: y - box.y })
	);
}

/**
 * Where each opening goes when its group turns `degrees` counter-clockwise
 * about `pivot`: its outline turns vertex by vertex and is boxed again, so the
 * group's box is read afresh from its openings.
 */
export function pocketGroupRotationChanges(
	members: readonly Pocket[],
	pivot: Point,
	degrees: number
): PocketChange[] {
	return members.map((pocket) => {
		const { fractions, ...box } = boxedOutline(rotatePoints(cutoutPoints(pocket), pivot, degrees));
		return { id: pocket.id, values: { ...box, shape: 'profile', profile: fractions } };
	});
}

/** Turns a group of openings `degrees` counter-clockwise about the centre of its box. */
export function rotatePocketGroup(design: DesignState, id: string, degrees: number): DesignState {
	const box = pocketGroupBox(design, id);
	if (!box || !Number.isFinite(degrees) || degrees % 360 === 0) return design;
	const pivot = point(box.x + box.w / 2, box.y + box.h / 2);
	return updatePockets(
		design,
		pocketGroupRotationChanges(pocketGroupMembers(design, id), pivot, degrees)
	);
}

/**
 * Turns an imported opening `degrees` counter-clockwise about the centre of its
 * box. Only an imported outline turns: a drawn opening is kept to its shape.
 */
export function rotatePocket(design: DesignState, id: string, degrees: number): DesignState {
	const pocket = design.workspaces.packaging?.pockets.find((candidate) => candidate.id === id);
	if (pocket?.shape !== 'profile' || !Number.isFinite(degrees) || degrees % 360 === 0) {
		return design;
	}
	const pivot = point(pocket.x + pocket.w / 2, pocket.y + pocket.h / 2);
	return updatePockets(design, pocketGroupRotationChanges([pocket], pivot, degrees));
}

export function renamePocketGroup(design: DesignState, id: string, name: string): DesignState {
	return withPackaging(design, (data) => ({
		...data,
		pocketGroups: data.pocketGroups.map((group) => (group.id === id ? { ...group, name } : group))
	}));
}

/** Deletes a group of openings with its members. */
export function removePocketGroup(design: DesignState, id: string): DesignState {
	return withPackaging(design, (data) =>
		pruneGroups({ ...data, pockets: data.pockets.filter((pocket) => pocket.groupId !== id) })
	);
}

/** Adds an imported group and its openings. */
export function addPocketGroup(
	design: DesignState,
	group: EntityGroup,
	members: readonly Pocket[]
): DesignState {
	return withPackaging(design, (data) => ({
		...data,
		pockets: [...data.pockets, ...members.map((pocket) => ({ ...pocket, groupId: group.id }))],
		pocketGroups: [...data.pocketGroups, group]
	}));
}

/**
 * Adds a support, finding room for its net. A tray is drawn on the panel but
 * cut from a parts sheet, so placement may add a sheet.
 */
export function addSupport(
	design: DesignState,
	support: Support,
	newId: () => string
): DesignState {
	const placement =
		support.kind === 'tray' ? placeSupport(support, packagingSheetView(design), newId) : null;
	const placed = placement
		? { ...support, sheetId: placement.sheetId, flatX: placement.flatX, flatY: placement.flatY }
		: support;
	const next = withPackaging(design, (data) => ({ ...data, supports: [...data.supports, placed] }));
	return placement?.newSheet ? { ...next, sheets: [...next.sheets, placement.newSheet] } : next;
}

export function updateSupport(
	design: DesignState,
	id: string,
	values: Partial<Support>
): DesignState {
	return mapSupports(design, (support) =>
		support.id === id ? { ...support, ...values } : support
	);
}

/** Like `updateSupport`, but keeps the resulting net on its sheet. */
export function resizeSupport(
	design: DesignState,
	id: string,
	values: Partial<Support>
): DesignState {
	const view = packagingSheetView(design);
	return mapSupports(design, (support) => {
		if (support.id !== id) return support;
		const next = { ...support, ...values };
		return { ...next, ...constrainSupportFlat(next, view) };
	});
}

/** Deletes a support with the openings cut into it. */
export function removeSupport(design: DesignState, id: string): DesignState {
	return withPackaging(design, (data) => dropSupports(data, (support) => support.id === id));
}

/** Packaging data without an insert: its panel, the openings in it, and its supports wherever they are cut. */
const dropInsert = (data: PackagingData, insertId: string): PackagingData => {
	const kept = dropSupports(data, (support) => support.insertId === insertId);
	return pruneGroups({
		...kept,
		inserts: kept.inserts.filter((insert) => insert.sheetId !== insertId),
		pockets: kept.pockets.filter(({ host }) => host.kind !== 'panel' || host.sheetId !== insertId)
	});
};

/** Everything cut from a sheet goes with it, with the openings in each, and its insert's supports. */
export function releaseSheet(design: DesignState, sheetId: string): DesignState {
	return withPackaging(design, (data) => {
		const kept = dropParts(
			dropSupports(dropInsert(data, sheetId), (support) => support.sheetId === sheetId),
			(part) => part.sheetId === sheetId
		);
		return pruneGroups({
			...kept,
			pockets: kept.pockets.filter(({ host }) => host.kind !== 'stock' || host.sheetId !== sheetId)
		});
	});
}

/**
 * Makes a sheet another type. One that becomes an insert is given a panel as
 * the document is reconciled; one that stops being one loses its insert, but
 * keeps the parts that are cut from it.
 */
export function setSheetType(design: DesignState, sheetId: string, type: string): DesignState {
	const sheets = design.sheets.map((sheet) => (sheet.id === sheetId ? { ...sheet, type } : sheet));
	const next = { ...design, sheets };
	return type === 'insert' ? next : withPackaging(next, (data) => dropInsert(data, sheetId));
}

/**
 * Adds a product, with an opening for it in the middle of the panel. A design
 * with no insert has nowhere to open, so only the product is added.
 */
export function addProduct(design: DesignState, product: Product, pocketId: string): DesignState {
	const { insertId, panelX, panelY, panelW, panelH } = packagingView(design);
	if (!insertId) {
		return withPackaging(design, (data) => ({ ...data, products: [...data.products, product] }));
	}
	const middle = { x: panelX + panelW / 2 - 0.5, y: panelY + panelH / 2, w: 1, h: 0 };
	const pocket = createPocket({
		id: pocketId,
		name: product.name,
		host: { kind: 'panel', sheetId: insertId },
		productId: product.id,
		wallDepth: 0,
		...openingFor(product, middle)
	});
	return withPackaging(design, (data) => ({
		...data,
		products: [...data.products, product],
		pockets: [...data.pockets, pocket]
	}));
}

/** Changes a product, and the openings and trays that hold it with it when its plan does. */
export function updateProduct(
	design: DesignState,
	id: string,
	values: Partial<Omit<Product, 'id'>>
): DesignState {
	const was = packagingData(design).products.find((product) => product.id === id);
	if (!was) return design;
	const product = { ...was, ...values };
	const changed = withPackaging(design, (data) => ({
		...data,
		products: data.products.map((item) => (item.id === id ? product : item))
	}));
	const reshaped = (['length', 'width', 'ease', 'shape', 'outline'] as const).some(
		(key) => product[key] !== was[key]
	);
	if (!reshaped || !(product.length > 0 && product.width > 0)) return changed;
	const refitted = withPackaging(changed, (data) => ({
		...data,
		supports: data.supports.map((tray) => {
			if (tray.productId !== id) return tray;
			const { w, h } = productOpening(
				{ ...product, shape: 'box' },
				tray.w >= tray.d !== product.length >= product.width
			);
			return {
				...tray,
				w,
				d: h,
				assemblyX: round(tray.assemblyX + (tray.w - w) / 2),
				assemblyY: round(tray.assemblyY + (tray.d - h) / 2)
			};
		})
	}));
	return updatePockets(
		refitted,
		packagingData(refitted)
			.pockets.filter((pocket) => pocket.productId === id)
			.map((pocket) => ({ id: pocket.id, values: openingFor(product, pocket) }))
	);
}

/** Takes a product out. Its openings stay, holding nothing, since they may have been worked on. */
export function removeProduct(design: DesignState, id: string): DesignState {
	return withPackaging(design, (data) => ({
		...data,
		products: data.products.filter((product) => product.id !== id),
		supports: data.supports.map((tray) =>
			tray.productId === id ? { ...tray, productId: null } : tray
		),
		pockets: data.pockets.map((pocket) =>
			pocket.productId === id ? { ...pocket, productId: null } : pocket
		)
	}));
}

/** Deletes a part made from a template, with the openings cut into it. */
export function removePart(design: DesignState, id: string): DesignState {
	return withPackaging(design, (data) => pruneGroups(dropParts(data, (part) => part.id === id)));
}

const selectedId = (host: DocumentHost, kind: PackagingSelectionKind): string | null =>
	host.selection?.kind === kind ? host.selection.id : null;

/** Packaging's verbs bound to an editor, for components. */
export function packagingActions(host: DocumentHost) {
	return {
		/** The active sheet as packaging sees it, with the insert it or the selected support is about. */
		get view(): PackagingView {
			const support = selectedId(host, 'support');
			const insertId = packagingData(host.design).supports.find(
				(item) => item.id === support
			)?.insertId;
			return packagingSheetView(host.design, host.design.activeSheetId, insertId);
		},
		get selectedPocketId() {
			return selectedId(host, 'pocket');
		},
		get selectedSupportId() {
			return selectedId(host, 'support');
		},
		/** The selected imported group, with its openings and the box around them. */
		get selectedPocketGroup(): { group: EntityGroup; members: Pocket[]; box: ShapeBox } | null {
			const id = selectedId(host, 'pocket-group');
			const group = id ? findPocketGroup(host.design, id) : null;
			const members = id ? pocketGroupMembers(host.design, id) : [];
			const box = boxAround(members);
			return group && box ? { group, members, box } : null;
		},

		setPackaging<K extends keyof PackagingData>(key: K, value: PackagingData[K]) {
			host.update((design) => setPackagingValues(design, { [key]: value }));
		},
		/** Changes a setting of the insert being worked on. */
		setInsert<K extends keyof Omit<Insert, 'sheetId'>>(key: K, value: Insert[K]) {
			const { insertId } = this.view;
			host.update((design) => withInsert(design, insertId, { [key]: value }));
		},
		get enclosureSelected() {
			return selectedId(host, 'enclosure') !== null;
		},
		/** Cuts the insert from another type of board, at its nominal thickness. */
		setBoardType(id: BoardTypeId) {
			host.update((design) => withBoardType(design, id));
		},
		setBoardColor(face: 'outside' | 'inside', color: string) {
			host.update((design) =>
				withPackaging(design, (data) => ({ ...data, board: { ...data.board, [face]: color } }))
			);
		},
		/** Changes the box the insert goes in, or takes it away with `null`. */
		setEnclosure(enclosure: Enclosure | null) {
			const { insertId } = this.view;
			host.update((design) => withInsert(design, insertId, { enclosure }));
		},
		sizePanelToEnclosure() {
			const { insertId } = this.view;
			host.update((design) => sizePanelToEnclosure(design, insertId));
		},
		/** Selects an opening, or the group it was imported with. */
		selectPocket(id: string | null) {
			const pocket = host.design.workspaces.packaging?.pockets.find((p) => p.id === id);
			if (pocket?.groupId) host.select({ kind: 'pocket-group', id: pocket.groupId });
			else host.select(id === null ? null : { kind: 'pocket', id });
		},
		selectPocketGroup(id: string) {
			host.select({ kind: 'pocket-group', id });
		},
		rotatePocket(id: string, degrees: number) {
			host.update((design) => rotatePocket(design, id, degrees));
		},
		scalePocketGroup(id: string, factor: number) {
			host.update((design) => scalePocketGroup(design, id, factor));
		},
		movePocketGroup(id: string, x: number, y: number) {
			host.update((design) => movePocketGroup(design, id, x, y));
		},
		rotatePocketGroup(id: string, degrees: number) {
			host.update((design) => rotatePocketGroup(design, id, degrees));
		},
		renamePocketGroup(id: string, name: string) {
			host.update((design) => renamePocketGroup(design, id, name));
		},
		removePocketGroup(id: string) {
			host.update((design) => removePocketGroup(design, id));
		},
		previewPockets(changes: readonly PocketChange[]) {
			host.preview((design) => updatePockets(design, changes));
		},
		selectSupport(id: string | null) {
			host.select(id === null ? null : { kind: 'support', id });
		},

		/** Adds an opening and selects it. */
		addPocket(pocket: Pocket) {
			host.update((design) => addPocket(design, pocket));
			host.select({ kind: 'pocket', id: pocket.id });
		},
		updatePocket(id: string, values: Partial<Pocket>) {
			host.update((design) => updatePocket(design, id, values));
		},
		removePocket(id: string) {
			host.update((design) => removePocket(design, id));
		},

		/** Adds a support, placing its net, and selects it. */
		addSupport(support: Support) {
			host.update((design) => addSupport(design, support, () => crypto.randomUUID()));
			host.select({ kind: 'support', id: support.id });
		},
		updateSupport(id: string, values: Partial<Support>) {
			host.update((design) => updateSupport(design, id, values));
		},
		resizeSupport(id: string, values: Partial<Support>) {
			host.update((design) => resizeSupport(design, id, values));
		},
		removeSupport(id: string) {
			host.update((design) => removeSupport(design, id));
		},

		addProduct() {
			const product: Product = {
				id: crypto.randomUUID(),
				name: `Product ${packagingData(host.design).products.length + 1}`,
				shape: 'box',
				outline: null,
				length: 100,
				width: 60,
				height: 40,
				ease: DEFAULT_EASE
			};
			host.update((design) => addProduct(design, product, crypto.randomUUID()));
		},
		updateProduct(id: string, values: Parameters<typeof updateProduct>[2]) {
			host.update((design) => updateProduct(design, id, values));
		},
		removeProduct(id: string) {
			host.update((design) => removeProduct(design, id));
		},
		get selectedPartId() {
			return selectedId(host, 'part');
		},
		selectPart(id: string) {
			host.select({ kind: 'part', id });
		},
		updatePart(id: string, values: Parameters<typeof updatePart>[2]) {
			host.update((design) => updatePart(design, id, values));
		},
		reshapePart(id: string, values: Parameters<typeof reshapePart>[2]) {
			host.update((design) => reshapePart(design, id, values));
		},
		previewPart(id: string, values: Parameters<typeof updatePart>[2]) {
			host.preview((design) => updatePart(design, id, values));
		},
		removePart(id: string) {
			host.update((design) => removePart(design, id));
		},
		get selectedGraphicId() {
			return selectedId(host, 'graphic');
		},
		selectGraphic(id: string) {
			host.select({ kind: 'graphic', id });
		},
		/** Adds a graphic to a surface and selects it. */
		addGraphic(surface: GraphicSurface, draft: GraphicDraft) {
			const id = crypto.randomUUID();
			host.update((design) => addGraphic(design, surface, draft, id));
			host.select({ kind: 'graphic', id });
		},
		updateGraphic(id: string, values: Parameters<typeof updateGraphic>[2]) {
			host.update((design) => updateGraphic(design, id, values));
		},
		previewGraphic(id: string, values: Parameters<typeof updateGraphic>[2]) {
			host.preview((design) => updateGraphic(design, id, values));
		},
		/** Previews a graphic with its middle at a point of a sheet, on whatever board is there. */
		previewGraphicAt(id: string, sheetId: string, at: Point) {
			host.preview((design) => placeGraphic(design, id, sheetId, at));
		},
		moveGraphicTo(id: string, surface: GraphicSurface) {
			host.update((design) => moveGraphicTo(design, id, surface));
		},
		fillSurface(id: string) {
			host.update((design) => fillSurface(design, id));
		},
		reorderGraphic(id: string, by: 1 | -1) {
			host.update((design) => reorderGraphic(design, id, by));
		},
		removeGraphic(id: string) {
			host.update((design) => removeGraphic(design, id));
		},
		/** Adds the enclosing box itself as a part to cut, and selects it. */
		cutEnclosure(box: Enclosure) {
			const { template, values } = enclosureTemplate(box);
			const added = addPart(host.design, template, () => crypto.randomUUID(), values);
			host.update(() => ({ ...added.design, activeSheetId: added.part.sheetId }));
			host.select({ kind: 'part', id: added.part.id });
		},

		previewPanel({ insert, pockets }: PanelChange) {
			const { insertId } = this.view;
			host.preview((design) => {
				const next = withInsert(design, insertId, insert);
				return pockets ? setPackagingValues(next, { pockets }) : next;
			});
		},
		previewPocket(id: string, values: Partial<Pocket>) {
			host.preview((design) => updatePocket(design, id, values));
		},
		previewSupport(id: string, values: Partial<Support>) {
			host.preview((design) => updateSupport(design, id, values));
		}
	};
}

export type PackagingActions = ReturnType<typeof packagingActions>;

import { sheetView } from '$lib/core/design/machine.js';
import type { DesignState, SheetView } from '$lib/core/design/types.js';
import { createInsert } from './defaults.js';
import type { Insert, PackagingData, RegionRef, Support } from './types.js';

type InsertSettings = Omit<Insert, 'sheetId'>;

/**
 * The document as packaging sees it from one sheet: the generic sheet view —
 * stock, that sheet's machine, the sheet list — plus the packaging data and the
 * one insert in question, read flat, so that geometry, level, and validation
 * functions can each name exactly the fields they depend on.
 */
export type PackagingView = SheetView &
	PackagingData &
	InsertSettings & {
		/** The insert those settings are of, named by its sheet; `null` when there is none. */
		readonly insertId: string | null;
	};

/**
 * The packaging data of a document.
 *
 * Throws when there is none. Every packaging entry point is only reached for a
 * document with a packaging sheet, and normalization gives such a document its
 * data, so a missing namespace here is a programming error rather than a state
 * to render around.
 */
export function packagingData(design: DesignState): PackagingData {
	const data = design.workspaces.packaging;
	if (!data) throw new Error('This design has no packaging workspace');
	return data;
}

export const insertOn = (
	{ inserts }: Pick<PackagingData, 'inserts'>,
	sheetId: string | null
): Insert | null => inserts.find((insert) => insert.sheetId === sheetId) ?? null;

/**
 * The insert a sheet is about: the one cut from it, or the one its trays and
 * risers go with, or for a sheet of parts with none yet, the first there is. A
 * box is about no insert.
 */
export function insertForSheet(design: DesignState, sheetId: string): Insert | null {
	const data = packagingData(design);
	const own = insertOn(data, sheetId);
	if (own) return own;
	const support = data.supports.find((item) => item.sheetId === sheetId);
	if (support) return insertOn(data, support.insertId);
	const type = design.sheets.find((sheet) => sheet.id === sheetId)?.type;
	return type === 'box' ? null : (data.inserts[0] ?? null);
}

const settingsOf = (
	insert: Insert | null
): Pick<PackagingView, 'insertId' | keyof InsertSettings> => {
	// A sheet that is about no insert is seen with one that has no panel at all.
	const { sheetId, ...settings } = insert ?? { ...createInsert(''), panelW: 0, panelH: 0 };
	return { ...settings, insertId: insert ? sheetId : null };
};

/**
 * Packaging's view of one sheet, on that sheet's machine. Defaults to the
 * active sheet, and to the insert that sheet is about.
 */
export function packagingSheetView(
	design: DesignState,
	sheetId: string = design.activeSheetId,
	insertId?: string
): PackagingView {
	const data = packagingData(design);
	const insert = (insertId && insertOn(data, insertId)) || insertForSheet(design, sheetId);
	return { ...sheetView(design, sheetId), ...data, ...settingsOf(insert) };
}

/** The same view with the settings of another of the document's inserts. */
export const viewOfInsert = (view: PackagingView, insertId: string | null): PackagingView =>
	insertId === view.insertId ? view : { ...view, ...settingsOf(insertOn(view, insertId)) };

/** The insert a region belongs to, when it is part of one. */
export function regionInsertId(
	view: Pick<PackagingView, 'supports'>,
	ref: RegionRef
): string | null {
	if (ref.kind === 'panel') return ref.sheetId;
	if (ref.kind !== 'support') return null;
	return view.supports.find((support) => support.id === ref.supportId)?.insertId ?? null;
}

/**
 * The document as packaging sees it when a question spans a whole insert
 * rather than one sheet: how high its panel stands, whether supports fit under
 * it, whether it goes in its box. Defaults to the insert the active sheet is about.
 *
 * Those answers depend on the machine — a routed panel does not fold, so its
 * walls do not hold it up — and packaging answers them on the machine of the
 * insert's own sheet. Validation rejects an insert whose sheets disagree on
 * fabrication mode, so for any document that can be exported the choice of
 * sheet does not change the answer.
 */
export function packagingView(
	design: DesignState,
	insertId: string | null = insertForSheet(design, design.activeSheetId)?.sheetId ?? null
): PackagingView {
	return insertId
		? packagingSheetView(design, insertId, insertId)
		: viewOfInsert(packagingSheetView(design), null);
}

/** The supports of the insert a view is of. */
export const insertSupports = (
	view: Pick<PackagingView, 'supports' | 'insertId'>
): readonly Support[] => view.supports.filter((support) => support.insertId === view.insertId);

/** The document with its packaging data replaced. */
export function withPackaging(
	design: DesignState,
	update: (data: PackagingData) => PackagingData
): DesignState {
	return {
		...design,
		workspaces: { ...design.workspaces, packaging: update(packagingData(design)) }
	};
}

/** The document with one insert's settings changed. */
export const withInsert = (
	design: DesignState,
	insertId: string | null,
	values: Partial<InsertSettings>
): DesignState =>
	withPackaging(design, (data) => ({
		...data,
		inserts: data.inserts.map((insert) =>
			insert.sheetId === insertId ? { ...insert, ...values } : insert
		)
	}));

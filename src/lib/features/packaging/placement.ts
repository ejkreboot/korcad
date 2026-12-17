import { DEFAULT_MACHINE_PROFILE_ID } from '$lib/core/design/defaults.js';
import { round } from '$lib/core/units.js';
import type { Sheet, SheetSize } from '$lib/core/design/types.js';
import type { PackagingSheetType, Support } from './types.js';
import type { PackagingView } from './view.js';
import { nextSheetName } from '$lib/core/design/sheets.js';
import { perimeterBounds, type PerimeterSettings } from './perimeter.js';
import { riserFlatBounds, type SupportSettings } from './supports.js';
import { layOutPart } from './template-net.js';
import { templateFor } from './templates.js';

/** Clear border kept around a sheet when auto-placing a net. */
export const PLACEMENT_MARGIN = 6.35;
const MARGIN = PLACEMENT_MARGIN;
/** Search resolution when looking for free space. */
const STEP = 12.7;

export type PlacementSettings = SupportSettings &
	PerimeterSettings &
	SheetSize &
	Pick<PackagingView, 'sheets' | 'activeSheetId' | 'supports' | 'parts' | 'templates' | 'inserts'>;

export type Placement = {
	readonly sheetId: string;
	readonly flatX: number;
	readonly flatY: number;
	/** Set when no existing sheet had room and a new one must be added. */
	readonly newSheet?: Sheet;
};

type Box = {
	readonly left: number;
	readonly right: number;
	readonly bottom: number;
	readonly top: number;
};

/**
 * Where on the packaging sheets, the active one first, a net of these bounds has
 * room. Nets may not overlap each other or an insert's blank, because they are
 * cut from the same stock. `except` names the net being placed, which is not
 * in its own way, and `avoid` a type of sheet it has no business on.
 */
export function freeSpot(
	bounds: Box,
	design: PlacementSettings,
	except: string,
	avoid?: PackagingSheetType
): { readonly sheetId: string; readonly left: number; readonly bottom: number } | null {
	const { sheetWidth, sheetHeight } = design;
	const width = bounds.right - bounds.left;
	const height = bounds.top - bounds.bottom;

	// Only packaging sheets hold nets; another workspace's sheet is not free stock.
	const packagingSheets = design.sheets.filter(
		(sheet) => sheet.workspace === 'packaging' && sheet.type !== avoid
	);
	const sheets = [
		...packagingSheets.filter((sheet) => sheet.id === design.activeSheetId),
		...packagingSheets.filter((sheet) => sheet.id !== design.activeSheetId)
	];
	for (const sheet of sheets) {
		const obstacles: Box[] = [
			...design.supports
				.filter((other) => other.sheetId === sheet.id && other.id !== except)
				.map((other) => riserFlatBounds(other, design)),
			...design.parts
				.filter((other) => other.sheetId === sheet.id && other.id !== except)
				.flatMap((other) => {
					const layout = layOutPart(other, templateFor(design.templates, other.templateId), design);
					return layout.ok ? [layout.bounds] : [];
				}),
			...design.inserts
				.filter((insert) => insert.sheetId === sheet.id)
				.map((insert) => perimeterBounds({ ...design, ...insert }))
		];
		const fitsAt = (left: number, bottom: number): boolean =>
			left + width <= sheetWidth - MARGIN &&
			bottom + height <= sheetHeight - MARGIN &&
			obstacles.every(
				(obstacle) =>
					left + width <= obstacle.left ||
					left >= obstacle.right ||
					bottom + height <= obstacle.bottom ||
					bottom >= obstacle.top
			);
		for (let bottom = MARGIN; bottom + height <= sheetHeight; bottom += STEP) {
			for (let left = MARGIN; left + width <= sheetWidth; left += STEP) {
				if (fitsAt(left, bottom)) return { sheetId: sheet.id, left, bottom };
			}
		}
	}
	return null;
}

/**
 * Finds free space for a support's unfolded net, preferring the active sheet.
 * If nothing fits, a new sheet of parts is proposed.
 */
export function placeSupport(
	support: Support,
	design: PlacementSettings,
	makeSheetId: () => string
): Placement {
	const local = { ...support, flatX: 0, flatY: 0 };
	const localBounds = riserFlatBounds(local, design);
	const spot = freeSpot(localBounds, design, support.id, 'box');
	if (spot) {
		return {
			sheetId: spot.sheetId,
			flatX: round(spot.left - localBounds.left),
			flatY: round(spot.bottom - localBounds.bottom)
		};
	}

	// A net that will not fit gets a new sheet cut on the same machine as the
	// one it was drawn from; nothing about the part has changed.
	const newSheet: Sheet = {
		id: makeSheetId(),
		name: nextSheetName(design.sheets),
		workspace: 'packaging',
		type: 'parts',
		machineProfileId:
			design.sheets.find((sheet) => sheet.id === design.activeSheetId)?.machineProfileId ??
			design.sheets[0]?.machineProfileId ??
			DEFAULT_MACHINE_PROFILE_ID
	};
	return {
		sheetId: newSheet.id,
		flatX: round(MARGIN - localBounds.left),
		flatY: round(MARGIN - localBounds.bottom),
		newSheet
	};
}

/** Nudges a support's net back onto the sheet if a resize pushed it off. */
export function constrainSupportFlat(
	support: Support,
	design: SupportSettings & SheetSize
): Pick<Support, 'flatX' | 'flatY'> {
	let flatX = support.flatX;
	let flatY = support.flatY;
	let bounds = riserFlatBounds({ ...support, flatX, flatY }, design);
	if (bounds.left < 0) flatX -= bounds.left;
	if (bounds.right > design.sheetWidth) flatX -= bounds.right - design.sheetWidth;
	bounds = riserFlatBounds({ ...support, flatX, flatY }, design);
	if (bounds.bottom < 0) flatY -= bounds.bottom;
	if (bounds.top > design.sheetHeight) flatY -= bounds.top - design.sheetHeight;
	return { flatX: round(flatX), flatY: round(flatY) };
}

import { point } from '$lib/core/geometry/primitives.js';
import type { DesignPath, DesignState, Geometry } from '$lib/core/design/types.js';
import type { Pocket, Support } from './types.js';
import type { PackagingView } from './view.js';
import {
	PANEL_OUTLINE,
	INTERIOR_HOLE,
	partReleaseIntent,
	pocketOwner,
	supportOwner,
	type PackagingGeometry
} from './paths.js';
import { pocketSheetId } from './hosts.js';
import { insertSupports, packagingSheetView } from './view.js';
import { annotateFoldPaths } from './folds.js';
import { cutoutPoints, openingCurves, openingCutPoints, pocketPaths } from './geometry.js';
import { exteriorPaths } from './perimeter.js';
import { riserPaths } from './supports.js';
import { layOut } from './parts.js';

const NO_SIDES = { top: false, right: false, bottom: false, left: false } as const;

/**
 * The panel opening a tray drops through. It is placed by the tray's assembly
 * position, not its position on the cutting sheet.
 */
export function trayOpeningPath(
	tray: Support,
	design: Pick<PackagingView, 'panelX' | 'panelY'>,
	role = 'tray-opening'
): DesignPath {
	const x = design.panelX + tray.assemblyX;
	const y = design.panelY + tray.assemblyY;
	return {
		points: openingCutPoints(
			{ left: x, right: x + tray.w, bottom: y, top: y + tray.d },
			{ ...trayAsPocketProxy(tray), sides: NO_SIDES }
		),
		type: 'cut',
		closed: true,
		cam: partReleaseIntent(tray, true),
		role,
		owner: supportOwner(tray)
	};
}

/**
 * `openingCutPoints` is shared with pockets, so a tray is presented to it
 * with the few pocket fields it reads.
 */
function trayAsPocketProxy(tray: Support) {
	return {
		pullDiameter: tray.pullDiameter,
		pulls: tray.pulls,
		sides: NO_SIDES
	} as Parameters<typeof openingCutPoints>[1];
}

/**
 * All flat geometry for the active sheet.
 *
 * Score paths are emitted before cut paths so that folds are always creased
 * while the board is still fully supported by the sheet.
 */
export function allGeometry(document: DesignState, sheetId = document.activeSheetId): Geometry {
	// A sheet is cut on its own machine, and a routed sheet does not fold, so
	// the geometry of one sheet is answered against that sheet's profile.
	const design = packagingSheetView(document, sheetId);
	const isInsertSheet = design.activeSheetId === design.insertId;
	const onPanel = ({ host }: Pocket) =>
		host.kind === 'panel' && host.sheetId === design.activeSheetId;
	const onInsertSheet = (pocket: Pocket) =>
		onPanel(pocket) ||
		(pocket.host.kind === 'stock' && pocket.host.sheetId === design.activeSheetId);
	const trayOpenings = insertSupports(design)
		.filter((support) => support.kind === 'tray')
		.map((tray) => trayOpeningPath(tray, design));

	if (design.fabricationMode === 'router') {
		// A router cuts openings and releases the panel; it never folds.
		if (!isInsertSheet) return { paths: [], tabs: [] };
		const openings = design.pockets.filter(onInsertSheet).map((pocket) => {
			const points =
				pocket.shape === 'rectangle'
					? openingCutPoints(
							{
								left: pocket.x,
								right: pocket.x + pocket.w,
								bottom: pocket.y,
								top: pocket.y + pocket.h
							},
							{ ...pocket, sides: NO_SIDES }
						)
					: cutoutPoints(pocket);
			const opening: DesignPath = {
				points,
				type: 'cut',
				closed: true,
				cam: INTERIOR_HOLE,
				role: 'router-opening',
				owner: pocketOwner(pocket),
				curves: openingCurves(pocket)
			};
			return opening;
		});
		const panel: DesignPath = {
			points: [
				point(design.panelX, design.panelY),
				point(design.panelX + design.panelW, design.panelY),
				point(design.panelX + design.panelW, design.panelY + design.panelH),
				point(design.panelX, design.panelY + design.panelH)
			],
			type: 'cut',
			closed: true,
			cam: PANEL_OUTLINE,
			role: 'router-perimeter'
		};
		return {
			paths: [...openings, ...trayOpenings, panel],
			tabs: []
		};
	}

	// Every region cut from this sheet takes its openings with it: the panel's
	// when this is the insert sheet, and those of each part whose net is here.
	// A cut into bare stock, or across a part's edge, is cut on its sheet all the same.
	const cutOnThisSheet = (pocket: Pocket) =>
		pocket.host.kind !== 'panel' && pocketSheetId(design, pocket) === design.activeSheetId;
	const interior = [
		...(isInsertSheet
			? [
					...design.pockets.filter(onPanel).flatMap((pocket) => pocketPaths(pocket, design)),
					...trayOpenings
				]
			: []),
		...design.pockets.filter(cutOnThisSheet).flatMap((pocket) => pocketPaths(pocket, design))
	];
	const exterior: PackagingGeometry = isInsertSheet
		? exteriorPaths(design)
		: { paths: [], tabs: [] };
	const supports = design.supports
		.filter((support) => support.sheetId === design.activeSheetId)
		.flatMap((support) => riserPaths(support, design));

	const parts = design.parts
		.filter((part) => part.sheetId === design.activeSheetId)
		.flatMap((part) => {
			const layout = layOut(design, part);
			return layout.ok ? layout.net.paths : [];
		});

	const paths = [...interior, ...supports, ...parts, ...exterior.paths];
	return {
		paths: annotateFoldPaths(
			[
				...paths.filter((path) => path.type === 'score'),
				...paths.filter((path) => path.type === 'cut')
			],
			design
		),
		tabs: exterior.tabs
	};
}

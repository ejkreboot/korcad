import {
	distinctDiagnostics,
	inPanel,
	onSheet,
	type Diagnostic,
	type DiagnosticTarget
} from '$lib/core/design/diagnostics.js';
import type { DesignState, Side, SideFlags } from '$lib/core/design/types.js';
import type { Selection } from '$lib/core/design/workspace.js';
import { validateEnclosure } from './enclosure.js';
import { perimeterBounds } from './perimeter.js';
import { riserFlatBounds, trayHasPull, trayMetrics, trayPullWidthAtMouth } from './supports.js';
import { supportHasAncestor, supportPlacementLimits } from './mounting.js';
import { panelUndersideZ, resolveSupportHeight, sitsInsideBox, supportTopZ } from './levels.js';
import { machineProfileFor } from '$lib/core/design/machine.js';
import { goesThrough } from './products.js';
import {
	insertOn,
	insertSupports,
	packagingData,
	packagingSheetView,
	packagingView,
	type PackagingView
} from './view.js';
import { cutoutPoints } from './geometry.js';
import { layOut, partBounds } from './parts.js';
import type { Pocket, Support, TemplatePart } from './types.js';
import type { Point } from '$lib/core/geometry/primitives.js';
import { onRegion, pocketSheetId, regionOf, sameRegion } from './regions.js';
import { outlineDistance, outlineInside } from '$lib/core/geometry/contour.js';

const NO_SIDES: SideFlags = { top: false, right: false, bottom: false, left: false };
const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];

/**
 * How far a support may poke past the panel underside before it is called an
 * interference. Board is compressible and the panel is glued down over it, so a
 * few tenths of a millimetre is assembly slop rather than a mistake.
 */
const PANEL_INTERFERENCE_TOLERANCE = 0.5;

/**
 * Validates a design for manufacturability. Returns human-readable messages,
 * each with the sheet and parts it is about, deduplicated and in a stable
 * order. An empty result is the precondition for any export: nothing is
 * silently clamped or dropped.
 */
export function validate(document: DesignState): Diagnostic[] {
	const data = packagingData(document);
	const found: Diagnostic[] = [];
	const failing = (target: DiagnosticTarget) => (message: string) =>
		void found.push({ message, target });
	/** Openings and parts are judged on the machine of the sheet they are cut from. */
	const viewOn = (sheetId: string) => packagingSheetView(document, sheetId);

	for (const insert of data.inserts) {
		found.push(...validateInsert(document, packagingView(document, insert.sheetId)));
	}

	const sheetOf = (pocket: Pocket) =>
		pocketSheetId(data, pocket) ?? data.inserts[0]?.sheetId ?? document.activeSheetId;
	for (const p of data.pockets) {
		const design = viewOn(sheetOf(p));
		const router = design.fabricationMode === 'router';
		const panel = panelBox(design);
		const fail = failing(onSheet(sheetOf(p), pocketPart(p)));
		const region = regionOf(design, p.host);
		if (!region) {
			fail(`${p.name}: the part it is cut into is missing`);
			continue;
		}
		// An opening may go anywhere on its region's net; the knife does not care
		// what the board it cuts becomes. The panel keeps its own wording.
		const onNet = (outline: readonly Point[]) => onRegion(region, outline);
		const offNet =
			p.host.kind === 'panel'
				? `${p.name}: pocket crosses the finished top panel`
				: `${p.name}: opening runs off ${region.name}`;
		const sides = router ? NO_SIDES : p.sides;
		const f = !router && p.flangeEnabled ? p.flange : 0;
		const il = p.x + (sides.left ? p.wallDepth + f : 0);
		const ir = p.x + p.w - (sides.right ? p.wallDepth + f : 0);
		const ib = p.y + (sides.bottom ? p.wallDepth + f : 0);
		const it = p.y + p.h - (sides.top ? p.wallDepth + f : 0);

		if (!p.name.trim()) fail('A pocket needs a name');
		if (p.w <= 0 || p.h <= 0) fail(`${p.name}: opening dimensions must be positive`);
		if (router && (p.w <= design.bitWidth || p.h <= design.bitWidth)) {
			fail(`${p.name}: opening is too small for the router bit`);
		}
		const onPanelPanel =
			p.host.kind === 'panel' &&
			p.x >= panel.left &&
			p.y >= panel.bottom &&
			p.x + p.w <= panel.right &&
			p.y + p.h <= panel.top;
		if (!onPanelPanel && !onNet(boxOutline(p.x, p.y, p.x + p.w, p.y + p.h))) fail(offNet);
		const hostSupport =
			p.host.kind === 'support' ? design.supports.find((item) => item.id === hostId(p)) : null;
		// Walls folded from a riser's top panel hang inside it and must clear its floor.
		if (
			hostSupport &&
			hostSupport.kind !== 'tray' &&
			SIDES.some((side) => sides[side]) &&
			p.wallDepth >= hostSupport.h
		) {
			fail(`${p.name}: folded walls reach past the floor of ${hostSupport.name}`);
		}
		if (ir <= il || it <= ib) fail(`${p.name}: walls and flanges consume the entire pocket`);
		if (p.wallDepth <= 0 && SIDES.some((side) => sides[side])) {
			fail(`${p.name}: wall depth must be positive`);
		}
		if (!router && p.relief <= 0) fail(`${p.name}: corner relief must be positive`);

		const activePulls = SIDES.filter((side) => p.pulls[side]);
		if (activePulls.length && p.pullDiameter <= 0) {
			fail(`${p.name}: finger-pull diameter must be positive`);
		}
		for (const side of activePulls) {
			const available =
				side === 'top' || side === 'bottom'
					? sides[side]
						? p.w - p.relief * 2
						: ir - il
					: sides[side]
						? p.h - p.relief * 2
						: it - ib;
			if (p.pullDiameter >= available) fail(`${p.name}: ${side} finger pull is too wide`);
			if (sides[side] && p.pullDepth <= 0) {
				fail(`${p.name}: finger-pull wall reach must be positive`);
			}
			if (sides[side] && p.pullDepth >= p.wallDepth - p.relief / 2) {
				fail(`${p.name}: ${side} finger pull reaches the flange fold`);
			}
			const radius = p.pullDiameter / 2;
			const reach = {
				top: boxOutline(p.x, p.y + p.h, p.x + p.w, p.y + p.h + radius),
				right: boxOutline(p.x + p.w, p.y, p.x + p.w + radius, p.y + p.h),
				bottom: boxOutline(p.x, p.y - radius, p.x + p.w, p.y),
				left: boxOutline(p.x - radius, p.y, p.x, p.y + p.h)
			}[side];
			const withinPanel =
				p.host.kind === 'panel' &&
				!(
					(side === 'top' && p.y + p.h + radius > panel.top) ||
					(side === 'right' && p.x + p.w + radius > panel.right) ||
					(side === 'bottom' && p.y - radius < panel.bottom) ||
					(side === 'left' && p.x - radius < panel.left)
				);
			if (!withinPanel && !onNet(reach)) {
				fail(
					p.host.kind === 'panel'
						? `${p.name}: ${side} finger pull crosses the finished top panel`
						: `${p.name}: ${side} finger pull runs off ${region.name}`
				);
			}
		}
	}

	for (let i = 0; i < data.pockets.length; i++) {
		for (let j = i + 1; j < data.pockets.length; j++) {
			const a = data.pockets[i]!;
			const b = data.pockets[j]!;
			if (!sameRegion(a.host, b.host)) continue;
			const boxesOverlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
			if (boxesOverlap && openingsOverlap(a, b)) {
				failing(onSheet(sheetOf(a), pocketPart(b), pocketPart(a)))(`${a.name} overlaps ${b.name}`);
			}
		}
	}

	for (const { sheetId: insertId } of data.inserts) {
		const design = packagingView(document, insertId);
		const router = design.fabricationMode === 'router';
		const trayOpenings = insertSupports(design)
			.filter((support) => support.kind === 'tray')
			.map((tray) => ({
				item: tray,
				x: design.panelX + tray.assemblyX,
				y: design.panelY + tray.assemblyY,
				w: tray.w,
				h: tray.d
			}));
		for (const tray of trayOpenings) {
			if (router && (tray.w <= design.bitWidth || tray.h <= design.bitWidth)) {
				failing(onSheet(insertId, supportPart(tray.item)))(
					`${tray.item.name}: opening is too small for the router bit`
				);
			}
			for (const pocket of design.pockets) {
				if (pocket.host.kind !== 'panel' || pocket.host.sheetId !== insertId) continue;
				if (
					tray.x < pocket.x + pocket.w &&
					tray.x + tray.w > pocket.x &&
					tray.y < pocket.y + pocket.h &&
					tray.y + tray.h > pocket.y
				) {
					failing(onSheet(insertId, pocketPart(pocket), supportPart(tray.item)))(
						`${tray.item.name} overlaps ${pocket.name}`
					);
				}
			}
		}
		for (let i = 0; i < trayOpenings.length; i++) {
			for (let j = i + 1; j < trayOpenings.length; j++) {
				const a = trayOpenings[i]!;
				const b = trayOpenings[j]!;
				if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) {
					failing(onSheet(insertId, supportPart(b.item), supportPart(a.item)))(
						`${a.item.name} overlaps ${b.item.name}`
					);
				}
			}
		}
	}

	for (const r of data.supports) {
		const design = packagingView(document, r.insertId);
		const router = design.fabricationMode === 'router';
		const panel = panelBox(design);
		const fail = failing(onSheet(r.sheetId, supportPart(r)));
		if (!insertOn(data, r.insertId)) {
			fail(`${r.name}: the insert it is part of is missing`);
			continue;
		}
		if (!r.name.trim()) fail('A support needs a name');
		if (r.w <= 0 || r.d <= 0 || r.h <= 0) {
			fail(`${r.name}: assembled dimensions must be positive`);
		}
		if (r.kind !== 'tray' && r.seam <= 0) fail(`${r.name}: corner tab depth must be positive`);
		if (
			r.kind !== 'tray' &&
			r.cornerClosure === 'lock' &&
			r.d - 2 * Math.min(r.seam, r.d / 3) <= design.material + 0.4
		) {
			fail(`${r.name}: depth is too small for separated locking slots`);
		}
		if ((r.kind === 'tray' || r.bottomFlange) && r.flange <= 0) {
			fail(`${r.name}: glue flange must be positive`);
		}

		if (r.kind === 'tray') {
			const metrics = trayMetrics(r);
			if (r.overlap < 0 || r.taper < 0) fail(`${r.name}: overlap and taper cannot be negative`);
			if (metrics.bottomW <= 0 || metrics.bottomD <= 0) {
				fail(`${r.name}: wall taper consumes the tray bottom`);
			}
			if (r.mount.anchor !== 'panel-underside') {
				fail(`${r.name}: recessed tray must mount under the panel`);
			}
			const activePulls = SIDES.filter((side) => trayHasPull(r, side));
			if (activePulls.length && r.pullDiameter <= 0) {
				fail(`${r.name}: finger-pull diameter must be positive`);
			}
			for (const side of activePulls) {
				const radius = r.pullDiameter / 2;
				const mouthLength = side === 'top' || side === 'bottom' ? metrics.mouthW : metrics.mouthD;
				const reliefWidth = trayPullWidthAtMouth(r);
				if (radius <= metrics.overlap) {
					fail(`${r.name}: ${side} finger-pull radius must exceed the panel overlap`);
				}
				if (reliefWidth + design.minimumWeb * 2 >= mouthLength) {
					fail(`${r.name}: ${side} finger pull leaves too little corner flange`);
				}
				if (r.pullDepth <= 0) fail(`${r.name}: finger-pull wall reach must be positive`);
				if (r.pullDepth >= metrics.wallReach - design.material / 2) {
					fail(`${r.name}: ${side} finger pull reaches the tray bottom fold`);
				}
				const x = design.panelX + r.assemblyX;
				const y = design.panelY + r.assemblyY;
				if (
					(side === 'top' && y + r.d + radius > panel.top) ||
					(side === 'right' && x + r.w + radius > panel.right) ||
					(side === 'bottom' && y - radius < panel.bottom) ||
					(side === 'left' && x - radius < panel.left)
				) {
					// The pull is cut into the panel, not the tray's own net.
					failing(onSheet(r.insertId, supportPart(r)))(
						`${r.name}: ${side} finger pull crosses the finished top panel`
					);
				}
			}
		} else if (r.mount.anchor === 'support-top') {
			const { supportId } = r.mount;
			if (!design.supports.some((candidate) => candidate.id === supportId)) {
				fail(`${r.name}: assembly mount is missing`);
			}
		}

		if (supportHasAncestor(r, r.id, design.supports)) {
			fail(`${r.name}: assembly mounts contain a cycle`);
		}

		// A spanning support derives its height from the gap up to the panel, so an
		// anchor at or above the panel leaves it nothing to fill.
		if (r.heightMode === 'span' && resolveSupportHeight(r, design) <= 0) {
			fail(`${r.name}: spanning height leaves no room below the top panel`);
		}

		// Anything built inside the box has the panel as its ceiling. A fixed
		// height taller than the cavity stops the panel seating flat, which is an
		// assembly fault the flat nets cannot reveal on their own.
		if (
			r.kind !== 'tray' &&
			r.heightMode === 'fixed' &&
			sitsInsideBox(r, design.supports) &&
			!supportHasAncestor(r, r.id, design.supports) &&
			supportTopZ(r, design) > panelUndersideZ(design) + PANEL_INTERFERENCE_TOLERANCE
		) {
			fail(`${r.name}: stands taller than the space under the top panel`);
		}
		if (!design.sheets.some((sheet) => sheet.id === r.sheetId && sheet.workspace === 'packaging')) {
			fail(`${r.name}: manufacturing sheet is missing`);
		}

		const flat = riserFlatBounds(r, design);
		if (
			!router &&
			(flat.left < 0 ||
				flat.bottom < 0 ||
				flat.right > design.sheetWidth ||
				flat.top > design.sheetHeight)
		) {
			fail(`${r.name}: flat pattern does not fit its sheet`);
		}
		const blank = blankOn(document, r.sheetId);
		if (
			!router &&
			blank &&
			flat.left < blank.right &&
			flat.right > blank.left &&
			flat.bottom < blank.top &&
			flat.top > blank.bottom
		) {
			fail(`${r.name}: flat pattern overlaps the top panel`);
		}

		const placementLimits = supportPlacementLimits(r, design.supports, design);
		if (
			r.assemblyX < 0 ||
			r.assemblyY < 0 ||
			r.assemblyX > placementLimits.maxX ||
			r.assemblyY > placementLimits.maxY
		) {
			fail(`${r.name}: assembly footprint crosses its mount surface`);
		}
	}

	{
		for (let i = 0; i < data.supports.length; i++) {
			for (let j = i + 1; j < data.supports.length; j++) {
				const a = data.supports[i]!;
				const b = data.supports[j]!;
				if (a.sheetId !== b.sheetId) continue;
				const design = viewOn(a.sheetId);
				if (design.fabricationMode === 'router') continue;
				const ab = riserFlatBounds(a, design);
				const bb = riserFlatBounds(b, design);
				if (ab.left < bb.right && ab.right > bb.left && ab.bottom < bb.top && ab.top > bb.bottom) {
					failing(onSheet(a.sheetId, supportPart(b), supportPart(a)))(
						`${a.name} overlaps ${b.name} on their sheet`
					);
				}
			}
		}
	}

	for (const product of data.products) {
		if (!(product.length > 0 && product.width > 0 && product.height > 0)) {
			failing(onSheet(data.inserts[0]?.sheetId ?? document.activeSheetId))(
				`${product.name}: product dimensions must be positive`
			);
		}
	}
	for (const pocket of data.pockets) {
		const product = data.products.find((item) => item.id === pocket.productId);
		if (product && !goesThrough(product, pocket)) {
			failing(onSheet(sheetOf(pocket), pocketPart(pocket)))(
				`${pocket.name}: ${product.name} does not go through its opening`
			);
		}
	}
	for (const tray of data.supports) {
		const product = data.products.find((item) => item.id === tray.productId);
		if (!product) continue;
		const long = Math.max(product.length, product.width);
		const short = Math.min(product.length, product.width);
		if (long > Math.max(tray.w, tray.d) + 0.01 || short > Math.min(tray.w, tray.d) + 0.01) {
			failing(onSheet(tray.insertId, supportPart(tray)))(
				`${tray.name}: ${product.name} does not go in the tray`
			);
		}
	}

	for (const part of data.parts) {
		const design = viewOn(part.sheetId);
		const target = onSheet(part.sheetId, templatePart(part));
		const fail = failing(target);
		if (!part.name.trim()) fail('A part needs a name');
		if (!design.sheets.some((s) => s.id === part.sheetId && s.workspace === 'packaging')) {
			fail(`${part.name}: manufacturing sheet is missing`);
		}
		if (design.fabricationMode === 'router') {
			fail(`${part.name}: a folded part is creased and cut with a drag knife, not a router`);
			continue;
		}
		const layout = layOut(design, part);
		if (!layout.ok) {
			fail(`${part.name}: ${layout.reason}`);
			continue;
		}
		const { left, right, bottom, top } = layout.bounds;
		if (left < 0 || bottom < 0 || right > design.sheetWidth || top > design.sheetHeight) {
			fail(`${part.name}: flat pattern does not fit its sheet`);
		}
		const blank = blankOn(document, part.sheetId);
		const nets = [
			...(blank ? [{ name: 'the top panel', box: blank }] : []),
			...design.supports
				.filter((support) => support.sheetId === part.sheetId)
				.map((support) => ({ name: support.name, box: riserFlatBounds(support, design) })),
			...design.parts
				.slice(0, design.parts.indexOf(part))
				.filter((other) => other.sheetId === part.sheetId)
				.flatMap((other) => {
					const box = partBounds(design, other);
					return box ? [{ name: other.name, box }] : [];
				})
		];
		for (const { name, box } of nets) {
			if (left < box.right && right > box.left && bottom < box.top && top > box.bottom) {
				fail(`${part.name} overlaps ${name} on its sheet`);
			}
		}
	}

	for (const { sheetId } of data.inserts) found.push(...validateEnclosure(document, sheetId));

	return distinctDiagnostics(found);
}

/** What selecting an opening selects: an imported drawing is picked whole. */
const pocketPart = (pocket: Pocket): Selection =>
	pocket.groupId ? { kind: 'pocket-group', id: pocket.groupId } : { kind: 'pocket', id: pocket.id };
const supportPart = (support: Support): Selection => ({ kind: 'support', id: support.id });
const templatePart = (part: TemplatePart): Selection => ({ kind: 'part', id: part.id });
const hostId = (pocket: Pocket) => (pocket.host.kind === 'support' ? pocket.host.supportId : null);
/** The flat blank of the insert cut from a sheet, when there is one. */
const blankOn = (document: DesignState, sheetId: string) =>
	insertOn(packagingData(document), sheetId)
		? perimeterBounds(packagingView(document, sheetId))
		: null;
const panelBox = (view: PackagingView) => ({
	left: view.panelX,
	right: view.panelX + view.panelW,
	bottom: view.panelY,
	top: view.panelY + view.panelH
});
const boxOutline = (left: number, bottom: number, right: number, top: number): Point[] => [
	{ x: left, y: bottom },
	{ x: right, y: bottom },
	{ x: right, y: top },
	{ x: left, y: top }
];

/**
 * Whether two openings whose boxes overlap really do. Imported outlines are
 * compared as drawn, so the letters of a kerned logo, whose boxes overlap but
 * whose lines do not, are not reported; any other pair is judged by its box,
 * as it always has been.
 */
function openingsOverlap(a: Pocket, b: Pocket): boolean {
	if (a.shape !== 'profile' || b.shape !== 'profile') return true;
	const first = cutoutPoints(a);
	const second = cutoutPoints(b);
	return (
		outlineDistance(first, second) === 0 ||
		outlineInside(first, second) ||
		outlineInside(second, first)
	);
}

/** Whether an insert's panel, and the edge it stands on, can be cut and folded. */
function validateInsert(document: DesignState, design: PackagingView): Diagnostic[] {
	const found: Diagnostic[] = [];
	const { insertId } = design;
	if (insertId === null) return found;
	const failing = (target: DiagnosticTarget) => (message: string) =>
		void found.push({ message, target });
	const failPanel = failing(onSheet(insertId));
	const failTool = failing(inPanel('tool', insertId));
	const router = design.fabricationMode === 'router';
	const bounds = perimeterBounds(design);

	/*
	 * An insert is one assembled object, so every sheet it is cut from
	 * has to agree on whether the board folds. A support net creased on a drag
	 * knife and a panel released on a router do not go together, and the
	 * difference is invisible on either sheet alone.
	 */
	const sheetsWithParts = design.sheets.filter(
		(sheet) =>
			sheet.id === insertId ||
			insertSupports(design).some((support) => support.sheetId === sheet.id)
	);
	const modes = new Set(
		sheetsWithParts.map((sheet) => machineProfileFor(document, sheet.id).fabricationMode)
	);
	if (modes.size > 1) {
		failTool('Sheets of one insert must all be cut with the same fabrication mode');
	}
	if (design.panelW <= 0 || design.panelH <= 0) failPanel('Top-panel dimensions must be positive');
	if (
		bounds.left < 0 ||
		bounds.bottom < 0 ||
		bounds.right > design.sheetWidth ||
		bounds.top > design.sheetHeight
	) {
		failPanel('The unfolded perimeter does not fit the stock sheet');
	}
	if (!router && design.perimeterType === 'folded') {
		if (design.perimeterWall <= 0 || design.perimeterFlange <= 0) {
			failPanel('Perimeter wall and flange dimensions must be positive');
		}
		if (design.perimeterRelief <= 0) failPanel('Perimeter corner relief must be positive');
		if (
			design.panelW <= design.perimeterRelief + design.perimeterFlange * 2 ||
			design.panelH <= design.perimeterRelief + design.perimeterFlange * 2
		) {
			failPanel('Top panel is too small for 45-degree perimeter flanges');
		}
	}
	if (!router && design.perimeterType === 'joist') {
		if (!Number.isInteger(design.joistFolds) || design.joistFolds < 1 || design.joistFolds > 5) {
			failPanel('Joist profile must contain one to five folds');
		}
		if (design.joistHeight <= 0 || design.joistDepth <= 0) {
			failPanel('Joist height and depth must be positive');
		}
		const acrossJoists = design.joistAxis === 'horizontal' ? design.panelH : design.panelW;
		if (design.joistFolds >= 3 && acrossJoists <= design.joistDepth * 2) {
			failPanel('Opposing joists overlap beneath the panel');
		}
		if (design.joistFolds === 5) {
			const joistLength = design.joistAxis === 'horizontal' ? design.panelW : design.panelH;
			if (
				design.joistLockWidth <= 0 ||
				design.joistLockWidth + design.minimumWeb * 2 >= joistLength
			) {
				failPanel('Joist locking tab leaves too little end material');
			}
			if (
				design.joistSlotClearance < 0 ||
				design.material + design.joistSlotClearance * 1.5 >= design.joistDepth
			) {
				failPanel('Joist locking slot does not fit the bottom panel');
			}
		}
	}
	if (!router && design.scoreDepth >= design.cutDepth) {
		failTool('Score depth must be less than cut depth');
	}
	if (
		!router &&
		design.tabWidth * (design.tabCount || 0) >=
			Math.min(bounds.right - bounds.left, bounds.top - bounds.bottom)
	) {
		failing(inPanel('material'))('Exterior tabs consume an entire side');
	}
	if (router) {
		const radius = design.bitWidth / 2;
		if (
			design.panelX - radius < 0 ||
			design.panelY - radius < 0 ||
			design.panelX + design.panelW + radius > design.sheetWidth ||
			design.panelY + design.panelH + radius > design.sheetHeight
		) {
			failPanel('The compensated panel perimeter exceeds the stock');
		}
	}
	return found;
}

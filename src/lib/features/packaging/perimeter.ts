import type { DesignPath } from '$lib/core/design/types.js';
import {
	closedPath,
	foldIntent,
	INTERIOR_HOLE,
	line,
	pathGroup,
	sheetReleaseIntent,
	SQUARE,
	type PackagingGeometry,
	type PartNet
} from './paths.js';
import type { NetPanel } from '$lib/core/fold/net.js';
import { point, type Point } from '$lib/core/geometry/primitives.js';
import { flatPanel, type FoldSettings } from './fold.js';
import type { HoldingTab, Side, SideFlags } from '$lib/core/design/types.js';
import type { PackagingView } from './view.js';
import { splitSide } from './geometry.js';

export type PerimeterSettings = FoldSettings &
	Pick<
		PackagingView,
		| 'fabricationMode'
		| 'perimeterType'
		| 'perimeterWall'
		| 'perimeterFlange'
		| 'perimeterRelief'
		| 'perimeterSides'
		| 'panelX'
		| 'panelY'
		| 'panelW'
		| 'panelH'
		| 'tabWidth'
		| 'tabCount'
		| 'material'
		| 'joistAxis'
		| 'joistFolds'
		| 'joistHeight'
		| 'joistDepth'
		| 'joistLockWidth'
		| 'joistSlotClearance'
	>;

/** What drawing the perimeter needs beyond its extent: the sheet it chains on. */
export type ExteriorSettings = PerimeterSettings & Pick<PackagingView, 'activeSheetId'>;

/** Joists run across the axis they stiffen, so only two opposite sides carry them. */
export function joistSides(settings: PerimeterSettings): SideFlags {
	return settings.joistAxis === 'horizontal'
		? { top: true, right: false, bottom: true, left: false }
		: { top: false, right: true, bottom: false, left: true };
}

/** Flat widths of the panels in one rolled joist edge, outermost last. */
export function joistPanelWidths(settings: PerimeterSettings): number[] {
	const widths = [
		flatPanel(settings.joistHeight, settings),
		flatPanel(settings.joistDepth, settings),
		flatPanel(settings.joistHeight, settings),
		flatPanel(settings.joistDepth, settings)
	];
	return widths.slice(0, Math.min(4, settings.joistFolds));
}

/** How far a joist edge extends past the panel when flat. */
export function joistFlatExtent(settings: PerimeterSettings): number {
	const panels = joistPanelWidths(settings).reduce((sum, width) => sum + width, 0);
	return panels + (settings.joistFolds === 5 ? flatPanel(settings.joistHeight, settings) : 0);
}

function perimeterExtent(settings: PerimeterSettings): {
	extent: number;
	sides: SideFlags;
	extended: boolean;
} {
	const knife = settings.fabricationMode === 'knife';
	const folded = knife && settings.perimeterType === 'folded';
	const joist = knife && settings.perimeterType === 'joist';
	const extent = folded
		? flatPanel(settings.perimeterWall, settings) + flatPanel(settings.perimeterFlange, settings)
		: joist
			? joistFlatExtent(settings)
			: 0;
	return {
		extent,
		sides: joist ? joistSides(settings) : settings.perimeterSides,
		extended: folded || joist
	};
}

/** Outer bounds of the flat blank, including any unfolded perimeter. */
export function perimeterBounds(settings: PerimeterSettings): {
	left: number;
	right: number;
	bottom: number;
	top: number;
} {
	const { extent, sides, extended } = perimeterExtent(settings);
	return {
		left: settings.panelX - (extended && sides.left ? extent : 0),
		right: settings.panelX + settings.panelW + (extended && sides.right ? extent : 0),
		bottom: settings.panelY - (extended && sides.bottom ? extent : 0),
		top: settings.panelY + settings.panelH + (extended && sides.top ? extent : 0)
	};
}

/** Per-side outward extension of the flat blank beyond the panel. */
export function perimeterExtents(settings: PerimeterSettings): {
	left: number;
	right: number;
	bottom: number;
	top: number;
} {
	const { extent, sides, extended } = perimeterExtent(settings);
	return {
		left: extended && sides.left ? extent : 0,
		right: extended && sides.right ? extent : 0,
		bottom: extended && sides.bottom ? extent : 0,
		top: extended && sides.top ? extent : 0
	};
}

/**
 * The insert blank: the exterior release geometry, the panels it leaves, and the
 * holding tabs that keep the blank attached to the stock. Tabs are returned
 * separately because they are gaps in the cut, not paths to machine.
 */
export function panelNet(settings: ExteriorSettings): PackagingGeometry & PartNet {
	const bounds = perimeterBounds(settings);
	const paths: DesignPath[] = [];
	const tabs: HoldingTab[] = [];
	const outerCuts: DesignPath[] = [];
	const { panelX: x, panelY: y, panelW: w, panelH: h } = settings;
	const panels: NetPanel[] = [
		{
			id: 'panel',
			outline: [point(x, y), point(x + w, y), point(x + w, y + h), point(x, y + h)],
			hinge: null
		}
	];
	const panel = (added: NetPanel) => panels.push(added);
	const sheet = settings.activeSheetId;

	const release = (a: Point, b: Point, role: string) =>
		paths.push(line(a, b, 'cut', { cam: sheetReleaseIntent(sheet), role }));
	const score = (a: Point, b: Point, role: string, chain = role) =>
		paths.push(line(a, b, 'score', { cam: foldIntent(pathGroup(undefined, sheet), chain), role }));
	const hole = (points: readonly Point[], role: string) =>
		paths.push(closedPath(points, 'cut', { cam: INTERIOR_HOLE, role }));
	const tabbedEdge = (a: Point, b: Point) =>
		splitSide(a, b, settings.tabCount, settings.tabWidth).forEach((span) => {
			if (span.tab) tabs.push({ points: span.points });
			else {
				outerCuts.push(
					line(span.points[0], span.points[1], 'cut', {
						cam: sheetReleaseIntent(sheet),
						role: 'exterior'
					})
				);
			}
		});

	if (settings.perimeterType === 'plain') {
		const pts = [
			point(bounds.left, bounds.bottom),
			point(bounds.right, bounds.bottom),
			point(bounds.right, bounds.top),
			point(bounds.left, bounds.top)
		];
		for (let i = 0; i < 4; i++) tabbedEdge(pts[i]!, pts[(i + 1) % 4]!);
	} else if (settings.perimeterType === 'joist') {
		buildJoistPerimeter(settings, { release, score, hole, tabbedEdge, panel });
	} else {
		buildFoldedPerimeter(settings, { release, score, hole, tabbedEdge, panel });
	}

	// Exterior release cuts come last so interior features are already done.
	paths.push(...outerCuts);
	return { paths, tabs, panels };
}

/** Only what is cut of the insert blank. */
export const exteriorPaths = (settings: ExteriorSettings): PackagingGeometry => panelNet(settings);

type EdgeBuilders = {
	/** Part of the outline that frees the blank. */
	release: (a: Point, b: Point, role: string) => void;
	/** A fold, chained with the others of its role, or of `chain` when given. */
	score: (a: Point, b: Point, role: string, chain?: string) => void;
	hole: (points: readonly Point[], role: string) => void;
	tabbedEdge: (a: Point, b: Point) => void;
	/** A panel those lines leave. */
	panel: (panel: NetPanel) => void;
};

/**
 * Walls that fold up from the panel edge and glue flanges that fold back in.
 * Each panel edge is gapped by half the relief at both ends so adjacent walls
 * clear each other when folded.
 *
 * Every cut here, the notched corners included, is a stretch of the one outline
 * that frees the blank, which the tabs on the flange edges hold until its last
 * stretch is cut. They share its stage and chain, so the tool goes round the
 * outline once rather than cutting every corner and then every edge.
 */
function buildFoldedPerimeter(
	settings: PerimeterSettings,
	{ release, score, tabbedEdge, panel }: EdgeBuilders
): void {
	const x = settings.panelX;
	const y = settings.panelY;
	const w = settings.panelW;
	const h = settings.panelH;
	const wall = flatPanel(settings.perimeterWall, settings);
	const flange = flatPanel(settings.perimeterFlange, settings);
	const gap = settings.perimeterRelief / 2;
	const sides = settings.perimeterSides;
	const horizontalChamfer = Math.min(flange, Math.max(0, (w - gap * 2) / 3));
	const verticalChamfer = Math.min(flange, Math.max(0, (h - gap * 2) / 3));

	const panelEdges = [
		{
			enabled: sides.bottom,
			start: point(x, y),
			hingeStart: point(x + gap, y),
			hingeEnd: point(x + w - gap, y),
			end: point(x + w, y)
		},
		{
			enabled: sides.right,
			start: point(x + w, y),
			hingeStart: point(x + w, y + gap),
			hingeEnd: point(x + w, y + h - gap),
			end: point(x + w, y + h)
		},
		{
			enabled: sides.top,
			start: point(x + w, y + h),
			hingeStart: point(x + w - gap, y + h),
			hingeEnd: point(x + gap, y + h),
			end: point(x, y + h)
		},
		{
			enabled: sides.left,
			start: point(x, y + h),
			hingeStart: point(x, y + h - gap),
			hingeEnd: point(x, y + gap),
			end: point(x, y)
		}
	];
	panelEdges.forEach((edge) => {
		if (edge.enabled) {
			release(edge.start, edge.hingeStart, 'perimeter-corner-clearance');
			release(edge.hingeEnd, edge.end, 'perimeter-corner-clearance');
		} else {
			tabbedEdge(edge.start, edge.end);
		}
	});

	const wallAndFlange = (
		side: Side,
		a: Point,
		b: Point,
		wa: Point,
		wb: Point,
		fa: Point,
		fb: Point
	) => {
		panel({
			id: `wall-${side}`,
			outline: [a, b, wb, wa],
			hinge: { parent: 'panel', a, b, role: 'perimeter-fold', bend: SQUARE }
		});
		panel({
			id: `flange-${side}`,
			outline: [wa, wb, fb, fa],
			hinge: {
				parent: `wall-${side}`,
				a: wa,
				b: wb,
				role: 'perimeter-flange-fold',
				bend: SQUARE
			},
			lift: 0.5
		});
		score(a, b, 'perimeter-fold');
		score(wa, wb, 'perimeter-flange-fold');
		release(a, wa, 'perimeter-side');
		release(wa, fa, 'perimeter-flange-chamfer');
		tabbedEdge(fa, fb);
		release(fb, wb, 'perimeter-flange-chamfer');
		release(wb, b, 'perimeter-side');
	};

	if (sides.top) {
		const a = point(x + gap, y + h);
		const b = point(x + w - gap, y + h);
		const wa = point(a.x, a.y + wall);
		const wb = point(b.x, b.y + wall);
		wallAndFlange(
			'top',
			a,
			b,
			wa,
			wb,
			point(wa.x + horizontalChamfer, wa.y + flange),
			point(wb.x - horizontalChamfer, wb.y + flange)
		);
	}
	if (sides.bottom) {
		const a = point(x + gap, y);
		const b = point(x + w - gap, y);
		const wa = point(a.x, a.y - wall);
		const wb = point(b.x, b.y - wall);
		wallAndFlange(
			'bottom',
			a,
			b,
			wa,
			wb,
			point(wa.x + horizontalChamfer, wa.y - flange),
			point(wb.x - horizontalChamfer, wb.y - flange)
		);
	}
	if (sides.left) {
		const a = point(x, y + gap);
		const b = point(x, y + h - gap);
		const wa = point(a.x - wall, a.y);
		const wb = point(b.x - wall, b.y);
		wallAndFlange(
			'left',
			a,
			b,
			wa,
			wb,
			point(wa.x - flange, wa.y + verticalChamfer),
			point(wb.x - flange, wb.y - verticalChamfer)
		);
	}
	if (sides.right) {
		const a = point(x + w, y + gap);
		const b = point(x + w, y + h - gap);
		const wa = point(a.x + wall, a.y);
		const wb = point(b.x + wall, b.y);
		wallAndFlange(
			'right',
			a,
			b,
			wa,
			wb,
			point(wa.x + flange, wa.y + verticalChamfer),
			point(wb.x + flange, wb.y - verticalChamfer)
		);
	}
}

/**
 * A rolled edge: a strip of alternating height and depth panels that folds
 * into a closed box section stiffening the panel edge. With five folds the
 * strip ends in a locking tab that engages a slot cut in the same edge.
 */
function buildJoistPerimeter(
	settings: PerimeterSettings,
	{ release, score, hole, tabbedEdge, panel }: EdgeBuilders
): void {
	const x = settings.panelX;
	const y = settings.panelY;
	const w = settings.panelW;
	const h = settings.panelH;
	const sides = joistSides(settings);
	const panelWidths = joistPanelWidths(settings);
	const fullStripExtent = panelWidths.reduce((sum, width) => sum + width, 0);

	const edges = {
		bottom: {
			start: point(x, y),
			end: point(x + w, y),
			tangent: point(1, 0),
			outward: point(0, -1)
		},
		right: {
			start: point(x + w, y),
			end: point(x + w, y + h),
			tangent: point(0, 1),
			outward: point(1, 0)
		},
		top: {
			start: point(x + w, y + h),
			end: point(x, y + h),
			tangent: point(-1, 0),
			outward: point(0, 1)
		},
		left: {
			start: point(x, y + h),
			end: point(x, y),
			tangent: point(0, -1),
			outward: point(-1, 0)
		}
	} as const;

	const shifted = (edge: (typeof edges)[keyof typeof edges], along: number, outward: number) =>
		point(
			edge.start.x + edge.tangent.x * along + edge.outward.x * outward,
			edge.start.y + edge.tangent.y * along + edge.outward.y * outward
		);

	(Object.entries(edges) as [keyof typeof edges, (typeof edges)[keyof typeof edges]][]).forEach(
		([side, edge]) => {
			const length = side === 'top' || side === 'bottom' ? w : h;
			if (!sides[side]) {
				tabbedEdge(edge.start, edge.end);
				return;
			}
			let offset = 0;
			panelWidths.forEach((width, index) => {
				score(
					shifted(edge, 0, offset),
					shifted(edge, length, offset),
					`joist-fold-${index + 1}`,
					`joist-fold-${index + 1}:${side}`
				);
				// Rolled up, the last panel lies against the underside of the panel.
				panel({
					id: `joist-${side}-${index + 1}`,
					outline: [
						shifted(edge, 0, offset),
						shifted(edge, length, offset),
						shifted(edge, length, offset + width),
						shifted(edge, 0, offset + width)
					],
					hinge: {
						parent: index ? `joist-${side}-${index}` : 'panel',
						a: shifted(edge, 0, offset),
						b: shifted(edge, length, offset),
						role: `joist-fold-${index + 1}`,
						bend: SQUARE
					},
					lift: index % 2 ? 0.5 : 0
				});
				offset += width;
			});
			release(edge.start, shifted(edge, 0, fullStripExtent), 'joist-end');
			release(edge.end, shifted(edge, length, fullStripExtent), 'joist-end');

			if (settings.joistFolds !== 5) {
				tabbedEdge(shifted(edge, 0, fullStripExtent), shifted(edge, length, fullStripExtent));
				return;
			}

			const lockWidth = Math.min(settings.joistLockWidth, length * 0.8);
			const lockStart = (length - lockWidth) / 2;
			const lockEnd = lockStart + lockWidth;
			const terminalStart = shifted(edge, 0, fullStripExtent);
			const tabStart = shifted(edge, lockStart, fullStripExtent);
			const tabEnd = shifted(edge, lockEnd, fullStripExtent);
			const terminalEnd = shifted(edge, length, fullStripExtent);
			release(terminalStart, tabStart, 'joist-terminal');
			release(tabEnd, terminalEnd, 'joist-terminal');
			score(tabStart, tabEnd, 'joist-fold-5', `joist-fold-5:${side}`);
			const tabTipStart = shifted(edge, lockStart, fullStripExtent + settings.joistHeight);
			const tabTipEnd = shifted(edge, lockEnd, fullStripExtent + settings.joistHeight);
			release(tabStart, tabTipStart, 'joist-lock-tab');
			tabbedEdge(tabTipStart, tabTipEnd);
			release(tabTipEnd, tabEnd, 'joist-lock-tab');
			panel({
				id: `joist-${side}-lock`,
				outline: [tabStart, tabEnd, tabTipEnd, tabTipStart],
				hinge: {
					parent: `joist-${side}-${panelWidths.length}`,
					a: tabStart,
					b: tabEnd,
					role: 'joist-fold-5',
					bend: SQUARE
				},
				lift: 1
			});

			const slotWidth = settings.material + settings.joistSlotClearance;
			const slotCenter = settings.joistHeight + slotWidth;
			const slotAlongStart = (length - settings.joistLockWidth - settings.joistSlotClearance) / 2;
			const slotAlongEnd = (length + settings.joistLockWidth + settings.joistSlotClearance) / 2;
			hole(
				[
					shifted(edge, slotAlongStart, slotCenter - slotWidth / 2),
					shifted(edge, slotAlongEnd, slotCenter - slotWidth / 2),
					shifted(edge, slotAlongEnd, slotCenter + slotWidth / 2),
					shifted(edge, slotAlongStart, slotCenter + slotWidth / 2)
				],
				'joist-lock-slot'
			);
		}
	);
}

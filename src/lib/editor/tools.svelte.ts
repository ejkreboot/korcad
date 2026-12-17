import { SHEET } from '$lib/core/constants.js';
import type { SheetSize } from '$lib/core/design/types.js';
import type { Point } from '$lib/core/geometry/primitives.js';
import {
	clampView,
	fitView,
	viewForBounds,
	viewScale,
	viewZoom,
	zoomAtAnchor,
	type Anchor,
	type Bounds,
	type View,
	type ViewportBox
} from './viewport.js';
/**
 * `select`, or the id of one of the active workspace's drawing tools. Which
 * tools exist is the workspace's business; see `WorkspaceTool`.
 */
export type Tool = 'select' | (string & {});

/** The flat cutting sheet, the assembled 3D preview of the same design, or both. */
export type ViewMode = 'flat' | 'assembly' | 'split';

/** Transient editor state: the active tool, the cursor, and the viewport. */
export function createToolState() {
	let tool = $state<Tool>('select');
	/** The preset of the drawing tool, meaningless while selecting. */
	let preset = $state('');
	let cursor = $state<Point | null>(null);
	/** The vertices clicked so far by a tool that draws an outline; empty otherwise. */
	let outline = $state<readonly Point[]>([]);
	/** The stock being drawn on, which the view is framed against and kept near. */
	let sheet = $state.raw<SheetSize>({ sheetWidth: SHEET, sheetHeight: SHEET });
	let view = $state<View>(fitView());
	let panArmed = $state(false);
	let viewMode = $state<ViewMode>('flat');
	/** How solid the assembly preview draws its fading parts; below 1 shows what is inside. */
	let fadeOpacity = $state(1);
	/** The same for an enclosure around the work, and whether it stands open. */
	let enclosureOpacity = $state(1);
	let enclosureOpen = $state(true);
	/** How far the assembly preview folds the work up, from 0, flat, to 1, made. */
	let folded = $state(1);
	/** Whether the plan shows its measurements, on the canvas and in an exported drawing. */
	let dimensionsShown = $state(true);
	// A drawing aid rather than a property of the design, so it is not saved.
	let snapEnabled = $state(false);
	// Kept current by the canvas; zooming needs it to anchor on a pixel.
	let box = $state<ViewportBox>({ width: 0, height: 0 });

	return {
		get tool() {
			return tool;
		},
		get preset() {
			return preset;
		},
		get cursor() {
			return cursor;
		},
		get outline() {
			return outline;
		},
		get view() {
			return view;
		},
		get scale() {
			return viewScale(view);
		},
		/** Magnification as the operator reads it: 1 with the whole sheet in view. */
		get zoom() {
			return viewZoom(view, sheet);
		},
		get panArmed() {
			return panArmed;
		},
		get viewMode() {
			return viewMode;
		},
		get fadeOpacity() {
			return fadeOpacity;
		},
		get enclosureOpacity() {
			return enclosureOpacity;
		},
		get enclosureOpen() {
			return enclosureOpen;
		},
		get folded() {
			return folded;
		},
		get dimensionsShown() {
			return dimensionsShown;
		},
		get snapEnabled() {
			return snapEnabled;
		},
		/** Painted size of the canvas, needed to know what is actually on screen. */
		get viewportBox() {
			return box;
		},

		/** Disarms the drawing tool, dropping any outline it had begun. */
		select() {
			tool = 'select';
			outline = [];
		},
		/** Arms a workspace drawing tool with one of its presets. */
		draw(toolId: string, presetId: string) {
			tool = toolId;
			preset = presetId;
			outline = [];
		},
		setOutline(points: readonly Point[]) {
			outline = points;
		},
		setCursor(next: Point | null) {
			cursor = next;
		},
		setView(next: View) {
			view = clampView(next, sheet);
		},
		/** Takes a new stock size, framing it when it differs from the last. */
		setSheet({ sheetWidth, sheetHeight }: SheetSize) {
			if (!(sheetWidth > 0 && sheetHeight > 0)) return;
			if (sheetWidth === sheet.sheetWidth && sheetHeight === sheet.sheetHeight) return;
			sheet = { sheetWidth, sheetHeight };
			view = fitView(sheet);
		},
		setViewportBox(next: ViewportBox) {
			box = next;
		},
		/** Zooms about a pixel in the viewport, such as the pointer. */
		zoomAt(width: number, anchor: Anchor) {
			view = zoomAtAnchor(view, width, anchor, box, sheet);
		},
		/** Zooms about the middle of the viewport, for the zoom buttons. */
		zoomBy(factor: number) {
			view = zoomAtAnchor(
				view,
				view.w / factor,
				{ x: box.width / 2, y: box.height / 2 },
				box,
				sheet
			);
		},
		fit() {
			view = fitView(sheet);
		},
		frame(bounds: Bounds) {
			view = viewForBounds(bounds, sheet);
		},
		armPan(armed: boolean) {
			panArmed = armed;
		},
		setViewMode(next: ViewMode) {
			viewMode = next;
			// The 3D view owns its own camera, so pan must not stay armed behind it.
			if (next === 'assembly') panArmed = false;
		},
		setSnap(enabled: boolean) {
			snapEnabled = enabled;
		},
		setFadeOpacity(next: number) {
			fadeOpacity = next;
		},
		setEnclosureOpacity(next: number) {
			enclosureOpacity = next;
		},
		setEnclosureOpen(open: boolean) {
			enclosureOpen = open;
		},
		setFolded(next: number) {
			folded = Math.min(1, Math.max(0, next));
		},
		setDimensionsShown(shown: boolean) {
			dimensionsShown = shown;
		}
	};
}

export type ToolState = ReturnType<typeof createToolState>;

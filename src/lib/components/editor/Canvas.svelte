<script lang="ts">
	import SheetArtwork from './SheetArtwork.svelte';
	import { dimensionLines, guideCorner, NO_ANNOTATIONS } from '$lib/core/design/dimensions.js';
	import { clamp, snap } from '$lib/core/units.js';
	import { point, type Point } from '$lib/core/geometry/primitives.js';
	import type { DesignPath } from '$lib/core/design/types.js';
	import {
		gridLineKind,
		horizontalGridLines,
		verticalGridLines,
		viewBoxAttr,
		type Anchor,
		wheelWidth
	} from '$lib/editor/viewport.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import type { ToolState } from '$lib/editor/tools.svelte.js';
	import {
		addOutlineVertex,
		closesOutline,
		CLOSE_RADIUS_PX,
		outlineCursor
	} from '$lib/editor/outline-draft.js';
	import { workspaceUi, type CanvasGesture } from '$lib/components/workspaces/index.js';

	/**
	 * The 2D sheet: grid, zoom and pan, toolpaths, and the draft rectangle or
	 * outline. Everything a workspace draws or lets the operator grab comes from
	 * its canvas layer, and what a press or a drawn shape does from its canvas
	 * controller.
	 */
	let { editor, tools }: { editor: EditorState; tools: ToolState } = $props();

	let svg = $state<SVGSVGElement>();

	/** The zoom anchor math needs the painted size, so track it. */
	$effect(() => {
		if (!svg) return;
		const measure = () => svg && tools.setViewportBox(svg.getBoundingClientRect());
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(svg);
		return () => observer.disconnect();
	});

	type Draft = { pointerId: number; start: Point; end: Point };
	type Pan = { pointerId: number; clientX: number; clientY: number };

	let draft = $state<Draft | null>(null);
	let pan = $state<Pan | null>(null);
	// Not reactive: only pointer handlers read it, never the template.
	let gesture: { pointerId: number; active: CanvasGesture } | null = null;

	const design = $derived(editor.design);
	const sheetWidth = $derived(design.stock.sheetWidth);
	const sheetHeight = $derived(design.stock.sheetHeight);

	$effect(() => tools.setSheet({ sheetWidth, sheetHeight }));
	const ui = $derived(workspaceUi(editor.workspace.id));
	const controller = $derived(ui.canvasController(editor, tools));
	const screenUnit = $derived(1 / tools.scale);
	const drawing = $derived(tools.tool !== 'select');
	const armedPreset = $derived(
		editor.workspace.tools
			.find((tool) => tool.id === tools.tool)
			?.presets.find((preset) => preset.id === tools.preset)
	);
	/** The armed preset is clicked out a vertex at a time rather than dragged as a box. */
	const outlining = $derived(drawing && armedPreset?.gesture === 'outline');
	/** How near the first vertex a click closes the outline, in sheet millimeters. */
	const closeRadius = $derived(CLOSE_RADIUS_PX * screenUnit);

	// ---- coordinate mapping ------------------------------------------------
	// The drawing group is flipped once, so everything inside it is authored in
	// CAM coordinates (origin lower-left, y up). Pointer mapping goes through
	// the root SVG's CTM, which zoom and pan already move.

	function pointerToStock(event: PointerEvent): Point {
		if (!svg) return point(0, 0);
		const ctm = svg.getScreenCTM();
		if (!ctm) return point(0, 0);
		const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
		const snapping = tools.snapEnabled;
		return point(
			snap(clamp(local.x, 0, sheetWidth), snapping),
			snap(clamp(sheetHeight - local.y, 0, sheetHeight), snapping)
		);
	}

	const pointsAttr = (path: DesignPath) => path.points.map((p) => `${p.x},${p.y}`).join(' ');
	const pathClass = (path: DesignPath) =>
		path.type === 'cut' ? 'cut' : path.foldDirection === 'up' ? 'score-up' : 'score-down';

	/** The outline's last vertex to the cursor, landing on the first vertex when a click would close it. */
	const outlineEdge = $derived.by(() => {
		const last = tools.outline.at(-1);
		if (!outlining || !last || !tools.cursor) return null;
		const end = outlineCursor(tools.outline, controller.draftPoint(tools.cursor), closeRadius);
		return { from: last, to: end };
	});
	const outlineClosing = $derived(
		outlining &&
			tools.cursor !== null &&
			closesOutline(tools.outline, controller.draftPoint(tools.cursor), closeRadius)
	);

	const annotations = $derived(
		(tools.dimensionsShown && editor.workspace.annotations?.(design, design.activeSheetId)) ||
			NO_ANNOTATIONS
	);
	const measured = $derived(
		annotations.dimensions.flatMap((dimension) => {
			const lines = dimensionLines(dimension);
			return lines ? [{ ...lines, text: dimension.text }] : [];
		})
	);

	/** The box of every part at fault that is drawn on this sheet, once each. */
	const faults = $derived.by(() => {
		const sheetId = design.activeSheetId;
		const parts = new Map(
			editor.diagnostics.flatMap(({ target }) =>
				target.at === 'sheet' && target.sheetId === sheetId
					? target.parts.map((part) => [`${part.kind}:${part.id}`, part] as const)
					: []
			)
		);
		return [...parts].flatMap(([key, part]) => {
			const bounds = editor.workspace.selectionBounds(design, part, sheetId);
			return bounds ? [{ key, ...bounds }] : [];
		});
	});

	const draftRect = $derived.by(() => {
		if (!draft) return null;
		return {
			x: Math.min(draft.start.x, draft.end.x),
			y: Math.min(draft.start.y, draft.end.y),
			w: Math.abs(draft.end.x - draft.start.x),
			h: Math.abs(draft.end.y - draft.start.y)
		};
	});

	// ---- pointer handling --------------------------------------------------

	/** Fingers on the sheet, by pointer. Two of them move and scale the view, whatever tool is armed. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- only pointer handlers read it
	const touches = new Map<number, Anchor>();

	const anchorOf = (event: PointerEvent): Anchor => {
		const rect = svg!.getBoundingClientRect();
		return { x: event.clientX - rect.left, y: event.clientY - rect.top };
	};

	/** Follows a finger, and says whether the pair it is one of has taken the gesture over. */
	function pinch(event: PointerEvent): boolean {
		const last = touches.get(event.pointerId);
		if (!last || !svg) return false;
		const next = anchorOf(event);
		touches.set(event.pointerId, next);
		if (touches.size !== 2) return false;
		const other = [...touches].find(([id]) => id !== event.pointerId)![1];
		const spread = (a: Anchor, b: Anchor) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
		const scale = svg.getScreenCTM()?.a || 1;
		// The finger that moved carries the middle of the pair half as far.
		tools.setView({
			...tools.view,
			x: tools.view.x - (next.x - last.x) / 2 / scale,
			y: tools.view.y - (next.y - last.y) / 2 / scale
		});
		tools.zoomAt((tools.view.w * spread(last, other)) / spread(next, other), {
			x: (next.x + other.x) / 2,
			y: (next.y + other.y) / 2
		});
		return true;
	}

	function handlePointerDown(event: PointerEvent): void {
		if (pan) return;
		if (event.pointerType === 'touch' && svg) {
			touches.set(event.pointerId, anchorOf(event));
			if (touches.size === 2) {
				// What the first finger began was the start of this, not a drawing.
				draft = null;
				if (gesture) {
					gesture = null;
					editor.commit();
				}
				return;
			}
		}
		if (event.button === 1 || (event.button === 0 && tools.panArmed)) {
			event.preventDefault();
			pan = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY };
			svg?.setPointerCapture(event.pointerId);
			return;
		}
		if (event.button !== 0) return;
		// preventDefault below keeps focus where it was, so a field edited last
		// would otherwise swallow the keyboard shortcuts meant for the drawing.
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();

		if (!drawing) {
			const active = controller.press(event.target as Element, pointerToStock(event));
			if (!active) {
				editor.select(null);
				return;
			}
			event.preventDefault();
			gesture = { pointerId: event.pointerId, active };
			svg?.setPointerCapture(event.pointerId);
			return;
		}

		event.preventDefault();
		if (outlining) {
			const step = addOutlineVertex(
				tools.outline,
				controller.draftPoint(pointerToStock(event)),
				closeRadius
			);
			if (step.kind === 'open') {
				tools.setOutline(step.points);
				return;
			}
			controller.finishOutline?.(step.points);
			tools.select();
			return;
		}
		const start = controller.draftPoint(pointerToStock(event));
		draft = { pointerId: event.pointerId, start, end: start };
		svg?.setPointerCapture(event.pointerId);
	}

	function handlePointerMove(event: PointerEvent): void {
		if (pinch(event)) return;
		if (pan && event.pointerId === pan.pointerId) {
			const ctm = svg?.getScreenCTM();
			const scale = ctm?.a || 1;
			tools.setView({
				...tools.view,
				x: tools.view.x - (event.clientX - pan.clientX) / scale,
				y: tools.view.y - (event.clientY - pan.clientY) / scale
			});
			pan.clientX = event.clientX;
			pan.clientY = event.clientY;
			return;
		}

		tools.setCursor(pointerToStock(event));

		if (gesture && event.pointerId === gesture.pointerId) {
			gesture.active.move(pointerToStock(event));
			return;
		}

		if (draft && event.pointerId === draft.pointerId) {
			draft = { ...draft, end: controller.draftPoint(pointerToStock(event)) };
		}
	}

	function handlePointerUp(event: PointerEvent): void {
		touches.delete(event.pointerId);
		if (pan && event.pointerId === pan.pointerId) {
			pan = null;
			return;
		}
		if (gesture && event.pointerId === gesture.pointerId) {
			gesture = null;
			editor.commit();
			return;
		}
		if (!draft || event.pointerId !== draft.pointerId) return;

		const rect = draftRect;
		draft = null;
		if (rect) controller.finishDraft(rect);
		tools.select();
	}

	function handleWheel(event: WheelEvent): void {
		event.preventDefault();
		if (!svg) return;
		const rect = svg.getBoundingClientRect();
		tools.setViewportBox(rect);
		tools.zoomAt(wheelWidth(tools.view, event.deltaY, event.deltaMode, design.stock), {
			x: event.clientX - rect.left,
			y: event.clientY - rect.top
		});
	}

	function handlePointerLeave(): void {
		if (gesture || draft) return;
		tools.setCursor(null);
	}
</script>

<svelte:window
	onkeydown={(event) => {
		const typing = Boolean(
			(event.target as HTMLElement)?.closest('input, select, textarea, [contenteditable]')
		);
		if (
			event.code === 'Space' &&
			!event.repeat &&
			!(event.target as HTMLElement)?.closest('input, select, textarea, button')
		) {
			tools.armPan(true);
			event.preventDefault();
		}
		if (event.key === 'Escape') tools.select();
		// While an outline is being drawn, deleting takes back its last vertex.
		if ((event.key === 'Delete' || event.key === 'Backspace') && !typing && tools.outline.length) {
			event.preventDefault();
			tools.setOutline(tools.outline.slice(0, -1));
			return;
		}
		if ((event.key === 'Delete' || event.key === 'Backspace') && !typing && !gesture) {
			const selection = editor.selection;
			if (!selection) return;
			event.preventDefault();
			editor.update((design) => editor.workspace.removeSelection(design, selection));
		}
	}}
	onkeyup={(event) => event.code === 'Space' && tools.armPan(false)}
	onblur={() => tools.armPan(false)}
/>

<div class="canvas-wrap">
	<svg
		bind:this={svg}
		class="drawing"
		class:draw-mode={drawing}
		class:pan-ready={tools.panArmed && !pan}
		class:panning={Boolean(pan)}
		viewBox={viewBoxAttr(tools.view)}
		style="--vs: {tools.scale}"
		role="application"
		aria-label="Design for the {design.activeSheetId} sheet"
		onpointerdown={handlePointerDown}
		onpointermove={handlePointerMove}
		onpointerup={handlePointerUp}
		onpointercancel={handlePointerUp}
		onpointerleave={handlePointerLeave}
		onwheel={handleWheel}
		onauxclick={(event) => event.button === 1 && event.preventDefault()}
	>
		<!-- One flip, so everything below is authored in CAM coordinates. -->
		<g transform="translate(0 {sheetHeight}) scale(1 -1)">
			<rect class="sheet-outline" x="0" y="0" width={sheetWidth} height={sheetHeight} />

			{#each verticalGridLines(tools.view, tools.viewportBox, design.stock) as line (line.index)}
				<line
					class="grid-line {gridLineKind(line.position)}"
					x1={line.position}
					y1="0"
					x2={line.position}
					y2={sheetHeight}
				/>
			{/each}
			{#each horizontalGridLines(tools.view, tools.viewportBox, design.stock) as line (line.index)}
				<line
					class="grid-line {gridLineKind(line.position)}"
					x1="0"
					y1={line.position}
					x2={sheetWidth}
					y2={line.position}
				/>
			{/each}

			<SheetArtwork {editor} />
			<ui.CanvasLayer {editor} {tools} plane="under" {drawing} {screenUnit} />

			{#each editor.geometry.paths as path, index (index)}
				{#if path.closed}
					<polygon class={pathClass(path)} points={pointsAttr(path)} />
				{:else}
					<polyline class={pathClass(path)} points={pointsAttr(path)} />
				{/if}
			{/each}
			{#each editor.geometry.tabs as tab, index (index)}
				<line
					class="tab-mark"
					x1={tab.points[0].x}
					y1={tab.points[0].y}
					x2={tab.points[1].x}
					y2={tab.points[1].y}
				/>
			{/each}

			{#each annotations.guides as guide (guide.name)}
				<polygon class="guide" points={guide.outline.map((p) => `${p.x},${p.y}`).join(' ')} />
			{/each}
			{#each measured as item, index (index)}
				{#each [item.line, ...item.extensions] as [a, b], part (part)}
					<line class="dimension" class:extension={part > 0} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
				{/each}
			{/each}

			{#each faults as box (box.key)}
				<rect
					class="fault-box"
					x={box.left}
					y={box.bottom}
					width={Math.max(0, box.right - box.left)}
					height={Math.max(0, box.top - box.bottom)}
				/>
			{/each}

			<ui.CanvasLayer {editor} {tools} plane="over" {drawing} {screenUnit} />

			{#if draftRect}
				<rect
					class="draft"
					x={draftRect.x}
					y={draftRect.y}
					width={draftRect.w}
					height={draftRect.h}
				/>
			{/if}

			{#if outlining && tools.outline.length}
				<polyline
					class="draft-outline"
					points={tools.outline.map((p) => `${p.x},${p.y}`).join(' ')}
				/>
				{#if outlineEdge}
					<line
						class="draft-outline"
						x1={outlineEdge.from.x}
						y1={outlineEdge.from.y}
						x2={outlineEdge.to.x}
						y2={outlineEdge.to.y}
					/>
				{/if}
				{#each tools.outline as vertex, index (index)}
					<circle
						class="outline-vertex"
						class:first={index === 0}
						class:closing={index === 0 && outlineClosing}
						cx={vertex.x}
						cy={vertex.y}
						r={(index === 0 ? 5 : 3) * screenUnit}
					/>
				{/each}
			{/if}

			{#if tools.cursor}
				<line class="cursor-guide" x1="0" y1={tools.cursor.y} x2={sheetWidth} y2={tools.cursor.y} />
				<line
					class="cursor-guide"
					x1={tools.cursor.x}
					y1="0"
					x2={tools.cursor.x}
					y2={sheetHeight}
				/>
			{/if}

			<circle class="origin" cx="0" cy="0" r={3.4 * screenUnit} />
		</g>

		<!-- Labels live outside the flip so their glyphs are not mirrored. -->
		{#each annotations.guides as guide (guide.name)}
			{@const corner = guideCorner(guide)}
			{#if corner}
				<text class="guide-name" x={corner.x} y={sheetHeight - corner.y} dy="-0.5em"
					>{guide.name}</text
				>
			{/if}
		{/each}
		{#each measured as item, index (index)}
			{@const y = sheetHeight - item.middle.y}
			<text
				class="dimension-text"
				x={item.middle.x}
				{y}
				dy="-0.4em"
				transform={item.upright ? `rotate(-90 ${item.middle.x} ${y})` : undefined}>{item.text}</text
			>
		{/each}
		<ui.CanvasLayer {editor} {tools} plane="labels" {drawing} {screenUnit} />
	</svg>
</div>

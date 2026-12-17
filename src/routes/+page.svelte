<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { designSvg } from '$lib/core/export/svg.js';
	import { createEditorState } from '$lib/editor/state.svelte.js';
	import { createMachineLink } from '$lib/editor/machine-link.svelte.js';
	import { sheetPrograms } from '$lib/editor/programs.js';
	import { createToolState } from '$lib/editor/tools.svelte.js';
	import { designHistorySignature } from '$lib/editor/history.js';
	import { editsText, shortcutFor } from '$lib/editor/shortcuts.js';
	import { boundsVisible } from '$lib/editor/viewport.js';
	import type { Diagnostic, SettingsPanel } from '$lib/core/design/diagnostics.js';
	import { display } from '$lib/core/units.js';
	import type { WorkspaceId } from '$lib/core/design/workspace.js';
	import { fileArtwork } from '$lib/core/export/design-file.js';
	import { readArtworkFile } from '$lib/editor/art-drawing.js';
	import {
		DEFAULT_WORKSPACE,
		documentArtwork,
		workspaceById,
		type WorkspaceImported
	} from '$lib/features/workspaces.js';
	import {
		designFileName,
		designFileText,
		isFirstVisit,
		download,
		loadDraft,
		loadMaterialFile,
		loadProbeSettings,
		loadSurfaceFile,
		loadSurfaceMap,
		markVisited,
		readDesignFile,
		saveDraft,
		saveMaterialFile,
		saveProbeSettings,
		saveSurfaceFile,
		saveSurfaceMap,
		sheetFileStem
	} from '$lib/editor/persistence.js';
	import AssemblyViewer from '$lib/components/editor/AssemblyViewer.svelte';
	import Canvas from '$lib/components/editor/Canvas.svelte';
	import { workspaceUi } from '$lib/components/workspaces/index.js';
	import Icon from '$lib/components/icons/Icon.svelte';
	import ProblemList from '$lib/components/editor/ProblemList.svelte';
	import Inspector from '$lib/components/editor/Inspector.svelte';
	import SheetTabs from '$lib/components/editor/SheetTabs.svelte';
	import SimulationDialog from '$lib/components/editor/SimulationDialog.svelte';
	import StartDialog from '$lib/components/editor/StartDialog.svelte';
	import ToolRail from '$lib/components/editor/ToolRail.svelte';
	import TopBar from '$lib/components/editor/TopBar.svelte';

	const editor = createEditorState();
	const link = createMachineLink(() => editor.design.stock.units);
	const tools = createToolState();
	let importInput = $state<HTMLInputElement>();
	let workspaceImportInput = $state<HTMLInputElement>();
	/** The workspace import the file picker was opened for. */
	let pendingImport = $state<string | null>(null);
	/** What the last workspace import brought in, shown until the document next changes. */
	let importSummary = $state.raw<{ text: string; design: unknown } | null>(null);
	const pendingImportEntry = $derived(
		editor.workspace.imports.find((entry) => entry.id === pendingImport) ?? null
	);
	let simulating = $state(false);
	/** The workspace whose starter is open, and whether it opened by itself on a first visit. */
	let starting = $state<WorkspaceId | null>(null);
	let welcome = $state(false);
	/** Whether the flat sheet is on screen, alone or beside the assembly. */
	const flat = $derived(
		tools.viewMode !== 'assembly' || !workspaceUi(editor.workspace.id).assembly
	);
	let notice = $state('Local-first. Nothing leaves this browser.');
	let error = $state('');

	const ui = $derived(workspaceUi(editor.workspace.id));
	const baseName = $derived(sheetFileStem(editor.design, editor.design.activeSheetId));
	/** Whether the browser is keeping the draft. While it is not, closing the page loses the work. */
	let draftSaved = $state(true);
	/** The design as first opened or last written to a file, which is safe without a draft. */
	let filedSignature = designHistorySignature(editor.design);
	/** The settings panel a diagnostic was last followed to. */
	let panelRequest = $state.raw<{ panel: SettingsPanel; count: number } | null>(null);

	// Restoring runs once, outside the reactive graph, so it cannot re-enter
	// the autosave effect below.
	onMount(() => {
		const surfaceMap = loadSurfaceMap();
		if (surfaceMap) editor.setSurfaceMap(surfaceMap);
		editor.setSurfaceFile(loadSurfaceFile());
		editor.setMaterialFile(loadMaterialFile());
		const probeSettings = loadProbeSettings();
		if (probeSettings) link.setProbeSettings(probeSettings);
		const draft = loadDraft();
		// Pictures a lost draft named are forgotten along with it.
		void editor.artwork.restore(draft ? documentArtwork(draft) : []);
		if (draft) {
			editor.setDesign(draft);
			notice = 'Local draft restored.';
		} else if (isFirstVisit()) {
			welcome = true;
			starting = DEFAULT_WORKSPACE;
		}
		markVisited();
	});

	$effect(() => {
		const saved = saveDraft(editor.design);
		draftSaved = saved && editor.artwork.kept;
	});

	$effect(() => {
		saveSurfaceMap(editor.surfaceMap);
	});

	$effect(() => {
		saveSurfaceFile(editor.surfaceFile);
	});

	$effect(() => {
		saveMaterialFile(editor.materialFile);
	});

	$effect(() => {
		saveProbeSettings(link.probeSettings);
	});

	// A tool belongs to a workspace, so one armed on another sheet's workspace
	// must not stay armed where it means nothing.
	let toolWorkspace = editor.workspace.id;
	$effect(() => {
		const id = editor.workspace.id;
		if (id !== toolWorkspace) {
			toolWorkspace = id;
			tools.select();
		}
	});

	/** Frames the current selection, or the whole sheet when nothing is selected. */
	function zoomFit(event: MouseEvent): void {
		const bounds =
			event.shiftKey && editor.selection
				? editor.workspace.selectionBounds(
						editor.design,
						editor.selection,
						editor.design.activeSheetId
					)
				: null;
		if (bounds) tools.frame(bounds);
		else tools.fit();
	}

	/**
	 * Goes to where a diagnostic is put right: its settings panel, or its sheet
	 * with the part at fault selected and in view.
	 */
	function reveal({ target }: Diagnostic): void {
		const { sheetId } = target;
		if (sheetId !== null && editor.design.sheets.some((sheet) => sheet.id === sheetId)) {
			editor.setActiveSheet(sheetId);
		}
		if (target.at === 'panel') {
			panelRequest = { panel: target.panel, count: (panelRequest?.count ?? 0) + 1 };
			return;
		}
		if (!flat) tools.setViewMode('flat');
		tools.select();
		const part = target.parts[0] ?? null;
		editor.select(part);
		const bounds =
			part && editor.workspace.selectionBounds(editor.design, part, editor.design.activeSheetId);
		if (bounds && !boundsVisible(tools.view, tools.viewportBox, bounds, editor.design.stock))
			tools.frame(bounds);
	}

	/**
	 * Undo and redo from the keyboard, in 2D and 3D alike. An outline being
	 * drawn is not in the document yet, so undo takes back its last corner.
	 */
	function handleShortcut(event: KeyboardEvent): void {
		const shortcut = shortcutFor(event);
		if (!shortcut || simulating || starting || editsText(event.target)) return;
		event.preventDefault();
		if (tools.outline.length) {
			if (shortcut === 'undo') tools.setOutline(tools.outline.slice(0, -1));
		} else if (shortcut === 'undo') editor.undo();
		else editor.redo();
	}

	function saveDesign(): void {
		download(
			designFileName(editor.design),
			designFileText(editor.design, editor.artwork.pick(documentArtwork(editor.design))),
			'application/json'
		);
		filedSignature = designHistorySignature(editor.design);
		notice = 'Design file exported.';
	}

	function exportSvg(): void {
		const art = (
			editor.workspace.graphics?.(editor.design, editor.design.activeSheetId) ?? []
		).flatMap((item) => {
			const drawn = editor.artwork.of(item.art);
			return drawn ? [{ ...item, href: drawn.url }] : [];
		});
		const labels = editor.workspace.labels(editor.design, editor.design.activeSheetId);
		const annotations = tools.dimensionsShown
			? editor.workspace.annotations?.(editor.design, editor.design.activeSheetId)
			: undefined;
		download(
			`${baseName}.svg`,
			designSvg(editor.geometry, labels, annotations, editor.design.stock, art),
			'image/svg+xml'
		);
		notice = 'Design SVG exported.';
	}

	function exportGcode(): void {
		if (editor.diagnostics.length) {
			error = 'Resolve validation issues before generating machine output.';
			return;
		}
		const programs = sheetPrograms(editor);
		error = '';
		const [only] = programs;
		if (programs.length === 1 && only) {
			// Nothing is creased from the back, so one program does the whole sheet.
			download(`${baseName}.nc`, only.text, 'text/plain');
			notice = 'Cut program exported.';
			return;
		}
		programs.forEach((program, index) =>
			download(`${baseName}-0${index + 1}-${program.operation}.nc`, program.text, 'text/plain')
		);
		notice = 'Crease and cut programs exported. Run the crease program first, spindle off.';
	}

	/**
	 * The simulation runs the emitted program, so it is only meaningful once the
	 * design passes the same validation that gates export.
	 */
	function openSimulation(): void {
		if (editor.diagnostics.length) {
			error = 'Resolve validation issues before simulating machine output.';
			return;
		}
		error = '';
		simulating = true;
	}

	/**
	 * Starts over in a workspace. The draft is overwritten as soon as the design
	 * changes, so the operator confirms first; undo still brings the old design back.
	 */
	function newProject(workspaceId: WorkspaceId): void {
		const label = workspaceById(workspaceId).label;
		const replace = `Start a new ${label} project? This replaces the current design. Undo brings it back, or save a design file first to keep it.`;
		if (!confirm(replace)) return;
		editor.newDesign(workspaceId);
		tools.select();
		tools.setViewMode('flat');
		tools.fit();
		error = '';
		notice = `New ${label} project started.`;
	}

	function chooseWorkspaceImport(importId: string): void {
		pendingImport = importId;
		// The accept list is bound to the pending import, so let it render first.
		void tick().then(() => workspaceImportInput?.click());
	}

	async function importIntoSheet(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		const entry = pendingImportEntry;
		if (!file || !entry) return;
		try {
			const sheetId = editor.design.activeSheetId;
			let result: WorkspaceImported;
			if ('readPicture' in entry) {
				const artwork = await readArtworkFile(file);
				await editor.artwork.add(artwork);
				result = entry.readPicture(editor.design, sheetId, artwork);
			} else result = entry.read(editor.design, sheetId, await file.text(), file.name);
			editor.update(() => result.design);
			editor.select(result.selection);
			tools.select();
			notice = result.notice;
			importSummary = { text: result.notice, design: editor.design };
			error = '';
		} catch (reason) {
			error = reason instanceof Error ? reason.message : 'The file could not be imported.';
		} finally {
			input.value = '';
		}
	}

	async function importDesign(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		try {
			const text = await file.text();
			const design = readDesignFile(text);
			await editor.artwork.add(...fileArtwork(text));
			editor.setDesign(design);
			notice = 'Design imported.';
			error = '';
		} catch (reason) {
			error = reason instanceof Error ? reason.message : 'The design could not be imported.';
		} finally {
			input.value = '';
		}
	}
</script>

<svelte:window
	onkeydown={handleShortcut}
	onbeforeunload={(event) => {
		if (!draftSaved && designHistorySignature(editor.design) !== filedSignature) {
			event.preventDefault();
		}
		// Leaving mid-program stops the stream, and GRBL finishes what it has
		// buffered and waits there, spindle still on if it was.
		if (link.job?.phase === 'running') event.preventDefault();
	}}
/>

<svelte:head>
	<title>KorCad</title>
	<meta
		name="description"
		content="Local-first 2D CAD/CAM for makers: design sheet parts and export G-code for your CNC."
	/>
</svelte:head>

<main class="app-shell">
	<TopBar
		{editor}
		{tools}
		onStart={(workspace) => (starting = workspace)}
		onNewProject={newProject}
		onImport={() => importInput?.click()}
		onSaveDesign={saveDesign}
		onExportSvg={exportSvg}
		onExportGcode={exportGcode}
		onSimulate={openSimulation}
	/>
	<ToolRail {editor} {tools} onWorkspaceImport={chooseWorkspaceImport} />

	<section class="stage" aria-label="Drawing">
		<SheetTabs {editor} />
		<div class="views">
			{#if flat}
				<Canvas {editor} {tools} />
			{/if}
			{#if tools.viewMode !== 'flat' && ui.assembly}
				<AssemblyViewer {editor} {tools} />
			{/if}
		</div>
	</section>

	<footer class="workspace-foot">
		{#if !draftSaved}
			<p class="draft-warning" role="alert">
				<span>
					This browser can't keep a draft of your work: its storage is full or blocked. Save a
					design file before closing the page.
				</span>
				<button class="button" onclick={saveDesign}>Save design file</button>
			</p>
		{/if}
		<div
			class="legend"
			title="The plan shows the design. Exported G-code also allows for the tool; make a test cut before trusting a new material."
		>
			<span><i class="swatch cut"></i>Through cut</span>
			{#if editor.workspace.capabilities.folding}
				<span><i class="swatch score-down"></i>Down fold</span>
				<span><i class="swatch score-up"></i>Up fold</span>
			{/if}
			<span><i class="swatch tab"></i>Holding tab</span>
		</div>
		<div class="foot-right">
			{#if flat && editor.workspace.annotations}
				<button
					class="button"
					class:active={tools.dimensionsShown}
					aria-pressed={tools.dimensionsShown}
					title="Show measurements on the plan and in exported SVG"
					onclick={() => tools.setDimensionsShown(!tools.dimensionsShown)}>Dimensions</button
				>
			{/if}
			{#if flat}
				<div class="zoom" role="group" aria-label="Zoom">
					<button
						class="button icon"
						aria-label="Zoom out"
						title="Zoom out"
						onclick={() => tools.zoomBy(1 / 1.35)}
					>
						<Icon name="remove" size={18} />
					</button>
					<span class="zoom-readout">{Math.round(tools.zoom * 100)}%</span>
					<button
						class="button icon"
						aria-label="Zoom in"
						title="Zoom in"
						onclick={() => tools.zoomBy(1.35)}
					>
						<Icon name="add" size={18} />
					</button>
					<button
						class="button icon"
						aria-label="Fit sheet; hold shift to frame the selection"
						title="Fit sheet (shift: frame selection)"
						onclick={zoomFit}
					>
						<Icon name="fit_screen" size={18} />
					</button>
				</div>
			{/if}
			<p class="readout">
				{#if tools.viewMode === 'assembly'}
					Drag to orbit, scroll to zoom
				{:else if tools.cursor}
					X {display(tools.cursor.x, editor.design.stock.units).toFixed(
						editor.design.stock.units === 'in' ? 3 : 1
					)} &middot; Y {display(tools.cursor.y, editor.design.stock.units).toFixed(
						editor.design.stock.units === 'in' ? 3 : 1
					)}
					{editor.design.stock.units}
				{:else}
					X &mdash; &middot; Y &mdash;
				{/if}
			</p>
			{#if error}
				<p class="status error">{error}</p>
			{/if}
			{#if editor.diagnostics.length}
				<ProblemList diagnostics={editor.diagnostics} onReveal={reveal} />
			{:else if !error && importSummary?.design === editor.design}
				<p class="status ok">{importSummary.text}</p>
			{:else if !error}
				<p class="status ok">No problems found</p>
			{/if}
		</div>
	</footer>

	<Inspector {editor} {link} {panelRequest} />

	<StartDialog
		{editor}
		workspace={starting}
		{welcome}
		onClose={() => {
			starting = null;
			welcome = false;
		}}
		onOpenFile={() => importInput?.click()}
	/>
	<SimulationDialog {editor} open={simulating} onClose={() => (simulating = false)} />

	<input
		bind:this={importInput}
		hidden
		type="file"
		accept=".json,.korcad.json"
		onchange={importDesign}
	/>
	<input
		bind:this={workspaceImportInput}
		hidden
		type="file"
		accept={pendingImportEntry?.accept ?? ''}
		onchange={importIntoSheet}
	/>
	<p aria-live="polite" class="sr-only">{notice}</p>

	<!-- Moving a machine needs a way to stop it that no panel can fold away or scroll off. -->
	{#if link.connected}
		<button
			class="machine-stop"
			type="button"
			title="Stop the machine: cancel any jog, hold, and reset the controller"
			onclick={() => link.stop()}>Stop</button
		>
	{/if}
</main>

import type {
	DesignState,
	FabricationMode,
	MachineSettings,
	Sheet,
	StockSettings
} from '$lib/core/design/types.js';
import type { Selection, WorkspaceId } from '$lib/core/design/workspace.js';
import { machineProfileFor, referencedProfiles, sheetView } from '$lib/core/design/machine.js';
import {
	createSurfaceMap,
	sameSurfaceGrid,
	surfaceGrid,
	surfaceMapErrors,
	type SurfaceGrid,
	type SurfaceMap
} from '$lib/core/cam/surface.js';
import { inPanel, type Diagnostic } from '$lib/core/design/diagnostics.js';
import { sameMaterialPreset, type MaterialPreset } from '$lib/core/design/material.js';
import {
	addProfile,
	addStockProfile,
	assignProfile,
	deleteProfile,
	duplicateProfile,
	setFabricationMode
} from '$lib/core/design/profiles.js';
import {
	applyMaterialPreset,
	createDefaultDesign,
	materialPreset
} from '$lib/features/document.js';
import {
	activeSheet,
	activeWorkspace,
	presentWorkspaces,
	reconcileDocument,
	sheetForWorkspace,
	validateDocument,
	workspaceById
} from '$lib/features/workspaces.js';
import { nextSheetName } from '$lib/core/design/sheets.js';
import { createArtwork } from './artwork.svelte.js';
import { createHistory } from './history.js';
import type { LinkedFile, SavedFile } from './text-files.js';

const newId = () => crypto.randomUUID();

const clone = (design: DesignState): DesignState =>
	JSON.parse(JSON.stringify(design)) as DesignState;

export type { Selection };

/**
 * The single owner of the design document. Components read derived values and
 * call actions; nothing else mutates the document.
 *
 * The editor knows no workspace's vocabulary. It looks the active sheet's
 * workspace up in the registry for geometry, tools, and export, and offers one
 * primitive for changing the document — `update` as one undo step, `preview`
 * mid-gesture. Each workspace keeps its own verbs in its own actions module,
 * built on that primitive.
 *
 * Every mutation funnels through `apply` or `preview`, which is where every
 * workspace present reconciles derived values, such as spanning support
 * heights — so no consumer has to re-derive them.
 *
 * Selection is held here but outside the document: it is editor state, so it
 * is never saved and never makes an undo step.
 */
export function createEditorState(initial: DesignState = createDefaultDesign()) {
	let design = $state<DesignState>(clone(initial));
	let selected = $state<Selection | null>(null);
	// The table's surface belongs to the CNC, not the document: like the
	// selection it is never in a design file or an undo step.
	let surfaceMap = $state<SurfaceMap>(createSurfaceMap());
	// The files the material and the table's surface were last opened from or
	// saved to. They name a file on this computer, so they are kept beside the
	// selection rather than in the document, and undo leaves them be.
	let materialFile = $state.raw<LinkedFile<MaterialPreset> | null>(null);
	let surfaceFile = $state.raw<LinkedFile<SurfaceGrid> | null>(null);
	// Pictures are named by the document and kept out of it; undo leaves them be too.
	const artwork = createArtwork();
	const history = createHistory(initial);
	// History lives outside the reactive graph, so its availability is mirrored
	// here whenever a command runs.
	let canUndo = $state(false);
	let canRedo = $state(false);
	/** A gesture has changed the document and not yet been committed. */
	let previewing = false;

	/** The workspace the active sheet is drawn in. */
	const workspace = $derived(activeWorkspace(design));
	const geometry = $derived(workspace.geometry(design));
	/** Export and simulation are gated on these, so a map that is on is checked with the design. */
	const diagnostics = $derived<Diagnostic[]>([
		...validateDocument(design),
		...surfaceMapErrors(surfaceMap, referencedProfiles(design), design.stock).map((message) => ({
			message,
			target: inPanel('surface')
		}))
	]);
	/**
	 * The active sheet's document view: stock plus the machine settings of the
	 * profile that sheet is cut on. CAM and export are answered per sheet, so
	 * this is what they are handed.
	 */
	const view = $derived(sheetView(design));
	/** The material as a preset would save it, carrying the linked file's sections this design has no use for. */
	const material = $derived(materialPreset(design, materialFile?.saved ?? null));
	const machine = $derived(machineProfileFor(design, design.activeSheetId));
	/**
	 * A selection is only reported while the thing it names exists, so an undo
	 * that removes a freshly added entity cannot leave the inspector pointing at
	 * nothing.
	 */
	const selection = $derived(
		selected && workspace.selectionExists(design, selected) ? selected : null
	);

	/** Applies a design change and records one undo step. */
	function apply(next: DesignState): void {
		design = reconcileDocument(next);
		history.commit(design);
		previewing = false;
		syncHistory();
	}

	function syncHistory(): void {
		canUndo = history.canUndo;
		canRedo = history.canRedo;
	}

	/**
	 * Adds a sheet and shows it. It is cut on the machine the operator is
	 * already working on, drawn in the given workspace, or the active sheet's,
	 * and is of that workspace's first type unless another is given.
	 */
	function addSheet(workspaceId: WorkspaceId = activeSheet(design).workspace, type?: string): void {
		const sheet: Sheet = {
			id: newId(),
			name: nextSheetName(design.sheets),
			workspace: workspaceId,
			type: type ?? workspaceById(workspaceId).sheetTypes[0]!.id,
			machineProfileId: machine.id
		};
		const workspaces =
			design.workspaces[workspaceId] === undefined
				? { ...design.workspaces, [workspaceId]: workspaceById(workspaceId).defaults() }
				: design.workspaces;
		apply({
			...design,
			workspaces,
			sheets: [...design.sheets, sheet],
			activeSheetId: sheet.id
		});
	}

	return {
		get design() {
			return design;
		},
		get view() {
			return view;
		},
		/** The pictures graphics are made from, and drawings of them. */
		artwork,
		get workspace() {
			return workspace;
		},
		/** The machine profile the active sheet is cut on. */
		get machine() {
			return machine;
		},
		get geometry() {
			return geometry;
		},
		get diagnostics() {
			return diagnostics;
		},
		get canUndo() {
			return canUndo;
		},
		get canRedo() {
			return canRedo;
		},
		get selection() {
			return selection;
		},
		/** The table's measured surface, which programs follow when it is on. */
		get surfaceMap() {
			return surfaceMap;
		},
		setSurfaceMap(next: SurfaceMap) {
			surfaceMap = next;
		},
		/** The surface file the map was last opened from or saved to. */
		get surfaceFile() {
			return surfaceFile;
		},
		/** Whether the map's measurements differ from the file they were last opened from or saved to. */
		get surfaceUnsaved() {
			return surfaceFile !== null && !sameSurfaceGrid(surfaceMap, surfaceFile.saved);
		},
		setSurfaceFile(next: LinkedFile<SurfaceGrid> | null) {
			surfaceFile = next;
		},
		/**
		 * Takes a surface file's measurements. Whether programs follow the map
		 * stays as the operator left it.
		 */
		openSurfaceFile(grid: SurfaceGrid, file: SavedFile) {
			surfaceMap = { enabled: surfaceMap.enabled, ...surfaceGrid(grid) };
			surfaceFile = { ...file, saved: surfaceGrid(grid) };
		},

		/** The design's material as a preset would save it. */
		get material() {
			return material;
		},
		get materialFile() {
			return materialFile;
		},
		/** Whether the material differs from the preset file it was last opened from or saved to. */
		get materialUnsaved() {
			return materialFile !== null && !sameMaterialPreset(material, materialFile.saved);
		},
		setMaterialFile(next: LinkedFile<MaterialPreset> | null) {
			materialFile = next;
		},
		/**
		 * Cuts the design from a preset's material, as one undo step. What the
		 * file is then said to hold is the material as it now stands, so a
		 * design with a workspace the file had no settings for does not open
		 * already unsaved.
		 */
		openMaterialPreset(preset: MaterialPreset, file: SavedFile) {
			apply(applyMaterialPreset(design, preset));
			materialFile = { ...file, saved: materialPreset(design, preset) };
		},

		/** Changes the document as one undo step. */
		update(change: (design: DesignState) => DesignState) {
			apply(change(design));
		},
		/**
		 * Changes the document without recording history. A drag calls this on
		 * every pointer move and `commit()` once at the end, so one gesture is one
		 * undo step rather than hundreds.
		 */
		preview(change: (design: DesignState) => DesignState) {
			design = reconcileDocument(change(design));
			previewing = true;
		},
		/** Ends a gesture, recording everything since the last commit as one step. */
		commit() {
			history.commit(design);
			previewing = false;
			syncHistory();
		},
		select(next: Selection | null) {
			selected = next;
		},

		setDesign(next: DesignState) {
			selected = null;
			apply(clone(next));
		},
		/**
		 * Replaces the document with a new, empty one drawn in `workspaceId`. It is
		 * one undo step, so a project started by mistake can be taken back.
		 */
		newDesign(workspaceId: WorkspaceId) {
			selected = null;
			apply(createDefaultDesign(workspaceId));
		},
		/** Names the project, which its saved and exported files are named after. */
		renameProject(name: string) {
			apply({ ...design, name: name.trim() });
		},
		setStock<K extends keyof StockSettings>(key: K, value: StockSettings[K]) {
			apply({ ...design, stock: { ...design.stock, [key]: value } });
		},
		/**
		 * Edits the profile the active sheet is cut on. Every sheet sharing that
		 * profile changes with it, which is the point of naming machines.
		 */
		renameMachineProfile(name: string) {
			apply({
				...design,
				machineProfiles: design.machineProfiles.map((profile) =>
					profile.id === machine.id ? { ...profile, name } : profile
				)
			});
		},
		setMachineSetting<K extends keyof MachineSettings>(key: K, value: MachineSettings[K]) {
			apply({
				...design,
				machineProfiles: design.machineProfiles.map((profile) =>
					profile.id === machine.id ? { ...profile, [key]: value } : profile
				)
			});
		},
		/** Cuts the active sheet on another existing profile. */
		assignMachineProfile(profileId: string) {
			apply(assignProfile(design, design.activeSheetId, profileId));
		},
		/** Adds a stock drag-knife profile and cuts the active sheet on it. */
		addMachineProfile() {
			apply(addProfile(design, design.activeSheetId, newId()));
		},
		/** Adds a stock profile for a kind of machine and cuts the active sheet on it. */
		addStockMachineProfile(fabricationMode: FabricationMode) {
			apply(addStockProfile(design, design.activeSheetId, newId(), fabricationMode));
		},
		/** Changes the kind of machine the active sheet's profile is, renaming a stock name to match. */
		setFabricationMode(fabricationMode: FabricationMode) {
			apply(setFabricationMode(design, machine.id, fabricationMode));
		},
		/** Copies the active sheet's profile and cuts the active sheet on the copy. */
		duplicateMachineProfile() {
			apply(duplicateProfile(design, design.activeSheetId, newId()));
		},
		/** Deletes the active sheet's profile; its sheets move to the first remaining one. */
		deleteMachineProfile() {
			apply(deleteProfile(design, machine.id));
		},
		/**
		 * Shows a sheet drawn in another workspace, adding one when the document
		 * has none. Only adding a sheet makes an undo step.
		 */
		switchWorkspace(id: WorkspaceId) {
			const sheetId = sheetForWorkspace(design, id);
			if (sheetId === null) addSheet(id);
			else design = { ...design, activeSheetId: sheetId };
		},
		/** Changing sheet is a view change, so it skips history. */
		setActiveSheet(sheetId: string) {
			design = { ...design, activeSheetId: sheetId };
		},

		addSheet,
		/** Makes a sheet another of its workspace's types, as one undo step. */
		setSheetType(id: string, type: string) {
			const sheet = design.sheets.find((candidate) => candidate.id === id);
			if (sheet && sheet.type !== type) {
				apply(workspaceById(sheet.workspace).setSheetType(design, id, type));
			}
		},
		renameSheet(id: string, name: string) {
			apply({
				...design,
				sheets: design.sheets.map((sheet) => (sheet.id === id ? { ...sheet, name } : sheet))
			});
		},
		/**
		 * Removes a sheet and every part cut from it. The last sheet stays.
		 */
		removeSheet(id: string) {
			if (design.sheets.length < 2) return;
			const released = presentWorkspaces(design).reduce(
				(next, candidate) => candidate.releaseSheet(next, id),
				design
			);
			const sheets = released.sheets.filter((sheet) => sheet.id !== id);
			apply({
				...released,
				sheets,
				activeSheetId: released.activeSheetId === id ? sheets[0]!.id : released.activeSheetId
			});
		},

		/** Takes back the last step. Ignored mid-gesture, which has yet to become a step. */
		undo() {
			if (previewing) return;
			const previous = history.undo(design);
			if (previous) {
				design = previous;
				syncHistory();
			}
		},
		redo() {
			if (previewing) return;
			const next = history.redo(design);
			if (next) {
				design = next;
				syncHistory();
			}
		}
	};
}

export type EditorState = ReturnType<typeof createEditorState>;

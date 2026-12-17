<script lang="ts">
	import { display, parseDisplay } from '$lib/core/units.js';
	import type { MachineSettings, StockSettings } from '$lib/core/design/types.js';
	import type { SettingsPanel } from '$lib/core/design/diagnostics.js';
	import { profileDeletion } from '$lib/core/design/profiles.js';
	import { serializeMaterialPreset } from '$lib/core/design/material.js';
	import { readMaterialFile } from '$lib/features/document.js';
	import {
		fileNameFor,
		fileStem,
		openTextFile,
		saveTextFile,
		type TextFileKind
	} from '$lib/editor/text-files.js';
	import { workspaceUi } from '$lib/components/workspaces/index.js';
	import CollapsiblePanel from './CollapsiblePanel.svelte';
	import FileLink from './FileLink.svelte';
	import MachinePanel from './MachinePanel.svelte';
	import RunPanel from './RunPanel.svelte';
	import SurfaceMapPanel from './SurfaceMapPanel.svelte';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import type { MachineLink } from '$lib/editor/machine-link.svelte.js';

	let {
		editor,
		link,
		panelRequest
	}: {
		editor: EditorState;
		link: MachineLink;
		/** The panel a diagnostic asked to see, and how many times one has been asked for. */
		panelRequest: { readonly panel: SettingsPanel; readonly count: number } | null;
	} = $props();

	/** What is being designed, and how it is cut. */
	const TABS = [
		{ id: 'design', label: 'Design', title: 'The design, and what it is made of' },
		{ id: 'make', label: 'Make', title: 'The tool, the machine, and running the job' }
	] as const;
	let tab = $state<(typeof TABS)[number]['id']>('design');

	// A panel asked for is no use behind the other tab, nor is a part just picked.
	$effect(() => {
		if (panelRequest) tab = panelRequest.panel === 'material' ? 'design' : 'make';
	});
	$effect(() => {
		if (editor.selection) tab = 'design';
	});

	/** How a panel hears that it was asked for; zero until it is. */
	const requested = (panel: SettingsPanel) =>
		panelRequest?.panel === panel ? panelRequest.count : 0;

	const design = $derived(editor.design);
	/** The active sheet's workspace supplies its own panels. */
	const ui = $derived(workspaceUi(editor.workspace.id));
	/** The profile the active sheet is cut with; the Tool panel edits it. */
	const machine = $derived(editor.machine);
	const sheetName = $derived(
		design.sheets.find((sheet) => sheet.id === design.activeSheetId)?.name ?? 'sheet'
	);
	const units = $derived(design.stock.units);

	const unitLabel = $derived(units === 'in' ? 'in' : 'mm');
	const mm = (value: number) => display(value, units);

	type NumericKey<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];

	const MATERIAL_FILE: TextFileKind = {
		description: 'Material preset',
		suffix: '.korcad-material.json'
	};
	const materialStatus = $derived(
		editor.materialFile ? fileStem(editor.materialFile.name, MATERIAL_FILE) : ''
	);

	/** Opening a preset is one undo step, so it asks nothing first. */
	async function openMaterial(): Promise<void> {
		const opened = await openTextFile(MATERIAL_FILE);
		if (!opened) return;
		editor.openMaterialPreset(readMaterialFile(opened.text), {
			name: opened.name,
			handle: opened.handle
		});
	}

	async function saveMaterial(saveAs: boolean): Promise<void> {
		const preset = editor.material;
		const target = editor.materialFile ?? {
			name: fileNameFor(`material-${mm(design.stock.material)}${unitLabel}`, MATERIAL_FILE),
			handle: null
		};
		const saved = await saveTextFile(
			serializeMaterialPreset(preset),
			target,
			MATERIAL_FILE,
			saveAs
		);
		if (saved) editor.setMaterialFile({ ...saved, saved: preset });
	}

	function setStock(key: NumericKey<StockSettings>, raw: string): void {
		const value = parseDisplay(raw, units);
		if (Number.isFinite(value)) editor.setStock(key, value);
	}
	/**
	 * Deleting a profile moves its sheets onto another machine, which changes
	 * what they cut, so the operator is told which sheets and which machine
	 * before it happens.
	 */
	function deleteProfile(): void {
		const deletion = profileDeletion(design, machine.id);
		if (!deletion) return;
		const sheets = deletion.movedSheets.join(', ');
		if (
			confirm(
				`Delete the ${machine.name} tool? ${sheets} will be cut with ${deletion.replacement.name} instead.`
			)
		) {
			editor.deleteMachineProfile();
		}
	}
	// Option values that cannot collide with a profile id, which is a UUID or `default`.
	const NEW_KNIFE = 'new-profile:knife';
	const NEW_ROUTER = 'new-profile:router';

	/**
	 * Cuts the active sheet on the chosen profile, or on a new stock profile when
	 * one of the "Add a tool" entries is picked, so a project can gain a kind
	 * of machine it has no profile for yet.
	 */
	function chooseMachine(select: HTMLSelectElement): void {
		if (select.value === NEW_KNIFE) editor.addStockMachineProfile('knife');
		else if (select.value === NEW_ROUTER) editor.addStockMachineProfile('router');
		else editor.assignMachineProfile(select.value);
		// If nothing changed, put the select back on the profile actually in use.
		select.value = machine.id;
	}
	/**
	 * Writes a length, or a feed in length per minute, onto the profile the
	 * active sheet is cut on, converting from the display units.
	 */
	function setMachine(key: NumericKey<MachineSettings>, raw: string): void {
		const value = parseDisplay(raw, units);
		if (Number.isFinite(value)) editor.setMachineSetting(key, value);
	}
	/** Writes a count, speed, or angle, which has no units to convert. */
	function setMachineCount(key: NumericKey<MachineSettings>, raw: string): void {
		const value = Number(raw);
		if (raw.trim() !== '' && Number.isFinite(value)) editor.setMachineSetting(key, value);
	}
</script>

<aside class="sidebar" aria-label="Settings">
	<div class="sidebar-tabs" role="tablist" aria-label="Settings">
		{#each TABS as item (item.id)}
			<button
				role="tab"
				id="tab-{item.id}"
				aria-selected={tab === item.id}
				aria-controls="settings-{item.id}"
				title={item.title}
				onclick={() => (tab = item.id)}>{item.label}</button
			>
		{/each}
	</div>

	<!-- Both stay mounted, so a job keeps its panel and a half-filled field its text. -->
	<div
		class="sidebar-scroll"
		role="tabpanel"
		id="settings-design"
		aria-labelledby="tab-design"
		hidden={tab !== 'design'}
	>
		<ui.Inspector {editor} />

		<CollapsiblePanel
			title="Material"
			status={materialStatus}
			badge={editor.materialUnsaved ? 'unsaved' : ''}
			openRequest={requested('material')}
		>
			<FileLink
				label="Material preset file"
				file={editor.materialFile}
				unsaved={editor.materialUnsaved}
				empty="No preset file. Save these settings to use them in other designs."
				onOpen={openMaterial}
				onSave={saveMaterial}
			/>
			<div class="form-grid">
				<label class="field">
					Thickness
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(design.stock.material)}
							oninput={(e) => setStock('material', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Sheet width
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							min="0"
							step="0.001"
							value={mm(design.stock.sheetWidth)}
							onchange={(e) => setStock('sheetWidth', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Sheet height
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							min="0"
							step="0.001"
							value={mm(design.stock.sheetHeight)}
							onchange={(e) => setStock('sheetHeight', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Minimum web
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(design.stock.minimumWeb)}
							oninput={(e) => setStock('minimumWeb', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Tab width
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							min="0"
							step="0.001"
							value={mm(design.stock.tabWidth)}
							oninput={(e) => setStock('tabWidth', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field" title="Material a router's bridge tab leaves above the underside">
					Tab thickness
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							min="0"
							step="0.001"
							value={mm(design.stock.tabHeight)}
							oninput={(e) => setStock('tabHeight', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field wide">
					Grain direction
					<select
						value={design.stock.grainDirection}
						onchange={(e) =>
							editor.setStock(
								'grainDirection',
								e.currentTarget.value as StockSettings['grainDirection']
							)}
					>
						<option value="y">Along Y</option>
						<option value="x">Along X</option>
						<option value="unknown">Unspecified</option>
					</select>
				</label>
				{#if ui.MaterialFields}
					<ui.MaterialFields {editor} />
				{/if}
			</div>
			<p class="help">
				Grain direction and thickness are recorded in the G-code header.
				{ui.materialHelp ?? ''}
			</p>
		</CollapsiblePanel>
	</div>

	<div
		class="sidebar-scroll"
		role="tabpanel"
		id="settings-make"
		aria-labelledby="tab-make"
		hidden={tab !== 'make'}
	>
		<CollapsiblePanel title="Tool" openRequest={requested('tool')}>
			<p class="help">
				These settings belong to the <strong>{machine.name}</strong> tool, which
				{sheetName} is cut with. Sheets sharing this tool change with it.
			</p>
			<div class="form-grid">
				<label class="field wide">
					Cut with
					<select value={machine.id} onchange={(e) => chooseMachine(e.currentTarget)}>
						<optgroup label="In this project">
							{#each design.machineProfiles as profile (profile.id)}
								<option value={profile.id}>{profile.name}</option>
							{/each}
						</optgroup>
						<optgroup label="Add a tool">
							<option value={NEW_KNIFE}>New drag knife</option>
							<option value={NEW_ROUTER}>New router</option>
						</optgroup>
					</select>
				</label>
				<div class="field wide profile-actions" role="group" aria-label="Tools">
					<button class="button" onclick={() => editor.addMachineProfile()}>New tool</button>
					<button class="button" onclick={() => editor.duplicateMachineProfile()}>Duplicate</button>
					<button
						class="button"
						disabled={design.machineProfiles.length < 2}
						title={design.machineProfiles.length < 2
							? 'A design always keeps one tool'
							: `Delete ${machine.name}`}
						onclick={deleteProfile}>Delete</button
					>
				</div>
				<label class="field wide">
					Tool name
					<input
						type="text"
						value={machine.name}
						oninput={(e) => editor.renameMachineProfile(e.currentTarget.value)}
					/>
				</label>
				<label class="field">
					Units
					<select
						value={design.stock.units}
						onchange={(e) =>
							editor.setStock('units', e.currentTarget.value as StockSettings['units'])}
					>
						<option value="in">Inches</option>
						<option value="mm">Millimeters</option>
					</select>
				</label>
				<label class="field">
					Fabrication
					<select
						value={machine.fabricationMode}
						onchange={(e) =>
							editor.setFabricationMode(
								e.currentTarget.value as MachineSettings['fabricationMode']
							)}
					>
						<option value="knife">Drag knife</option>
						<option value="router">Router</option>
					</select>
				</label>
				<label class="field">
					Safe Z
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(machine.safeZ)}
							oninput={(e) => setMachine('safeZ', e.currentTarget.value)}
						/></span
					>
				</label>
				<label
					class="field"
					title="How far cuts go past the material's underside, into the mat or spoilboard. Cut depth is the material's thickness plus this, so it follows the material."
				>
					Cut past material
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							min="0"
							step="0.001"
							value={mm(machine.cutPast)}
							oninput={(e) => setMachine('cutPast', e.currentTarget.value)}
						/></span
					>
					<span class="field-note">Cuts {mm(editor.view.cutDepth)} {unitLabel} deep</span>
				</label>
				<label class="field">
					Score depth
					<span class="measure" data-unit={unitLabel}
						><input
							type="number"
							step="0.001"
							value={mm(machine.scoreDepth)}
							oninput={(e) => setMachine('scoreDepth', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Cut feed
					<span class="measure" data-unit="{unitLabel}/min"
						><input
							type="number"
							min="0"
							step="0.001"
							value={mm(machine.cutFeed)}
							oninput={(e) => setMachine('cutFeed', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field">
					Score feed
					<span class="measure" data-unit="{unitLabel}/min"
						><input
							type="number"
							min="0"
							step="0.001"
							value={mm(machine.scoreFeed)}
							oninput={(e) => setMachine('scoreFeed', e.currentTarget.value)}
						/></span
					>
				</label>
				<label class="field" title="How fast the tool moves down into the material">
					Plunge feed
					<span class="measure" data-unit="{unitLabel}/min"
						><input
							type="number"
							min="0"
							step="0.001"
							value={mm(machine.plungeFeed)}
							oninput={(e) => setMachine('plungeFeed', e.currentTarget.value)}
						/></span
					>
				</label>
				{#if machine.fabricationMode === 'knife'}
					<label class="field">
						Blade offset
						<span class="measure" data-unit={unitLabel}
							><input
								type="number"
								step="0.001"
								value={mm(machine.bladeOffset)}
								oninput={(e) => setMachine('bladeOffset', e.currentTarget.value)}
							/></span
						>
					</label>
					<label
						class="field"
						title="How far a closed cut runs on past where it started, so its ends meet"
					>
						Closing overcut
						<span class="measure" data-unit={unitLabel}
							><input
								type="number"
								step="0.001"
								value={mm(machine.overcut)}
								oninput={(e) => setMachine('overcut', e.currentTarget.value)}
							/></span
						>
					</label>
					<label class="field" title="Cuts are split into this many equal passes; scores take one">
						Passes
						<input
							type="number"
							min="1"
							step="1"
							value={machine.knifePasses}
							oninput={(e) => setMachineCount('knifePasses', e.currentTarget.value)}
						/>
					</label>
					<label
						class="field"
						title="The blade turns to face each cut this deep before plunging, and lifts to this depth at sharp turns; 0 only for a blade with no offset"
					>
						Swivel depth
						<span class="measure" data-unit={unitLabel}
							><input
								type="number"
								min="0"
								step="0.001"
								value={mm(machine.swivelDepth)}
								oninput={(e) => setMachine('swivelDepth', e.currentTarget.value)}
							/></span
						>
					</label>
					<label
						class="field"
						title="Sharper turns, and turns closer together than twice the blade offset, are made with the blade raised to swivel depth; at most 90, so acute corners always lift"
					>
						Lift at turns over
						<span class="measure" data-unit="°"
							><input
								type="number"
								min="1"
								max="90"
								step="1"
								value={machine.liftAngle}
								oninput={(e) => setMachineCount('liftAngle', e.currentTarget.value)}
							/></span
						>
					</label>
					<label
						class="field"
						title="Tighter curves are cut rocking the blade up to turn, like an oscillating knife; 0 follows any curve at depth"
					>
						Lift on radii under
						<span class="measure" data-unit={unitLabel}
							><input
								type="number"
								min="0"
								step="0.001"
								value={mm(machine.liftRadius)}
								oninput={(e) => setMachine('liftRadius', e.currentTarget.value)}
							/></span
						>
					</label>
					<label class="field" title="Largest step the blade turns at a corner or swivel">
						Corner step
						<span class="measure" data-unit="°"
							><input
								type="number"
								min="1"
								step="1"
								value={machine.cornerStep}
								oninput={(e) => setMachineCount('cornerStep', e.currentTarget.value)}
							/></span
						>
					</label>
				{:else}
					<label class="field">
						Bit diameter
						<span class="measure" data-unit={unitLabel}
							><input
								type="number"
								step="0.001"
								value={mm(machine.bitWidth)}
								oninput={(e) => setMachine('bitWidth', e.currentTarget.value)}
							/></span
						>
					</label>
					<label class="field" title="Deeper cuts are split into equal passes no deeper than this">
						Depth per pass
						<span class="measure" data-unit={unitLabel}
							><input
								type="number"
								step="0.001"
								value={mm(machine.passDepth)}
								oninput={(e) => setMachine('passDepth', e.currentTarget.value)}
							/></span
						>
					</label>
					<label class="field">
						Spindle speed
						<span class="measure" data-unit="rpm"
							><input
								type="number"
								min="0"
								step="100"
								value={machine.spindleSpeed}
								oninput={(e) => setMachineCount('spindleSpeed', e.currentTarget.value)}
							/></span
						>
					</label>
					<label
						class="field"
						title="Arcs are smoother and shorter; some controllers only take lines"
					>
						Circular curves
						<select
							value={machine.arcMoves ? 'arcs' : 'lines'}
							onchange={(e) =>
								editor.setMachineSetting('arcMoves', e.currentTarget.value === 'arcs')}
						>
							<option value="lines">Short lines (G1)</option>
							<option value="arcs">Arcs (G2, G3)</option>
						</select>
					</label>
				{/if}
			</div>
		</CollapsiblePanel>

		<MachinePanel {editor} {link} />

		<SurfaceMapPanel {editor} {link} openRequest={requested('surface')} />

		<RunPanel {editor} {link} />
	</div>
</aside>

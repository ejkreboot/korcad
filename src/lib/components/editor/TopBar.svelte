<script lang="ts">
	import Icon from '$lib/components/icons/Icon.svelte';
	import MaskIcon from '$lib/components/icons/MaskIcon.svelte';
	import { workspaceUi } from '$lib/components/workspaces/index.js';
	import type { WorkspaceId } from '$lib/core/design/workspace.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import type { ToolState, ViewMode } from '$lib/editor/tools.svelte.js';
	import { WORKSPACES } from '$lib/features/workspaces.js';
	import WorkspaceSwitcher from './WorkspaceSwitcher.svelte';

	/**
	 * The one bar across the top: whose project this is, how it is being looked
	 * at, and what can be taken away from it. What draws on the sheet is in the
	 * tool rail beside the canvas.
	 */
	let {
		editor,
		tools,
		onStart,
		onNewProject,
		onImport,
		onSaveDesign,
		onExportSvg,
		onExportGcode,
		onSimulate
	}: {
		editor: EditorState;
		tools: ToolState;
		onStart: (workspace: WorkspaceId) => void;
		onNewProject: (workspace: WorkspaceId) => void;
		onImport: () => void;
		onSaveDesign: () => void;
		onExportSvg: () => void;
		onExportGcode: () => void;
		onSimulate: () => void;
	} = $props();

	let fileOpen = $state(false);
	const blocked = $derived(editor.diagnostics.length > 0);

	const VIEWS: readonly {
		readonly mode: ViewMode;
		readonly label: string;
		readonly title: string;
	}[] = [
		{ mode: 'flat', label: '2D', title: 'Flat cutting sheet' },
		{ mode: 'split', label: 'Split', title: 'Flat sheet and assembled preview, side by side' },
		{ mode: 'assembly', label: '3D', title: 'Assembled 3D preview' }
	];

	function fileCommand(command: () => void): void {
		fileOpen = false;
		command();
	}
</script>

<svelte:window
	onpointerdown={(event) => {
		if (!(event.target as HTMLElement)?.closest('[data-menu="file"]')) fileOpen = false;
	}}
	onkeydown={(event) => event.key === 'Escape' && (fileOpen = false)}
/>

<header class="topbar" role="toolbar" aria-label="Editor commands">
	<h1 class="brand">
		<img class="brand-mark" src="/logo_graphic_only.png" alt="" width="26" height="28" />
		<img
			class="brand-wordmark"
			src="/logo_text_only_no_tagline.png"
			alt="KorCad: CAD/CAM for makers"
			height="17"
		/>
	</h1>

	<div class="cluster project">
		<div class="menu-host" data-menu="file">
			<button
				class="button menubar"
				aria-haspopup="menu"
				aria-expanded={fileOpen}
				aria-label="File"
				title="New, open, and save designs"
				onclick={() => (fileOpen = !fileOpen)}
			>
				<span>File</span>
				<Icon name="expand_more" size={16} />
			</button>
			{#if fileOpen}
				<div class="menu wide" role="menu">
					{#each WORKSPACES as workspace (workspace.id)}
						{@const starter = workspaceUi(workspace.id).starter}
						{#if starter}
							<button role="menuitem" onclick={() => fileCommand(() => onStart(workspace.id))}>
								<Icon name="my_location" />
								<span>
									<strong>{starter.label}…</strong>
									<small>{starter.description}</small>
								</span>
							</button>
						{/if}
					{/each}
					{#each WORKSPACES as workspace (workspace.id)}
						<button role="menuitem" onclick={() => fileCommand(() => onNewProject(workspace.id))}>
							<Icon name={workspace.icon} />
							<span>
								<strong>New {workspace.label} project…</strong>
								<small>Start over with one empty sheet</small>
							</span>
						</button>
					{/each}
					<div class="menu-separator" role="separator"></div>
					<button role="menuitem" onclick={() => fileCommand(onImport)}>
						<Icon name="folder_open" />
						<span>
							<strong>Open design file…</strong>
							<small>Replace this design with a saved one</small>
						</span>
					</button>
					<button role="menuitem" onclick={() => fileCommand(onSaveDesign)}>
						<Icon name="save" />
						<span>
							<strong>Save design file</strong>
							<small>Download this design to keep or share</small>
						</span>
					</button>
				</div>
			{/if}
		</div>
		<!-- Committed when the field is left, so a name is one undo step rather than one a letter. -->
		<input
			class="project-name"
			aria-label="Project name"
			title="Project name, which saved and exported files are named after"
			placeholder="Untitled project"
			maxlength="80"
			value={editor.design.name}
			onchange={(event) => {
				editor.renameProject(event.currentTarget.value);
				event.currentTarget.value = editor.design.name;
			}}
			onkeydown={(event) => {
				if (event.key === 'Enter') event.currentTarget.blur();
			}}
		/>
		<WorkspaceSwitcher {editor} />
	</div>

	{#if editor.workspace.capabilities.assembly}
		<div class="segmented" role="group" aria-label="View">
			{#each VIEWS as view (view.mode)}
				<button
					class:split-only={view.mode === 'split'}
					aria-pressed={tools.viewMode === view.mode}
					aria-label={view.label}
					title={view.title}
					onclick={() => tools.setViewMode(view.mode)}>{view.label}</button
				>
			{/each}
		</div>
	{/if}

	<div class="cluster actions">
		<button
			class="button icon"
			aria-label="Undo"
			title="Undo (Ctrl or ⌘ + Z)"
			aria-keyshortcuts="Control+Z Meta+Z"
			disabled={!editor.canUndo}
			onclick={() => editor.undo()}
		>
			<Icon name="undo" />
		</button>
		<button
			class="button icon"
			aria-label="Redo"
			title="Redo (Ctrl or ⌘ + Shift + Z)"
			aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
			disabled={!editor.canRedo}
			onclick={() => editor.redo()}
		>
			<Icon name="redo" />
		</button>
		<span class="rule" aria-hidden="true"></span>
		<button
			class="button ghost"
			aria-label="Simulate"
			title={blocked
				? 'Resolve validation issues before simulating'
				: 'Simulate the emitted toolpath'}
			disabled={blocked}
			onclick={onSimulate}
		>
			<Icon name="slideshow" size={18} />
			<span class="wide-only">Simulate</span>
		</button>
		<button class="button ghost" aria-label="SVG" title="Export design SVG" onclick={onExportSvg}>
			<span class="narrow-only"><MaskIcon src="/SVG_download.svg" /></span>
			<span class="wide-only">Export SVG</span>
		</button>
		<button
			class="button primary"
			aria-label="G-code"
			title={blocked
				? 'Resolve validation issues before exporting machine output'
				: 'Export G-code. It also allows for the tool, which the plan does not show; make a test cut before trusting a new material.'}
			disabled={blocked}
			onclick={onExportGcode}
		>
			<span class="narrow-only"><MaskIcon src="/G_code_download.svg" /></span>
			<span class="wide-only">Export G-code</span>
		</button>
	</div>
</header>

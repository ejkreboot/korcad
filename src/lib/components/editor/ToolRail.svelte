<script lang="ts">
	import Icon from '$lib/components/icons/Icon.svelte';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import type { ToolState } from '$lib/editor/tools.svelte.js';

	/**
	 * What draws on the sheet, beside the sheet: selecting, the workspace's own
	 * tools, and the aids that go with them. Every control is an icon that carries
	 * its name in `aria-label` and repeats it in `title`.
	 */
	let {
		editor,
		tools,
		onWorkspaceImport
	}: {
		editor: EditorState;
		tools: ToolState;
		onWorkspaceImport: (importId: string) => void;
	} = $props();

	/** The drawing tool whose presets are open. */
	let openMenu = $state<string | null>(null);
	// Drawing happens on the flat sheet, so those tools are unavailable without it.
	const assembling = $derived(tools.viewMode === 'assembly');

	/** Each press turns the selection this far; a turn is baked into its geometry, so steps stay coarse. */
	const ROTATE_STEP = 15;
	const rotatable = $derived(
		editor.selection !== null && editor.workspace.canRotate(editor.design, editor.selection)
	);

	function rotate(degrees: number): void {
		const selection = editor.selection;
		if (selection)
			editor.update((design) => editor.workspace.rotateSelection(design, selection, degrees));
	}

	function choose(toolId: string, presetId: string): void {
		openMenu = null;
		const preset = editor.workspace.tools
			.find((tool) => tool.id === toolId)
			?.presets.find((item) => item.id === presetId);
		if (preset?.gesture !== 'place') {
			tools.draw(toolId, presetId);
			return;
		}
		const placed = editor.workspace.place?.(editor.design, presetId);
		if (!placed) return;
		editor.update(() => placed.design);
		editor.select(placed.selection);
		tools.select();
	}
</script>

<svelte:window
	onpointerdown={(event) => {
		const host = (event.target as HTMLElement)?.closest('[data-menu]');
		if (host?.getAttribute('data-menu') !== openMenu) openMenu = null;
	}}
	onkeydown={(event) => event.key === 'Escape' && (openMenu = null)}
/>

<div class="rail" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
	<button
		class="button icon"
		class:active={tools.tool === 'select'}
		aria-pressed={tools.tool === 'select'}
		aria-label="Select"
		title="Select"
		disabled={assembling}
		onclick={() => tools.select()}
	>
		<Icon name="arrow_selector_tool" />
	</button>

	{#each editor.workspace.tools as tool (tool.id)}
		{@const unavailable = tool.unavailable(editor.machine)}
		<div class="menu-host" data-menu={tool.id}>
			<button
				class="button icon split"
				class:active={tools.tool === tool.id}
				aria-haspopup="menu"
				aria-expanded={openMenu === tool.id}
				aria-label={tool.label}
				title={unavailable ?? tool.title}
				disabled={unavailable !== null || assembling}
				onclick={() => (openMenu = openMenu === tool.id ? null : tool.id)}
			>
				<Icon name={tool.icon} />
			</button>
			{#if openMenu === tool.id}
				<div class="menu beside" role="menu">
					<p class="menu-title">{tool.title}</p>
					{#each tool.presets as preset (preset.id)}
						<button role="menuitem" onclick={() => choose(tool.id, preset.id)}>
							<Icon name={preset.icon} />
							<span>
								<strong>{preset.label}</strong>
								<small>{preset.description}</small>
							</span>
						</button>
					{/each}
					{#each editor.workspace.imports.filter((entry) => entry.toolId === tool.id) as entry (entry.id)}
						<button
							role="menuitem"
							onclick={() => {
								openMenu = null;
								onWorkspaceImport(entry.id);
							}}
						>
							<Icon name={entry.icon} />
							<span>
								<strong>{entry.label}…</strong>
								<small>{entry.description}</small>
							</span>
						</button>
					{/each}
				</div>
			{/if}
		</div>
	{/each}

	<span class="rule" aria-hidden="true"></span>
	<button
		class="button icon"
		class:active={tools.snapEnabled}
		aria-pressed={tools.snapEnabled}
		aria-label="Snap"
		title="Snap to a quarter-inch grid"
		onclick={() => tools.setSnap(!tools.snapEnabled)}
	>
		<Icon name="grid_4x4" />
	</button>
	<button
		class="button icon"
		aria-label="Rotate left"
		title={rotatable
			? `Rotate the selection ${ROTATE_STEP}° counter-clockwise`
			: 'Select an imported drawing to rotate it'}
		disabled={!rotatable}
		onclick={() => rotate(ROTATE_STEP)}
	>
		<Icon name="rotate_left" />
	</button>
	<button
		class="button icon"
		aria-label="Rotate right"
		title={rotatable
			? `Rotate the selection ${ROTATE_STEP}° clockwise`
			: 'Select an imported drawing to rotate it'}
		disabled={!rotatable}
		onclick={() => rotate(-ROTATE_STEP)}
	>
		<Icon name="rotate_right" />
	</button>
</div>

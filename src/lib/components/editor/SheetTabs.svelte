<script lang="ts">
	import Icon from '$lib/components/icons/Icon.svelte';
	import type { Sheet } from '$lib/core/design/types.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import { workspaceById, WORKSPACES } from '$lib/features/workspaces.js';

	/** The sheets the design is cut from, each marked with what it is for, and adding, changing, and deleting them. */
	let { editor }: { editor: EditorState } = $props();

	let renaming = $state<string | null>(null);
	let open = $state<'add' | 'sheet' | null>(null);

	const sheets = $derived(editor.design.sheets);
	const typesOf = (sheet: Sheet) => workspaceById(sheet.workspace).sheetTypes;
	const typeOf = (sheet: Sheet) =>
		typesOf(sheet).find((type) => type.id === sheet.type) ?? typesOf(sheet)[0]!;

	function commitRename(id: string, value: string): void {
		const name = value.trim();
		if (name) editor.renameSheet(id, name);
		renaming = null;
	}

	/** Runs a menu's command and shuts the menu. */
	const choose = (command: () => void) => () => {
		open = null;
		command();
	};
</script>

<svelte:window
	onpointerdown={(event) => {
		if (!(event.target as HTMLElement)?.closest('.menu-host')) open = null;
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape') open = null;
	}}
/>

<div class="sheet-tabs" role="tablist" aria-label="Sheets">
	{#each sheets as sheet (sheet.id)}
		{@const active = sheet.id === editor.design.activeSheetId}
		{@const type = typeOf(sheet)}
		<div class="sheet-tab menu-host" class:active>
			{#if renaming === sheet.id}
				<!-- svelte-ignore a11y_autofocus -->
				<input
					class="sheet-rename"
					aria-label="Sheet name"
					autofocus
					value={sheet.name}
					onblur={(event) => commitRename(sheet.id, event.currentTarget.value)}
					onkeydown={(event) => {
						if (event.key === 'Enter') event.currentTarget.blur();
						if (event.key === 'Escape') renaming = null;
					}}
				/>
			{:else}
				<button
					role="tab"
					aria-label={sheet.name}
					aria-selected={active}
					title="{sheet.name}, {type.label.toLowerCase()}"
					onclick={() => editor.setActiveSheet(sheet.id)}
					ondblclick={() => (renaming = sheet.id)}
				>
					<Icon name={type.icon} size={15} />
					{sheet.name}
				</button>
				{#if active}
					<button
						class="sheet-more"
						aria-haspopup="menu"
						aria-expanded={open === 'sheet'}
						aria-label="{sheet.name} options"
						title="Type, name, and more"
						onclick={() => (open = open === 'sheet' ? null : 'sheet')}
					>
						<Icon name="expand_more" size={15} />
					</button>
				{/if}
			{/if}
			{#if active && open === 'sheet'}
				<div class="menu wide" role="menu">
					{#if typesOf(sheet).length > 1}
						<p class="menu-title">This sheet is</p>
						{#each typesOf(sheet) as option (option.id)}
							<button
								role="menuitemradio"
								aria-checked={option.id === sheet.type}
								onclick={choose(() => editor.setSheetType(sheet.id, option.id))}
							>
								<Icon name={option.icon} size={18} />
								<span>
									<strong>{option.label}</strong>
									<small>{option.description}</small>
								</span>
							</button>
						{/each}
						<div class="menu-separator"></div>
					{/if}
					<button role="menuitem" onclick={choose(() => (renaming = sheet.id))}>
						<span><strong>Rename</strong></span>
					</button>
					<button
						role="menuitem"
						disabled={sheets.length < 2}
						onclick={choose(() => editor.removeSheet(sheet.id))}
					>
						<span>
							<strong>Delete {sheet.name}</strong>
							<small>With everything cut from it</small>
						</span>
					</button>
				</div>
			{/if}
		</div>
	{/each}
	<div class="menu-host">
		<button
			class="sheet-add"
			aria-haspopup="menu"
			aria-expanded={open === 'add'}
			aria-label="Add a sheet"
			title="Add a sheet"
			onclick={() => (open = open === 'add' ? null : 'add')}
		>
			<Icon name="add" size={17} />
		</button>
		{#if open === 'add'}
			<div class="menu wide" role="menu">
				<p class="menu-title">Add a sheet</p>
				{#each WORKSPACES as workspace (workspace.id)}
					{#each workspace.sheetTypes as type (type.id)}
						<button role="menuitem" onclick={choose(() => editor.addSheet(workspace.id, type.id))}>
							<Icon name={type.icon} size={18} />
							<span>
								<strong>{type.label}</strong>
								<small>{type.description}</small>
							</span>
						</button>
					{/each}
				{/each}
			</div>
		{/if}
	</div>
</div>

<script lang="ts">
	import { lengthText } from '$lib/core/design/dimensions.js';
	import { display, parseDisplay } from '$lib/core/units.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import { download, slugify } from '$lib/editor/persistence.js';
	import { packagingActions } from '$lib/features/packaging/actions.js';
	import { layOut } from '$lib/features/packaging/parts.js';
	import { serializeTemplate, templateFor } from '$lib/features/packaging/templates.js';
	import type { TemplatePart } from '$lib/features/packaging/types.js';

	/** A part made from a template: its sizes, how it lies, and the template itself to take away. */
	let { editor, part }: { editor: EditorState; part: TemplatePart } = $props();

	const actions = $derived(packagingActions(editor));
	const units = $derived(editor.design.stock.units);
	const template = $derived(templateFor(actions.view.templates, part.templateId));
	const layout = $derived(layOut(actions.view, part));
	const sheets = $derived(editor.design.sheets.filter((sheet) => sheet.workspace === 'packaging'));

	function setValue(key: string, raw: string): void {
		const value = parseDisplay(raw, units);
		if (raw.trim() !== '' && Number.isFinite(value)) {
			actions.reshapePart(part.id, { values: { ...part.values, [key]: value } });
		}
	}

	function saveTemplate(): void {
		if (!template) return;
		download(
			`${slugify(template.name)}.korcad-template.json`,
			serializeTemplate(template),
			'application/json'
		);
	}
</script>

<section class="panel">
	<div class="panel-head">
		<h2>{part.name}</h2>
		<button class="link danger" onclick={() => actions.removePart(part.id)}>Delete</button>
	</div>
	<p class="badge">{template?.name ?? 'Missing template'}</p>
	<div class="form-grid">
		<label class="field wide">
			Name
			<input
				value={part.name}
				oninput={(event) => actions.updatePart(part.id, { name: event.currentTarget.value })}
			/>
		</label>
		{#each template?.parameters ?? [] as parameter (parameter.key)}
			<label class="field">
				{parameter.label}
				<span class="measure" data-unit={units}
					><input
						type="number"
						step="0.001"
						value={display(part.values[parameter.key] ?? parameter.value, units)}
						oninput={(event) => setValue(parameter.key, event.currentTarget.value)}
					/></span
				>
			</label>
		{/each}
		<label class="field">
			Cutting sheet
			<select
				value={part.sheetId}
				onchange={(event) => {
					const sheetId = event.currentTarget.value;
					actions.updatePart(part.id, { sheetId });
					editor.setActiveSheet(sheetId);
				}}
			>
				{#each sheets as sheet (sheet.id)}
					<option value={sheet.id}>{sheet.name}</option>
				{/each}
			</select>
		</label>
		<label class="field">
			Length runs
			<select
				value={part.turned ? 'up' : 'across'}
				onchange={(event) =>
					actions.reshapePart(part.id, { turned: event.currentTarget.value === 'up' })}
			>
				<option value="across">Across the sheet</option>
				<option value="up">Up the sheet</option>
			</select>
		</label>
	</div>
	<p class="help">
		{#if layout.ok}
			Flat, it is {lengthText(layout.bounds.right - layout.bounds.left, units)} × {lengthText(
				layout.bounds.top - layout.bounds.bottom,
				units
			)}.
		{:else}
			It cannot be cut: {layout.reason}.
		{/if}
		{template?.description ?? ''}
	</p>
	{#if template}
		<button class="button save" onclick={saveTemplate}>Save template file</button>
	{/if}
</section>

<style>
	.save {
		margin-top: 14px;
	}
</style>

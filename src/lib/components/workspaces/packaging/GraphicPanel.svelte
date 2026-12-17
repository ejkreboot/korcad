<script lang="ts">
	import { ARTWORK_TYPES, type ArtBacking, type ArtSource } from '$lib/core/design/art.js';
	import { display, parseDisplay } from '$lib/core/units.js';
	import { readArtworkFile } from '$lib/editor/art-drawing.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import { packagingActions } from '$lib/features/packaging/actions.js';
	import { boardColor } from '$lib/features/packaging/boards.js';
	import {
		ART_FONTS,
		ART_PATTERNS,
		BACKING_SHAPES,
		graphicArt,
		graphicSurfaces,
		isRegion,
		MAX_TEXT,
		STICKER_PAPER,
		surfaceKey,
		surfaceSize
	} from '$lib/features/packaging/graphics.js';
	import type { Graphic } from '$lib/features/packaging/types.js';
	import { insertOn } from '$lib/features/packaging/view.js';
	import FacePlacer from './FacePlacer.svelte';

	/** The selected sticker or print: what it shows, what it is on, and where. */
	let { editor, graphic }: { editor: EditorState; graphic: Graphic } = $props();

	const actions = $derived(packagingActions(editor));
	const units = $derived(editor.design.stock.units);
	const { id } = $derived(graphic);
	const { source, backing, surface } = $derived(graphic);
	const surfaces = $derived(graphicSurfaces(editor.design));
	const groups = $derived([...new Set(surfaces.map(({ group }) => group))]);
	const key = $derived(surfaceKey(surface));
	const index = $derived(actions.view.graphics.findIndex((item) => item.id === id));
	const picture = $derived(source.kind === 'image' ? editor.artwork.get(source.artworkId) : null);

	const change = (values: Partial<Omit<Graphic, 'id'>>) => actions.updateGraphic(id, values);

	/** The face of the box being decorated, when it is one face and there is a box. */
	const face = $derived.by(() => {
		if (isRegion(surface) || surface.face === 'all') return null;
		const box = insertOn(actions.view, surface.insertId)?.enclosure;
		const size = surfaceSize(actions.view, surface);
		return box && size ? { size, color: box.color === 'white' ? '#eeeeea' : '#b08f61' } : null;
	});

	const FIELDS = [
		{ key: 'w', label: 'Width' },
		{ key: 'h', label: 'Height' },
		{ key: 'x', label: 'Right of middle' },
		{ key: 'y', label: 'Above middle' }
	] as const;

	function setField(field: (typeof FIELDS)[number]['key'], raw: string): void {
		const value = parseDisplay(raw, units);
		if (raw.trim() === '' || !Number.isFinite(value)) return;
		if (field === 'x' || field === 'y') change({ [field]: value });
		// A picture keeps its proportions; paper and patterns can be any shape.
		else if (value > 0 && source.kind === 'image' && !backing) {
			const factor = value / graphic[field];
			change({ w: graphic.w * factor, h: graphic.h * factor });
		} else if (value > 0) change({ [field]: value });
	}

	const setSource = (values: Partial<ArtSource>) =>
		change({ source: { ...source, ...values } as ArtSource });
	const setBacking = (values: Partial<ArtBacking>) =>
		change({ backing: { ...(backing ?? STICKER_PAPER), ...values } });

	/** Paper goes round what is on it, so a print made a sticker grows to a shape that suits it. */
	function setSticker(on: boolean): void {
		if (on === (backing !== null)) return;
		const shape = graphic.w / graphic.h > 1.3 ? 'rounded' : 'round';
		change({ backing: on ? { ...STICKER_PAPER, shape } : null, ...(on ? { repeat: false } : {}) });
	}

	let picker = $state<HTMLInputElement>();
	let problem = $state('');

	async function replace(input: HTMLInputElement): Promise<void> {
		const file = input.files?.[0];
		input.value = '';
		if (!file || source.kind !== 'image') return;
		problem = '';
		try {
			const artwork = await readArtworkFile(file);
			await editor.artwork.add(artwork);
			change({
				source: { ...source, artworkId: artwork.id },
				...(backing ? {} : { h: (graphic.w * artwork.height) / artwork.width })
			});
		} catch (reason) {
			problem = reason instanceof Error ? reason.message : 'The picture could not be read.';
		}
	}
</script>

<!-- Colours are set as a picker closes rather than as it is dragged, so one pick is one undo step. -->
{#snippet color(label: string, value: string, set: (color: string) => void)}
	<label class="field">
		{label}
		<input
			type="color"
			{value}
			onchange={(event) => {
				const picked = boardColor(event.currentTarget.value);
				if (picked) set(picked);
			}}
		/>
	</label>
{/snippet}

<section class="panel">
	<div class="panel-head">
		<h2>{graphic.name}</h2>
		<button class="link danger" onclick={() => actions.removeGraphic(id)}>Delete</button>
	</div>
	<p class="badge">{backing ? 'Sticker' : 'Print'}, never cut</p>

	{#if source.kind !== 'pattern'}
		<div class="segmented kind" role="group" aria-label="Made as">
			<button aria-pressed={!backing} onclick={() => setSticker(false)}>Print</button>
			<button aria-pressed={backing !== null} onclick={() => setSticker(true)}>Sticker</button>
		</div>
	{/if}

	<div class="form-grid">
		<label class="field wide">
			Name
			<input
				value={graphic.name}
				maxlength="60"
				oninput={(event) => change({ name: event.currentTarget.value })}
			/>
		</label>

		{#if source.kind === 'text'}
			<label class="field wide">
				Words
				<textarea
					rows="2"
					maxlength={MAX_TEXT}
					value={source.text}
					oninput={(event) => setSource({ text: event.currentTarget.value })}></textarea>
			</label>
			<label class="field">
				Typeface
				<select
					value={source.font}
					onchange={(event) => {
						const font = ART_FONTS.find((item) => item.id === event.currentTarget.value);
						if (font) setSource({ font: font.id });
					}}
				>
					{#each ART_FONTS as font (font.id)}<option value={font.id}>{font.label}</option>{/each}
				</select>
			</label>
			{@render color('Ink', source.color, (value) => setSource({ color: value }))}
			<label class="check wide">
				<input
					type="checkbox"
					checked={source.bold}
					onchange={(event) => setSource({ bold: event.currentTarget.checked })}
				/>
				Bold
			</label>
		{:else if source.kind === 'pattern'}
			<label class="field">
				Pattern
				<select
					value={source.pattern}
					onchange={(event) => {
						const pattern = ART_PATTERNS.find((item) => item.id === event.currentTarget.value);
						if (pattern) setSource({ pattern: pattern.id });
					}}
				>
					{#each ART_PATTERNS as pattern (pattern.id)}
						<option value={pattern.id}>{pattern.label}</option>
					{/each}
				</select>
			</label>
			{@render color('Ink', source.color, (value) => setSource({ color: value }))}
		{:else}
			<div class="field wide">
				<span>Picture</span>
				<div class="picture">
					<span class:missing={!picture}>{picture?.name ?? 'Missing from this browser'}</span>
					<button class="button" onclick={() => picker?.click()}>
						{picture ? 'Replace…' : 'Find it…'}
					</button>
				</div>
			</div>
			<label
				class="check wide"
				title="As a one-colour press prints it: ink where the picture is dark"
			>
				<input
					type="checkbox"
					checked={source.ink !== null}
					onchange={(event) => setSource({ ink: event.currentTarget.checked ? '#17293b' : null })}
				/>
				Print in one ink
			</label>
			{#if source.ink}
				{@render color('Ink', source.ink, (value) => setSource({ ink: value }))}
			{/if}
		{/if}

		{#if backing}
			<label class="field">
				Shape
				<select
					value={backing.shape}
					onchange={(event) => {
						const shape = BACKING_SHAPES.find((item) => item.id === event.currentTarget.value);
						if (shape) setBacking({ shape: shape.id });
					}}
				>
					{#each BACKING_SHAPES as shape (shape.id)}
						<option value={shape.id}>{shape.label}</option>
					{/each}
				</select>
			</label>
			{@render color('Paper', backing.color, (value) => setBacking({ color: value }))}
			<label class="check wide">
				<input
					type="checkbox"
					checked={backing.border !== null}
					onchange={(event) =>
						setBacking({ border: event.currentTarget.checked ? '#17293b' : null })}
				/>
				Border
			</label>
			{#if backing.border}
				{@render color('Border', backing.border, (value) => setBacking({ border: value }))}
			{/if}
		{/if}
	</div>

	<p class="field-label">Where it goes</p>
	{#if face && !graphic.repeat}
		<FacePlacer
			face={face.size}
			color={face.color}
			url={editor.artwork.of(graphicArt(graphic))?.url ?? null}
			placement={{ ...graphic, mirrored: false }}
			label="Drag {graphic.name} to place it"
			onMove={(at) => actions.previewGraphic(id, at)}
			onScale={(size) => actions.previewGraphic(id, size)}
			onDone={() => editor.commit()}
		/>
	{/if}
	<div class="form-grid place">
		<label class="field wide">
			On
			<select
				value={key}
				onchange={(event) => {
					const picked = surfaces.find(
						(item) => surfaceKey(item.surface) === event.currentTarget.value
					);
					if (picked) actions.moveGraphicTo(id, picked.surface);
				}}
			>
				{#if !surfaces.some((item) => surfaceKey(item.surface) === key)}
					<option value={key}>A box that is not there now</option>
				{/if}
				{#each groups as group (group)}
					<optgroup label={group}>
						{#each surfaces.filter((item) => item.group === group) as item (surfaceKey(item.surface))}
							<option value={surfaceKey(item.surface)}>{item.label}</option>
						{/each}
					</optgroup>
				{/each}
			</select>
		</label>
		{#if isRegion(surface)}
			<label class="field wide">
				Side
				<select
					value={graphic.side}
					onchange={(event) =>
						change({ side: event.currentTarget.value === 'inside' ? 'inside' : 'outside' })}
				>
					<option value="outside">Outside, face up when cut</option>
					<option value="inside">Inside</option>
				</select>
			</label>
		{/if}
		{#each FIELDS as field (field.key)}
			<label class="field">
				{graphic.repeat && field.key === 'w'
					? 'Tile width'
					: graphic.repeat && field.key === 'h'
						? 'Tile height'
						: field.label}
				<span class="measure" data-unit={units}>
					<input
						type="number"
						step="0.001"
						value={display(graphic[field.key], units)}
						onchange={(event) => setField(field.key, event.currentTarget.value)}
					/>
				</span>
			</label>
		{/each}
		<label class="field">
			Turned
			<span class="measure" data-unit="°">
				<input
					type="number"
					step="1"
					value={graphic.rotation}
					onchange={(event) => {
						const value = Number(event.currentTarget.value);
						if (Number.isFinite(value)) change({ rotation: ((value % 360) + 360) % 360 });
					}}
				/>
			</span>
		</label>
		{#if !backing}
			<label class="check wide">
				<input
					type="checkbox"
					checked={graphic.repeat}
					disabled={!isRegion(surface) && surface.face === 'all'}
					onchange={(event) => change({ repeat: event.currentTarget.checked })}
				/>
				Repeat all over
			</label>
		{/if}
	</div>
	<div class="actions">
		<button class="button" onclick={() => change({ x: 0, y: 0 })}>Center</button>
		{#if !graphic.repeat}
			<button class="button" onclick={() => actions.fillSurface(id)}>Fill</button>
		{/if}
		<button
			class="button"
			disabled={index >= actions.view.graphics.length - 1}
			onclick={() => actions.reorderGraphic(id, 1)}>Forward</button
		>
		<button class="button" disabled={index <= 0} onclick={() => actions.reorderGraphic(id, -1)}
			>Back</button
		>
	</div>
	{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
	<p class="help">
		{isRegion(surface)
			? 'Drag it on the plan, across folds if you like. It follows them in 3D, and openings cut through it.'
			: 'Open the box in 3D to see its other faces.'}
	</p>
	<input
		bind:this={picker}
		hidden
		type="file"
		accept={ARTWORK_TYPES.join(',')}
		aria-label="Picture file"
		onchange={(event) => replace(event.currentTarget)}
	/>
</section>

<style>
	.kind {
		margin-bottom: 16px;
	}

	.wide {
		grid-column: 1 / -1;
	}

	.place {
		margin-top: 12px;
	}

	.place:first-of-type {
		margin-top: 0;
	}

	.picture {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		color: var(--ink);
	}

	.picture span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.missing,
	.problem {
		color: var(--error-ink);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 16px;
	}

	.problem {
		margin: 12px 0 0;
		font-size: 12px;
	}
</style>

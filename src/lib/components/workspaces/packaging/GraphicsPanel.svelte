<script lang="ts">
	import CollapsiblePanel from '$lib/components/editor/CollapsiblePanel.svelte';
	import Icon from '$lib/components/icons/Icon.svelte';
	import { ARTWORK_TYPES } from '$lib/core/design/art.js';
	import { readArtworkFile } from '$lib/editor/art-drawing.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import { packagingActions } from '$lib/features/packaging/actions.js';
	import {
		brandingSurface,
		graphicArt,
		graphicSurfaces,
		surfaceKey
	} from '$lib/features/packaging/graphics.js';
	import type { Graphic } from '$lib/features/packaging/types.js';
	import { GRAPHIC_PRESETS } from '$lib/features/packaging/workspace.js';

	/** Every sticker and print in the design, wherever it is, and adding more. */
	let { editor }: { editor: EditorState } = $props();

	const actions = $derived(packagingActions(editor));
	/** The last is on top, so the list reads from the top down. */
	const graphics = $derived([...actions.view.graphics].reverse());
	const surfaces = $derived(
		new Map(
			graphicSurfaces(editor.design).map(({ surface, label }) => [surfaceKey(surface), label])
		)
	);
	const target = $derived(brandingSurface(editor.design, editor.design.activeSheetId));
	const status = $derived(graphics.length ? String(graphics.length) : 'none');
	const missing = (graphic: Graphic) =>
		graphic.source.kind === 'image' && !editor.artwork.get(graphic.source.artworkId);

	let picker = $state<HTMLInputElement>();
	let problem = $state('');

	async function addPicture(input: HTMLInputElement): Promise<void> {
		const file = input.files?.[0];
		input.value = '';
		if (!file || !target) return;
		problem = '';
		try {
			const artwork = await readArtworkFile(file);
			await editor.artwork.add(artwork);
			actions.addGraphic(target, {
				name: artwork.name,
				source: { kind: 'image', artworkId: artwork.id, ink: null },
				backing: null,
				aspect: artwork.width / artwork.height
			});
		} catch (reason) {
			problem = reason instanceof Error ? reason.message : 'The picture could not be read.';
		}
	}
</script>

<CollapsiblePanel title="Graphics" {status}>
	{#if graphics.length}
		<ul>
			{#each graphics as graphic (graphic.id)}
				{@const drawn = editor.artwork.of(graphicArt(graphic))}
				<li>
					<button
						class="item"
						class:on={graphic.id === actions.selectedGraphicId}
						aria-pressed={graphic.id === actions.selectedGraphicId}
						onclick={() => actions.selectGraphic(graphic.id)}
					>
						<span class="thumb">
							{#if drawn}<img src={drawn.url} alt="" />{/if}
						</span>
						<span class="words">
							<strong>{graphic.name}</strong>
							<small>
								{missing(graphic)
									? 'Picture missing'
									: (surfaces.get(surfaceKey(graphic.surface)) ?? 'No box to go on')}
							</small>
						</span>
					</button>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="note">
			Stickers, logos, and print, shown on the plan and in 3D. They are never cut. New ones go on
			the lid of the box when there is one.
		</p>
	{/if}
	{#if target}
		<div class="add">
			<button class="button" onclick={() => picker?.click()}>
				<Icon name="image" size={16} />
				Logo or picture…
			</button>
			{#each GRAPHIC_PRESETS as preset (preset.id)}
				<button
					class="button"
					title={preset.description}
					onclick={() => actions.addGraphic(target, preset.draft)}
				>
					<Icon name={preset.icon} size={16} />
					{preset.label}
				</button>
			{/each}
		</div>
	{/if}
	{#if problem}<p class="note problem" role="alert">{problem}</p>{/if}
	<input
		bind:this={picker}
		hidden
		type="file"
		accept={ARTWORK_TYPES.join(',')}
		aria-label="Picture file"
		onchange={(event) => addPicture(event.currentTarget)}
	/>
</CollapsiblePanel>

<style>
	ul {
		display: grid;
		gap: 2px;
		margin: 0 -8px 14px;
		padding: 0;
		list-style: none;
	}

	.item {
		display: flex;
		align-items: center;
		gap: 11px;
		width: 100%;
		padding: 6px 8px;
		border: 0;
		border-radius: 8px;
		background: none;
		text-align: left;
	}

	.item:hover {
		background: var(--field);
	}

	.item.on {
		background: var(--accent-soft);
	}

	/* Board-coloured, so that white ink and paper both show against it. */
	.thumb {
		display: grid;
		flex: none;
		width: 34px;
		height: 34px;
		padding: 3px;
		border-radius: var(--radius);
		background: #b99b70;
		place-items: center;
	}

	.thumb img {
		max-width: 100%;
		max-height: 28px;
	}

	.words {
		min-width: 0;
	}

	strong,
	small {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	strong {
		font-weight: 500;
	}

	small {
		color: var(--ink-faint);
		font-size: 12px;
	}

	.add {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
	}

	.add .button {
		justify-content: flex-start;
		padding-inline: 9px;
	}

	.note {
		margin: 0 0 14px;
		color: var(--ink-faint);
		font-size: 12px;
		line-height: 1.5;
	}

	.problem {
		margin: 12px 0 0;
		color: var(--error-ink);
	}
</style>

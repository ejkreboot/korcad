<script lang="ts">
	import type { EditorState } from '$lib/editor/state.svelte.js';

	/**
	 * The art on a sheet, under the lines it will be cut along. Drawn with Y up, as
	 * the sheet is, so each picture is turned back over. Art on the side that is
	 * down while the sheet is cut shows faintly, backwards, as if through the board.
	 */
	let { editor }: { editor: EditorState } = $props();

	const placed = $derived(
		editor.workspace.graphics?.(editor.design, editor.design.activeSheetId) ?? []
	);
	/** Each piece of board that has art on it, once, so that ink is seen against its own colour. */
	const boards = $derived(
		placed.filter((item, index) => placed.findIndex((other) => other.on === item.on) === index)
	);
	const art = $derived(
		placed.flatMap((item) => {
			const drawn = editor.artwork.of(item.art);
			if (!drawn) return [];
			const { x, y, w, h, rotation, mirrored } = item.placement;
			const place = `translate(${x} ${y}) rotate(${rotation}) scale(${mirrored ? -1 : 1} -1) translate(${-w / 2} ${-h / 2})`;
			const boards = item.clip.map((outline) => outline.map((p) => `${p.x},${p.y}`).join(' '));
			return [{ ...item, w, h, place, boards, url: drawn.url, key: `plan-art-${item.id}` }];
		})
	);
</script>

<g class="sheet-artwork">
	{#each boards as { on, board, clip } (on)}
		<g class="board" fill={board}>
			{#each clip as outline, index (index)}
				<polygon points={outline.map((p) => `${p.x},${p.y}`).join(' ')} />
			{/each}
		</g>
	{/each}
	{#each art as item (item.id)}
		{#if item.repeat}
			<pattern
				id={item.key}
				patternUnits="userSpaceOnUse"
				width={item.w}
				height={item.h}
				patternTransform={item.place}
			>
				<image href={item.url} width={item.w} height={item.h} preserveAspectRatio="none" />
			</pattern>
			<g fill="url(#{item.key})" class:underneath={item.underneath}>
				{#each item.boards as points, index (index)}<polygon {points} />{/each}
			</g>
		{:else}
			<clipPath id={item.key}>
				{#each item.boards as points, index (index)}<polygon {points} />{/each}
			</clipPath>
			<g clip-path="url(#{item.key})" class:underneath={item.underneath}>
				<image
					href={item.url}
					width={item.w}
					height={item.h}
					preserveAspectRatio="none"
					transform={item.place}
				/>
			</g>
		{/if}
	{/each}
</g>

<style>
	.sheet-artwork {
		pointer-events: none;
	}

	/* Softer than the board is, to leave the lines it is cut along easy to see. */
	.board {
		opacity: 0.6;
	}

	.underneath {
		opacity: 0.3;
	}
</style>

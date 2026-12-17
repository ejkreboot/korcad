import { SvelteMap } from 'svelte/reactivity';
import { artKey, type Art, type Artwork } from '$lib/core/design/art.js';
import { drawArt, loadPicture } from './art-drawing.js';
import { keepArtwork, loadArtwork, forgetArtwork } from './artwork-storage.js';

/** More drawings than any design shows at once. */
const MOST_DRAWN = 100;

/** A piece of art drawn out: as a canvas for a texture, and as a URL for the plan. */
export type DrawnArt = { readonly canvas: HTMLCanvasElement; readonly url: string };

/**
 * The pictures this session has, and drawings of the art that uses them.
 *
 * Pictures are kept apart from the design document, which names them, because
 * they are far too big to copy at every undo step or to fit a draft's storage.
 * The browser's database keeps them between visits, and design files carry them.
 *
 * Drawing waits on pictures being decoded, so asking for a drawing may get none
 * at first; whoever asks inside an effect or a derived value is asked again once
 * it is made.
 */
export function createArtwork() {
	const pictures = new SvelteMap<string, Artwork>();
	const drawn = new SvelteMap<string, DrawnArt>();
	/** Drawings being made, and those that cannot be, so that neither is begun again. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- asking must not depend on what was asked
	const begun = new Set<string>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing on screen reads it
	const decoded = new Map<string, Promise<HTMLImageElement>>();
	let kept = $state(true);

	const add = (artwork: Artwork): void => {
		pictures.set(artwork.id, artwork);
		// A drawing that was waiting for this picture can be made now.
		for (const key of begun) if (!drawn.has(key) && key.includes(artwork.id)) begun.delete(key);
	};

	function picture({ id, data }: Artwork): Promise<HTMLImageElement> {
		const existing = decoded.get(id);
		if (existing) return existing;
		const loading = loadPicture(data);
		decoded.set(id, loading);
		return loading;
	}

	async function draw(art: Art, key: string): Promise<void> {
		const { source } = art;
		const artwork = source.kind === 'image' ? pictures.get(source.artworkId) : undefined;
		if (source.kind === 'image' && !artwork) return;
		try {
			const canvas = drawArt(art, artwork ? await picture(artwork) : null);
			drawn.set(key, { canvas, url: canvas.toDataURL('image/png') });
			// Typing a sticker's words draws it at every letter, so the oldest are let go.
			for (const old of [...drawn.keys()].slice(0, Math.max(0, drawn.size - MOST_DRAWN))) {
				drawn.delete(old);
				begun.delete(old);
			}
		} catch (reason) {
			console.error('Artwork could not be drawn', reason);
		}
	}

	return {
		/** The picture an id names, when this session has it. */
		get: (id: string): Artwork | null => pictures.get(id) ?? null,
		/** Whether the browser is keeping pictures. While it is not, closing the page loses them. */
		get kept() {
			return kept;
		},
		/** Art drawn out, or `null` until it has been, or for good when its picture is missing. */
		of(art: Art): DrawnArt | null {
			const key = artKey(art);
			const existing = drawn.get(key);
			if (existing) return existing;
			// Read, so that bringing in a missing picture asks again.
			if (art.source.kind === 'image' && !pictures.has(art.source.artworkId)) return null;
			if (!begun.has(key)) {
				begun.add(key);
				queueMicrotask(() => void draw(art, key));
			}
			return null;
		},
		/** Takes pictures in, and asks the browser to keep them. */
		async add(...added: readonly Artwork[]): Promise<void> {
			added.forEach(add);
			if (added.length) kept = await keepArtwork(added);
		},
		/** Brings back what the browser kept that `used` names, and has it forget the rest. */
		async restore(used: readonly string[]): Promise<void> {
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- gone when this returns
			const wanted = new Set(used);
			const stored = await loadArtwork();
			stored.filter(({ id }) => wanted.has(id)).forEach(add);
			await forgetArtwork(stored.map(({ id }) => id).filter((id) => !wanted.has(id)));
		},
		/** Those of the pictures named that this session has, for a file to carry. */
		pick: (ids: readonly string[]): Artwork[] => ids.flatMap((id) => pictures.get(id) ?? [])
	};
}

export type ArtworkStore = ReturnType<typeof createArtwork>;

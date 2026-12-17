import type { Point } from '$lib/core/geometry/primitives.js';
import { finite, isRecord } from './normalize.js';

/**
 * Artwork: what a picture, some words, or a pattern looks like, apart from where
 * it is put. It is only ever looked at. Nothing here becomes a path, so no
 * program can contain it.
 *
 * Everything is proportioned to the box the art is drawn in, so a drawing of it
 * serves at any size.
 */

export type ArtFont = 'sans' | 'serif' | 'mono' | 'rounded';
export type ArtPattern = 'solid' | 'stripes' | 'dots' | 'checks' | 'waves';

export type ArtSource =
	| {
			readonly kind: 'image';
			/** Names an `Artwork` kept apart from the document. */
			readonly artworkId: string;
			/** Printed in this one ink, darkest where the picture is, or `null` for its own colours. */
			readonly ink: string | null;
	  }
	| {
			readonly kind: 'text';
			readonly text: string;
			readonly color: string;
			readonly font: ArtFont;
			readonly bold: boolean;
	  }
	| { readonly kind: 'pattern'; readonly pattern: ArtPattern; readonly color: string };

/** The paper a sticker is made of, cut to a shape; print has none, and lies on the board itself. */
export type ArtBacking = {
	readonly shape: 'rectangle' | 'rounded' | 'round';
	readonly color: string;
	readonly border: string | null;
};

export type Art = {
	readonly source: ArtSource;
	readonly backing: ArtBacking | null;
	/** Width over height of the box it is drawn in. */
	readonly aspect: number;
};

/** What two pieces of art have in common when one drawing does for both. */
export const artKey = ({ source, backing, aspect }: Art): string =>
	JSON.stringify([source, backing, Math.round(aspect * 1000) / 1000]);

/**
 * A picture as it was brought in. Its data is too big for the document, which is
 * copied at every undo step, or for a draft's storage, so the document names it
 * and the editor keeps it. A design file carries those it uses.
 */
export type Artwork = {
	readonly id: string;
	readonly name: string;
	/** In pixels, or whatever units a vector drawing is in: only their ratio matters. */
	readonly width: number;
	readonly height: number;
	/** The whole file as a `data:` URL. */
	readonly data: string;
};

/**
 * The kinds of picture that are kept. Each is only ever drawn as an image, where
 * a vector drawing runs no script and fetches nothing.
 */
export const ARTWORK_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;
const ARTWORK_DATA = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;

/** Reads the pictures a file carries, dropping any that is not one. */
export function readArtworks(value: unknown): Artwork[] {
	return (Array.isArray(value) ? value : []).flatMap((entry): Artwork[] => {
		if (!isRecord(entry)) return [];
		const { id, name, width, height, data } = entry;
		if (typeof id !== 'string' || !id || typeof data !== 'string' || !ARTWORK_DATA.test(data)) {
			return [];
		}
		if (!finite(width) || !finite(height) || !(width > 0 && height > 0)) return [];
		return [{ id, name: typeof name === 'string' ? name : 'Artwork', width, height, data }];
	});
}

/** An affine map of the plane: `(a·x + c·y + e, b·x + d·y + f)`. */
export type Affine = {
	readonly a: number;
	readonly b: number;
	readonly c: number;
	readonly d: number;
	readonly e: number;
	readonly f: number;
};

export const mapPoint = ({ a, b, c, d, e, f }: Affine, p: Point): Point => ({
	x: a * p.x + c * p.y + e,
	y: b * p.x + d * p.y + f
});

/** `outer` after `inner`. */
export const joinMaps = (outer: Affine, inner: Affine): Affine => ({
	a: outer.a * inner.a + outer.c * inner.b,
	b: outer.b * inner.a + outer.d * inner.b,
	c: outer.a * inner.c + outer.c * inner.d,
	d: outer.b * inner.c + outer.d * inner.d,
	e: outer.a * inner.e + outer.c * inner.f + outer.e,
	f: outer.b * inner.e + outer.d * inner.f + outer.f
});

/**
 * The map that carries the first, second, and last corners of one outline to
 * those of another, or `null` when they lie in a line.
 */
export function outlineMap(from: readonly Point[], to: readonly Point[]): Affine | null {
	const [p0, p1, p2] = [from[0], from[1], from.at(-1)];
	const [q0, q1, q2] = [to[0], to[1], to.at(-1)];
	if (!p0 || !p1 || !p2 || !q0 || !q1 || !q2) return null;
	const [x1, y1, x2, y2] = [p1.x - p0.x, p1.y - p0.y, p2.x - p0.x, p2.y - p0.y];
	const area = x1 * y2 - y1 * x2;
	if (Math.abs(area) < 1e-9) return null;
	const a = ((q1.x - q0.x) * y2 - (q2.x - q0.x) * y1) / area;
	const c = ((q2.x - q0.x) * x1 - (q1.x - q0.x) * x2) / area;
	const b = ((q1.y - q0.y) * y2 - (q2.y - q0.y) * y1) / area;
	const d = ((q2.y - q0.y) * x1 - (q1.y - q0.y) * x2) / area;
	return { a, b, c, d, e: q0.x - a * p0.x - c * p0.y, f: q0.y - b * p0.x - d * p0.y };
}

/**
 * Art put somewhere on a plane, in millimetres with Y up. Turned
 * counter-clockwise about its middle, and drawn backwards when it is on the
 * other side of the board and so seen through it.
 */
export type ArtPlacement = {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
	/** Degrees. */
	readonly rotation: number;
	readonly mirrored: boolean;
};

/** Carries a point of the plane to where it falls on the art: from (0, 0) at its lower left to (1, 1). */
export function artMap({ x, y, w, h, rotation, mirrored }: ArtPlacement): Affine {
	const angle = (rotation * Math.PI) / 180;
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	const across = mirrored ? -w : w;
	const [a, c, b, d] = [cos / across, sin / across, -sin / h, cos / h];
	return { a, b, c, d, e: 0.5 - a * x - c * y, f: 0.5 - b * x - d * y };
}

/** The four corners of placed art, counter-clockwise from its lower left. */
export function artCorners({ x, y, w, h, rotation }: ArtPlacement): Point[] {
	const angle = (rotation * Math.PI) / 180;
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	return (
		[
			[-1, -1],
			[1, -1],
			[1, 1],
			[-1, 1]
		] as const
	).map(([i, j]) => ({
		x: x + (cos * i * w - sin * j * h) / 2,
		y: y + (sin * i * w + cos * j * h) / 2
	}));
}

/** Art on a sheet's plan: where it goes, and the outlines of board it is seen on. */
export type SheetArt = {
	readonly id: string;
	readonly art: Art;
	readonly placement: ArtPlacement;
	/** Laid side by side over the whole of the board rather than once. */
	readonly repeat: boolean;
	/** On the side of the board that is down while it is cut. */
	readonly underneath: boolean;
	readonly clip: readonly (readonly Point[])[];
	/** Names the piece of board those outlines are, which other art may share. */
	readonly on: string;
	/** The colour of that board's face, as `#rrggbb`, which ink is seen against. */
	readonly board: string;
};

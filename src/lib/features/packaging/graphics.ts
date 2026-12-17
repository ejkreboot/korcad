import {
	artCorners,
	artMap,
	type Affine,
	type Art,
	type ArtBacking,
	type ArtFont,
	type ArtPattern,
	type ArtPlacement,
	type ArtSource,
	type SheetArt
} from '$lib/core/design/art.js';
import { finite, isRecord } from '$lib/core/design/normalize.js';
import type { DesignState } from '$lib/core/design/types.js';
import { outlineBounds } from '$lib/core/geometry/contour.js';
import { rotatePoints } from '$lib/core/geometry/outline.js';
import { point, type Point } from '$lib/core/geometry/primitives.js';
import { round } from '$lib/core/units.js';
import { boardColor } from './boards.js';
import { sameRegion } from './hosts.js';
import { regionAt, regionFaces, regionOf } from './regions.js';
import type {
	Enclosure,
	EnclosureFace,
	Graphic,
	GraphicSurface,
	PackagingData,
	RegionRef
} from './types.js';
import {
	insertOn,
	packagingData,
	packagingSheetView,
	withPackaging,
	type PackagingView
} from './view.js';

/** Stickers and print: what they are on, where that puts them, and changing them. */

export const ART_FONTS: readonly { readonly id: ArtFont; readonly label: string }[] = [
	{ id: 'sans', label: 'Sans' },
	{ id: 'serif', label: 'Serif' },
	{ id: 'rounded', label: 'Rounded' },
	{ id: 'mono', label: 'Typewriter' }
];
export const ART_PATTERNS: readonly { readonly id: ArtPattern; readonly label: string }[] = [
	{ id: 'solid', label: 'Solid ink' },
	{ id: 'stripes', label: 'Stripes' },
	{ id: 'dots', label: 'Dots' },
	{ id: 'checks', label: 'Checks' },
	{ id: 'waves', label: 'Waves' }
];
export const BACKING_SHAPES: readonly {
	readonly id: ArtBacking['shape'];
	readonly label: string;
}[] = [
	{ id: 'round', label: 'Round' },
	{ id: 'rounded', label: 'Rounded' },
	{ id: 'rectangle', label: 'Square' }
];
export const ENCLOSURE_FACES: readonly {
	readonly id: EnclosureFace;
	readonly label: string;
}[] = [
	{ id: 'lid', label: 'Lid' },
	{ id: 'lid-inside', label: 'Inside of lid' },
	{ id: 'front', label: 'Front' },
	{ id: 'back', label: 'Back' },
	{ id: 'left', label: 'Left side' },
	{ id: 'right', label: 'Right side' }
];

const rotated = (p: Point, degrees: number): Point => rotatePoints([p], point(0, 0), degrees)[0]!;

export const STICKER_PAPER: ArtBacking = { shape: 'round', color: '#ffffff', border: null };
/** The longest text that is kept. */
export const MAX_TEXT = 200;

export const graphicArt = ({ source, backing, w, h }: Graphic): Art => ({
	source,
	backing,
	aspect: w / h
});

// ---- what it is on ---------------------------------------------------------

export const isRegion = (
	surface: GraphicSurface
): surface is Exclude<GraphicSurface, { kind: 'enclosure' }> => surface.kind !== 'enclosure';

export const sameSurface = (a: GraphicSurface, b: GraphicSurface): boolean => {
	if (isRegion(a) && isRegion(b)) return sameRegion(a, b);
	return !isRegion(a) && !isRegion(b) && a.insertId === b.insertId && a.face === b.face;
};

/** How big a face of a box is, across and up as it is looked at. */
export function enclosureFaceSize(
	box: Pick<Enclosure, 'length' | 'width' | 'height'>,
	face: EnclosureFace
): { readonly w: number; readonly h: number } {
	if (face === 'lid' || face === 'lid-inside') return { w: box.length, h: box.width };
	return { w: face === 'left' || face === 'right' ? box.width : box.length, h: box.height };
}

/** Where a piece of board's own middle lies on its sheet, and whether it is cut a quarter turned. */
function regionFrame(
	view: PackagingView,
	ref: RegionRef
): { readonly middle: Point; readonly turn: number; readonly sheetId: string } | null {
	const region = regionOf(view, ref);
	const main = region?.faces.find((face) => face.id === region.mainFaceId);
	if (!region || !main) return null;
	const { left, right, bottom, top } = outlineBounds(main.flat);
	const part = ref.kind === 'part' ? view.parts.find((item) => item.id === ref.partId) : null;
	return {
		middle: point((left + right) / 2, (bottom + top) / 2),
		turn: part?.turned ? 90 : 0,
		sheetId: region.sheetId
	};
}

/** A graphic on its sheet, or `null` when it is on a bought box, or on nothing. */
export function sheetPlacement(
	view: PackagingView,
	graphic: Graphic
): (ArtPlacement & { readonly sheetId: string }) | null {
	if (!isRegion(graphic.surface)) return null;
	const frame = regionFrame(view, graphic.surface);
	if (!frame) return null;
	const offset = rotated(graphic, frame.turn);
	return {
		x: frame.middle.x + offset.x,
		y: frame.middle.y + offset.y,
		w: graphic.w,
		h: graphic.h,
		rotation: graphic.rotation + frame.turn,
		mirrored: graphic.side === 'inside',
		sheetId: frame.sheetId
	};
}

/** A graphic ready to be laid on faces: `map` is from the plane it is placed on to its art. */
export type LaidGraphic = {
	readonly graphic: Graphic;
	readonly map: Affine;
	readonly layer: number;
};

/** The graphics on one piece of board, with maps from its sheet. */
export const graphicsOnRegion = (view: PackagingView, ref: RegionRef): LaidGraphic[] =>
	view.graphics.flatMap((graphic, layer): LaidGraphic[] => {
		if (!isRegion(graphic.surface) || !sameRegion(graphic.surface, ref)) return [];
		const placement = sheetPlacement(view, graphic);
		return placement ? [{ graphic, map: artMap(placement), layer }] : [];
	});

/** The graphics on one face of an insert's box, with maps from the middle of that face. */
export const graphicsOnFace = (
	graphics: readonly Graphic[],
	insertId: string,
	face: EnclosureFace
): LaidGraphic[] =>
	graphics.flatMap((graphic, layer): LaidGraphic[] => {
		const { surface } = graphic;
		if (isRegion(surface) || surface.insertId !== insertId) return [];
		if (surface.face !== face && (surface.face !== 'all' || face === 'lid-inside')) return [];
		return [{ graphic, map: artMap({ ...graphic, mirrored: false }), layer }];
	});

/** The art on a sheet's plan, the lowest first. */
export function sheetGraphics(design: DesignState, sheetId: string): SheetArt[] {
	const view = packagingSheetView(design, sheetId);
	return view.graphics.flatMap((graphic): SheetArt[] => {
		const placement = sheetPlacement(view, graphic);
		if (!placement || placement.sheetId !== sheetId || !isRegion(graphic.surface)) return [];
		if (!(graphic.w > 0 && graphic.h > 0)) return [];
		return [
			{
				id: graphic.id,
				art: graphicArt(graphic),
				placement,
				repeat: graphic.repeat,
				underneath: graphic.side === 'inside',
				clip: regionFaces(view, graphic.surface).map((face) => face.flat),
				on: surfaceKey(graphic.surface),
				board: view.board.outside
			}
		];
	});
}

/** The box round a graphic on its sheet, turn and all. */
export function graphicBounds(view: PackagingView, graphic: Graphic, sheetId: string) {
	const placement = sheetPlacement(view, graphic);
	return placement?.sheetId === sheetId ? outlineBounds(artCorners(placement)) : null;
}

/** The size of what a graphic is on, across and up, for filling it. */
export function surfaceSize(
	view: PackagingView,
	surface: GraphicSurface
): { readonly w: number; readonly h: number } | null {
	if (!isRegion(surface)) {
		const box = insertOn(view, surface.insertId)?.enclosure;
		return box ? enclosureFaceSize(box, surface.face === 'all' ? 'lid' : surface.face) : null;
	}
	const region = regionOf(view, surface);
	const main = region?.faces.find((face) => face.id === region.mainFaceId);
	if (!main) return null;
	const { left, right, bottom, top } = outlineBounds(main.flat);
	const turned = surface.kind === 'part' && regionFrame(view, surface)?.turn === 90;
	const [w, h] = [right - left, top - bottom];
	return turned ? { w: h, h: w } : { w, h };
}

/** Everything in the design that can be printed on or stuck to, by name. */
export function graphicSurfaces(
	design: DesignState
): { readonly surface: GraphicSurface; readonly label: string; readonly group: string }[] {
	const data = packagingData(design);
	const sheetName = (id: string) => design.sheets.find((sheet) => sheet.id === id)?.name ?? '';
	const inserts = data.inserts.flatMap(({ sheetId, enclosure }) => {
		const faces = ENCLOSURE_FACES.filter(
			({ id }) => enclosure?.style === 'mailer' || id !== 'lid-inside'
		);
		const group = data.inserts.length > 1 ? `Box of ${sheetName(sheetId)}` : 'Box';
		return [
			{
				surface: { kind: 'panel', sheetId } as const,
				label: `Insert on ${sheetName(sheetId)}`,
				group: 'Board'
			},
			...(enclosure
				? [{ id: 'all', label: 'Whole outside' } as const, ...faces].map(({ id, label }) => ({
						surface: { kind: 'enclosure', insertId: sheetId, face: id } as const,
						label,
						group
					}))
				: [])
		];
	});
	return [
		...inserts,
		...data.supports.map((support) => ({
			surface: { kind: 'support', supportId: support.id } as const,
			label: support.name,
			group: 'Board'
		})),
		...data.parts.map((part) => ({
			surface: { kind: 'part', partId: part.id } as const,
			label: part.name,
			group: 'Board'
		}))
	];
}

export const surfaceKey = (surface: GraphicSurface): string => {
	switch (surface.kind) {
		case 'panel':
			return `panel:${surface.sheetId}`;
		case 'support':
			return `support:${surface.supportId}`;
		case 'part':
			return `part:${surface.partId}`;
		case 'enclosure':
			return `enclosure:${surface.insertId}:${surface.face}`;
	}
};

// ---- changing them ---------------------------------------------------------

/** The piece of board a new graphic goes on when it is added to a sheet: what the sheet is for. */
export function sheetSurface(design: DesignState, sheetId: string): GraphicSurface | null {
	const data = packagingData(design);
	if (insertOn(data, sheetId)) return { kind: 'panel', sheetId };
	const part = data.parts.find((item) => item.sheetId === sheetId);
	if (part) return { kind: 'part', partId: part.id };
	const support = data.supports.find((item) => item.sheetId === sheetId);
	return support ? { kind: 'support', supportId: support.id } : null;
}

/** Where branding goes unless it is told otherwise: the lid of the box it ships in, or what the sheet is for. */
export function brandingSurface(design: DesignState, sheetId: string): GraphicSurface | null {
	const { insertId, enclosure } = packagingSheetView(design, sheetId);
	return insertId && enclosure
		? { kind: 'enclosure', insertId, face: 'lid' }
		: sheetSurface(design, sheetId);
}

/** What a new graphic is made from; the rest follows from what it is put on. */
export type GraphicDraft = Pick<Graphic, 'name' | 'source' | 'backing'> & {
	/** Width over height. */
	readonly aspect: number;
	readonly repeat?: boolean;
};

/** How much of what it is on a new graphic takes up, and one tile of a repeating one, in millimetres. */
const SHARE = 0.45;
const TILE = 25;

/** Adds a graphic to the middle of a surface, at a size that suits it. */
export function addGraphic(
	design: DesignState,
	surface: GraphicSurface,
	{ name, source, backing, aspect, repeat = false }: GraphicDraft,
	id: string
): DesignState {
	const room = surfaceSize(packagingSheetView(design), surface) ?? { w: 100, h: 100 };
	const w = repeat ? TILE * Math.max(1, aspect) : Math.min(room.w, room.h * aspect) * SHARE;
	const taken = packagingData(design).graphics.filter((item) => item.name.startsWith(name)).length;
	const graphic: Graphic = {
		id,
		name: taken ? `${name} ${taken + 1}` : name,
		surface,
		side: 'outside',
		source,
		backing,
		x: 0,
		y: 0,
		w: round(w),
		h: round(w / aspect),
		rotation: 0,
		repeat
	};
	return withPackaging(design, (data) => ({ ...data, graphics: [...data.graphics, graphic] }));
}

export const updateGraphic = (
	design: DesignState,
	id: string,
	values: Partial<Omit<Graphic, 'id'>>
): DesignState =>
	withPackaging(design, (data) => ({
		...data,
		graphics: data.graphics.map((graphic) =>
			graphic.id === id ? { ...graphic, ...values } : graphic
		)
	}));

export const removeGraphic = (design: DesignState, id: string): DesignState =>
	withPackaging(design, (data) => ({
		...data,
		graphics: data.graphics.filter((graphic) => graphic.id !== id)
	}));

/** Moves a graphic one place up or down among the rest, where those above cover those below. */
export function reorderGraphic(design: DesignState, id: string, by: 1 | -1): DesignState {
	return withPackaging(design, (data) => {
		const graphics = [...data.graphics];
		const from = graphics.findIndex((graphic) => graphic.id === id);
		const moved = graphics[from];
		const other = graphics[from + by];
		if (!moved || !other) return data;
		graphics[from] = other;
		graphics[from + by] = moved;
		return { ...data, graphics };
	});
}

/** Puts a graphic on something else, in the middle of it, and no bigger than it. */
export function moveGraphicTo(
	design: DesignState,
	id: string,
	surface: GraphicSurface
): DesignState {
	const graphic = packagingData(design).graphics.find((item) => item.id === id);
	const room = surfaceSize(packagingSheetView(design), surface);
	if (!graphic || sameSurface(graphic.surface, surface)) return design;
	const fit = room && !graphic.repeat ? Math.min(1, room.w / graphic.w, room.h / graphic.h) : 1;
	return updateGraphic(design, id, {
		surface,
		x: 0,
		y: 0,
		w: round(graphic.w * fit),
		h: round(graphic.h * fit),
		...(isRegion(surface) ? {} : { side: 'outside' }),
		// Only a whole box is covered at once, and only by art that repeats.
		...(!isRegion(surface) && surface.face === 'all' ? { repeat: true } : {})
	});
}

/**
 * Puts a graphic's middle at a point of a sheet. It goes to whatever piece of
 * board is there, or stays with the one it was on when that is bare stock.
 */
export function placeGraphic(
	design: DesignState,
	id: string,
	sheetId: string,
	at: Point
): DesignState {
	const view = packagingSheetView(design, sheetId);
	const graphic = view.graphics.find((item) => item.id === id);
	if (!graphic || !isRegion(graphic.surface)) return design;
	const under = graphic.repeat ? null : regionAt(view, sheetId, at)?.ref;
	const surface = under && under.kind !== 'stock' ? under : graphic.surface;
	const frame = regionFrame(view, surface);
	if (!frame) return design;
	const offset = rotated(point(at.x - frame.middle.x, at.y - frame.middle.y), -frame.turn);
	return updateGraphic(design, id, { surface, x: round(offset.x), y: round(offset.y) });
}

/** Makes a graphic as big as its surface allows without changing its proportions, or its tile cover it. */
export function fillSurface(design: DesignState, id: string): DesignState {
	const view = packagingSheetView(design);
	const graphic = view.graphics.find((item) => item.id === id);
	const room = graphic && surfaceSize(view, graphic.surface);
	if (!graphic || !room) return design;
	const upright = Math.abs(Math.round(graphic.rotation / 90)) % 2 === 0;
	const [w, h] = upright ? [graphic.w, graphic.h] : [graphic.h, graphic.w];
	const factor = Math.min(room.w / w, room.h / h);
	return updateGraphic(design, id, {
		x: 0,
		y: 0,
		w: round(graphic.w * factor),
		h: round(graphic.h * factor)
	});
}

/** Whether what a graphic is on is still in the design. A box that has been taken away may come back. */
function surfaceExists(data: PackagingData, surface: GraphicSurface): boolean {
	switch (surface.kind) {
		case 'panel':
			return insertOn(data, surface.sheetId) !== null;
		case 'support':
			return data.supports.some((support) => support.id === surface.supportId);
		case 'part':
			return data.parts.some((part) => part.id === surface.partId);
		case 'enclosure':
			return insertOn(data, surface.insertId) !== null;
	}
}

/** The design without graphics on things that have gone, which is how they go with them. */
export function pruneGraphics(design: DesignState): DesignState {
	const data = design.workspaces.packaging;
	if (!data || data.graphics.every(({ surface }) => surfaceExists(data, surface))) return design;
	return withPackaging(design, (packaging) => ({
		...packaging,
		graphics: packaging.graphics.filter(({ surface }) => surfaceExists(packaging, surface))
	}));
}

/** The pictures a design uses, by id. */
export const usedArtwork = (design: DesignState): string[] => [
	...new Set(
		(design.workspaces.packaging?.graphics ?? []).flatMap(({ source }) =>
			source.kind === 'image' ? [source.artworkId] : []
		)
	)
];

// ---- reading them ----------------------------------------------------------

const oneOf = <T extends string>(value: unknown, allowed: readonly { readonly id: T }[]) =>
	allowed.find((item) => item.id === value)?.id;

function readSource(value: unknown): ArtSource | null {
	if (!isRecord(value)) return null;
	const color = boardColor(value.color) ?? '#18222d';
	if (value.kind === 'image' && typeof value.artworkId === 'string') {
		return { kind: 'image', artworkId: value.artworkId, ink: boardColor(value.ink) };
	}
	if (value.kind === 'text' && typeof value.text === 'string') {
		return {
			kind: 'text',
			text: value.text.slice(0, MAX_TEXT),
			color,
			font: oneOf(value.font, ART_FONTS) ?? 'sans',
			bold: value.bold === true
		};
	}
	if (value.kind === 'pattern') {
		return { kind: 'pattern', pattern: oneOf(value.pattern, ART_PATTERNS) ?? 'solid', color };
	}
	return null;
}

function readSurface(value: unknown): GraphicSurface | null {
	if (!isRecord(value)) return null;
	const { kind, sheetId, supportId, partId, insertId } = value;
	if (kind === 'panel' && typeof sheetId === 'string') return { kind, sheetId };
	if (kind === 'support' && typeof supportId === 'string') return { kind, supportId };
	if (kind === 'part' && typeof partId === 'string') return { kind, partId };
	if (kind === 'enclosure' && typeof insertId === 'string') {
		const face = value.face === 'all' ? 'all' : oneOf(value.face, ENCLOSURE_FACES);
		return face ? { kind, insertId, face } : null;
	}
	return null;
}

/** Reads graphics out of an untrusted file. One that shows nothing, or is on nothing, goes. */
export function normalizeGraphics(value: unknown): Graphic[] {
	const seen = new Set<string>();
	return (Array.isArray(value) ? value : []).flatMap((entry, index): Graphic[] => {
		if (!isRecord(entry)) return [];
		const source = readSource(entry.source);
		const surface = readSurface(entry.surface);
		const { w, h } = entry;
		const id = typeof entry.id === 'string' && entry.id ? entry.id : `graphic-${index + 1}`;
		if (!source || !surface || seen.has(id)) return [];
		if (!finite(w) || !finite(h) || !(w > 0 && h > 0)) return [];
		seen.add(id);
		const backing = isRecord(entry.backing) ? entry.backing : null;
		return [
			{
				id,
				name: typeof entry.name === 'string' ? entry.name : `Graphic ${index + 1}`,
				surface,
				side: entry.side === 'inside' ? 'inside' : 'outside',
				source,
				backing: backing && {
					shape: oneOf(backing.shape, BACKING_SHAPES) ?? 'rectangle',
					color: boardColor(backing.color) ?? STICKER_PAPER.color,
					border: boardColor(backing.border)
				},
				x: finite(entry.x) ? entry.x : 0,
				y: finite(entry.y) ? entry.y : 0,
				w,
				h,
				rotation: finite(entry.rotation) ? entry.rotation : 0,
				repeat: entry.repeat === true
			}
		];
	});
}

import { describe, expect, it } from 'vitest';
import {
	artCorners,
	artKey,
	artMap,
	joinMaps,
	mapPoint,
	outlineMap,
	readArtworks,
	type Art,
	type SheetArt
} from '$lib/core/design/art.js';
import { fileArtwork, serializeDesign } from '$lib/core/export/design-file.js';
import { designSvg } from '$lib/core/export/svg.js';
import { createDefaultDesign } from '$lib/features/document.js';

const placement = { x: 40, y: 30, w: 20, h: 10, rotation: 0, mirrored: false };
const PIXEL = 'data:image/png;base64,iVBORw0KGgo=';

describe('where art falls', () => {
	it('runs from its lower left to its upper right, whichever way it is turned', () => {
		for (const rotation of [0, 30, 90, 200]) {
			const placed = { ...placement, rotation };
			const map = artMap(placed);
			const corners = artCorners(placed).map((corner) => mapPoint(map, corner));
			[
				[0, 0],
				[1, 0],
				[1, 1],
				[0, 1]
			].forEach(([x, y], index) => {
				expect(corners[index]!.x).toBeCloseTo(x!, 9);
				expect(corners[index]!.y).toBeCloseTo(y!, 9);
			});
		}
	});

	it('turns counter-clockwise, and runs backwards when it is seen through the board', () => {
		const turned = artMap({ ...placement, rotation: 90 });
		// What was its right is now its top.
		expect(mapPoint(turned, { x: 40, y: 40 }).x).toBeCloseTo(1, 9);
		const through = artMap({ ...placement, mirrored: true });
		expect(mapPoint(through, { x: 30, y: 25 })).toMatchObject({ x: 1, y: 0 });
	});

	it('is carried from one outline to another by their corners', () => {
		const from = [
			{ x: 0, y: 0 },
			{ x: 10, y: 0 },
			{ x: 10, y: 4 },
			{ x: 0, y: 4 }
		];
		const to = from.map((p) => ({ x: 100 - p.y * 2, y: 50 + p.x }));
		const map = outlineMap(from, to)!;
		expect(mapPoint(map, { x: 5, y: 2 })).toEqual({ x: 96, y: 55 });
		const back = joinMaps(outlineMap(to, from)!, map);
		expect(mapPoint(back, { x: 3, y: 1 }).x).toBeCloseTo(3, 9);
		expect(outlineMap([from[0]!, from[1]!, { x: 20, y: 0 }], to)).toBeNull();
	});

	it('is drawn once for every size of the same shape', () => {
		const art: Art = {
			source: { kind: 'pattern', pattern: 'dots', color: '#ffffff' },
			backing: null,
			aspect: 1.5
		};
		expect(artKey({ ...art, aspect: 30.0001 / 20 })).toBe(artKey(art));
		expect(artKey({ ...art, aspect: 1.6 })).not.toBe(artKey(art));
	});
});

describe('pictures in a design file', () => {
	const picture = { id: 'a', name: 'Logo', width: 20, height: 10, data: PIXEL };

	it('are carried by it and read back, and leave a file without any as it was', () => {
		const design = createDefaultDesign();
		expect(fileArtwork(serializeDesign(design, 'now', [picture]))).toEqual([picture]);
		expect(serializeDesign(design, 'now')).not.toContain('artwork');
		expect(fileArtwork(serializeDesign(design, 'now'))).toEqual([]);
	});

	it('are only ever pictures', () => {
		const bad = [
			'data:text/html;base64,PHNjcmlwdD4=',
			'https://example.com/logo.png',
			'javascript:alert(1)',
			`${PIXEL}" onload="x`
		].map((data) => ({ ...picture, data }));
		expect(readArtworks([...bad, { ...picture, width: 0 }, { ...picture, id: '' }, null])).toEqual(
			[]
		);
		expect(readArtworks('nothing')).toEqual([]);
	});
});

describe('art in an exported drawing', () => {
	const art = (patch: Partial<SheetArt> = {}) => ({
		id: 'g',
		art: {
			source: { kind: 'pattern', pattern: 'dots', color: '#ffffff' } as const,
			backing: null,
			aspect: 2
		},
		placement,
		repeat: false,
		underneath: false,
		on: 'panel:deck',
		board: '#b99b70',
		clip: [
			[
				{ x: 0, y: 0 },
				{ x: 50, y: 0 },
				{ x: 50, y: 50 }
			]
		],
		href: PIXEL,
		...patch
	});
	const svg = (items: ReturnType<typeof art>[]) =>
		designSvg({ paths: [], tabs: [] }, [], undefined, undefined, items);

	it('sits in a group of its own, cut off at the edge of its board', () => {
		const file = svg([art()]);
		expect(file).toContain('<g id="artwork"');
		expect(file).toContain('clip-path="url(#art-0)"');
		expect(file).toContain(`href="${PIXEL}"`);
		expect(svg([art({ repeat: true })])).toContain('<pattern id="art-0"');
		expect(svg([])).not.toContain('artwork');
	});
});

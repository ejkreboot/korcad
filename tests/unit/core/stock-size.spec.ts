import { describe, expect, it } from 'vitest';
import { MM_PER_IN, SHEET } from '$lib/core/constants.js';
import { createSurfaceMap, parseSurfaceFile, surfaceMapErrors } from '$lib/core/cam/surface.js';
import { designSvg } from '$lib/core/export/svg.js';
import { serializeDesign } from '$lib/core/export/design-file.js';
import { parseMaterialSettings } from '$lib/core/design/material.js';
import { parseDesign } from '$lib/features/document.js';
import { packagingGcode } from '$lib/features/packaging/gcode.js';
import { allGeometry } from '$lib/features/packaging/model.js';
import { placeSupport } from '$lib/features/packaging/placement.js';
import { createSupportFromPreset } from '$lib/features/packaging/presets.js';
import { validateDocument } from '$lib/features/workspaces.js';
import { createToolState } from '$lib/editor/tools.svelte.js';
import { boundsVisible, fitView, viewZoom } from '$lib/editor/viewport.js';
import { messages } from '../../support/diagnostics.js';
import { flatPartsDesign, makeDesign, view } from '../../support/designs.js';

const long = { sheetWidth: 48 * MM_PER_IN, sheetHeight: 12 * MM_PER_IN };

describe('a stock sheet of any size', () => {
	it('is stated in the program header, in the operator’s units', () => {
		const header = (patch: object) => {
			const design = makeDesign(patch);
			return packagingGcode(allGeometry(design).paths, view(design), 'cut').split('\n')[3];
		};
		expect(header({})).toContain('24 x 24 inch sheet');
		expect(header(long)).toContain('48 x 12 inch sheet');
		expect(header({ units: 'mm', sheetWidth: 600, sheetHeight: 400 })).toContain(
			'600 x 400 mm sheet'
		);
	});

	it('is what work must fit, in both workspaces', () => {
		expect(validateDocument(makeDesign())).toEqual([]);
		expect(messages(validateDocument(makeDesign(long)))).toContain(
			'The unfolded perimeter does not fit the stock sheet'
		);
		const parts = flatPartsDesign('knife');
		const narrow = { ...parts, stock: { ...parts.stock, sheetWidth: 300 } };
		expect(messages(validateDocument(narrow))).toContain('Nut plate: does not fit the sheet');
		expect(messages(validateDocument(makeDesign({ sheetWidth: 0 })))).toContain(
			'Sheet width and height must be positive'
		);
	});

	it('gives nets the room it has', () => {
		const net = (design: ReturnType<typeof makeDesign>) =>
			createSupportFromPreset('riser-glue', { x: 0, y: 0, w: 400, h: 60 }, 'r', 1, view(design));
		const place = (design: ReturnType<typeof makeDesign>) =>
			placeSupport(net(design), view(design), () => 'new');
		expect(place(makeDesign()).sheetId).toBe('new');
		expect(place(makeDesign({ sheetWidth: 1200, sheetHeight: 1200 })).sheetId).toBe('deck');
	});

	it('sizes the exported drawing, with Y measured up from its own bottom', () => {
		const design = makeDesign({ ...long, panelX: 0, panelY: 0, perimeterType: 'plain' });
		const svg = designSvg(allGeometry(design), [], undefined, design.stock);
		expect(svg).toContain('width="1219.2mm" height="304.8mm"');
		expect(svg).toContain('304.8');
	});

	it('is saved, and is 24 in square in a file or preset that has no size', () => {
		const design = makeDesign(long);
		expect(parseDesign(serializeDesign(design)).stock).toMatchObject(long);
		const file = JSON.parse(serializeDesign(design));
		delete file.design.stock.sheetWidth;
		expect(parseDesign(JSON.stringify(file)).stock.sheetWidth).toBe(SHEET);
		const { sheetWidth: _w, sheetHeight: _h, ...old } = design.stock;
		expect(_w).not.toBe(_h);
		expect(parseMaterialSettings(old)).toMatchObject({ sheetWidth: SHEET, sheetHeight: SHEET });
	});
});

describe('the view of a sheet', () => {
	it('frames the whole of it at 100%, whatever its shape', () => {
		const box = { width: 900, height: 900 };
		for (const sheet of [long, { sheetWidth: 200, sheetHeight: 700 }]) {
			const framed = fitView(sheet);
			expect(viewZoom(framed, sheet)).toBeCloseTo(1, 9);
			const all = { left: 0, right: sheet.sheetWidth, bottom: 0, top: sheet.sheetHeight };
			expect(boundsVisible(framed, box, all, sheet)).toBe(true);
		}
	});

	it('is framed afresh when the sheet changes, and only then', () => {
		const tools = createToolState();
		tools.zoomBy(2);
		tools.setSheet({ sheetWidth: SHEET, sheetHeight: SHEET });
		expect(tools.zoom).toBeGreaterThan(1.5);
		tools.setSheet(long);
		expect(tools.zoom).toBeCloseTo(1, 9);
	});
});

describe('a table surface map', () => {
	it('covers the part of the table it was measured over, and says when a sheet goes past it', () => {
		const map = { ...createSurfaceMap(), enabled: true };
		expect(surfaceMapErrors(map, [], { sheetWidth: 300, sheetHeight: 300 })).toEqual([]);
		expect(surfaceMapErrors(map, [], long)[0]).toContain('reaches past the part of the table');
		expect(surfaceMapErrors({ ...map, width: long.sheetWidth }, [], long)).toEqual([]);
	});

	it('read from an older file covers the 24 in sheet it was made for', () => {
		const file = {
			format: 'korcad-table-surface',
			version: 1,
			columns: 2,
			rows: 2,
			inset: 10,
			heights: [0, 0, 0, 0]
		};
		expect(parseSurfaceFile(JSON.stringify(file))).toMatchObject({ width: SHEET, height: SHEET });
		expect(() => parseSurfaceFile(JSON.stringify({ ...file, width: 20 }))).toThrow();
	});
});

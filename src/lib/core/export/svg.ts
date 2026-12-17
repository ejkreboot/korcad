import { SHEET } from '$lib/core/constants.js';
import { round } from '$lib/core/units.js';
import {
	dimensionLines,
	guideCorner,
	NO_ANNOTATIONS,
	type Annotations
} from '$lib/core/design/dimensions.js';
import type { Point } from '$lib/core/geometry/primitives.js';
import type { DesignPath, Geometry } from '$lib/core/design/types.js';

export type SvgLabel = { readonly name: string; readonly x: number; readonly y: number };

export function xmlEscape(value: string): string {
	return String(value).replace(
		/[&<>"']/g,
		(character) =>
			({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!
	);
}

function pathMarkup(path: DesignPath): string {
	// SVG's Y axis points down; CAM coordinates point up, so flip about the sheet.
	const points = path.points.map((pt) => `${round(pt.x)},${round(SHEET - pt.y)}`).join(' ');
	const tag = path.closed ? 'polygon' : 'polyline';
	const score = path.type === 'score';
	const stroke = score ? (path.foldDirection === 'up' ? '#84527d' : '#2474a6') : '#d44a36';
	const dash = score
		? path.foldDirection === 'up'
			? ' stroke-dasharray="1 2"'
			: ' stroke-dasharray="3 2"'
		: '';
	return `<${tag} points="${points}" fill="none" stroke="${stroke}" stroke-width="0.5"${dash}/>`;
}

/** The group of lines and text that measure the drawing, or nothing at all when there are none. */
function annotationMarkup({ dimensions, guides }: Annotations): string {
	if (!dimensions.length && !guides.length) return '';
	const at = (p: Point) => `${round(p.x)},${round(SHEET - p.y)}`;
	const text = (p: Point, value: string, turned: boolean) => {
		const [x, y] = [round(p.x), round(SHEET - p.y)];
		const turn = turned ? ` transform="rotate(-90 ${x} ${y})"` : '';
		return `<text x="${x}" y="${y}" dy="-1.5" text-anchor="middle" stroke="none" fill="#5b6670"${turn}>${xmlEscape(value)}</text>`;
	};
	const lines = [
		...guides.flatMap((guide) => {
			const corner = guideCorner(guide);
			return corner
				? [
						`<polygon points="${guide.outline.map(at).join(' ')}" stroke-dasharray="6 2 1 2"/>`,
						`<text x="${round(corner.x)}" y="${round(SHEET - corner.y)}" dy="-2" stroke="none" fill="#5b6670">${xmlEscape(guide.name)}</text>`
					]
				: [];
		}),
		...dimensions.flatMap((dimension) => {
			const drawn = dimensionLines(dimension);
			if (!drawn) return [];
			return [
				...[drawn.line, ...drawn.extensions].map(
					(line) => `<polyline points="${line.map(at).join(' ')}"/>`
				),
				text(drawn.middle, dimension.text, drawn.upright)
			];
		})
	];
	return (
		`<g id="dimensions" fill="none" stroke="#5b6670" stroke-width="0.3" font-family="sans-serif" font-size="5">\n` +
		`<!-- For reference, not for cutting. -->\n${lines.join('\n')}\n</g>\n`
	);
}

/**
 * A design drawing of the active sheet, in stock coordinates. This is the
 * drawn design, not the compensated toolpath: it is for review and for
 * handing to another program, not for driving a machine. Measurements and
 * reference outlines go in a group of their own, so that program can drop them.
 */
export function designSvg(
	geometry: Geometry,
	labels: readonly SvgLabel[] = [],
	annotations: Annotations = NO_ANNOTATIONS
): string {
	const labelMarkup = labels
		.map(
			(label) =>
				`<text x="${round(label.x)}" y="${round(SHEET - label.y)}" text-anchor="start" font-family="sans-serif" font-size="5" fill="#18212b">${xmlEscape(label.name)}</text>`
		)
		.join('\n');
	return (
		`<?xml version="1.0" encoding="UTF-8"?>\n` +
		`<svg xmlns="http://www.w3.org/2000/svg" width="609.6mm" height="609.6mm" viewBox="0 0 ${SHEET} ${SHEET}">\n` +
		`<!-- KorCad sheet: red=through cut, blue dashed=down fold, purple dotted=up fold. Origin is lower left in CAM coordinates. -->\n` +
		`<rect width="${SHEET}" height="${SHEET}" fill="white"/>\n` +
		`${geometry.paths.map(pathMarkup).join('\n')}\n` +
		`${labelMarkup}\n` +
		annotationMarkup(annotations) +
		`</svg>\n`
	);
}

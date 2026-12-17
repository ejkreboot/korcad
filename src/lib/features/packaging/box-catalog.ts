import { MM_PER_IN } from '$lib/core/constants.js';
import type { EnclosureColor } from './types.js';

/**
 * Uline's literature mailers, as its listing pages gave them on 2026-12-17:
 *
 * - https://www.uline.com/BL_1402/Literature-Mailers-Kraft
 * - https://www.uline.com/BL_1403/Literature-Mailers-White
 *
 * Model number, then inside length × width × height in inches, written as the
 * page writes them so that a row can be checked against it. Uline lists inside
 * dimensions only, makes them to ±1/8 in, and calls both lists 200 lb. test.
 * Prices are left out because they change. KorCad is not affiliated with Uline.
 */
const KRAFT_MAILERS = `
S-16646 6 x 6 x 2
S-18265 7 x 3 5/8 x 2 1/8
S-21619 7 x 7 x 2
S-16647 8 x 8 x 3
S-11221 9 x 6 1/2 x 1 3/4
S-3179 9 x 6 1/2 x 2 3/4
S-8212 9 x 6 1/2 x 4
S-16648 9 x 7 1/2 x 3
S-14218 9 x 9 x 2
S-16649 9 x 9 x 3
S-16650 10 x 6 x 4
S-16651 10 x 10 x 2
S-18266 10 x 10 x 4
S-7867 11 x 6 1/2 x 2 3/4
S-3180 11 1/8 x 8 3/4 x 2
S-3181 11 1/8 x 8 3/4 x 2 5/16
S-11222 11 1/8 x 8 3/4 x 3
S-3182 11 1/8 x 8 3/4 x 4
S-8298 11 1/8 x 8 3/4 x 6
S-2514 11 1/2 x 11 1/2 x 3 3/4
S-2513 11 3/4 x 10 3/4 x 2 1/4
S-16652 12 x 8 x 3
S-13483 12 x 10 x 4
S-3387 12 x 11 3/4 x 3 1/4
S-16653 12 x 12 x 2
S-13484 12 x 12 x 3
S-8486 12 x 12 x 6
S-2515 12 1/8 x 9 1/4 x 2
S-6713 12 1/8 x 9 1/4 x 3
S-2516 12 1/8 x 9 1/4 x 4
S-7868 12 1/8 x 9 1/4 x 6 1/2
S-9839 13 x 10 x 2
S-14219 13 x 10 x 4
S-16654 13 x 13 x 2
S-11223 13 x 13 x 3
S-18267 14 x 10 x 2
S-16655 14 x 14 x 2
S-9840 14 1/4 x 11 1/4 x 4
S-11224 15 1/8 x 11 1/8 x 2
S-15059 15 1/8 x 11 1/8 x 3
S-2517 15 1/8 x 11 1/8 x 4
S-16656 16 x 12 x 4
S-18268 16 x 16 x 2
S-18269 17 x 11 x 2 1/2
S-15060 17 1/4 x 11 1/4 x 4
S-11225 18 x 12 x 3
S-2425 24 1/2 x 14 1/2 x 4 1/2
S-2426 28 3/4 x 16 x 5
`;

const WHITE_MAILERS = `
S-1719 4 x 4 x 4
S-2457 4 5/16 x 2 3/4 x 11/16
S-15136 4 3/4 x 3 5/8 x 2 1/8
S-16641 5 x 3 x 2
S-2456 5 5/8 x 5 x 7/16
S-16642 6 x 6 x 1 1/4
S-21606 6 x 6 x 3
S-9847 7 x 3 5/8 x 2 1/8
S-15137 7 x 7 x 2
S-9848 7 1/8 x 4 1/2 x 3
S-156 7 3/8 x 7 3/8 x 1 3/8
S-157 7 1/2 x 7 x 3 1/4
S-6130 7 5/8 x 4 1/4 x 3 3/4
S-15138 8 x 7 x 2
S-15139 8 x 7 x 3
S-15140 8 x 7 x 4
S-16664 8 x 8 x 1 1/4
S-14303 8 x 8 x 2
S-12639 8 x 8 x 4
S-374 8 1/4 x 4 3/4 x 1 3/16
S-14304 8 13/16 x 8 13/16 x 4 1/4
S-16665 9 x 4 x 3
S-9849 9 x 6 1/2 x 1 3/4
S-159 9 x 6 1/2 x 2 3/4
S-5262 9 x 6 1/2 x 4
S-15141 9 x 6 1/2 x 6
S-11241 9 x 7 1/2 x 3
S-15142 9 x 8 x 2
S-11242 9 x 9 x 2
S-8480 9 x 9 x 3
S-16666 9 x 9 x 4
S-16939 10 x 3 x 3
S-16940 10 x 4 x 3
S-15143 10 x 8 x 3
S-15144 10 x 9 x 2
S-15145 10 x 9 x 3
S-5581 10 x 10 x 2
S-14305 10 x 10 x 3
S-15146 10 x 10 x 4
S-9850 10 1/4 x 8 1/4 x 2
S-16667 10 1/4 x 8 1/4 x 4
S-160 11 x 6 1/2 x 2 3/4
S-16941 11 x 10 x 4
S-16668 11 x 11 x 2
S-15147 11 x 11 x 3
S-9851 11 1/8 x 8 3/4 x 1 1/4
S-273 11 1/8 x 8 3/4 x 2
S-161 11 1/8 x 8 3/4 x 2 5/16
S-5204 11 1/8 x 8 3/4 x 3
S-274 11 1/8 x 8 3/4 x 4
S-13275 11 1/8 x 8 3/4 x 5
S-11243 11 1/8 x 8 3/4 x 6
S-246 11 1/2 x 11 1/2 x 3 3/4
S-650 11 3/4 x 10 3/4 x 2 1/4
S-5263 11 3/4 x 10 3/4 x 4
S-16657 12 x 10 x 4
S-2225 12 x 11 3/4 x 3 1/4
S-16658 12 x 12 x 1 1/4
S-5817 12 x 12 x 2
S-13276 12 x 12 x 3
S-11244 12 x 12 x 4
S-15191 12 x 12 x 6
S-12641 12 1/8 x 9 1/4 x 1 1/4
S-275 12 1/8 x 9 1/4 x 2
S-2423 12 1/8 x 9 1/4 x 3
S-276 12 1/8 x 9 1/4 x 4
S-11245 12 1/8 x 9 1/4 x 5
S-5264 12 1/8 x 9 1/4 x 6 1/2
S-5818 12 1/2 x 5 x 3
S-16942 13 x 10 x 1 1/4
S-5819 13 x 10 x 2
S-16659 13 x 10 x 3
S-12640 13 x 10 x 4
S-15192 13 x 13 x 2
S-9852 13 x 13 x 3
S-13407 13 x 13 x 4
S-2424 14 x 3 3/4 x 2 3/4
S-13408 14 x 10 x 2
S-16943 14 x 12 x 4
S-8342 14 x 14 x 2
S-16660 14 x 14 x 3
S-14331 14 x 14 x 4
S-16944 14 x 14 x 5
S-11239 14 1/8 x 8 3/4 x 2
S-15193 14 1/4 x 11 1/4 x 2
S-5820 14 1/4 x 11 1/4 x 4
S-15211 15 x 12 x 2
S-277 15 1/8 x 11 1/8 x 2
S-11240 15 1/8 x 11 1/8 x 3
S-278 15 1/8 x 11 1/8 x 4
S-15212 16 x 8 x 3
S-14332 16 x 8 x 4
S-16945 16 x 10 x 3
S-16661 16 x 12 x 3
S-15213 16 x 16 x 2
S-16662 16 x 16 x 4
S-3187 17 x 11 x 2 1/2
S-8343 17 1/4 x 11 1/4 x 4
S-16663 17 1/4 x 11 1/4 x 6
S-14333 18 x 18 x 2
S-3188 19 x 12 x 2 1/2
S-3189 23 x 13 x 2 1/2
S-2487 24 1/2 x 14 1/4 x 4 1/2
S-2488 28 3/4 x 16 x 5
S-8344 30 x 24 x 4
`;

/** A box as a supplier lists it, its inside dimensions in millimetres. */
export type CatalogBox = {
	/** The supplier's model number, such as `S-2516`. */
	readonly model: string;
	readonly color: EnclosureColor;
	readonly length: number;
	readonly width: number;
	readonly height: number;
};

/** Millimetres from inches written as a whole number, a fraction, or both: `9 1/4`. */
export function inchesToMm(text: string): number {
	return text
		.trim()
		.split(/\s+/)
		.reduce((sum, term) => {
			const [top, bottom = '1'] = term.split('/');
			return sum + (Number(top) / Number(bottom)) * MM_PER_IN;
		}, 0);
}

function parseRows(rows: string, color: EnclosureColor): CatalogBox[] {
	return rows
		.trim()
		.split('\n')
		.map((row) => {
			const [, model = '', size = ''] = /^(\S+) (.+)$/.exec(row) ?? [];
			const [length = NaN, width = NaN, height = NaN] = size.split(' x ').map(inchesToMm);
			return { model, color, length, width, height };
		});
}

export const BOX_CATALOG: readonly CatalogBox[] = [
	...parseRows(KRAFT_MAILERS, 'kraft'),
	...parseRows(WHITE_MAILERS, 'white')
];

export function catalogBox(model: string): CatalogBox | null {
	return BOX_CATALOG.find((box) => box.model === model) ?? null;
}

/** The supplier's page for a model. */
export const catalogUrl = (model: string) =>
	`https://www.uline.com/Product/Detail/${encodeURIComponent(model)}`;

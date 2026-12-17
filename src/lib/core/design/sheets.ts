import type { Sheet } from './types.js';

/** The name the next sheet of a document gets: one past the highest numbered, so none is used twice. */
export function nextSheetName(sheets: readonly Pick<Sheet, 'name'>[]): string {
	const numbers = sheets.flatMap(({ name }) => {
		const number = /^Sheet (\d+)$/.exec(name)?.[1];
		return number ? [Number(number)] : [];
	});
	return `Sheet ${Math.max(0, ...numbers) + 1}`;
}

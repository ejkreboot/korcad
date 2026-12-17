import { presetChoice, presetNumber, type MaterialValues } from '$lib/core/design/material.js';
import type { WorkspaceMaterial } from '../workspaces.js';
import { BOARD_TYPE_IDS, boardColor } from './boards.js';
import type { FoldCompensation, PackagingData } from './types.js';
import { withPackaging } from './view.js';

/**
 * How a board's folds are allowed for depends on the board, its thickness
 * and how it creases, so the fold allowance travels with a material preset.
 */
type FoldAllowance = Pick<
	PackagingData,
	'foldCompensation' | 'foldRadiusFactor' | 'foldKFactor' | 'foldDeduction'
>;

const FOLD_COMPENSATIONS: readonly FoldCompensation[] = ['none', 'computed', 'manual'];

function foldAllowance(value: unknown): FoldAllowance {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new Error('Material preset: the packaging settings must be an object.');
	}
	const values: Readonly<Record<string, unknown>> = { ...value };
	return {
		foldCompensation: presetChoice(values, 'foldCompensation', FOLD_COMPENSATIONS),
		foldRadiusFactor: presetNumber(values, 'foldRadiusFactor'),
		foldKFactor: presetNumber(values, 'foldKFactor'),
		foldDeduction: presetNumber(values, 'foldDeduction')
	};
}

/**
 * The board as a preset keeps it, flat like the rest. A preset saved before
 * boards had names says nothing of one, and leaves the design's as it is.
 */
function boardValues(value: unknown): MaterialValues {
	const values: Readonly<Record<string, unknown>> = { ...Object(value) };
	if (values.boardType === undefined) return {};
	const color = (key: string) => {
		const found = boardColor(values[key]);
		if (!found) throw new Error(`Material preset: ${key} must be a color like #b99b70.`);
		return found;
	};
	return {
		boardType: presetChoice(values, 'boardType', BOARD_TYPE_IDS),
		boardOutside: color('boardOutside'),
		boardInside: color('boardInside')
	};
}

const parse = (value: unknown): MaterialValues => ({
	...foldAllowance(value),
	...boardValues(value)
});

export const PACKAGING_MATERIAL: WorkspaceMaterial = {
	read(design) {
		const data = design.workspaces.packaging;
		return data
			? {
					...foldAllowance(data),
					boardType: data.board.type,
					boardOutside: data.board.outside,
					boardInside: data.board.inside
				}
			: null;
	},
	parse,
	apply(design, values) {
		const allowance = foldAllowance(values);
		return withPackaging(design, (data) => ({
			...data,
			...allowance,
			board: {
				type: BOARD_TYPE_IDS.find((id) => id === values.boardType) ?? data.board.type,
				outside: boardColor(values.boardOutside) ?? data.board.outside,
				inside: boardColor(values.boardInside) ?? data.board.inside
			}
		}));
	}
};

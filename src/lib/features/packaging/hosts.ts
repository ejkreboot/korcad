import type { Pocket, RegionRef } from './types.js';
import type { PackagingView } from './view.js';

/** What an opening is cut into, as far as it can be told without drawing anything. */

export const sameRegion = (a: RegionRef, b: RegionRef): boolean => regionKey(a) === regionKey(b);

const regionKey = (ref: RegionRef): string => {
	switch (ref.kind) {
		case 'deck':
			return 'deck';
		case 'support':
			return `support:${ref.supportId}`;
		case 'part':
			return `part:${ref.partId}`;
		case 'stock':
			return `stock:${ref.sheetId}`;
	}
};

/** The sheet an opening is cut from: its region's, or `null` when that region is gone. */
export function pocketSheetId(
	view: Pick<PackagingView, 'deckSheetId' | 'supports' | 'parts'>,
	pocket: Pick<Pocket, 'host'>
): string | null {
	const { host } = pocket;
	switch (host.kind) {
		case 'deck':
			return view.deckSheetId;
		case 'stock':
			return host.sheetId;
		case 'support':
			return view.supports.find((support) => support.id === host.supportId)?.sheetId ?? null;
		case 'part':
			return view.parts.find((part) => part.id === host.partId)?.sheetId ?? null;
	}
}

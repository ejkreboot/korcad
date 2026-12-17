import { SHEET } from '$lib/core/constants.js';
import type { FabricationMode, MachineProfile, StockSettings } from './types.js';

/**
 * Generic document defaults. A workspace's own defaults live with the
 * workspace; the default document is assembled in `features/document.ts`,
 * because choosing which workspace a new design opens in is not core's call.
 */

/** Id of the profile every design starts with. */
export const DEFAULT_MACHINE_PROFILE_ID = 'default';

/**
 * The stock drag-knife setup. These values are part of the manufactured result,
 * so do not "clean them up" without updated fixtures. Cutting 0.2 mm past the
 * stock's 3 mm makes the 3.2 mm cut depth the fixtures were made with. A 3 mm `passDepth` suits a
 * 6.35 mm bit in wood or board, a little under its radius. A 0.3 mm swivel
 * grips a board's top liner without reaching far into it. Lifting to turn
 * more than 30°, or round curves tighter than 3 mm, keeps a blade in 3 mm
 * board from tearing round where a gentle curve would not.
 */
export function createDefaultMachineProfile(
	id: string = DEFAULT_MACHINE_PROFILE_ID,
	name = 'Drag knife'
): MachineProfile {
	return {
		id,
		name,
		fabricationMode: 'knife',
		safeZ: 3,
		cutPast: 0.2,
		passDepth: 3,
		knifePasses: 1,
		swivelDepth: 0.3,
		liftAngle: 30,
		liftRadius: 3,
		scoreDepth: 0.9,
		scoreTool: 'knife',
		cutFeed: 800,
		scoreFeed: 1000,
		plungeFeed: 250,
		bladeOffset: 0.25,
		overcut: 1.5,
		cornerStep: 10,
		bitWidth: 6.35,
		spindleSpeed: 18000,
		arcMoves: false
	};
}

/**
 * The stock profile for a kind of machine, named for its tool: the settings
 * above, with only the fabrication mode changed.
 */
export function createStockMachineProfile(
	fabricationMode: FabricationMode,
	id: string = DEFAULT_MACHINE_PROFILE_ID
): MachineProfile {
	return { ...createDefaultMachineProfile(id, stockProfileName(fabricationMode)), fabricationMode };
}

/** The name a stock profile of a kind of machine gets. */
export function stockProfileName(fabricationMode: FabricationMode): string {
	return fabricationMode === 'router' ? 'Router' : 'Drag knife';
}

/** Stock defaults; like the profile above, part of the manufactured result. */
export function createDefaultStock(): StockSettings {
	return {
		units: 'in',
		material: 3,
		grainDirection: 'y',
		sheetWidth: SHEET,
		sheetHeight: SHEET,
		minimumWeb: 6,
		tabWidth: 5,
		tabCount: 2,
		tabHeight: 1
	};
}

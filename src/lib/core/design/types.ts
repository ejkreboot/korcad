import type { Artwork } from './art.js';
import type { Point } from '$lib/core/geometry/primitives.js';
import type { Units } from '$lib/core/units.js';
import type { MachiningStage } from '$lib/core/cam/stages.js';
import type { WorkspaceData, WorkspaceId } from './workspace.js';

export type FabricationMode = 'knife' | 'router';
export type ScoreTool = 'knife' | 'crease';
export type FoldDirection = 'up' | 'down';
export type ToolpathOrder = 'optimized' | 'design';
export type GrainDirection = 'x' | 'y' | 'unknown';
export type Side = 'top' | 'right' | 'bottom' | 'left';

export type SideFlags = { readonly [K in Side]: boolean };

/**
 * Entities imported together from one drawing, such as the letters of a logo,
 * which move, scale, and are deleted as one. Each member names its group; the
 * group's bounds are always read from its members, so they cannot drift.
 */
export type EntityGroup = { readonly id: string; readonly name: string };

export type PathType = 'cut' | 'score';

/** Which side of the drawn line the tool runs on. */
export type OffsetSide = 'outside' | 'inside' | 'on';

/**
 * Explicit manufacturing intent, stated by whoever drew the path.
 *
 * CAM reads this and nothing else about what a path *means*: no role strings,
 * no owner ids, no feature vocabulary. A workspace that draws a path has to say
 * what it is for, which is what lets a generic outer profile and a packaging
 * panel perimeter be cut on the outside of the line without CAM knowing either
 * concept.
 */
export type CamIntent = {
	readonly offsetSide: OffsetSide;
	readonly stage: MachiningStage;
	/**
	 * Paths sharing a key are machined as one continuous chain, so that for
	 * example all four perimeter folds are creased in one pass rather than being
	 * scattered by travel optimization. `null` stands alone.
	 */
	readonly chainKey: string | null;
};

/** A circle that a curve of a path truly lies on, where its points are only samples of it. */
export type Curve = { readonly center: Point; readonly radius: number };

/**
 * The path contract shared by geometry, CAM, and export. Points are always in
 * millimeters with the origin at the lower-left of the stock sheet.
 */
export type DesignPath = {
	readonly points: readonly Point[];
	readonly type: PathType;
	readonly closed: boolean;
	/**
	 * Manufacturing intent: which side of the line, which stage, which chain.
	 * The only thing CAM reads about what a path is for.
	 */
	readonly cam: CamIntent;
	/**
	 * Semantic role, e.g. `exterior`, `central-cutout`. Display and diagnostics
	 * only — it is printed in G-code comments, and CAM never branches on it.
	 */
	readonly role?: string;
	/** The named entity that drew this path, for the operator's G-code comment. */
	readonly owner?: { readonly kind: string; readonly id: string; readonly name: string };
	readonly foldDirection?: FoldDirection;
	/**
	 * Centres of holding tabs on a closed outline. On a router the bit rises over
	 * each, leaving a bridge `tabWidth` wide and `tabHeight` thick (see
	 * `core/cam/tabs.ts`). A drag knife cannot bridge, so a knife path leaves its
	 * tabs as gaps between open runs instead and does not carry these.
	 */
	readonly holdingTabs?: readonly Point[];
	/**
	 * The circles this path's curves are drawn on. A curve with none, such as an
	 * ellipse or an imported outline, is cut as the chords it is drawn with.
	 */
	readonly curves?: readonly Curve[];
	readonly sheetId?: string;
	readonly bladeOffset?: number;
	readonly overcut?: number;
	/** Per-path overrides used by the calibration coupon. */
	readonly depth?: number;
	readonly feed?: number;
	readonly note?: string;
	readonly foldKey?: string;
	readonly foldLabel?: string;
};

/**
 * Where material is deliberately left in a release cut so the part stays
 * attached to the stock, drawn on the nominal outline: a gap in a knife cut,
 * or a bridge a router rises over. A tab is drawn and broken by hand; it is
 * not a path to machine, so it carries no operation or feed.
 */
export type HoldingTab = {
	readonly points: readonly [Point, Point];
};

export type Geometry = {
	readonly paths: readonly DesignPath[];
	readonly tabs: readonly HoldingTab[];
};

/**
 * The settings that describe how a machine turns geometry into motion: what
 * kind of tool it is, how it compensates, how deep and how fast it goes.
 * Nothing here describes a part.
 */
export type MachineSettings = {
	readonly fabricationMode: FabricationMode;
	readonly safeZ: number;
	/**
	 * How far a through cut goes past the material's underside, into the mat or
	 * spoilboard under it. Every cut goes through, so its depth is the material's
	 * thickness plus this (`SheetView.cutDepth`), and stays right when the
	 * material changes.
	 */
	readonly cutPast: number;
	/**
	 * The deepest a router cuts in one pass. A deeper cut is split into equal
	 * passes, none deeper than this; a knife always cuts in one.
	 */
	readonly passDepth: number;
	/**
	 * How many equal passes a knife takes to reach cut depth, each retracing the
	 * kerf the last one left. A knife scores in one pass whatever this says.
	 */
	readonly knifePasses: number;
	/**
	 * How deep a drag knife's blade is lowered to swivel about the start of a cut
	 * before plunging to depth, so it turns to face the cut while it is only
	 * gripping the surface rather than tearing round through the full thickness.
	 * Zero plunges straight in, unswivelled, which validation allows only for a
	 * blade with no offset: a trailing blade must turn before it plunges.
	 */
	readonly swivelDepth: number;
	/**
	 * Turns a drag knife makes lifted to `swivelDepth` rather than at depth. The
	 * blade never turns more than `liftAngle` degrees at depth within
	 * `liftRadius × liftAngle` of cut, and never within two blade offsets: a
	 * sharper corner, a turn too close behind another, or a curve tighter than
	 * `liftRadius` is turned lifted, which on a tight curve rocks the blade up
	 * and down like a slow oscillating knife. `liftAngle` is at most 90, so an
	 * acute corner is always lifted. A swivel depth of zero never lifts, since a
	 * blade turned out of the board does not turn, so validation refuses it for
	 * a blade with an offset.
	 */
	readonly liftAngle: number;
	readonly liftRadius: number;
	readonly scoreDepth: number;
	readonly scoreTool: ScoreTool;
	readonly cutFeed: number;
	readonly scoreFeed: number;
	readonly plungeFeed: number;
	readonly bladeOffset: number;
	readonly overcut: number;
	readonly cornerStep: number;
	readonly bitWidth: number;
	readonly spindleSpeed: number;
	/** Whether a router cuts circular curves as arcs (G2, G3) rather than short lines. */
	readonly arcMoves: boolean;
};

/**
 * A named, reusable machine setup. Sheets reference a profile by id rather
 * than restating every setting each, so changing the machine is one edit
 * however many sheets run on it.
 */
export type MachineProfile = MachineSettings & {
	readonly id: string;
	readonly name: string;
};

/** How big the stock is, which is all most geometry needs to know of it. */
export type SheetSize = Pick<StockSettings, 'sheetWidth' | 'sheetHeight'>;

/**
 * The stock every sheet is cut from, and how the operator measures it. Shared
 * by every workspace: a Flat Parts sheet and a packaging panel are both sheets of
 * this board.
 */
export type StockSettings = {
	readonly units: Units;
	/** Board thickness in millimeters. */
	readonly material: number;
	readonly grainDirection: GrainDirection;
	/** The sheet every program is cut from, in millimeters, its origin at the lower left. */
	readonly sheetWidth: number;
	readonly sheetHeight: number;
	/** Narrowest strip of board left between two cuts before it is flagged. */
	readonly minimumWeb: number;
	/** Holding tabs left in a release cut. */
	readonly tabWidth: number;
	readonly tabCount: number;
	/** Thickness of board a router's bridge tab leaves, above the underside. */
	readonly tabHeight: number;
};

/**
 * A sheet of stock. It is cut on the machine its profile describes and drawn
 * in the vocabulary of its workspace, and programs are emitted per sheet, so
 * both are properties of the sheet.
 */
export type Sheet = {
	readonly id: string;
	readonly name: string;
	/** Which workspace's tools, entities, and rules apply to this sheet. */
	readonly workspace: WorkspaceId;
	/** What the sheet is for: the id of one of its workspace's sheet types. */
	readonly type: string;
	/** References `DesignState.machineProfiles`; normalization repairs a dangling id. */
	readonly machineProfileId: string;
};

/**
 * The durable design document.
 *
 * Generic concerns live at the top level; everything a workspace invents lives
 * under `workspaces`, keyed by workspace id. Selection and snap are not here:
 * they are editor state. The active sheet is, so a reopened design shows the
 * sheet it was saved on, but it is excluded from the history signature.
 */
export type DesignState = {
	/** What the operator calls the project, which its files are named after; empty until named. */
	name: string;
	stock: StockSettings;
	toolpathOrder: ToolpathOrder;
	machineProfiles: MachineProfile[];
	sheets: Sheet[];
	activeSheetId: string;
	workspaces: WorkspaceData;
};

export type DesignFile = {
	readonly format: string;
	readonly version: number;
	readonly savedAt: string;
	readonly design: DesignState;
	/** The pictures the design names, when it uses any. */
	readonly artwork?: readonly Artwork[];
};

/**
 * The generic document as seen from one sheet: the stock, the machine settings
 * of the profile that sheet is cut on, and `activeSheetId` naming that sheet.
 *
 * Geometry, validation, and CAM are all answered per sheet — "the cut depth"
 * only means something once you know which machine — so they take a view
 * rather than the raw document. Build one with `sheetView` in `machine.ts`; a
 * workspace extends it with its own data.
 */
export type SheetView = StockSettings &
	MachineSettings &
	Pick<DesignState, 'toolpathOrder' | 'sheets' | 'activeSheetId'> & {
		/** How deep a through cut goes: the material's thickness plus the tool's `cutPast`. */
		readonly cutDepth: number;
	};

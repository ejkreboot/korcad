import type { Template } from './templates.js';
import type { ArtBacking, ArtSource } from '$lib/core/design/art.js';
import type { Point } from '$lib/core/geometry/primitives.js';
import type { EntityGroup, FoldDirection, Side, SideFlags } from '$lib/core/design/types.js';

/**
 * The packaging workspace's vocabulary: inserts, each a panel stood on folded
 * edges with openings cut into it, and the supports folded up underneath.
 *
 * None of this is known to `core`. The document reaches it through
 * `WorkspaceDataMap`, which this module augments at the bottom.
 */

export type PerimeterType = 'plain' | 'folded' | 'joist';
export type FoldCompensation = 'none' | 'computed' | 'manual';
export type JoistAxis = 'vertical' | 'horizontal';

export type PocketShape = 'rectangle' | 'rounded' | 'ellipse' | 'profile';
/**
 * What an opening is for. Presets that carry no distinct intent collapse to
 * `product`; the rest keep the preset identity so later passes (and the
 * operator) can tell a locating hole from a cable pass-through.
 */
export type PocketPurpose =
	'product' | 'rounded' | 'ellipse' | 'slot' | 'cable' | 'registration' | 'imported';

/**
 * What a packaging sheet is for, which decides what the 3D view makes up while
 * it is shown: an insert with everything that goes with it, wherever that is
 * cut; the trays, risers, and loose parts of an insert; or a box on its own.
 */
export type PackagingSheetType = 'insert' | 'parts' | 'box';

/**
 * What an opening is cut into: an insert's panel, one support's net, or the bare
 * stock of a sheet. An opening keeps sheet coordinates. One lying wholly on a
 * part belongs to it and moves with it; anything else — clear of every part, or
 * straddling one — is just a path cut out of its sheet, and stays put.
 */
export type RegionRef =
	| { readonly kind: 'panel'; readonly sheetId: string }
	| { readonly kind: 'support'; readonly supportId: string }
	| { readonly kind: 'part'; readonly partId: string }
	| { readonly kind: 'stock'; readonly sheetId: string };

export type Pocket = {
	readonly id: string;
	readonly host: RegionRef;
	readonly name: string;
	readonly purpose: PocketPurpose;
	readonly shape: PocketShape;
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
	readonly wallDepth: number;
	readonly flange: number;
	readonly flangeEnabled: boolean;
	readonly relief: number;
	readonly pullDiameter: number;
	readonly pullDepth: number;
	readonly pulls: SideFlags;
	readonly sides: SideFlags;
	readonly cornerRadius: number;
	/** Normalized 0..1 outline used when `shape` is `profile`. */
	readonly profile: readonly Point[] | null;
	/** The imported drawing this opening belongs to, which it moves and scales with; `null` alone. */
	readonly groupId: string | null;
	/** The product that stands in this opening; `null` for none. */
	readonly productId: string | null;
	/** Offset of the drawn name label from its default corner. */
	readonly labelOffset?: Point;
};

export type SupportKind = 'riser' | 'tray' | 'platform';
export type CornerClosure = 'glue' | 'lock';

/**
 * The surface a support is built from. Every anchor names a real surface in the
 * assembly rather than a bare Z height, so raising the perimeter wall moves
 * everything anchored to the panel with it.
 */
export type SupportAnchor = 'box-floor' | 'panel-top' | 'panel-underside' | 'support-top';

/**
 * Where a support sits vertically.
 *
 * `offset` always measures away from the anchoring surface along the
 * support's own build direction, so it is positive downward for
 * `panel-underside` and positive upward everywhere else.
 *
 * Discriminated so that illegal combinations cannot be written down: only
 * `support-top` carries a `supportId`, and there is no way to express a face
 * for the box floor.
 */
export type SupportMount =
	| { readonly anchor: 'box-floor'; readonly offset: number }
	| { readonly anchor: 'panel-top'; readonly offset: number }
	| { readonly anchor: 'panel-underside'; readonly offset: number }
	| { readonly anchor: 'support-top'; readonly supportId: string; readonly offset: number };

/**
 * How a support's height is decided.
 *
 * `fixed` takes the stored `h`. `span` derives it from the gap between the
 * support's anchor and the underside of the panel, which is the manufacturing
 * intent for a riser whose job is to hold the panel up: change the wall height
 * and the riser — and its flat net — follow.
 */
export type SupportHeightMode = 'fixed' | 'span';

/** A riser or tray: a separate folded part mounted to an insert's panel or the box floor. */
export type Support = {
	readonly kind: SupportKind;
	readonly id: string;
	readonly name: string;
	/** The sheet it is cut from, which need not be its insert's. */
	readonly sheetId: string;
	/** The insert it is part of, named by that insert's sheet. */
	readonly insertId: string;
	/** The product a tray holds; `null` for none, and for anything but a tray. */
	readonly productId: string | null;
	readonly w: number;
	readonly d: number;
	/**
	 * Nominal height. Authoritative when `heightMode` is `fixed`; when `span`,
	 * it is kept resolved from the anchor gap so that every geometry consumer
	 * can read it without knowing how it was decided.
	 */
	readonly h: number;
	readonly heightMode: SupportHeightMode;
	readonly flange: number;
	readonly seam: number;
	readonly overlap: number;
	readonly taper: number;
	readonly openSide: Side | 'none';
	readonly bottomFlange: boolean;
	readonly cornerClosure: CornerClosure;
	readonly top: 'panel';
	readonly pullDiameter: number;
	readonly pullDepth: number;
	readonly pulls: SideFlags;
	readonly flatX: number;
	readonly flatY: number;
	readonly assemblyX: number;
	readonly assemblyY: number;
	readonly mount: SupportMount;
	/** Offset of the drawn name label from its default corner. */
	readonly labelOffset?: Point;
};

export type BoardTypeId =
	| 'f-flute'
	| 'e-flute'
	| 'b-flute'
	| 'c-flute'
	| 'a-flute'
	| 'bc-flute'
	| 'cardstock-65'
	| 'cardstock-80'
	| 'cardstock-110'
	| 'chipboard-30'
	| 'chipboard-50';

/**
 * The board the insert is cut from, as it is named and as it looks. How thick
 * it is belongs to the stock, where every sheet and program reads it.
 */
export type Board = {
	readonly type: BoardTypeId;
	/** The face that is up while the sheet is cut, as `#rrggbb`. */
	readonly outside: string;
	readonly inside: string;
};

/** The plan of a product seen from above: a rectangle, an oval, or an outline of its own. */
export type ProductShape = 'box' | 'round' | 'outline';

/** What is being packed: its plan, the size of the box that plan just goes in, and how tall it stands. */
export type Product = {
	readonly id: string;
	readonly name: string;
	readonly shape: ProductShape;
	/** Its plan as fractions of its length and width, counter-clockwise, when `shape` is `outline`. */
	readonly outline: readonly Point[] | null;
	readonly length: number;
	readonly width: number;
	readonly height: number;
	/** Room left around it in its opening. */
	readonly ease: number;
};

/** A face of an insert's box as it is seen from outside, its front towards the viewer. */
export type EnclosureFace = 'lid' | 'lid-inside' | 'front' | 'back' | 'left' | 'right';

/**
 * What a graphic is on: a piece of board that is cut here, or a face of the
 * bought box, or every outer face of it at once.
 */
export type GraphicSurface =
	| Exclude<RegionRef, { kind: 'stock' }>
	| {
			readonly kind: 'enclosure';
			readonly insertId: string;
			readonly face: EnclosureFace | 'all';
	  };

/**
 * A sticker, or something printed. It is drawn in the preview and on the plan,
 * and never cut.
 *
 * It is placed on the flat pattern rather than on a panel, so it carries on over
 * a fold as print does. `x` and `y` are its middle from the middle of what it is
 * on, which keeps it in place as that is moved and centred as it is resized.
 */
export type Graphic = {
	readonly id: string;
	readonly name: string;
	readonly surface: GraphicSurface;
	/** Which face of a piece of board; a bought box names its own. */
	readonly side: 'outside' | 'inside';
	readonly source: ArtSource;
	/** A sticker's paper, or `null` for print. */
	readonly backing: ArtBacking | null;
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
	/** Degrees counter-clockwise. */
	readonly rotation: number;
	/** Laid side by side over everything it is on. */
	readonly repeat: boolean;
};

/** A folded part made from a template, at sizes of its own. */
export type TemplatePart = {
	readonly id: string;
	readonly name: string;
	readonly templateId: string;
	/** Its template's parameters, in millimeters. */
	readonly values: Readonly<Record<string, number>>;
	readonly sheetId: string;
	/** Where its first panel's corner is cut. */
	readonly flatX: number;
	readonly flatY: number;
	/** Cut with its length up the sheet rather than across. */
	readonly turned: boolean;
	readonly labelOffset?: Point;
};

/**
 * How a box closes: a `mailer` by a lid hinged along its length and tucked in
 * at the front, a `carton` by four flaps.
 */
export type EnclosureStyle = 'mailer' | 'carton';
export type EnclosureColor = 'kraft' | 'white';

/**
 * The bought box the insert goes in. It is never cut, so it is measured as it
 * is sold: by its inside, the length being its longer hinged or flapped side.
 * A catalog box is saved with its dimensions, so a design stays what it was
 * whatever later becomes of the catalog.
 */
export type Enclosure = {
	/** The supplier's model number, or `null` for a size typed in. */
	readonly model: string | null;
	readonly style: EnclosureStyle;
	readonly color: EnclosureColor;
	readonly length: number;
	readonly width: number;
	readonly height: number;
	/** Room wanted on each side of the insert. */
	readonly clearance: number;
	/** Which way the box's length runs across the insert's plan. */
	readonly lengthAxis: 'x' | 'y';
};

/**
 * One insert: a panel stood on its folded edges, which its openings are cut
 * into and its supports go under. It is cut from a sheet of type `insert`, one
 * to a sheet, and is named by that sheet.
 */
export type Insert = {
	readonly sheetId: string;
	readonly panelX: number;
	readonly panelY: number;
	readonly panelW: number;
	readonly panelH: number;
	readonly perimeterType: PerimeterType;
	readonly perimeterWall: number;
	readonly perimeterFlange: number;
	readonly perimeterRelief: number;
	readonly perimeterSides: SideFlags;
	readonly joistAxis: JoistAxis;
	readonly joistFolds: number;
	readonly joistHeight: number;
	readonly joistDepth: number;
	readonly joistLockWidth: number;
	readonly joistSlotClearance: number;
	/** The box this insert is made for, or `null` when it stands alone. */
	readonly enclosure: Enclosure | null;
};

/**
 * Everything the packaging workspace keeps in a document.
 *
 * Document-scoped rather than per sheet: an insert's panel carries each tray's
 * opening, while the tray itself is cut from whichever sheet `Support.sheetId`
 * names. Splitting that by sheet would separate the two.
 */
export type PackagingData = {
	readonly inserts: readonly Insert[];
	readonly foldCompensation: FoldCompensation;
	readonly foldRadiusFactor: number;
	readonly foldKFactor: number;
	readonly foldDeduction: number;
	readonly foldDirections: Readonly<Record<string, FoldDirection>>;
	readonly pockets: readonly Pocket[];
	/** Imported drawings cut as several openings; every one has at least one member. */
	readonly pocketGroups: readonly EntityGroup[];
	/** Risers, platforms, and trays. Saved as `risers` before version 8. */
	readonly supports: readonly Support[];
	readonly board: Board;
	readonly products: readonly Product[];
	/** Folded parts made from templates, such as a box to cut rather than buy. */
	readonly parts: readonly TemplatePart[];
	/** The templates those parts use that are not KorCad's own, kept so the file is whole. */
	readonly templates: readonly Template[];
	/** Stickers and print, the last on top. */
	readonly graphics: readonly Graphic[];
};

declare module '$lib/core/design/workspace.js' {
	interface WorkspaceDataMap {
		packaging: PackagingData;
	}
}

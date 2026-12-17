import { DEFAULT_MACHINE_PROFILE_ID } from '$lib/core/design/defaults.js';
import { finite, groupIdOf, isRecord, normalizeGroups } from '$lib/core/design/normalize.js';
import type { DesignState, FoldDirection, SideFlags } from '$lib/core/design/types.js';
import {
	createDefaultPackaging,
	DEFAULT_CLEARANCE,
	pocketDefaults,
	supportDefaults
} from './defaults.js';
import { BOARD_TYPE_IDS, boardColor, DEFAULT_BOARD } from './boards.js';
import type {
	Board,
	Enclosure,
	PackagingData,
	Pocket,
	PocketPurpose,
	Product,
	RegionRef,
	Support,
	SupportMount,
	TemplatePart
} from './types.js';
import { readTemplate, TEMPLATES, type Template } from './templates.js';

/** Reads the packaging workspace out of an untrusted saved document. */

const POCKET_PURPOSES: readonly PocketPurpose[] = [
	'product',
	'rounded',
	'ellipse',
	'slot',
	'cable',
	'registration',
	'imported'
];

function sideFlags(value: unknown, fallback: SideFlags): SideFlags {
	if (!isRecord(value)) return fallback;
	return {
		top: typeof value.top === 'boolean' ? value.top : fallback.top,
		right: typeof value.right === 'boolean' ? value.right : fallback.right,
		bottom: typeof value.bottom === 'boolean' ? value.bottom : fallback.bottom,
		left: typeof value.left === 'boolean' ? value.left : fallback.left
	};
}

function foldDirections(value: unknown): Record<string, FoldDirection> {
	if (!isRecord(value)) return {};
	const result: Record<string, FoldDirection> = {};
	for (const [key, direction] of Object.entries(value)) {
		if (direction === 'up' || direction === 'down') result[key] = direction;
	}
	return result;
}

/**
 * Reads the sheet list. A sheet that names a profile the document does not
 * have is pointed at the first profile rather than dropped: losing a sheet
 * would lose the parts cut from it.
 */
function profile(value: unknown): Pocket['profile'] {
	if (!Array.isArray(value)) return null;
	const points = value.flatMap((entry) =>
		isRecord(entry) && finite(entry.x) && finite(entry.y) ? [{ x: entry.x, y: entry.y }] : []
	);
	return points.length ? points : null;
}

function labelOffset(value: unknown): { labelOffset?: { x: number; y: number } } {
	return isRecord(value) && finite(value.x) && finite(value.y)
		? { labelOffset: { x: value.x, y: value.y } }
		: {};
}

/**
 * Openings and the imported groups they belong to. A group with no member is
 * dropped, an opening naming a group the file does not have stands alone, and
 * one naming a support or sheet the file does not have is dropped.
 */
function pocketsAndGroups(
	savedPockets: unknown,
	savedGroups: unknown,
	supports: readonly Support[],
	parts: readonly TemplatePart[],
	products: readonly Product[],
	sheetIds: ReadonlySet<string>
): Pick<PackagingData, 'pockets' | 'pocketGroups'> {
	// An opening cut into a support or sheet the file does not have has nothing to be cut from.
	const pockets = (Array.isArray(savedPockets) ? savedPockets.map(normalizePocket) : []).filter(
		({ host }) =>
			host.kind === 'deck' ||
			(host.kind === 'support'
				? supports.some((support) => support.id === host.supportId)
				: host.kind === 'part'
					? parts.some((part) => part.id === host.partId)
					: sheetIds.has(host.sheetId))
	);
	const memberOf = new Set(pockets.flatMap((pocket) => pocket.groupId ?? []));
	const pocketGroups = normalizeGroups(savedGroups, memberOf, new Set());
	const kept = new Set(pocketGroups.map((group) => group.id));
	return {
		pockets: pockets.map((pocket) => {
			const grouped = pocket.groupId === null || kept.has(pocket.groupId);
			const held = products.some((product) => product.id === pocket.productId);
			return grouped && (held || pocket.productId === null)
				? pocket
				: {
						...pocket,
						groupId: grouped ? pocket.groupId : null,
						productId: held ? pocket.productId : null
					};
		}),
		pocketGroups
	};
}

function regionRef(value: unknown): RegionRef {
	if (isRecord(value) && value.kind === 'support' && typeof value.supportId === 'string') {
		return { kind: 'support', supportId: value.supportId };
	}
	if (isRecord(value) && value.kind === 'part' && typeof value.partId === 'string') {
		return { kind: 'part', partId: value.partId };
	}
	if (isRecord(value) && value.kind === 'stock' && typeof value.sheetId === 'string') {
		return { kind: 'stock', sheetId: value.sheetId };
	}
	return { kind: 'deck' };
}

function normalizePocket(value: unknown, index: number): Pocket {
	const source = isRecord(value) ? value : {};
	const base = pocketDefaults();
	const shape =
		source.shape === 'rounded' ||
		source.shape === 'ellipse' ||
		source.shape === 'profile' ||
		source.shape === 'rectangle'
			? source.shape
			: base.shape;
	return {
		id: typeof source.id === 'string' ? source.id : `pocket-${index + 1}`,
		host: regionRef(source.host),
		name: typeof source.name === 'string' ? source.name : `Cutout ${index + 1}`,
		purpose: POCKET_PURPOSES.includes(source.purpose as PocketPurpose)
			? (source.purpose as PocketPurpose)
			: base.purpose,
		shape,
		x: finite(source.x) ? source.x : 0,
		y: finite(source.y) ? source.y : 0,
		w: finite(source.w) ? source.w : 0,
		h: finite(source.h) ? source.h : 0,
		wallDepth: finite(source.wallDepth) ? source.wallDepth : 25.4,
		flange: finite(source.flange) ? source.flange : 10,
		flangeEnabled: source.flangeEnabled === true,
		relief: finite(source.relief) ? source.relief : 3.5,
		pullDiameter: finite(source.pullDiameter) ? source.pullDiameter : base.pullDiameter,
		pullDepth: finite(source.pullDepth) ? source.pullDepth : base.pullDepth,
		pulls: sideFlags(source.pulls, base.pulls),
		sides: sideFlags(source.sides, { top: false, right: false, bottom: false, left: false }),
		cornerRadius: finite(source.cornerRadius) ? source.cornerRadius : base.cornerRadius,
		profile: profile(source.profile),
		groupId: groupIdOf(source.groupId),
		productId: groupIdOf(source.productId),
		...labelOffset(source.labelOffset)
	};
}

/**
 * Reads a support mount from untrusted JSON. A `support-top` mount that names
 * no support falls back to the floor rather than pointing at nothing.
 */
function normalizeMount(source: Record<string, unknown>, fallback: SupportMount): SupportMount {
	const offset = finite(source.offset) ? source.offset : fallback.offset;
	const anchor = source.anchor;
	if (anchor === 'box-floor' || anchor === 'deck-top' || anchor === 'deck-underside') {
		return { anchor, offset };
	}
	if (anchor === 'support-top') {
		return typeof source.supportId === 'string'
			? { anchor, supportId: source.supportId, offset }
			: { anchor: 'box-floor', offset };
	}
	return fallback;
}

function normalizeSupport(value: unknown, index: number, deckSheetId: string): Support {
	const source = isRecord(value) ? value : {};
	const base = supportDefaults(deckSheetId);
	const kind: Support['kind'] =
		source.kind === 'tray' ? 'tray' : source.kind === 'platform' ? 'platform' : 'riser';
	const defaultMount: SupportMount =
		kind === 'tray' ? { anchor: 'deck-underside', offset: 0 } : { anchor: 'box-floor', offset: 0 };
	const mountSource = isRecord(source.mount) ? source.mount : {};

	return {
		kind,
		id: typeof source.id === 'string' ? source.id : `support-${index + 1}`,
		name: typeof source.name === 'string' ? source.name : `Support ${index + 1}`,
		sheetId: typeof source.sheetId === 'string' ? source.sheetId : base.sheetId,
		w: finite(source.w) ? source.w : 0,
		d: finite(source.d) ? source.d : 0,
		h: finite(source.h) ? source.h : 40,
		heightMode: source.heightMode === 'span' ? 'span' : 'fixed',
		flange: finite(source.flange) ? source.flange : base.flange,
		seam: finite(source.seam) ? source.seam : base.seam,
		overlap: finite(source.overlap) ? source.overlap : base.overlap,
		taper: finite(source.taper) ? source.taper : base.taper,
		openSide:
			source.openSide === 'top' ||
			source.openSide === 'right' ||
			source.openSide === 'bottom' ||
			source.openSide === 'left'
				? source.openSide
				: 'none',
		bottomFlange:
			typeof source.bottomFlange === 'boolean' ? source.bottomFlange : base.bottomFlange,
		cornerClosure: source.cornerClosure === 'lock' ? 'lock' : 'glue',
		top: 'panel',
		pullDiameter: finite(source.pullDiameter) ? source.pullDiameter : base.pullDiameter,
		pullDepth: finite(source.pullDepth) ? source.pullDepth : base.pullDepth,
		pulls: sideFlags(source.pulls, base.pulls),
		flatX: finite(source.flatX) ? source.flatX : base.flatX,
		flatY: finite(source.flatY) ? source.flatY : base.flatY,
		assemblyX: finite(source.assemblyX) ? source.assemblyX : base.assemblyX,
		assemblyY: finite(source.assemblyY) ? source.assemblyY : base.assemblyY,
		mount: normalizeMount(mountSource, defaultMount),
		...labelOffset(source.labelOffset)
	};
}

function normalizeBoard(value: unknown): Board {
	const source = isRecord(value) ? value : {};
	return {
		type: BOARD_TYPE_IDS.find((id) => id === source.type) ?? DEFAULT_BOARD.type,
		outside: boardColor(source.outside) ?? DEFAULT_BOARD.outside,
		inside: boardColor(source.inside) ?? DEFAULT_BOARD.inside
	};
}

/** Reads what is packed. A product with no size holds nothing open, so it goes. */
function normalizeProducts(value: unknown): Product[] {
	const seen = new Set<string>();
	return (Array.isArray(value) ? value : []).flatMap((entry, index): Product[] => {
		if (!isRecord(entry)) return [];
		const { length, width, height } = entry;
		const id = typeof entry.id === 'string' && entry.id ? entry.id : `product-${index + 1}`;
		if (!finite(length) || !finite(width) || !finite(height) || seen.has(id)) return [];
		seen.add(id);
		return [
			{
				id,
				name: typeof entry.name === 'string' ? entry.name : `Product ${index + 1}`,
				length,
				width,
				height,
				ease: finite(entry.ease) ? entry.ease : 0
			}
		];
	});
}

/** Templates are read as strictly as a template file is, since a part is cut from one. */
const normalizeTemplates = (value: unknown): Template[] =>
	Array.isArray(value) ? value.map(readTemplate) : [];

/** Reads the parts made from templates. One whose template is not known cannot be cut, so it goes. */
function normalizeParts(
	value: unknown,
	templates: readonly Template[],
	deckSheetId: string
): TemplatePart[] {
	const known = [...templates, ...TEMPLATES];
	const seen = new Set<string>();
	return (Array.isArray(value) ? value : []).flatMap((entry, index): TemplatePart[] => {
		const source = isRecord(entry) ? entry : {};
		const template = known.find((item) => item.id === source.templateId);
		const id = typeof source.id === 'string' && source.id ? source.id : `part-${index + 1}`;
		if (!template || seen.has(id)) return [];
		seen.add(id);
		const sizes = isRecord(source.values) ? source.values : {};
		return [
			{
				id,
				name: typeof source.name === 'string' ? source.name : template.name,
				templateId: template.id,
				values: Object.fromEntries(
					template.parameters.map(({ key, value: size }) => {
						const saved = sizes[key];
						return [key, finite(saved) ? saved : size];
					})
				),
				sheetId: typeof source.sheetId === 'string' ? source.sheetId : deckSheetId,
				flatX: finite(source.flatX) ? source.flatX : 0,
				flatY: finite(source.flatY) ? source.flatY : 0,
				turned: source.turned === true,
				...labelOffset(source.labelOffset)
			}
		];
	});
}

/** Reads the box. One without its three dimensions is no box at all. */
function normalizeEnclosure(value: unknown): Enclosure | null {
	if (!isRecord(value)) return null;
	const { length, width, height } = value;
	if (!finite(length) || !finite(width) || !finite(height)) return null;
	return {
		model: typeof value.model === 'string' && value.model ? value.model : null,
		style: value.style === 'carton' ? 'carton' : 'mailer',
		color: value.color === 'white' ? 'white' : 'kraft',
		length,
		width,
		height,
		clearance: finite(value.clearance) ? value.clearance : DEFAULT_CLEARANCE,
		lengthAxis: value.lengthAxis === 'y' ? 'y' : 'x'
	};
}

/**
 * Reads packaging data and makes sure its deck has a sheet to be cut from.
 *
 * A document that lost its deck sheet — hand-edited, or saved before sheets
 * existed — gets one back at the front of the list rather than losing the deck
 * blank, which is the design itself.
 */
export function normalizePackaging(raw: unknown, document: DesignState): DesignState {
	const saved = isRecord(raw) ? raw : {};
	const defaults = createDefaultPackaging();
	const number = (key: keyof PackagingData, fallback: number): number => {
		const value = saved[key];
		return finite(value) ? value : fallback;
	};
	const enumerated = <T extends string>(
		key: keyof PackagingData,
		allowed: readonly T[],
		fallback: T
	): T => {
		const value = saved[key];
		return typeof value === 'string' && (allowed as readonly string[]).includes(value)
			? (value as T)
			: fallback;
	};
	const deckSheetId =
		typeof saved.deckSheetId === 'string' && saved.deckSheetId
			? saved.deckSheetId
			: defaults.deckSheetId;

	const supports = Array.isArray(saved.supports)
		? saved.supports.map((support, index) => normalizeSupport(support, index, deckSheetId))
		: [];
	const templates = normalizeTemplates(saved.templates);
	const parts = normalizeParts(saved.parts, templates, deckSheetId);
	const products = normalizeProducts(saved.products);
	const packaging: PackagingData = {
		deckSheetId,
		deckX: number('deckX', defaults.deckX),
		deckY: number('deckY', defaults.deckY),
		deckW: number('deckW', defaults.deckW),
		deckH: number('deckH', defaults.deckH),
		perimeterType: enumerated(
			'perimeterType',
			['plain', 'folded', 'joist'] as const,
			defaults.perimeterType
		),
		perimeterWall: number('perimeterWall', defaults.perimeterWall),
		perimeterFlange: number('perimeterFlange', defaults.perimeterFlange),
		perimeterRelief: number('perimeterRelief', defaults.perimeterRelief),
		perimeterSides: sideFlags(saved.perimeterSides, defaults.perimeterSides),
		joistAxis: enumerated('joistAxis', ['vertical', 'horizontal'] as const, defaults.joistAxis),
		joistFolds: number('joistFolds', defaults.joistFolds),
		joistHeight: number('joistHeight', defaults.joistHeight),
		joistDepth: number('joistDepth', defaults.joistDepth),
		joistLockWidth: number('joistLockWidth', defaults.joistLockWidth),
		joistSlotClearance: number('joistSlotClearance', defaults.joistSlotClearance),
		foldCompensation: enumerated(
			'foldCompensation',
			['none', 'computed', 'manual'] as const,
			'none'
		),
		foldRadiusFactor: number('foldRadiusFactor', defaults.foldRadiusFactor),
		foldKFactor: number('foldKFactor', defaults.foldKFactor),
		foldDeduction: number('foldDeduction', defaults.foldDeduction),
		foldDirections: foldDirections(saved.foldDirections),
		...pocketsAndGroups(
			saved.pockets,
			saved.pocketGroups,
			supports,
			parts,
			products,
			new Set([deckSheetId, ...document.sheets.map((sheet) => sheet.id)])
		),
		supports,
		enclosure: normalizeEnclosure(saved.enclosure),
		board: normalizeBoard(saved.board),
		products,
		parts,
		templates
	};

	const sheets = document.sheets.some((sheet) => sheet.id === deckSheetId)
		? document.sheets
		: [
				{
					id: deckSheetId,
					name: 'Deck',
					workspace: 'packaging' as const,
					machineProfileId: document.machineProfiles[0]?.id ?? DEFAULT_MACHINE_PROFILE_ID
				},
				...document.sheets
			];
	return { ...document, sheets, workspaces: { ...document.workspaces, packaging } };
}

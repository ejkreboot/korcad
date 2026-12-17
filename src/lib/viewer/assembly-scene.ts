import * as THREE from 'three';
import type {
	Assembly,
	AssemblyGroup,
	AssemblyMaterial,
	AssemblyPart,
	BoardLook,
	BoxPart,
	FootprintPart,
	SheetPart
} from '$lib/core/assembly/model.js';

/**
 * The rendering layer: the only place in the app that knows about Three.js.
 * It consumes the plain assembly description produced by a workspace's builder
 * and returns meshes. It reads nothing from the design document and mutates no
 * application state, so the same description always yields the same scene.
 */

/** Anything thinner than this disappears at typical zoom, so parts are floored to it. */
const MIN_EXTENT = 0.5;
/** Edges are drawn where faces meet at more than this angle, in degrees. */
const EDGE_THRESHOLD = 28;
const PLACEMENT_GREEN = 0x267151;

/**
 * How much of its colour each role of part keeps. The differences are slight,
 * enough to tell one board from another of the same colour where they meet.
 */
const SHADE: Record<AssemblyMaterial, number> = {
	plate: 1,
	wall: 0.96,
	recess: 0.92,
	part: 0.98,
	enclosure: 1,
	product: 1
};
/** What is packed, told at a glance from any board around it. */
const PRODUCT = 0x5d7f95;
/** A selected part is drawn a little darker, on top of its green placement pad. */
const SELECTED_SHADE = 0.88;
/** Millimetres of board covered by one repeat of the paper texture's three tiles. */
const PAPER_SCALE = 60;

/**
 * A deterministic grey-noise tile used as a bump map, so board faces catch the
 * light like paper instead of looking like moulded plastic. Seeded rather than
 * random, so the render is reproducible.
 */
export function createPaperTexture(): THREE.CanvasTexture {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 128;
	const context = canvas.getContext('2d');
	if (context) {
		const pixels = context.createImageData(128, 128);
		let seed = 19;
		for (let i = 0; i < pixels.data.length; i += 4) {
			seed = (seed * 1664525 + 1013904223) >>> 0;
			// The generator's low bits repeat every few pixels, which would draw a grid.
			const value = 180 + ((seed >>> 16) % 65);
			pixels.data.set([value, value, value, 255], i);
		}
		context.putImageData(pixels, 0, 0);
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
	texture.repeat.set(3, 3);
	return texture;
}

/**
 * One corrugation seen end on, drawn in greys that the edge's own colour is
 * multiplied by: bright liners top and bottom, the wave between them, and the
 * dark of the hollows. It repeats along the edge, and once per layer across it.
 */
export function createFluteTexture(): THREE.CanvasTexture {
	const size = 64;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const context = canvas.getContext('2d');
	if (context) {
		context.fillStyle = '#5c5c5c';
		context.fillRect(0, 0, size, size);
		context.strokeStyle = context.fillStyle = '#ffffff';
		context.lineWidth = 9;
		context.beginPath();
		for (let x = -8; x <= size + 8; x++) {
			const y = size / 2 + Math.cos((x / size) * Math.PI * 2) * (size / 2 - 10);
			if (x === -8) context.moveTo(x, y);
			else context.lineTo(x, y);
		}
		context.stroke();
		context.fillRect(0, 0, size, 7);
		context.fillRect(0, size - 7, size, 7);
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
	texture.colorSpace = THREE.SRGBColorSpace;
	return texture;
}

export type BoardTextures = { readonly paper: THREE.Texture; readonly flutes: THREE.Texture };

/** The materials of one board, in the order `splitFaces` groups a mesh's triangles. */
type BoardMaterials = [
	outside: THREE.MeshStandardMaterial,
	inside: THREE.MeshStandardMaterial,
	edge: THREE.MeshStandardMaterial,
	flutedEdge: THREE.MeshStandardMaterial
];

/**
 * Builds board materials for one assembly. Each call returns fresh materials so
 * that a rebuild can dispose the previous set without touching live meshes.
 * Parts that fade together share theirs, and never with parts that do not.
 */
function createMaterials(
	textures: BoardTextures
): (look: BoardLook, part: AssemblyPart, selected: boolean) => BoardMaterials {
	const cache = new Map<string, BoardMaterials>();
	return (look, part, selected) => {
		const key = `${part.material}:${part.fades}:${selected}`;
		const existing = cache.get(key);
		if (existing) return existing;
		const shade = SHADE[part.material] * (selected ? SELECTED_SHADE : 1);
		const made = (color: string, map: THREE.Texture | null = null) =>
			new THREE.MeshStandardMaterial({
				color: new THREE.Color(color).multiplyScalar(shade),
				map,
				bumpMap: textures.paper,
				bumpScale: 0.12,
				roughness: 0.94,
				metalness: 0,
				// Folded board is modelled as thin shells, so back faces must show.
				side: THREE.DoubleSide
			});
		const created: BoardMaterials = [
			made(look.outside),
			made(look.inside),
			made(look.edge),
			made(look.edge, textures.flutes)
		];
		cache.set(key, created);
		return created;
	};
}

/** Which way a board's flutes run once folded: along a wall's fold still, or turned down it. */
function fluteDirection(axis: 'x' | 'y', facing: THREE.Vector3): THREE.Vector3 {
	const flat = axis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
	return Math.abs(flat.dot(facing)) > 0.7 ? new THREE.Vector3(0, 0, 1) : flat;
}

/**
 * Sorts a flat board's triangles into its outside face, its inside face, and
 * its cut edges, plain or fluted, and lays texture over them in millimetres. An
 * edge along a fold counts as outside face, since that is what wraps round it.
 *
 * The faces are told apart by which side of the board they lie on, not by
 * their winding, which the builders above do not all agree on.
 */
function splitFaces(
	source: THREE.BufferGeometry,
	part: AssemblyPart,
	flutes: BoardLook['flutes'],
	folds: readonly THREE.Line3[]
): THREE.BufferGeometry {
	const flat = source.index ? source.toNonIndexed() : source;
	if (flat !== source) source.dispose();
	const facing = new THREE.Vector3(part.facing.x, part.facing.y, part.facing.z);
	const position = flat.getAttribute('position');
	type Triangle = { corners: THREE.Vector3[]; normal: THREE.Vector3 };
	const triangles: Triangle[] = [];
	/** The board's own normal: `facing`, or square to a wall that leans. */
	let normal: THREE.Vector3 | null = null;
	for (let i = 0; i < position.count; i += 3) {
		const corners = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, i + k));
		const [a, b, c] = corners as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
		const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
		if (n.lengthSq() < 1e-12) continue;
		n.normalize();
		const toward = n.dot(facing);
		if (Math.abs(toward) > 0.5) normal ??= n.clone().multiplyScalar(Math.sign(toward));
		triangles.push({ corners, normal: n });
	}
	const up = normal ?? facing;
	const depths = triangles.flatMap(({ corners }) => corners.map((p) => p.dot(up)));
	const low = depths.reduce((least, depth) => Math.min(least, depth), Infinity);
	const high = depths.reduce((most, depth) => Math.max(most, depth), -Infinity);
	const thickness = Math.max(high - low, 1e-6);
	// A frame on the face: level where it can be, so texture runs the same way round a fold.
	const across = new THREE.Vector3(0, 0, 1).cross(up);
	if (across.lengthSq() < 1e-6) across.set(1, 0, 0);
	across.normalize();
	const along = new THREE.Vector3().crossVectors(up, across);
	// A part's own edge stands up to its thickness off the line it is folded on.
	const reach = Math.max(thickness, 1.2) * 1.25;
	const nearest = new THREE.Vector3();
	const isFolded = (corners: readonly THREE.Vector3[]) =>
		folds.some((fold) =>
			corners.every((p) => fold.closestPointToPoint(p, true, nearest).distanceTo(p) <= reach)
		);
	const flute = flutes ? fluteDirection(flutes.axis, facing) : null;

	// Shadows are offset along a triangle's own normal, so a board wound inside
	// out would shade itself. Its faces say which way it is wound.
	const insideOut = triangles.some(({ corners, normal: n }) => {
		const middle = corners.reduce((sum, p) => sum + p.dot(up), 0) / 3;
		return Math.abs(n.dot(up)) > 0.7 && n.dot(up) > 0 !== middle > (low + high) / 2;
	});

	const positions: number[][] = [[], [], [], []];
	const uvs: number[][] = [[], [], [], []];
	for (const { corners, normal: n } of triangles) {
		const isFace = Math.abs(n.dot(up)) > 0.7;
		const middle = corners.reduce((sum, p) => sum + p.dot(up), 0) / 3;
		const fluted = !isFace && flutes !== null && flute !== null && Math.abs(n.dot(flute)) > 0.7;
		const group = isFace
			? middle > (low + high) / 2
				? 0
				: 1
			: isFolded(corners)
				? 0
				: fluted
					? 3
					: 2;
		const run = new THREE.Vector3().crossVectors(up, n).normalize();
		for (const p of insideOut ? [...corners].reverse() : corners) {
			positions[group]!.push(p.x, p.y, p.z);
			if (isFace) uvs[group]!.push(p.dot(across) / PAPER_SCALE, p.dot(along) / PAPER_SCALE);
			else {
				uvs[group]!.push(
					p.dot(run) / (fluted ? flutes.pitch : PAPER_SCALE),
					((p.dot(up) - low) / thickness) * (fluted ? flutes.layers : 1)
				);
			}
		}
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions.flat(), 3));
	geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs.flat(), 2));
	let start = 0;
	positions.forEach((values, index) => {
		const count = values.length / 3;
		if (count) geometry.addGroup(start, count, index);
		start += count;
	});
	geometry.computeVertexNormals();
	flat.dispose();
	return geometry;
}

function addEdges(mesh: THREE.Mesh, color = 0x596168, opacity = 0.32): THREE.LineSegments {
	const edges = new THREE.LineSegments(
		new THREE.EdgesGeometry(mesh.geometry, EDGE_THRESHOLD),
		new THREE.LineBasicMaterial({ color, transparent: true, opacity })
	);
	mesh.add(edges);
	return edges;
}

function boxGeometry(part: BoxPart): THREE.BufferGeometry {
	return new THREE.BoxGeometry(
		Math.max(part.w, MIN_EXTENT),
		Math.max(part.d, MIN_EXTENT),
		Math.max(part.h, MIN_EXTENT)
	);
}

/**
 * A board face in any plane: the outline and holes are extruded in the face's
 * own frame, centred on its thickness, then turned into place.
 */
function sheetGeometry(part: SheetPart): THREE.BufferGeometry | null {
	const [start, ...rest] = part.outline;
	if (!start || rest.length < 2) return null;
	const shape = new THREE.Shape();
	shape.moveTo(start.x, start.y);
	for (const p of rest) shape.lineTo(p.x, p.y);
	shape.closePath();
	for (const hole of part.holes) {
		const [holeStart, ...holeRest] = hole;
		if (!holeStart) continue;
		const path = new THREE.Path();
		path.moveTo(holeStart.x, holeStart.y);
		for (const p of holeRest) path.lineTo(p.x, p.y);
		path.closePath();
		shape.holes.push(path);
	}
	const thickness = Math.max(MIN_EXTENT, part.thickness);
	const geometry = new THREE.ExtrudeGeometry(shape, {
		depth: thickness,
		bevelEnabled: false,
		curveSegments: 1
	});
	geometry.translate(0, 0, -thickness / 2);
	const { origin, u, v } = part.frame;
	const axisU = new THREE.Vector3(u.x, u.y, u.z);
	const axisV = new THREE.Vector3(v.x, v.y, v.z);
	const normal = new THREE.Vector3().crossVectors(axisU, axisV);
	geometry.applyMatrix4(
		new THREE.Matrix4().makeBasis(axisU, axisV, normal).setPosition(origin.x, origin.y, origin.z)
	);
	return geometry;
}

function footprintMesh(part: FootprintPart, selected: boolean): THREE.Mesh {
	const mesh = new THREE.Mesh(
		new THREE.PlaneGeometry(Math.max(part.w, MIN_EXTENT), Math.max(part.d, MIN_EXTENT)),
		new THREE.MeshBasicMaterial({
			color: PLACEMENT_GREEN,
			transparent: true,
			// Unseen until its part is picked, but there to be picked up through whatever covers it.
			opacity: selected ? 0.3 : 0,
			side: THREE.DoubleSide,
			// The pad is an overlay, so it must not occlude the parts under it.
			depthWrite: false
		})
	);
	mesh.position.set(part.x + part.w / 2, part.y + part.d / 2, part.z);
	mesh.renderOrder = 5;
	return mesh;
}

export type BuiltScene = {
	/** Root of everything built for this assembly; add it to the scene. */
	readonly root: THREE.Group;
	/** Meshes and edges of the enclosing piece, which the opacity control fades. */
	readonly fadingObjects: readonly THREE.Object3D[];
	/** Meshes and edges of the enclosure around it all, which fades on its own. */
	readonly enclosureObjects: readonly THREE.Object3D[];
	/** Groups that can be picked and dragged, tagged with `userData.draggableId`. */
	readonly dragTargets: readonly THREE.Object3D[];
};

/** Builds the meshes for one part into `parent`, returning what it created. */
function addPart(
	parent: THREE.Object3D,
	part: AssemblyPart,
	selected: boolean,
	look: BoardLook,
	folds: readonly THREE.Line3[],
	board: ReturnType<typeof createMaterials>
): THREE.Object3D[] {
	if (part.form === 'footprint') {
		const mesh = footprintMesh(part, selected);
		parent.add(mesh);
		return [mesh];
	}

	if (part.material === 'product' && part.form === 'sheet') {
		const solid = sheetGeometry(part);
		if (!solid) return [];
		const mesh = new THREE.Mesh(
			solid,
			new THREE.MeshStandardMaterial({
				color: part.color ?? PRODUCT,
				roughness: 0.55,
				metalness: 0.05
			})
		);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		parent.add(mesh);
		return [mesh, addEdges(mesh, 0x2d4250, 0.5)];
	}

	const geometry = part.form === 'box' ? boxGeometry(part) : sheetGeometry(part);
	if (!geometry) return [];
	// Moved into the group's frame before its faces are sorted, because that is
	// where its folds are. A box is described by its corner, but built centred.
	if (part.form === 'box') {
		geometry.translate(part.x + part.w / 2, part.y + part.d / 2, part.z + part.h / 2);
	}

	const mesh = new THREE.Mesh(
		splitFaces(geometry, part, look.flutes, folds),
		board(look, part, selected)
	);
	mesh.castShadow = true;
	mesh.receiveShadow = true;
	parent.add(mesh);
	const edges = addEdges(mesh);
	return [mesh, edges];
}

function addGroup(
	root: THREE.Group,
	group: AssemblyGroup,
	look: BoardLook,
	board: ReturnType<typeof createMaterials>,
	fadingObjects: THREE.Object3D[],
	enclosureObjects: THREE.Object3D[]
): THREE.Group {
	const container = new THREE.Group();
	container.position.set(group.origin.x, group.origin.y, group.z ?? 0);
	if (group.draggableId) container.userData.draggableId = group.draggableId;
	const folds = (group.folds ?? []).map(
		([a, b]) => new THREE.Line3(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z))
	);
	for (const part of group.parts) {
		const created = addPart(container, part, group.selected, look, folds, board);
		if (group.enclosure) enclosureObjects.push(...created);
		else if (part.fades) fadingObjects.push(...created);
	}
	root.add(container);
	return container;
}

/**
 * Turns an assembly description into meshes, plus a shadow-catching ground
 * plane so the model reads as sitting on a surface rather than floating.
 */
export function buildScene(assembly: Assembly, textures: BoardTextures): BuiltScene {
	const root = new THREE.Group();
	const board = createMaterials(textures);
	const fadingObjects: THREE.Object3D[] = [];
	const enclosureObjects: THREE.Object3D[] = [];
	const dragTargets: THREE.Object3D[] = [];

	for (const group of assembly.groups) {
		const look = (group.enclosure && assembly.enclosureBoard) || assembly.board;
		const container = addGroup(root, group, look, board, fadingObjects, enclosureObjects);
		if (group.draggableId) dragTargets.push(container);
	}

	const ground = new THREE.Mesh(
		new THREE.PlaneGeometry(
			Math.max(assembly.extent.w * 1.7, MIN_EXTENT),
			Math.max(assembly.extent.d * 1.7, MIN_EXTENT)
		),
		new THREE.ShadowMaterial({ color: 0x3d3a34, opacity: 0.14 })
	);
	const { x, y, z, w, d } = assembly.extent;
	ground.position.set(x + w / 2, y + d / 2, z - 1.5);
	ground.receiveShadow = true;
	root.add(ground);

	return { root, fadingObjects, enclosureObjects, dragTargets };
}

/** Releases every geometry and material under `group` and detaches it. */
export function disposeGroup(group: THREE.Object3D | null): void {
	if (!group) return;
	group.traverse((object) => {
		const mesh = object as Partial<THREE.Mesh>;
		mesh.geometry?.dispose();
		const material = mesh.material;
		if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
		else material?.dispose();
	});
	group.removeFromParent();
}

/**
 * Applies the transparency setting to the enclosing piece only, so the parts
 * inside stay solid. Depth writing is dropped once the piece is noticeably
 * transparent, otherwise it hides what it is meant to reveal.
 */
export function applyFadeOpacity(fadingObjects: readonly THREE.Object3D[], opacity: number): void {
	for (const object of fadingObjects) {
		object.visible = opacity > 0;
		const own = (object as Partial<THREE.Mesh>).material;
		for (const material of Array.isArray(own) ? own : own ? [own] : []) {
			material.transparent = opacity < 1;
			material.opacity = opacity;
			material.depthWrite = opacity > 0.82;
			material.needsUpdate = true;
		}
	}
}

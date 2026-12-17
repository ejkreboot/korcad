<script lang="ts">
	import { onMount } from 'svelte';
	import type * as ThreeModule from 'three';
	import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
	import {
		applyFadeOpacity,
		buildScene,
		createArtTexture,
		createFluteTexture,
		createPaperTexture,
		disposeGroup,
		type BoardTextures,
		type BuiltScene
	} from '$lib/viewer/assembly-scene.js';
	import { artKey, type Art } from '$lib/core/design/art.js';
	import type { Assembly } from '$lib/core/assembly/model.js';
	import type { Point } from '$lib/core/geometry/primitives.js';
	import type { EditorState } from '$lib/editor/state.svelte.js';
	import type { ToolState } from '$lib/editor/tools.svelte.js';
	import Icon from '$lib/components/icons/Icon.svelte';
	import { workspaceUi, type AssemblyDrag } from '$lib/components/workspaces/index.js';

	/**
	 * The 3D assembly preview: renderer lifecycle, camera, orbit, and the drag
	 * gesture. What is drawn comes from the active workspace's `assembly`, and
	 * what a drag means from its assembly controller, so nothing here knows what
	 * the parts are. Mounted only for a workspace with that capability.
	 */
	let { editor, tools }: { editor: EditorState; tools: ToolState } = $props();

	/** How solid the enclosing piece is drawn; below 1 shows what sits inside it. */
	const FADE_OPACITIES = [
		{ value: 1, label: 'Solid' },
		{ value: 0.58, label: 'Translucent' },
		{ value: 0.22, label: 'Ghosted' },
		{ value: 0, label: 'Hidden' }
	] as const;
	const EMPTY: Assembly = {
		groups: [],
		extent: { x: 0, y: 0, z: 0, w: 1, d: 1, h: 1 },
		dragPlaneZ: 0,
		board: { outside: '#ffffff', inside: '#ffffff', edge: '#ffffff', flutes: null }
	};

	const ui = $derived(workspaceUi(editor.workspace.id).assembly);
	const controller = $derived(ui?.controller(editor, tools) ?? null);
	/**
	 * The assembled description of the current design. Everything geometric is
	 * decided in framework-free code; this component only owns the renderer's
	 * lifecycle and the pointer gestures.
	 */
	const assembly = $derived(
		editor.workspace.assembly?.(editor.design, editor.selection, {
			enclosureOpen: tools.enclosureOpen,
			folded: tools.folded
		}) ?? EMPTY
	);
	const enclosed = $derived(assembly.enclosureBoard !== undefined);
	/** What the camera is framed on, beyond the work itself: a change here frames it again. */
	const framing = $derived(
		enclosed ? `${assembly.extent.w} ${assembly.extent.d} ${assembly.extent.h}` : ''
	);

	type Runtime = {
		readonly THREE: typeof ThreeModule;
		readonly renderer: ThreeModule.WebGLRenderer;
		readonly scene: ThreeModule.Scene;
		readonly camera: ThreeModule.PerspectiveCamera;
		readonly controls: OrbitControls;
		readonly textures: BoardTextures;
		/** The light that casts the shadows, kept on whatever is being shown. */
		readonly key: ThreeModule.DirectionalLight;
		readonly raycaster: ThreeModule.Raycaster;
		readonly dragPlane: ThreeModule.Plane;
	};

	let host = $state<HTMLDivElement>();
	let canvas = $state<HTMLCanvasElement>();
	let ready = $state(false);
	let failed = $state('');
	/** Imperative renderer state, deliberately outside the reactive graph. */
	let runtime: Runtime | null = null;
	let built: BuiltScene | null = null;
	let needsFit = true;
	let framed = '';
	let drag = $state<{
		pointerId: number;
		group: ThreeModule.Object3D;
		/** Pointer offset within the group, so it does not jump to the cursor. */
		grab: Point;
		/** Live position of the group's origin, settled by the workspace on drop. */
		global: Point;
		gesture: AssemblyDrag;
	} | null>(null);

	/** Whether the panel of see-through settings is open, and whether any is in use. */
	let fading = $state(false);
	const faded = $derived(tools.fadeOpacity < 1 || (enclosed && tools.enclosureOpacity < 1));

	const readout = $derived(controller?.readout ?? '');

	function render(): void {
		if (!runtime) return;
		runtime.renderer.render(runtime.scene, runtime.camera);
	}

	function resize(): void {
		if (!runtime || !canvas) return;
		// Measured from the canvas itself rather than its wrapper: the wrapper may
		// carry padding, and a drawing buffer sized to the padding box would be
		// stretched across a smaller canvas.
		const width = Math.max(1, canvas.clientWidth);
		const height = Math.max(1, canvas.clientHeight);
		runtime.renderer.setSize(width, height, false);
		runtime.camera.aspect = width / height;
		runtime.camera.updateProjectionMatrix();
		render();
	}

	/**
	 * Frames the whole model from over the lower-left corner, which is the 2D
	 * editor's origin, so the two views agree on which corner is which.
	 *
	 * The distance is solved from the model's bounding sphere against the
	 * narrower of the two fields of view, so the model stays fully framed on a
	 * wide desktop pane and a tall phone alike.
	 */
	function fitCamera(): void {
		if (!runtime) return;
		const { camera, controls } = runtime;
		const { extent } = assembly;
		const width = Math.max(assembly.extent.w, 1);
		const depth = Math.max(assembly.extent.d, 1);
		const height = Math.max(assembly.extent.h, 1);
		const radius = Math.hypot(width, depth, height) / 2;

		// Low work reads best looking slightly down on it; an open lid needs the middle.
		const targetZ = extent.z + extent.h * (enclosed ? 0.5 : 0.28);
		controls.target.set(extent.x + width / 2, extent.y + depth / 2, targetZ);

		const verticalFov = (camera.fov * Math.PI) / 180;
		const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * Math.max(camera.aspect, 0.1));
		// A 6% margin keeps the board off the edge of the pane.
		const distance = (radius / Math.sin(Math.min(verticalFov, horizontalFov) / 2)) * 1.06;

		// A three-quarter view: low and to the near-left, looking back and down.
		const direction = new runtime.THREE.Vector3(-0.92, -1.05, 0.9).normalize();
		camera.position.copy(controls.target).addScaledVector(direction, distance);
		camera.near = Math.max(0.5, distance / 1000);
		camera.far = distance * 8;
		camera.updateProjectionMatrix();
		controls.update();
		needsFit = false;
		render();
	}

	/**
	 * Draws the shadow map round what is shown and no more, so that it is fine
	 * enough not to speckle the faces it falls on, however big the work is.
	 */
	function fitShadow(): void {
		if (!runtime) return;
		const { key } = runtime;
		const { x, y, z, w, d, h } = assembly.extent;
		const radius = Math.max(60, Math.hypot(w, d, h) * 0.62);
		key.target.position.set(x + w / 2, y + d / 2, z + h / 2);
		key.position
			.set(-0.41, -0.48, 0.8)
			.normalize()
			.multiplyScalar(radius * 2.5)
			.add(key.target.position);
		const { camera } = key.shadow;
		camera.left = camera.bottom = -radius;
		camera.right = camera.top = radius;
		camera.near = radius;
		camera.far = radius * 4;
		camera.updateProjectionMatrix();
		// Clear of a texel's width, or a face in grazing light shades itself.
		key.shadow.normalBias = ((radius * 2) / key.shadow.mapSize.width) * 3;
	}

	/** Textures of the art shown, kept from one rebuild to the next and let go with the viewer. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- only a rebuild reads it
	const artTextures = new Map<string, ThreeModule.Texture>();
	/** The art asked for by the rebuild under way. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- as above
	const artShown = new Set<string>();

	function artTexture(art: Art, repeat: boolean): ThreeModule.Texture | null {
		const key = `${repeat}:${artKey(art)}`;
		artShown.add(key);
		const existing = artTextures.get(key);
		if (existing) return existing;
		const drawn = editor.artwork.of(art);
		if (!drawn || !runtime) return null;
		const texture = createArtTexture(drawn.canvas, repeat);
		texture.anisotropy = runtime.renderer.capabilities.getMaxAnisotropy();
		artTextures.set(key, texture);
		return texture;
	}

	/** Replaces the whole scene group. Cheap enough that edits need no diffing. */
	function rebuild(): void {
		if (!runtime) return;
		disposeGroup(built?.root ?? null);
		artShown.clear();
		built = buildScene(assembly, runtime.textures, artTexture);
		for (const [key, texture] of artTextures) {
			if (artShown.has(key)) continue;
			texture.dispose();
			artTextures.delete(key);
		}
		runtime.scene.add(built.root);
		fitShadow();
		applyFadeOpacity(built.fadingObjects, tools.fadeOpacity);
		applyFadeOpacity(built.enclosureObjects, tools.enclosureOpacity);
		resize();
		if (needsFit) fitCamera();
		render();
	}

	/** Pointer position on the horizontal plane just above the drag plane. */
	function planePoint(event: PointerEvent): Point | null {
		if (!runtime || !canvas) return null;
		const rect = canvas.getBoundingClientRect();
		const ndc = new runtime.THREE.Vector2(
			((event.clientX - rect.left) / rect.width) * 2 - 1,
			-((event.clientY - rect.top) / rect.height) * 2 + 1
		);
		runtime.raycaster.setFromCamera(ndc, runtime.camera);
		const hit = new runtime.THREE.Vector3();
		if (!runtime.raycaster.ray.intersectPlane(runtime.dragPlane, hit)) return null;
		return { x: hit.x, y: hit.y };
	}

	function draggableAt(event: PointerEvent): { id: string; group: ThreeModule.Object3D } | null {
		if (!runtime || !built || !canvas) return null;
		const rect = canvas.getBoundingClientRect();
		runtime.raycaster.setFromCamera(
			new runtime.THREE.Vector2(
				((event.clientX - rect.left) / rect.width) * 2 - 1,
				-((event.clientY - rect.top) / rect.height) * 2 + 1
			),
			runtime.camera
		);
		const hit = runtime.raycaster.intersectObjects([...built.dragTargets], true)[0];
		if (!hit) return null;
		// The id lives on the group, so walk up from the mesh that was hit.
		let current: ThreeModule.Object3D | null = hit.object;
		while (current && !current.userData.draggableId) current = current.parent;
		const id = current?.userData.draggableId;
		return typeof id === 'string' && current ? { id, group: current } : null;
	}

	function beginDrag(event: PointerEvent): void {
		if (!runtime || !canvas || !controller || event.button !== 0) return;
		const target = draggableAt(event);
		if (!target) return;
		event.preventDefault();
		// Orbiting and dragging share the left button, so the grab must win.
		event.stopImmediatePropagation();
		runtime.dragPlane.constant = -(assembly.dragPlaneZ + 1);
		const start = planePoint(event);
		if (!start) return;
		const grabbed = controller.grab(target.id);
		if (!grabbed) return;
		drag = {
			pointerId: event.pointerId,
			group: target.group,
			grab: { x: start.x - grabbed.origin.x, y: start.y - grabbed.origin.y },
			global: grabbed.origin,
			gesture: grabbed.drag
		};
		runtime.controls.enabled = false;
		canvas.setPointerCapture(event.pointerId);
	}

	function moveDrag(event: PointerEvent): void {
		if (!drag || event.pointerId !== drag.pointerId) return;
		const current = planePoint(event);
		if (!current) return;
		const global = { x: current.x - drag.grab.x, y: current.y - drag.grab.y };
		drag.global = global;
		// The scene is not rebuilt mid-gesture; the group is moved instead, which
		// keeps a drag at one translation per frame rather than a full rebuild.
		const origin = drag.gesture.move(global);
		if (origin) {
			drag.group.position.x = origin.x;
			drag.group.position.y = origin.y;
		}
		render();
	}

	function endDrag(event: PointerEvent): void {
		if (!drag || event.pointerId !== drag.pointerId) return;
		drag.gesture.drop(drag.global);
		drag = null;
		if (runtime) runtime.controls.enabled = true;
		// One gesture becomes one undo step, then the scene catches up.
		editor.commit();
		rebuild();
	}

	onMount(() => {
		let disposed = false;
		let observer: ResizeObserver | null = null;

		// Three.js is loaded on demand and only in the browser: it must never run
		// during server-side rendering, and the 2D editor should not pay for it.
		(async () => {
			try {
				const [THREE, controlsModule] = await Promise.all([
					import('three'),
					import('three/addons/controls/OrbitControls.js')
				]);
				if (disposed || !canvas || !host) return;

				const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
				renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
				renderer.outputColorSpace = THREE.SRGBColorSpace;
				// Keeps a board the colour it was given, where a filmic curve would shift it.
				renderer.toneMapping = THREE.NeutralToneMapping;
				renderer.toneMappingExposure = 1.08;
				renderer.shadowMap.enabled = true;
				// PCF does Vogel-disk soft sampling as of three 0.186, which
				// replaced the removed PCFSoftShadowMap; softness is set per light
				// through `shadow.radius` below.
				renderer.shadowMap.type = THREE.PCFShadowMap;
				renderer.setClearColor(0xeff1f4, 1);

				const scene = new THREE.Scene();
				// Z is up, to match the machine and the 2D editor.
				const camera = new THREE.PerspectiveCamera(31, 1, 0.5, 5000);
				camera.up.set(0, 0, 1);

				const controls = new controlsModule.OrbitControls(camera, canvas);
				controls.enableDamping = false;
				controls.screenSpacePanning = true;
				// Orbit over the top and on underneath to see the underside, stopping
				// short of the poles where the Z-up camera would flip about its axis.
				controls.minPolarAngle = 0.18;
				controls.maxPolarAngle = Math.PI - 0.18;
				controls.addEventListener('change', () => renderer.render(scene, camera));

				scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa5ad, 2.15));
				const key = new THREE.DirectionalLight(0xffffff, 4.2);
				key.castShadow = true;
				key.shadow.mapSize.set(2048, 2048);
				key.shadow.bias = -0.00025;
				// Board casts a soft contact shadow rather than a hard CAD edge.
				key.shadow.radius = 3;
				scene.add(key, key.target);
				const fill = new THREE.DirectionalLight(0xdde5ea, 1.35);
				fill.position.set(500, 280, 340);
				scene.add(fill);

				const flutes = createFluteTexture();
				// Edges are mostly seen at a slant, where plain filtering smears the flutes away.
				flutes.anisotropy = renderer.capabilities.getMaxAnisotropy();

				runtime = {
					THREE,
					renderer,
					scene,
					camera,
					controls,
					textures: { paper: createPaperTexture(), flutes },
					key,
					raycaster: new THREE.Raycaster(),
					dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)
				};

				canvas.addEventListener('pointerdown', beginDrag, true);
				canvas.addEventListener('pointermove', moveDrag);
				canvas.addEventListener('pointerup', endDrag);
				canvas.addEventListener('pointercancel', endDrag);

				observer = new ResizeObserver(() => resize());
				observer.observe(host);

				ready = true;
				rebuild();
			} catch (reason) {
				failed = 'The 3D viewer could not load.';
				console.error(reason);
			}
		})();

		return () => {
			disposed = true;
			observer?.disconnect();
			canvas?.removeEventListener('pointerdown', beginDrag, true);
			canvas?.removeEventListener('pointermove', moveDrag);
			canvas?.removeEventListener('pointerup', endDrag);
			canvas?.removeEventListener('pointercancel', endDrag);
			disposeGroup(built?.root ?? null);
			built = null;
			if (runtime) {
				runtime.controls.dispose();
				runtime.textures.paper.dispose();
				runtime.textures.flutes.dispose();
				artTextures.forEach((texture) => texture.dispose());
				artTextures.clear();
				runtime.renderer.dispose();
				runtime = null;
			}
			ready = false;
		};
	});

	// Rebuild whenever the design changes, except mid-drag: `endDrag` rebuilds
	// once the gesture is finished, so a drag does not rebuild per pointer move.
	$effect(() => {
		const next = assembly;
		if (!ready || drag) return;
		void next;
		if (framing !== framed) needsFit = true;
		framed = framing;
		rebuild();
	});

	$effect(() => {
		const { fadeOpacity, enclosureOpacity } = tools;
		if (!ready || !built) return;
		applyFadeOpacity(built.fadingObjects, fadeOpacity);
		applyFadeOpacity(built.enclosureObjects, enclosureOpacity);
		render();
	});
</script>

<svelte:window
	onpointerdown={(event) => {
		if (!(event.target as HTMLElement)?.closest('.viewer-controls .menu-host')) fading = false;
	}}
	onkeydown={(event) => event.key === 'Escape' && (fading = false)}
/>

<!-- `canvas-wrap` is the shared editor canvas slot, so the 3D viewer occupies
     exactly the same space as the 2D canvas it replaces. -->
<div class="canvas-wrap assembly-viewer" bind:this={host}>
	<canvas bind:this={canvas} aria-label={ui?.canvasLabel ?? '3D assembly'}></canvas>

	<div class="viewer-controls" role="toolbar" aria-label="3D view">
		{#if editor.workspace.capabilities.folding}
			<label class="fold-control" title="Fold the work up, or lay it flat">
				<span>Folded</span>
				<input
					type="range"
					min="0"
					max="1"
					step="0.01"
					value={tools.folded}
					aria-valuetext="{Math.round(tools.folded * 100)}%"
					oninput={(event) => tools.setFolded(Number(event.currentTarget.value))}
				/>
			</label>
			<span class="rule" aria-hidden="true"></span>
		{/if}
		{#if enclosed}
			<button
				class="button ghost"
				class:active={tools.enclosureOpen}
				aria-pressed={tools.enclosureOpen}
				onclick={() => tools.setEnclosureOpen(!tools.enclosureOpen)}
			>
				{ui?.lidLabel ?? 'Open'}
			</button>
		{/if}
		<div class="menu-host">
			<button
				class="button ghost"
				class:active={faded}
				aria-haspopup="dialog"
				aria-expanded={fading}
				title="See through what is in the way"
				onclick={() => (fading = !fading)}>See through</button
			>
			{#if fading}
				<div class="menu see-through" role="dialog" aria-label="See through">
					<label>
						{ui?.fadeLabel ?? 'Shell'}
						<select
							value={tools.fadeOpacity}
							onchange={(event) => tools.setFadeOpacity(Number(event.currentTarget.value))}
						>
							{#each FADE_OPACITIES as option (option.value)}
								<option value={option.value}>{option.label}</option>
							{/each}
						</select>
					</label>
					{#if enclosed}
						<label>
							{ui?.enclosureLabel ?? 'Enclosure'}
							<select
								value={tools.enclosureOpacity}
								onchange={(event) => tools.setEnclosureOpacity(Number(event.currentTarget.value))}
							>
								{#each FADE_OPACITIES as option (option.value)}
									<option value={option.value}>{option.label}</option>
								{/each}
							</select>
						</label>
					{/if}
				</div>
			{/if}
		</div>
		<button
			class="button icon"
			aria-label="Fit view"
			title="Fit view"
			onclick={fitCamera}
			disabled={!ready}
		>
			<Icon name="fit_screen" size={18} />
		</button>
	</div>

	<p class="viewer-readout" aria-live="polite">{failed || readout}</p>

	{#if !ready && !failed}
		<p class="viewer-loading">Loading 3D viewer…</p>
	{/if}
</div>

<style>
	/* Sizing and clipping come from the shared `canvas-wrap` class. The 2D sheet
	   uses that class's padding as a framing gutter; the 3D view is full-bleed,
	   so the canvas and the overlays below share one box. */
	.assembly-viewer {
		container-type: inline-size;
		padding: 0;
		background: var(--canvas);
	}

	/* Taken out of flow deliberately. A canvas has an intrinsic size from its
	   drawing buffer, so an in-flow one would feed its own height back into the
	   grid row that `resize()` measures — a loop that shrinks the viewer. Out of
	   flow, the row sizes the canvas and never the other way round. */
	canvas {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		touch-action: none;
	}

	/* One short bar under the model, clear of its readout however narrow the pane gets. */
	.viewer-controls {
		position: absolute;
		bottom: 14px;
		left: 50%;
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 4px;
		border-radius: 10px;
		background: var(--surface);
		box-shadow: var(--shadow);
		transform: translateX(-50%);
	}

	.viewer-controls > .rule {
		margin: 0 4px;
	}

	.viewer-controls .button {
		min-height: 28px;
		padding-inline: 10px;
	}

	.viewer-controls .button.icon {
		min-width: 30px;
		padding: 4px;
	}

	.fold-control {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 8px 0 10px;
		color: var(--ink-soft);
		font-weight: 500;
	}

	.fold-control input {
		width: 92px;
	}

	/* Beside the plan on a small screen, or on a phone, the slider speaks for itself. */
	@container (max-width: 430px) {
		.fold-control span {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}

		.fold-control input {
			width: 72px;
		}
	}

	.see-through {
		top: auto;
		bottom: calc(100% + 10px);
		left: 50%;
		display: grid;
		gap: 8px;
		min-width: 216px;
		padding: 12px;
		overflow: visible;
		transform: translateX(-50%);
	}

	.see-through label {
		display: grid;
		grid-template-columns: 1fr 124px;
		align-items: center;
		color: var(--ink-soft);
	}

	.viewer-readout,
	.viewer-loading {
		position: absolute;
		top: 10px;
		left: 16px;
		max-width: calc(100% - 32px);
		margin: 0;
		color: var(--ink-faint);
		font-size: 12px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		pointer-events: none;
	}

	.viewer-loading {
		left: 50%;
		top: 50%;
		bottom: auto;
		transform: translate(-50%, -50%);
	}

	/* The shell stacks and scrolls at this width, so the row no longer has a
	   height to give. Matches the floor the 2D sheet sets for itself. */
	@media (max-width: 860px) {
		.assembly-viewer {
			min-height: 380px;
		}
	}
</style>

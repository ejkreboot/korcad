# KorCad Agent Guide

## Product

KorCad is a local-first, browser-based 2D CAD/CAM app for small CNC jobs, and it is FOSS.

**Version 1.0 is the baseline.** What is described here is the shipped behaviour to build on;
there is no earlier implementation to match.

Each sheet is drawn in a **workspace** and cut with a named **tool** (drag knife or router;
`MachineProfile` in code). Those two ideas are independent.

- **Flat Parts**: flat parts with holes and slots cut from sheet stock, usually on a router.
- **Packaging**: KorCad's origin. Inserts from cardstock and cardboard: folded pockets, perimeter
  walls, joists, trays and risers, fold allowance, and a 3D assembly preview. It stays a
  first-class workspace.

Both workspaces share compensation, holding tabs, SVG and design-file export, G-code export,
toolpath simulation, and running a sheet's programs on a GRBL machine over USB, with a stop for
each tool change. Stock is a fixed 24 in square sheet with its origin at the lower left.

## Preferences

- **Local-first.** No backend, accounts, telemetry, or cloud storage unless a feature truly needs
  one. Drafts go in `localStorage`; durable sharing is an explicit file export. Prefer portable
  standards and transparent file formats.
- **Stack.** SvelteKit 2 with Svelte 5 runes, Vite, Vitest, Playwright, strict TypeScript
  (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`). Deploys to Vercel. No Astro.
- **Styling.** One sane, app-wide `src/app.css`, with shared styles wherever possible. No
  Tailwind, because it is too verbose. A workspace's own styles are scoped to its components.
- **The shell names no workspace.** Outside `features/<workspace>` and
  `components/workspaces/<workspace>`, code and UI text stay generic: no packaging vocabulary
  (deck, pocket, flute, board, insert) and no knife-only framing. A drag knife is one machine mode
  among others.
- **Words in the UI.** A `MachineProfile` is a **tool** to the operator (Tool panel, "Cut with",
  "New tool", "Tool name"): the cutter and how it is driven. "Machine" means the whole CNC,
  gantry and spindle included, so the UI does not use it for a profile. The code keeps
  `MachineProfile` and `machine` for now.
- **No legacy designs.** No saved files have shipped. When the document shape changes, update the
  types and regenerate the fixture. Do not add migrations or compatibility readers. A file whose
  `format` is not `korcad-design`, or whose version is not `DESIGN_VERSION`, is rejected.
- **Golden fixtures are the regression contract.** `tests/fixtures/designs/*` and
  `tests/fixtures/expected-gcode/*.nc` change only on purpose, and the reason is recorded in the
  commit. Never regenerate them just to make a test pass.
- **Behaviour first.** Keep numeric values and toolpaths unchanged unless a change is
  intentional and tested. Avoid rounding or unit-conversion cleanups that shift output. Work in
  small, testable slices.
- No `any`, and no unsafe assertions. Use `unknown` at boundaries, then validate and narrow.
  Prefer tagged unions to bags of optional fields. Store millimetres internally and convert
  only for display.
- Do not add a dependency for something a small, tested local module can do. Do not extract
  abstractions just because a file is large, and do not publish the core as a package yet.
- Comments cover manufacturing constraints, coordinate conventions, and geometric reasoning,
  not narration.

## Architecture

```text
src/lib/
  core/          framework-, DOM-, and Three-free; plain data in, plain data out
    constants.ts, units.ts
    geometry/    primitives, outline (shapes, holding-tab splitting), contour (distance, containment)
    design/      types, workspace (WorkspaceDataMap), machine (SheetView), profiles, defaults,
                 normalize, validation (tool settings), diagnostics (message and target),
                 dimensions (plan measurements and reference outlines),
                 material (preset files)
    cam/         stages, compensation, routing, tabs (router bridges), gcode, simulation,
                 surface (the table's surface map)
    export/      svg, design-file (envelope)
    import/      svg (a DOM-free SVG reader: outlines in mm, Y up), outlines (specks,
                 duplicates, winding, nesting depth)
    assembly/    model.ts: generic plates, walls, and draggable groups
    grbl/        protocol (GRBL 1.1 lines in and out, streamable programs), probing (settings,
                 order, readings), controller (the command queue, guards, moves, probes,
                 streaming, and stop), job (a sheet's programs, when Z0 is set again)
  features/
    workspaces.ts  registry, plus reconcileDocument and validateDocument
    document.ts    createDefaultDesign, normalizeState, parseDesign
    packaging/     types, view, actions, geometry/perimeter/supports, folds, levels, mounting,
                   anchoring, placement, paths (CAM intent), assembly, validation, gcode,
                 enclosure (fit, plan dimensions, sizing the deck), box-catalog (Uline's
                 sizes), enclosure-assembly (the insert in its box),
                   import (SVG outlines to deck openings)
    flat-parts/    types, view, actions, geometry, validation, manipulation, presets,
                   import (SVG outlines to parts and holes by nesting depth)
  editor/        state.svelte.ts (sole owner of the document), tools, outline-draft, history,
                 viewport, persistence, text-files (open and save linked files),
                 serial (the Web Serial link), machine-link.svelte.ts (the controller and job for
                 the UI), programs (a sheet's programs, shared by export and Run), shortcuts
  viewer/        assembly-scene.ts: the only module that imports Three.js
  components/
    editor/      the shell: Canvas, Inspector, Toolbar, SheetTabs, WorkspaceSwitcher,
                 AssemblyViewer, SimulationDialog, CollapsiblePanel, MachinePanel,
                 SurfaceMapPanel, RunPanel, FileLink, ProblemList
    workspaces/  index.ts (UI registry), packaging/, flat-parts/: inspectors, canvas layers, controllers
    icons/       vendored Material Symbols path data, Icon.svelte, and MaskIcon.svelte
routes/+page.svelte  the editor page
tests/unit/{core,features,packaging,flat-parts,editor}   tests/fixtures/   e2e/
```

Tests enforce these boundaries:

- `core` never imports `features`, `editor`, `viewer`, `components`, Svelte, the DOM, or Three.js.
  Only `core/cam` has a guard test (`cam-boundary.spec.ts`), so check imports by hand elsewhere.
- The shell (`editor/`, `components/editor/`, `routes/`) reaches a workspace only through
  `features/workspaces.ts` and `components/workspaces/index.ts` (`workspace-boundary.spec.ts`).
  The one exception is a type-only import of `IconName` from the icons in `features`.
- Workspace ids are camelCase, because they key the saved document (`packaging`, `flatParts`);
  their folders are kebab-case (`features/flat-parts`).
- A new workspace augments `WorkspaceDataMap`, registers a `Workspace` in
  `features/workspaces.ts`, and registers a `WorkspaceUi` in `components/workspaces/index.ts`.

### Document

```ts
type DesignState = {
	name: string; // the project's, empty until named; files are named after it
	stock: StockSettings; // units, material, finish, grain, minimum web, tab width/count/height
	toolpathOrder: ToolpathOrder;
	machineProfiles: MachineProfile[];
	sheets: Sheet[]; // { id, name, workspace, machineProfileId }
	activeSheetId: string;
	workspaces: WorkspaceData; // { packaging?: PackagingData, flatParts?: FlatPartsData }
};
```

- Generic concerns sit at the top level. A workspace's data sits under `workspaces[id]`, and
  each workspace reads its own section. `normalizeState` and `parseDesign` live in
  `features/document.ts`.
- **Machine settings belong to profiles, and each sheet picks a profile.** Anything that reads a
  machine setting takes a `SheetView` (`sheetView(design, sheetId)`), not a `DesignState`.
  Programs are emitted one sheet at a time. Every cut goes through, so no profile stores a cut
  depth: `SheetView.cutDepth` is the material's thickness plus the profile's `cutPast` (into
  the mat or spoilboard), and a change of material keeps cuts through. `overcut` is unrelated:
  how far a closed cut runs on past its start (Closing overcut in the UI).
- **Packaging data covers the whole document.** The deck sheet is `deckSheetId` (never assume
  it is `'deck'`). Read it through `packagingView` or `packagingSheetView`, and write it with
  `withPackaging`. Every packaging sheet must use the same fabrication mode.
- **Flat Parts data belongs to one sheet**, at `workspaces.flatParts.sheets[sheetId].entities`: parts
  (`profile`, cut outside) and holes (`hole`, cut inside). A `path` entity stores its `outline` as
  fractions of its box, so moving and resizing work as for any shape. A path comes from an import
  or from the Freeform outline preset (`createEntityFromOutline`, wound counter-clockwise). `holesInside` finds a
  part's holes by containment; dragging a part and `scaleEntity` (uniform, about the part's
  lower-left corner) carry them.
- **Workspace imports.** A `Workspace` lists `imports`, each naming the drawing tool whose menu
  offers it (`toolId`); the page hands the file text to `read`, which returns the new document,
  a selection, and a notice. `core/import/outlines.ts` does the shared work (read, drop specks
  and duplicates, wind counter-clockwise, measure nesting depth); each workspace decides what a
  depth means. Flat Parts: even is a part, odd a hole, because a closed through-cut frees
  whatever it encloses; a part nested in a hole is rejected by validation, since holes are cut
  before parts are released. Packaging: depth 0 becomes an imported `profile` pocket on the
  deck sheet, and anything deeper is skipped.
- **Imported groups.** An import yielding 2+ parts (Flat Parts) or 2+ openings (packaging) makes
  an `EntityGroup` (`core/design/types.ts`): `FlatPartsSheet.groups` with `FlatPartsEntity.groupId`,
  `PackagingData.pocketGroups` with `Pocket.groupId`. Groups are atomic: membership is fixed at
  import (updates cannot change `groupId`), there is no ungroup, and bounds are always derived
  from members (`groupBox`, `pocketGroupBox`), never stored. Selection kinds `group` and
  `pocket-group`; a press on any member starts a group gesture. Group moves and scales go
  through `groupChanges` / `pocketGroupChanges`, computed from the members at the press, and a
  corner drag becomes one factor through `proportionalResize` (`core/geometry/outline.ts`).
  `rotateGroup` / `rotatePocketGroup` turn about the group box's centre and bake the turn into
  each member (`rotatePoints`, then `boxedOutline`); no angle is stored. Outlines become `path` /
  `profile`, except that a carried circle only moves, and a box-drawn hole (rectangle, rounded,
  ellipse, slot) keeps its shape on quarter turns. `rotateEntity` / `rotatePocket` do the same for
  one outline (`path` / `profile` only; box-drawn shapes keep their parameters), a part
  carrying its holes. The shell reaches them through `Workspace.canRotate` / `rotateSelection`: the
  toolbar's rotate buttons turn the selection 15° a press and are disabled when it cannot turn.
  There is deliberately no typed angle, since a baked-in turn has no original to be relative to.
  Normalization drops memberless groups and dangling `groupId`s.
- Selection is one generic `{ kind, id }` slot in `editor/state.svelte.ts`, and snap lives in
  `tools.svelte.ts`. Neither is saved. Drafts are full design files.
- The table's surface map (`SurfaceMap`, `core/cam/surface.ts`) belongs to the CNC, not the
  design. The editor holds it beside the selection, outside the document and undo, and the
  page saves it under its own key (`SURFACE_MAP_KEY`), so a shared design never carries one
  table's shape to another.
- **Linked files.** The Material and Table surface panels save to and open files of their own
  (`FileLink.svelte`, `editor/text-files.ts`: the File System Access pickers where present, so
  Save writes in place, else a file input and a download). A material preset
  (`core/design/material.ts`, `korcad-material` v1) holds `MaterialSettings` (stock less units
  and `tabCount`) plus a section per workspace that has a `Workspace.material` hook (packaging:
  fold allowance); `materialPreset`, `readMaterialFile`, `applyMaterialPreset` are in
  `features/document.ts`. A surface file (`korcad-table-surface` v1) holds the `SurfaceGrid`,
  never `enabled`, and opening one keeps the operator's choice. The editor keeps each link
  (`LinkedFile`: name, handle, what was saved) outside the document and undo, and is unsaved
  when the current values differ from it; the page stores links under `MATERIAL_FILE_KEY` and
  `SURFACE_FILE_KEY`, without the handle.
- **Enclosing box.** `PackagingData.enclosure` is the bought box the insert goes in, or `null`,
  measured by its inside and saved with its dimensions even when it came from the catalog. It is
  never cut. Fit is judged against the bounds of the folded insert (`assemblyBounds` over
  `buildAssembly`), so anything the 3D model shows counts. An insert bigger than the box is a
  diagnostic; one short of its clearance is only said in the panel. The box is a selection kind
  (`enclosure`), which is how its diagnostic opens its panel. `BOX_CATALOG` holds rows as the
  supplier's page writes them, with the date read; change them only against that page, and never
  fill in what it does not say. An `AssemblyGroup` marked `enclosure` fades by its own control.
- **Plan annotations.** `Workspace.annotations` returns `Dimension`s and reference `Guide`s, which
  the canvas draws and `designSvg` puts in a group of their own. They are not geometry, so no
  program contains them.
- A support's height is relational: it names an anchor (`box-floor`, `deck-top`,
  `deck-underside`, or `support-top`) plus an offset, and its height is `fixed` or `span`.
  `resolveSupportHeights` runs in packaging's `reconcile` on every mutation and on import. A drop
  gesture picks a relationship through `anchoring.ts`, never a raw Z. A new riser spans to the
  deck underside, and validation rejects a fixed support taller than the space under the deck,
  allowing 0.5 mm of assembly slop.

### Editor state

A `ToolPreset` is dragged as a box unless its `gesture` is `outline`: then the canvas clicks
out vertices (`editor/outline-draft.ts`, held in `tools.outline`, cleared whenever the tool
changes) and hands the closed outline to `CanvasController.finishOutline`. Nothing closes an
outline automatically; a click within `CLOSE_RADIUS_PX` of the first vertex closes it, and
Delete or Backspace takes back the last vertex.

Every change goes through `editor.update` (one undo step) or `editor.preview` (mid-gesture), and
then `editor.commit()`. That is where each workspace's `reconcile` runs. Workspace verbs are pure
functions in `features/<workspace>/actions.ts`, so they can be tested without Svelte. A drag
calls `preview` on each move and `commit` once, in both the 2D canvas and the 3D viewer.
Undo and redo do nothing between the two, because the gesture is not yet a step.

Keyboard undo and redo (`editor/shortcuts.ts`) are handled by the page, so they work in both
views. A text field keeps the browser's own undo, and while an outline is being drawn undo takes
back its last vertex. `saveDraft` reports whether the draft was kept; when it was not, the footer
says so until it is, and leaving the page asks first.

## CAM And Machine Output

This output is safety-critical. Choose conservative behaviour over clever behaviour.

Pipeline: nominal geometry, then manufacturing geometry (fold allowance, compensation, tabs),
then planned toolpaths (stages, ordering, start points, travel), then the G-code postprocessor.
Never mutate inputs along the way.

- **Paths state their own intent.** Each `DesignPath` carries `cam` (stage and side) and
  `owner`. Core CAM never branches on `role`, `foldKey`, or `foldLabel`; those are only for
  display and comments. Packaging builders pick intent helpers from `features/packaging/paths.ts`,
  and any new role must be added to the vocabulary in `cam-intent.spec.ts`.
- **Scoring and fold direction are process concepts, so they live in core.** Up-folds are
  creased from the back in their own program. Deciding _which_ lines fold, and the bend
  deduction, stays in packaging.
- **Stage order:** score, interior, part-release, frame, sheet-release. Interior cuts always
  come before release cuts.
- **Route order.** `plannedToolpaths` (`core/cam/routing.ts`) builds route units (a chain, or a
  path with its legal directions or closed-contour start points) and hands them to
  `sequenceStops` (`core/cam/sequencing.ts`), which never moves a unit out of its stage. The search
  is 2-opt and Or-opt over nearest-neighbour lists, with don't-look bits, then 100 seeded
  double-bridge kicks (iterated local search), then an exact dynamic-programming choice of start
  points. It is deterministic: no `Math.random`, and ties break by index. It is searched from
  both the design order and the greedy order, and the design order is kept unless a route beats
  it on both motion time and travel. On small jobs it matches brute force (`sequencing.spec.ts`).
- **Stages and chains are route constraints, so state no more than the process needs.** A chain
  is routed as one unit, and a stage is cut whole before the next. Splitting one outline across
  two stages made the tool go round a folded deck twice; a fold chain spanning opposite deck
  edges made it cross the deck between them. One outline is one stage, and folds on different
  edges chain per edge. No workspace uses `frame` any more.
- **Holding tabs.** On a knife a tab is a gap, and the release cut splits into open runs. On a
  router the contour stays closed and carries `holdingTabs`. `bridgeTabbedContour`
  (`core/cam/tabs.ts`) raises the bit over each tab, for `tabWidth + bitWidth`, to
  `Z = -(material - tabHeight)`. Tabs stay on by default. Any routed part without tabs is
  named in the program header.
- **Router passes.** A router cuts each path in the fewest equal passes no deeper than the
  profile's `passDepth` (`passDepths` in `core/cam/gcode.ts`). A closed contour plunges to its
  next pass where it started; an open path retracts and returns first. A pass above a tab's top
  runs straight over it. A creasing wheel and every score cut in one pass.
- **Knife passes and swivel.** A knife cuts in `knifePasses` equal passes (`knifePassDepths`),
  a count rather than a depth so that existing knife profiles keep cutting in one. Before each
  plunge whose start heading differs from the heading the blade was left on, `knifeMoves`
  lowers it to `swivelDepth` with the tip on the start point and swings the axis about it
  (`swingPoints`, shared with corner swings), then plunges. The blade is assumed to keep its
  heading while lifted; the first cut of a program has none, so it turns a full circle.
  Validation refuses a swivel as deep as one pass, and a swivel depth of zero on a blade with
  an offset, which would plunge at an unknown heading and have nowhere to lift to.
- **Knife lifts.** `compensatedToolpath` (`knifeToolpath` from outside) marks the corner swings
  made lifted to `swivelDepth`: the blade may turn at most `liftAngle` at depth within
  `liftWindow` of cut, `liftRadius × liftAngle` but never under two blade offsets, so a
  sharper corner, a turn too close behind another, or a curve tighter than the window allows
  is turned lifted, and a lifted turn resets the count. Validation caps `liftAngle` at 90°, so
  every acute corner is lifted. XY is unchanged, so routing never sees
  lifts; `generateGcode` recomputes them from the routed path and checks they line up with its
  points. Emitted as `; lift` and `; end of lift`, never shallower than the pass. The approach lands the tip, not the axis,
  on the start, so emitted travel differs from the plan by up to two blade offsets per path.
- **Export requires validation.** Validation returns `Diagnostic`s
  (`core/design/diagnostics.ts`): a message, and a target saying where it is put right, either a
  sheet with the parts at fault (the one to select first) or a settings panel. Nothing is
  silently clamped or dropped. The footer lists them all, and the canvas marks each part through
  `Workspace.selectionBounds`. The simulator uses the same gate. `validateDocument` checks every
  profile a sheet uses (`core/design/validation.ts`) before asking each workspace, so machine
  settings are never left to a workspace to check.
- **Programs** use mm, G90, and G17, with the safe-Z moves stated in the header. The spindle
  starts only for router cutting, and the header says `SPINDLE MUST REMAIN OFF` otherwise.
  Each program ends with M5, a return to X0 Y0, safe Z, and M2. A workspace adds header lines
  through `gcodeOptions().headerNotes`. A sheet exports a crease program and a cut program only
  when something on it is creased from the back (`programOperations`); otherwise it exports
  one cut program.
- **Surface map.** When it is on, `applySurfaceMap` bends the finished program to follow the
  table, as the last step before export and simulation; off, it returns the program unchanged,
  so goldens never see it. Every Z at or below zero is raised by the table's height there
  relative to X0 Y0 (bilinear over an operator-entered grid standing `inset` in from the sheet's
  edges, ½ in by default so the far corners stay off the limit switches; beyond the grid,
  X0 Y0 included, the nearest edge's height holds), and cuts are
  split into moves of at most `SURFACE_STEP`. Safe Z and travel are untouched. It relies on the
  generator moving in XY or Z, never both, and never rapiding in the work, and throws on
  anything else. The editor's diagnostics add `surfaceMapErrors`: a spread over
  `MAX_SURFACE_SPREAD`, likelier a typo than a table, or a table reaching any tool's safe Z.
- **Machine link.** The Machine panel drives a GRBL 1.1 controller over Web Serial
  (Chromium only) to jog it, measure the table, and run jobs (below). Outside a job,
  `createGrblController` sends one line at a time and waits for its `ok`, polls status with `?`, and works out the work position as MPos less the last WCO.
  Before any move, reading, or zero it waits for every line to be answered and a fresh report
  that is not mid-jog (`current`), so it never acts on a position from before the last nudge.
  Nothing goes to a grid point until the operator confirms the origin, and a reset or an alarm
  that may lose the position clears that. A typed Go to (`goTo`) needs no confirmed origin,
  since it is how the tool is brought near one. A move rises to travel height before crossing,
  never down to it, at the operator's pick of `JOG_SPEEDS` (GRBL caps it at `$110`–`$112`); Z
  always jogs at `JOG_FEED_Z`, and no more than `MAX_Z_JOG` at a time. A probe seeks the plate fast (`PROBE_SEEK_FEED`), backs off
  `PROBE_BACKOFF` (waiting out the jog, since GRBL refuses G-code mid-jog), and touches again
  slowly (`PROBE_TOUCH_FEED`); the slow touch is the reading, and touches more than
  `PROBE_AGREEMENT` apart are refused after rising. Both passes go no lower than
  `PROBE_MARGIN` under the plate's top, so a lost clip ends in GRBL's alarm 5 rather than deep
  in the table. The link keeps the points a `probeEach` run did not read (`unread`), across a
  disconnect, and the panel offers to finish them while `pointsToResume` finds the grid
  unchanged. Stop cancels a jog, holds, and
  resets once at rest; Home and Unlock reset first, because answers cannot be paired with
  lines after an alarm. The always-visible Stop button lives in the page shell, so no panel
  folds it away. Real-time bytes such as jog cancel (0x85) are written one byte per
  character; UTF-8 would split them.
- **Running jobs.** The Run panel streams the active sheet's programs to GRBL: `sheetPrograms`
  (`editor/programs.ts`), the text G-code export writes, surface map applied, captured when the
  job is prepared. Each program stops first for setup: the operator loads the tool it names
  (`programTool`) and sets Z0 on the work by touching off or with the plate (`probeZero`,
  which searches no more than `PROBE_Z_SEARCH` below the tool, since a new tool's length is
  unknown). Z0 is required before the first program and whenever the tool changes
  (`needsZero`); otherwise, or if the operator says it holds, the program may start. With the
  map on, Z0 set anywhere is worked out from it (`workTopAt`), so it stays the work's top at
  X0 Y0. `streamLines` drops comments, refuses lines GRBL could not take, and requires the
  closing M2, which GRBL answers only once motion ends. `run` counts characters, keeping the
  lines sent and unanswered within `RX_BUFFER_SIZE`. A refused line holds and resets the
  machine, since GRBL would carry on without it; that, an alarm, Stop, or a lost link fails
  the job, and a failed job is started over, never resumed partway. Pause is a feed hold, so
  the spindle keeps turning; feed and spindle overrides are GRBL's real-time bytes. Starting
  a spindle program asks first, a screen wake lock is held while a program streams, and
  leaving the page mid-program asks first. Before a machine is connected, the panel shows the
  sheet's programs and every control, switched off, so the flow can be reviewed.
- **The simulator parses the emitted program**, not the planned paths. The move type comes from
  the `; N: cut` and `; N: score [up|down]` comments, and a bare `G1` counts as travel. Playback
  is the pure function `simulationFrame(moves, seconds)`. It stops at the end of the crease pass
  for the tool change, and clamps frame steps (`MAX_FRAME_STEP`) for hidden tabs. A simulation
  does not prove a program is safe.

## Hard-Won Notes

- **3D viewer:** keep the canvas out of flow (`position: absolute; inset: 0`), and size its
  drawing buffer from the canvas box rather than its padded wrapper. Below 860px the viewer
  needs a `min-height`. Fit the camera from the bounding sphere against the narrower field of
  view. Three.js loads client-side only, through a dynamic import.
- **e2e:** navigate with `gotoEditor` (it waits for hydration through the draft key), not
  `page.goto('/')`. Drag with `dragOnCanvas`, and derive coordinates from measured boxes.
  Collapse any sidebar panel you open before drawing. On a router, draw flat parts well
  inside the sheet. A WebGL blank-render check compares screenshot PNG sizes.
- **Chrome:** icons are vendored Material Symbols Rounded paths (no icon font or CDN). Custom
  glyphs (the SVG and G-code export buttons) are black-on-transparent SVGs in `static/`, drawn
  by `MaskIcon.svelte` as a mask over `currentColor`, so stroke and fill alike follow button
  states like any other icon. Keep their text converted to paths: a mask image can only use
  fonts installed on the viewer's machine. An
  icon-only control gets `aria-label` and `title`, and toggles use `aria-pressed`. Group toolbar
  items in boxed groups (Workspace and drawing tools; Edit and view; Export), each a
  `role="group"` with an `aria-label`; boxes rather than dividers, so a wrapped row never starts
  with one. File leads the row as a borderless menu-bar item in words (new project per
  workspace, open, save): a new-document glyph reads as "add a sheet" in a multi-sheet app. The
  workspace switcher is a chooser, not a menu, so it shows its current value and heads the tool
  box whose tools it decides.
  Material and Tool panels are `CollapsiblePanel`s, collapsed by default.

## Priorities

Essential: none known. Machine settings are validated for every sheet, routers cut in passes,
and the empty crease program is gone.

Next directions:

- Configurable stock size and origin, with the header generated from them instead of the fixed
  24 in text.
- Ramped or helical plunges for routers, a choice of climb or conventional milling, and a
  finishing pass.
- Postprocessor profiles (GRBL, LinuxCNC, Mach3), including optional G2/G3 arc output. Running
  jobs assumes GRBL 1.1 and its 128-byte receive buffer.
- Jobs: restart a failed program from a chosen line, with a safe approach to it. Jog from a
  physical gamepad (the Gamepad API).
- Route order by part: cut a part's holes, then release it, then move to the next, rather than
  every interior cut on the sheet first. A prototype measured a further 15–20% less travel on
  multi-part sheets. `sequenceStops` would take it as a precedence constraint in place of stage
  blocks. It relaxes the stage-order rule above, so decide it per tool first.
- Import DXF profiles into Flat Parts (SVG import is in). Parts nested in another part's hole,
  which needs release ordering by depth. Export a multi-sheet job as a zip.
- Rotate (imported groups can), copy, paste, and keyboard nudge for the selection. A canvas
  rotation handle for groups.
- A first-run choice of workspace. File > New … project already starts a project in either
  workspace, but a fresh browser still opens a packaging deck.
- Move `stock.boardFinish` into `PackagingData`: only the packaging 3D preview reads it (a
  document shape change).
- Packaging: port the calibration coupon, edit fold direction by clicking a fold on the canvas,
  and add bridge tabs on the routed deck outline.
- Later: laser and vinyl tools, with `engrave`, `mark`, and `drill` operations. Geometric hit
  testing. Shared nesting once a second workspace needs it (it lives in
  `packaging/placement.ts` for now). Offline PWA support (the manifest is already there).

## Commands

```bash
npm run dev          # vite dev server
npm run build        # production build
npm run check        # svelte-kit sync && svelte-check (strict)
npm run format       # prettier --write; run before lint, which fails on formatting alone
npm run lint         # prettier --check && eslint
npx vitest run       # unit suite; UPDATE_GOLDEN=1 regenerates fixtures, deliberately
npm run test:e2e     # playwright; builds and previews on port 4173
```

To work efficiently, run only the specs that cover a change while iterating. Any change to CAM,
geometry, packaging, or Flat Parts also runs `tests/unit/core/golden.spec.ts` and
`tests/unit/flat-parts`. Filter noisy output (`| grep -E "×|Tests |Error"`). In large files
(`Inspector.svelte`, `Canvas.svelte`, `AssemblyViewer.svelte`, `PackagingInspector.svelte`,
`SimulationDialog.svelte`, `packaging/assembly.ts`, `routing.ts`), `grep -n` first and read only
the range you need.

## Definition Of Done

- New or moved behaviour has direct tests. Core logic is tested by importing it, never through
  a component.
- Goldens are unchanged unless the change is deliberate and explained.
- A shape change updates the types and the fixture, with no migration added.
- Machine output is validated before export, and `core` has gained no framework or feature
  imports.
- `check`, `lint`, the unit suite, the build, and the e2e suite all pass.
- A UI change has been viewed in a browser at desktop and phone widths.
- README.md and AGENTS.md updated as indicated to reflect current state and features.

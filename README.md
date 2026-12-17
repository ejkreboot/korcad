# KorCad

Local-first, browser-based 2D CAD/CAM for small CNC jobs. Each sheet is drawn in
a workspace:

- **Folded Packaging** — inserts from cardstock, cardboard, and similar sheet
  goods: folded pockets, perimeter walls and glue flanges, rolled edge joists,
  recessed trays and risers, and a 3D assembly preview.
- **Flat Parts** — flat parts cut from a sheet, with holes and slots, cut outside and
  inside their lines so both keep their drawn size.

Every sheet is cut with a named tool (drag knife or router), with holding tabs,
compensation, toolpath simulation, and G-code and SVG export.

Nothing is uploaded. Drafts live in `localStorage`; durable sharing is an
explicit file export.

## Commands

```sh
npm run dev       # development server
npm run build     # production build
npm run check     # svelte-check + strict TypeScript
npm run lint      # prettier + eslint
npm run test:unit # vitest
npm run test:e2e  # playwright
```

## Layout

The computational core is framework- and DOM-free, and is unit-tested by direct
module import.

```text
src/lib/core/       units, geometry and outlines, design model, tools, CAM, export
src/lib/features/   the workspace registry, and each workspace (packaging, flat-parts)
src/lib/editor/     design-document ownership, history, tools, viewport, persistence
src/lib/viewer/     the Three.js scene builder
src/lib/components/ the editor shell, and each workspace's panels and canvas layer
tests/unit/         unit tests, by layer (core, features, packaging, flat-parts, editor)
tests/fixtures/     golden designs and expected G-code
e2e/                Playwright tests for editor interaction
```

`src/lib/core` must never import Svelte, the DOM, Three.js, or any UI concern.
See `AGENTS.md` for the full architecture and project conventions.

## Golden fixtures

`tests/fixtures` holds reviewed designs and their expected output. A diff there
means the manufactured result changed. Regenerate deliberately, never to make a
test pass:

```sh
UPDATE_GOLDEN=1 npm run test:unit
```

## Features

- design files: versioned, validated on import, named after the project, with local
  drafts and a warning when the browser cannot keep one
- material presets and table surfaces saved to files of their own and opened
  again, with the file named and unsaved changes flagged
- Folded Packaging: fold allowance and bend deduction; pocket, perimeter (plain,
  folded, joist), tray, riser, and platform geometry; supports anchored to real
  surfaces; a Three.js assembly preview
- an enclosing box for the insert, from a catalog of 153 Uline literature mailers or a
  size of your own: fit checks, the smallest boxes that fit, a panel sized to the box,
  and the box in 3D with its lid open or closed
- pack products of different sizes, heights, and shapes: rectangular, round, or the outline in an
  SVG drawing. KorCad decides what stands on the floor and what needs a riser or a tray
- stickers, logos, text, and all-over print on any board cut here and on the box it ships in,
  folded with the board in 3D and never cut
- numbered sheets, each an insert, its parts, or a box, with 3D showing what the sheet is for
- box and insert templates (mailer, carton, tray, lid, sleeve, bridge, pad), and more from a file
- one fold model behind the flat pattern and the 3D view, which folds and unfolds on a slider
- stock sheets of any size
- a board library: corrugated by flute, cardstock, and chipboard, each with its nominal
  thickness, and any color for either face, shown in 3D with its fluted edges
- plan dimensions for the panel and box, on the canvas and in exported SVG
- Flat Parts: parts, holes, and slots on independent sheets, with holding tabs;
  SVG import that turns closed outlines into parts and holes by how they nest
- manufacturability validation, including every tool a sheet uses, as a list of
  problems that each lead to the part or panel at fault
- drag-knife and router compensation, machining stages, route planning, router
  and knife passes, blade swivel before each plunge, knife lifts at sharp corners
  and tight curves, and bridge tabs
- a table surface map, entered by hand or probed over USB, which programs follow
  so that cut depth stays true on a table that is not flat
- a machine link to a GRBL controller over USB (Chrome or Edge), to jog, set the
  origin, probe the table, and run a sheet's programs with a stop for each tool
  change, with an always-visible Stop
- optional G2/G3 arcs for a router's circular curves
- G-code export and a toolpath simulator that plays the emitted program, pass by
  pass, with tool-change stops
- design-file and SVG export
- 2D SVG canvas with grid, CAD cursor, zoom and pan; drawing, dragging, and
  resizing
- multi-sheet designs, a workspace switcher, named tools, undo/redo from the
  toolbar or keyboard, and New project

## To do

- rotate the selection
- copy and paste
- keyboard nudge
- calibration coupon generator
- DXF import; parts nested inside another part's hole; clearance offset for imported
  openings
- multi-sheet job export

## Packing products

File > **Pack products** (and the welcome on a first visit) asks what goes in the box, what it
ships in, and what it is cut from, and draws the result as you type. Add a row for each different
product: its size, how many, and its shape from above. For anything irregular, pick Outline and
open an SVG drawn at full size; its largest outline is used, and typing a length or width scales
it in proportion.

One panel holds everything, so KorCad works out how each product meets it:

- A product tall enough to show above the panel stands on the floor of the box.
- One that would be lost below the panel is lifted by a **riser**, or hung from the panel in a
  **tray**, whichever takes less board. One riser goes under all of a product; each tray holds
  one. Round and outlined products always get risers, since a tray has square corners.
- The panel may stand a little lower than the tallest product would like, when that saves a riser.

The side view shows the outcome, and **Held** overrules it for any product. Openings are then
arranged on the smallest panel, the smallest mailers that take it are offered, and the panel is
sized to the one you pick. Risers and trays that do not fit beside the panel are cut from further
sheets. Everything decided is an ordinary setting afterwards. The Products panel changes a
product later, and the openings and trays that hold it follow.

## Sheets

Sheets are numbered as they are added, and can be renamed. Each has a type, shown by its icon and
changed from the arrow on its tab, which says what the 3D view makes up:

- **Insert**: a panel with openings, stood on its folded edge. 3D shows it with its trays and
  risers, whichever sheets those are cut from, its products, and its box.
- **Parts**: trays, risers, and loose parts. 3D shows the insert they go in.
- **Box**: a box to cut and fold yourself. 3D shows it on its own.

A design can hold several inserts, each on a sheet of its own with its own box. Making a sheet
another type, or deleting it, takes its insert and that insert's trays and risers with it.

## Graphics

Graphics show what a package will look like. They appear on the plan, in 3D, and in exported SVG,
and never in G-code. Add one from the Graphic tool beside the drawing, which puts it on the sheet
you are looking at, or from the Graphics panel, which puts it on the lid of the box when there is
one:

- **Logo or picture**: a PNG, JPEG, WebP, or SVG. Print in one ink shows it as a one-colour press
  would, with ink where the picture is dark.
- **Sticker**: text or a picture on paper of its own, round, rounded, or square.
- **Printed text**, in four typefaces and any ink.
- **All-over print**: solid ink, stripes, dots, checks, or waves. Any print can be repeated too.

On a piece you cut here, drag a graphic on the plan and scale it by its corners. It can cross
folds: it is printed on the flat pattern, so it follows the board round them in 3D, and openings
cut through it. Printed pieces are tinted with their board's color on the plan, so that white ink
shows. A graphic can go on the inside face too, where the plan shows it faintly, as if through the
board.

A bought box has no flat pattern, so pick a face and place the graphic on the view of it in the
panel, which catches on the middle lines. **Whole outside** repeats a print over every outer face.

Pictures are kept in this browser's own database, apart from the draft, and go inside the design
file when you save one. One longer than 2048 pixels is made smaller. In exported SVG they sit in a
group called `artwork`, drawn as images rather than as vectors.

## Templates

The Template tool adds a folded part by its inside size: a mailer, a carton, a tray, a lid, a
sleeve, a bridge, or a flat pad. **Cut this box yourself** in the Box panel makes the enclosing
box this way instead of buying it. A part can have openings of its own, such as a hand hole.

A template is a JSON file, so you can add styles of your own. Save one from a part's panel to start
from, and open it with Template > Open template. It is a tree of flaps:

```json
{
	"format": "korcad-template",
	"version": 1,
	"template": {
		"id": "phone-stand",
		"name": "Phone stand",
		"category": "insert",
		"parameters": [{ "key": "L", "label": "Length", "value": 80 }],
		"panel": {
			"id": "base",
			"width": "L",
			"height": 60,
			"flaps": [{ "id": "lip", "on": "top", "depth": 15, "fold": "up", "angle": 60 }]
		}
	}
}
```

Sizes are in millimeters, as numbers or formulas over the parameters and `t`, the board's
thickness, with `+ - * /`, brackets, `min`, and `max`. A flap is `on` a side of the first panel
(`bottom`, `right`, `top`, `left`) or of another flap (`left`, `far`, `right`, seen from its
fold), and may have an `inset`, a `taper`, `slots`, and `flaps` of its own. Mark a tab or seam
`"glued": true` so that 3D seats it inside the panel it is glued to.

## Enclosing box

On a packaging sheet, the Box panel sets what the insert ships in. Pick a mailer, take
one of the smallest that fit, or choose Custom size and enter the inside dimensions of
any other box, closed by a hinged lid or four flaps. The panel shows the room left side to
side, front to back, and overhead. An insert bigger than its box is a problem like any
other and holds its programs; one with less than the clearance you asked for is only
flagged. **Size panel to box** makes the panel fill the box, less the clearance. Each insert has
a box of its own.

The box is drawn around the panel on the plan, with its dimensions, and around the folded
insert in 3D. The Dimensions button below the plan turns the measurements off, in exported
SVG too, where they sit in a group called `dimensions`. They are never in G-code.

Box sizes are the inside dimensions on Uline's kraft and white literature mailer pages as
of 2026-12-17, which Uline makes to ±1/8 in. The board's thickness and the outside size are
not listed there, so the 3D box's walls are only for looks. KorCad is not affiliated with Uline.

## Board

The Material panel names the board a packaging design is cut from. Picking a type sets
the thickness to its nominal figure; real board varies, so measure yours and correct it,
because the thickness sets how deep every cut goes. The outside is the face up on the
table. Outside and inside take a named color or any other, and the 3D preview shows both,
with the flutes at edges cut across the grain direction. Colors never change a program.

## Canvas

The bar across the top has the File menu, the project's name, which saved and exported files
are named after, the workspace, and the view: the flat sheet, the 3D assembly, or both side by
side. Undo, the simulator, and the exports are at its right. The tools beside the drawing belong
to the active sheet's workspace, and "+" on the sheet tabs adds a sheet of any type. Settings are on
the right in two tabs: Design for what you are making, and Make for the tool and machine.

On a phone the drawing comes first and the settings below it. Two fingers pan and zoom.

On an insert sheet, drag the panel to move it with its openings, its edges
to resize it, or the outer grips to set the perimeter wall height. Draw openings
and supports with the Cutout and Support menus; the preset you pick sets the
semantic type, not just the outline.

On a Flat Parts sheet, draw parts with the Part menu and holes or slots inside them
with the Hole menu. Both menus end with **Freeform outline**: click each corner in
turn, and click the first again to close it (a click within 10 pixels of it snaps
there, and its marker fills when it will). Nothing closes the outline for you;
Backspace takes back the last corner and Escape abandons it. Moving a part carries its holes. With "Keep proportions and scale
holes" ticked, a width or height typed into the inspector scales the part and every hole
inside it about its lower-left corner; untick it to stretch the part alone. Each part keeps holding tabs
(four by default): gaps in a knife cut, or on a router bridges the bit rises
over, leaving the tab thickness set in the Material panel. A routed part with no
tabs is named in the program header, because its last cut frees it.

**Import SVG…** sits at the end of the Part menu (Flat Parts) and the Cutout menu
(packaging). It reads every path and basic shape in the file, with transforms and
real units, and flattens curves to within 0.05 mm. Fill and stroke are ignored: a
cut follows the geometry. Open paths, text, images, specks under 1 mm, and
duplicate outlines are skipped, and the footer says what came in, at what size,
and what was left out.

- On a Flat Parts sheet, each closed outline's nesting depth decides what cutting
  it frees: outlines inside an even number of others are parts, cut outside the
  line and given up to four tabs; those inside an odd number are holes. The
  drawing lands with its lower-left corner half an inch in from the sheet's.
  Outlines that cross, and parts nested inside another part's hole, import but
  fail validation.
- On a packaging sheet, each outermost outline becomes an opening of that shape,
  named after the file and centred on the insert's panel, or the sheet. Outlines inside it would fall out
  with its slug, so they are skipped. The opening is cut inside its line at the
  drawn size, so draw or scale in any clearance the product needs.

A drawing that yields two or more parts or openings, such as a logo, arrives as one
**imported group**. Clicking any letter selects the whole group, which moves as one
box, and its corner handles and Width and Height fields scale it proportionally.
The rotate buttons in the toolbar, beside Snap, turn it 15° at a time about the
centre of its box; a turn that carries it off the sheet is flagged like any other,
so move it back. They work on any imported drawing, a single outline or a group
(a part turns with its holes) or freeform outline, and stay disabled for the
other shapes drawn in KorCad.
Its members are named after the file (`logo part 3`), so a validation message says
where to look. Groups are imported as they are: there is no ungrouping or editing
of one member, so fix the drawing and import it again. Holding tabs on a Flat Parts
group apply to every part; Delete removes the whole group. On a panel, openings in
a group are checked for overlap by their outlines rather than their boxes, so kerned
letters are allowed.

Scroll to zoom, middle-drag or hold space to pan, and Snap constrains to a
quarter-inch grid. One drag is one undo step. Ctrl or ⌘ + Z undoes and adding Shift
redoes, in 2D and 3D; inside a text field the browser's own undo applies.

## Machine output

Exported programs assume the sheet size set in the Material panel, origin at the lower left, and Z
zero at the material surface. The spindle stays off for knife and creasing work.
A router cuts in equal passes no deeper than the tool's depth per pass; a drag
knife cuts in the tool's number of passes and scores in one. Before a knife
plunges, it lowers its blade to the swivel depth and turns it about the start of
the cut to face along it, so it does not tear round at full depth; a blade with
an offset must have a swivel depth. The knife also lifts to the swivel depth to
turn any corner sharper than its lift angle (30° by default, at most 90°, so
every acute corner is lifted), to make a turn that follows another within two
blade offsets when the two add up past the lift angle, and to rock up and down
round curves tighter than its lift radius (3 mm), like a slow oscillating knife.
The path in X and Y does not change.

A table that is not flat can be measured into the Table surface panel: jog the
tool to each point of a grid over the sheet, lower it until a slip of paper just
drags, and enter the Z reading. The numbers along the grid's edges show where
each column (X, across the top) and row (Y, down the side) stands. It stands half an inch in from the sheet's edges by default, so
its far corners stay inside a machine whose travel is just the sheet; set the
inset from 0 to 2 in, and programs hold the outer points' heights out to the
edges. With the map on, every depth in an exported or
simulated program follows the table relative to X0 Y0, so set Z zero there
before cutting; cuts are split into short moves so their depth follows the table
between points. The map is kept in the browser rather than in the design (save it to a file to
keep it; see below), and
export is blocked if it spans more than 3 mm, which is likelier a typo than a
table, or if the table rises into a tool's safe Z.

In Chrome or Edge, the Machine panel can connect to a GRBL 1.1 controller over
USB instead (disconnect your sender first; only one program can hold the port).
Jog the tool, in steps up to 5 in (100 mm) across the table and 1 in (25.4 mm)
up and down, at a speed you pick (the controller caps it at its own maximum
rate; Z always moves gently), or type an X and Y and Go to it: the tool rises to
the travel height first if it is lower, and this works before the origin is
confirmed, to bring the tool near it. Set X0 Y0 at the sheet's lower-left corner
and Z0 on the table, and confirm the origin. Then, for each point of the grid, Go to point, and
either lower the tool to a slip of paper and Record Z, or put the touch plate
under it and Probe; Probe every point does the whole grid when a foil sheet
wired to the probe covers the table. If that run stops short (an alarm, Stop,
or a lost connection), the points it missed are outlined, and Finish the …
missed probes just those once the machine is ready again. Each probe seeks the plate at 200 mm/min,
backs off 2 mm, and touches it again at 25 mm/min for the reading; if the two
touches disagree by more than 0.1 mm, it rises and asks you to clear the plate
and probe again. KorCad rises to the travel height before
crossing the table, probes no more than 3 mm below the plate before GRBL gives
up with an alarm, and shows a Stop button at all times while connected.

The Run panel runs the active sheet's programs from there, the same ones G-code
export writes, following the surface map if it is on. Prepare to run lists the
programs and the tool each uses. Before each one, load its tool and set Z0 on
the work: Touch off here with the tip just touching, or put the touch plate on
the work, jog the tool to within 10 mm above it, and Probe Z0. Z0 must be set
before the first program and after every change of tool; with the surface map
on, it can be set anywhere and is worked out from the map. While a program runs
you can pause (motion holds; the spindle keeps turning), resume, and nudge the
feed and spindle overrides. A refused line, an alarm, Stop, or a lost
connection ends the job; it is started over rather than resumed partway. Keep
the tab open: the screen stays awake while a program runs, and leaving asks
first. Export still works for running a job from another sender.

Feeds, plunge feed, and spindle speed are set in the Tool
panel, in the document's units per minute. Cuts go through the material: the
Tool panel sets how far past it they reach (Cut past material, into the mat or
spoilboard), so cut depth follows the material thickness set in the Material
panel.

The Material panel can save its settings to a preset file (`.korcad-material.json`)
and open one into any design: thickness, minimum web, tab width and thickness,
grain, and, for packaging, board appearance and fold allowance. Display units
are left as they are. The panel names the preset it was last opened from or
saved to, and its header says **unsaved** once the settings differ from it;
opening a preset is one undo step. In Chrome or Edge, Save writes back to that
same file; elsewhere it downloads a copy. The Table surface panel saves and
opens its grid and heights the same way (`.korcad-surface.json`), to keep a
measured table safe or use it in another browser. Opening one asks first if the
heights it replaces are in no file, and leaves following the map on or off as
it was.

A
sheet gets a separate crease program only when something on it is creased from
the back. Export is blocked while validation reports a problem, including an
unsafe setting on any tool a sheet uses. A preview is not proof
that a program is safe to run; verify tool setup and workholding, and cut a
calibration coupon before trusting dimensions.

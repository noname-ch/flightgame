# 3D aircraft models

Most `.glb` files are aircraft models from
[Flightradar24/fr24-3d-models](https://github.com/Flightradar24/fr24-3d-models), licensed under
**GPLv2** (see that repository for the authors of each model).

They were converted from glTF 1.0 to glTF 2.0 for three.js and changed on the way:

- re-oriented to x = right wing, y = nose, z = up, centred, and scaled to a length of 1
  (`js/view3d.js` scales each one to the real length from `js/data/looks.js`)
- parts with the same material merged, duplicate vertices removed
- textures limited to 1024 px and stored as JPEG

`js/data/models.js` maps each aircraft type of the game to one of these files.

`hangar/` holds a picture of each aircraft type for the hangar marketplace (`js/hangar.js`). To make them again,
serve the project folder locally, open `tools/hangar_shots.html` and save each picture into `hangar/`.

In the game the models are not shown with their own textures but painted in the airline livery by
`js/livery.js`; the hangar pictures show that livery too.

The 787-9 has a dedicated derivative of the Flightradar24 meshes above, under the same licence.

| File | Exterior changes | References |
|---|---|---|
| `b789-9.glb` | Based on `b789.glb`. Revised span, raked tips, parked wing curvature, tail height, cabin glazing and four flight-deck panes. The scene extra `wingFlexScale` tunes the existing visual animation. Its amplitude is an artistic estimate. | [Boeing 787 airport planning manual, section 2.2.2](https://www.boeing.com/content/dam/boeing/v2/airports/acaps/787_ACAP_Rev_Q.pdf), [787 departure photograph](https://getwallpapers.com/wallpaper/full/f/a/3/854294-amazing-boeing-wallpaper-1920x1200-hd-for-mobile.jpg), [ANA cabin window dimensions](https://www.ana.co.jp/eng/aboutana/press/2011/pdf/110622-2.pdf) |

The DC-10 models come from [Dc10](https://sketchfab.com/3d-models/dc10-fcda28a98361469f8a90f40a1b68e325) by
[manilov.ap](https://sketchfab.com/manilov.ap) on Sketchfab, licensed under
**[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)** (Creative Commons Attribution). `tools/convert_dc10.py`
(Blender) changed it: turned and scaled like the others, its landing gear taken out (the game builds its own), faces
turned outwards, parts merged by material with each engine's fan a part of its own, and its United Airlines paint
taken out of the textures (only windows, intakes and fans stay dark).

| File | Aircraft | Changes |
|---|---|---|
| `dc1010.glb` | DC-10-10 | Its own wing (47.7 m span at the DC-10-10's 55.5 m). |
| `dc1030.glb` | DC-10-30 | Outer wings lengthened along their sweep to the -30's 50.40 m span at 55.35 m ([EASA type certificate](https://www.easa.europa.eu/en/downloads/7242/en)); the centre main gear comes from `js/data/models.js`. |

The F-15 model comes from [F15](https://sketchfab.com/3d-models/f15-41f899ab2bef4cc3a1a40929569d5f96) by
[manilov.ap](https://sketchfab.com/manilov.ap) on Sketchfab, licensed under
**[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)** (Creative Commons Attribution). `tools/convert_f15.py`
(Blender) changed it: turned and scaled like the others, its landing gear taken out (the game builds its own), faces
turned outwards, parts merged by material. It keeps its own paint (`FG.data.ownPaint`), the pilot included.

| File | Aircraft | Changes |
|---|---|---|
| `f15.glb` | F-15C (flown by hand only, not an airline type) | Gear where the model had its own (`js/data/models.js`), its stabilators and twin rudders named there (`FG.data.ownSurfaces`), afterburners at its nozzles (`FG.data.nozzles`). |

Six more models come from [FlightGear](https://www.flightgear.org/) aircraft (mirrored at
[github.com/FGMEMBERS](https://github.com/FGMEMBERS)), also **GPLv2**:

| File | Aircraft | Repository | 3D model by |
|---|---|---|---|
| `dhc6.glb` | DHC-6 Twin Otter | `dhc6` | Syd Adams, Christian Thiriot, Jonathan Schellhase |
| `do228.glb` | Dornier 228 | `DO-228` | Emmanuel Baranger |
| `dc3.glb` | Douglas DC-3 | `Douglas-Dc3` | Emmanuel Baranger, PAF Team |
| `ju52.glb` | Junkers Ju 52/3m | `ju52` | Detlef Faber |
| `concorde.glb` | Concorde | `Concorde` | see the repository |
| `b1900d.glb` | Beechcraft 1900D | `b1900d` | see the repository (it has no licence file of its own; FlightGear's aircraft collection is GPL) |

They were converted from AC3D: only the outer shell is kept, without textures, as white parts and dark
parts (windows, propellers, tyres), turned and scaled like the others. The DC-3 and the Ju 52 got simple
propellers, because theirs are separate models. The Twin Otter and the Ju 52 stand on their fixed landing gear
(`modelsOnGear` in `js/data/models.js`); the other models have none.

Two models come from 3D-print models on [Thingiverse](https://www.thingiverse.com/), both licensed under
**CC BY-SA** (Creative Commons Attribution-ShareAlike):

| File | Aircraft | Source | Model by |
|---|---|---|---|
| `saab340.glb` | Saab 340 | [SAAB-340](https://www.thingiverse.com/thing:7158020) (`SAAB_340_v2.stl`) | pershing1945 |
| `saab2000.glb` | Saab 2000 | [Saab 2000](https://www.thingiverse.com/thing:7204950) (`Saab_2000.stl`), a remix of the SAAB-340 | Qwerty1998 |

`tools/convert_model.html` converted them from STL: turned and scaled like the others and thinned out. The
engraved windows became dark parts, and both got simple propellers (four and six blades), because the print
models have none. They have no landing gear.

`a321.glb` (A321, A321neo, A321XLR) is
[Vietnam Airlines Airbus A321-200](https://sketchfab.com/3d-models/vietnam-airlines-airbus-a321-200-3c78ea05609f4cb5b4d0ab2583021a7f)
by Dave Love (Sketchfab: Tyler_Dave), licensed under **CC BY 4.0** (Creative Commons Attribution,
https://creativecommons.org/licenses/by/4.0/). Converted from Sketchfab's glTF: turned and scaled like the others, its
own landing gear taken out (the game draws its own, which folds away), parts with the same material merged, textures at
1024 px, materials made matt (some were full metal, which shows black without reflections). In the game it is painted in
the airline's livery like every model; its own texture gives the windows, doors and panel lines.

`a343.glb` (A340-300) is [Airbus A340-300](https://sketchfab.com/3d-models/airbus-a340-300-2c6bc47ca51a4f8587845f6b1f08269b)
by CarlosCG31 on Sketchfab, licensed under **CC BY 4.0**, converted the same way (its own gear taken out). Its engine
cowlings get smooth normals as it loads (`SMOOTH` in `js/models3d.js`).

`a359.glb` (the A350-900ULR, and stretched the A350-1000, -2000, -20000) is
[A350](https://sketchfab.com/3d-models/a350-cdeb75381f434353b0cbe00c9244556e) by manilov.ap, and `a380.glb` (A380-800)
is [Airbus A380](https://sketchfab.com/3d-models/airbus-a380-98d21f9c8104445f814cef47ef992889) by Brout (davidbroutian),
both on Sketchfab under **CC BY 4.0**, converted the same way (their own gear taken out; the A380's old
specular-glossiness material read into a plain one). Their windows and doors are dark grey in their textures, not black:
`DETAIL` in `js/livery.js` keeps them. The A350's fan is a picture on its cowling, so its fans don't turn. Its cockpit
glass is a few big faces in a ragged bluish patch of its texture: its black mask is drawn from the old A350 model's
outline of the glass instead (`A350_COCKPIT` in `js/livery.js`; the two noses are the same shape), the patch painted over.

`a359-9.glb` (A350-900) is [A350-900 Lufthansa](https://sketchfab.com/3d-models/a350-900-lufthansa-09f4a206ec89489b82609b6df630dc85)
by arya.g.winarto on Sketchfab, licensed under **CC BY 4.0**, converted by `tools/convert_a359.py` (Blender): the
Lufthansa paint, crane, title and badges taken out (the game paints the livery), every face turned outwards, the fans
thinned out (about 170 000 triangles to 17 000) and kept as one mesh per engine, `fan_left` and `fan_right`, which turn with
the `spinners` by those names (`FAN_MESH` in `js/livery.js`), the outer wings lengthened
along their sweep to the real 64.75 m span, its colours baked into vertex colours (black glass, dark door lines and
engine insides, as `a20n.glb`). Its black cockpit mask is its own too, the glass and the
black frames round it, so the game paints none (no `MASKS` entry in `js/livery.js`).

`icons/` holds the top view of every aircraft type as a plain shape; the 2D map uses it as the aircraft's icon
(`planeGlyph` in `js/ui.js`). `tools/hangar_shots.html` makes these too.

In 3D the wings bend, the propellers and fans turn and the control surfaces (ailerons, flaps, elevators, rudder)
move in the shader (`js/livery.js`), so the files need no animation. Propellers are found as pieces thin along the
nose in front of the engines and the surfaces as the rear of the wing's, tailplane's and fin's chord. A model edited
in Blender keeps working as long as it stays 1 unit long and centred (export glTF Binary, +Y Up, no Draco); a
propeller only turns when it is its own piece (Edit Mode, select it, `P` → Selection).

`a20n.glb` (A320neo) is [A320neo](https://sketchfab.com/3d-models/a320neo-9ebc0a94ed964c37a0e2a3ad20e509a6) by
aidos.rakhimzhanov947 on Sketchfab, licensed under **CC BY 4.0**, in full detail (about 470 000 triangles): its own gear
and wing tip fences taken out, its parts' plain colours put into the vertices (one material), its few mirrored parts'
faces turned the right way round. Its cockpit glass is found by those colours (dark).

`a320.glb` has plain wing tips, `a321.glb` and `a20n.glb` wing tip fences (`a20n.glb`'s taken out). The sharklets of the
A320neo, A321neo and A321XLR and the A320's wing tip fences are not in the files: `js/models3d.js` (`addWingTips`) builds them onto the wing tips as the model loads,
for the types with `sharklets` or `fences` in `js/data/looks.js`. As it loads, `a320.glb` also gets smooth normals where
its faces were flat facets (`SMOOTH`: the engine cowlings), and `js/livery.js` paints its light see-through window glass
dark (`DARK_GLASS`) and its doors and exits as seams (`CABIN_DOORS`). (`growEngines`, looks.js `engines`, grows a model's engines for a type with
bigger ones, where they are: `FG.data.engineBox` in `js/data/models.js`; no type uses it since the A320neo has its own
model.)

## Making a model from pictures or video (`tools/plane_scan.html`)

Serve the project folder (`./play.sh`) and open `http://localhost:8000/tools/plane_scan.html`. It builds an aircraft
from a **side view** (needed), a **top or bottom view** and a **front view**: pictures (drop, paste or open) or
frames of a video (the slider; "Find side-on frame" looks through a fly-by for the frame where the aircraft is
longest). Three-view drawings work best; photos have to be taken square on, it does not untangle perspective.

1. The aircraft is cut out from the background on its own (sky, paper). Brush and wand (+/−) fix what it gets wrong.
2. Two marks line each picture up: nose and tail (side and top view), the two wing tips (front view).
3. "Build model" fits an aircraft to the outlines: the fuselage from side and top view, wing and tailplane
   from the top view, the fin from the side view, the engines where they stick out of the wing's leading edge
   (or beside the rear fuselage); propellers where the nacelles reach far forward, a high wing and a T-tail
   where the pictures show them. "Match the outlines" then moves wing, tailplane and engines until the model's
   outlines (orange) cover the pictures best. Sliders and menus change anything by hand.
4. "Save for the game" writes a `.glb` like the others here: 1 unit long, centred, x = right wing, y = nose,
   z = up, white with the windows (dark spots on the fuselage in the side view) in its texture, each part its
   own piece so that `js/livery.js` finds engines, propellers and control surfaces. "Save with photo colours"
   paints it with the pictures instead. The box below the buttons has the lines for `js/data/models.js`.

`?demo=a320` (any file name here) draws one of these models from three sides and builds it again, to try it.

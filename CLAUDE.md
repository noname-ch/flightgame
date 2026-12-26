# Notes for Claude sessions

Flightgame is a static browser airline game: plain JS, Leaflet for 2D, MapLibre + three.js for 3D,
no build step. Start with README.md (how to play, `## Extending` = where data lives) and ROADMAP.md.
Play online: https://noname-ch.github.io/flightgame/ (GitHub Pages, deployed from `main`).

## Working alongside others

- The repo is github.com/noname-ch/flightgame. Lian also pushes to it: always `git fetch` and rebase
  before pushing.
- Several Claude sessions often work on the game at the same time. Run ListAgents first. If another
  session is active, SendMessage it before you edit shared files and again when you are done.
- If another session has uncommitted changes in `~/dev/Flightgame`, don't work or pull there. Use a
  worktree (`git worktree add -b <topic> ../Flightgame-<topic>`) and push from it.
- Commit and push only when the user asks.

## Other repos

- Fly it yourself lives here again, in `fly/` (see "The four modes"). github.com/noname-ch/flightgame-fly is the old
  separate page with this game as its `flightgame/` submodule. `fly/UPSTREAM` is its commit that `fly/` has; work done
  there comes over with `tools/fly_pull.sh` (it applies what changed there since, three-way, and moves the mark).
- The desktop version in Rust is github.com/lianhirter-arch/flightgame-rust (this game as its `flightgame/`
  submodule). It builds in js/data, sounds/, models/ and community/liveries.json: keep their formats.

## The four modes

- One page, `js/modes.js` (`FG.modes`): no `?play` is the main menu and Tycoon, `?play=fly` Fly it yourself,
  `?play=missions` the missions, `?play=career` the career. Only the last three load the flying (`FG.modes.early()` / `late()` in index.html write
  its script tags where they belong). `FG.modes.flying` says so; `FG.pilot` exists only there.
- While flying nothing is saved (`fly/src/guard.js`): the airline is only in memory, so a mission may move the clock on
  and place its own wind and weather. Going back loads the page again (`?play=tycoon&go=1`: straight on with the airline).
- `js/view3d.js` keeps the hooks the flying uses (`FG.pilot`, `FG.cockpit3d`, `pilotCam`, `orbit`, the hand-flown plane's
  drawing): check `?play=fly` after changing them. `fly/test/smoke.mjs`, `systems.mjs` and `run.py` are its tests.
- Missions: `fly/src/data/missions.js` (what each is), `fly/src/missions.js` (`FG.missions`: the list, `start(id)`, `run`
  the flight under way, `BONUS` the kinds of stars), `fly/src/mission3d.js` (gates, the beam, trees where the satellite
  picture is dark green, haze and fog as shells round the eye). A mission starts `FG.pilot.start` with `opts.air`:
  gusts, turbulence, crosswind down to the wheels, crab at touchdown (`pilot.js airNow`, `touchdown`). Without it the
  flying is as it was: keep it that way.
- Career: `fly/src/data/career.js` (prices, special flights, places, jobs), `fly/src/career.js` (`FG.career`: `c` is the
  career, kept in localStorage `flightgame.career`; `jobs()`, `mission(job, half)`, `today` sets the date for tests),
  `fly/src/career3d.js` (beams, the balloon). A job is a mission object handed to `FG.missions.start`; when a flight is over
  `fg-mission-over` fires with the run, and the career adds its pay to the result (`run.over.extra`, `.once`). Free flights
  start with `opts.career`. Photo mode fires `fg-photo`. Every type in `pilot.js TYPES` needs an entry in `D.planes`.
- Speeding up: `s.warp` (pilot.js `setWarp`, `maxWarp`): a frame is worth `dtW` seconds of flight. Anything new that runs by
  the flight's time in `step` must use `dtW`, not `dtAll`. The hands get weaker with it, the autopilot doesn't.
- Gates (`via`): points along the valley; `makeGates` puts them `agl` m over the ground and `clearWay` lifts them until
  the straight way from one to the next clears it. `fly/test/missions.html?m=<id>&route=1` finds such points.
- A new mission: fly it once on the real ground before you push it (`?play=missions&m=<id>&go=1`). The start is moved in
  or up by itself where a mountain is in the way (`pilot.js approachStart`). `fly/test/missions.html?m=<ids>` lets a test
  pilot fly them over the real ground without 3D (works without a graphics card); `&map=1` draws the runway, the trees
  and the gates on the satellite picture: check that the runway lies on the real one (else fix it in js/data/fixes.js).
- The menu's and the missions' pictures (`img/`: title, fly, tycoon, missions, `m-<id>` and the list's small `s-<id>`) are
  taken in the game in photo mode: `node tools/pictures.mjs <names>` (its `SHOTS`: aircraft, light, weather, camera; `--try`
  for a small quick one). A new mission needs a shot there. They were drawn without map tiles, so they look up at the sky
  or fly over clouds; with a graphics card and the internet they may show the ground too. `tycoon` comes from
  `tools/pictures.html` (the real 2D map). `FG.modes.pic(name)` gives a picture's address.
- Replays (`fly/src/replay.js` `FG.replay`, the list `fly/src/flights.js`): `pilot.js step` calls `rec` after each frame flown. Curves
  (`OWN`, `MORE`: numbers of the flight's state) go into typed arrays, everything that changes now and then into a tree (`slowly`:
  `NOW`, damage, warnings, `FG.systems.S`, `FG.fmgc.F`) of which only the changes are kept. Playing, `s.rp` is set and `place(t)` fills
  the state in instead of the physics, so whatever draws or sounds from `s`, `FG.systems.S` or `FG.fmgc.F` works by itself. Something
  new that is drawn or heard from another place needs a line in `OWN`, `MORE` or `NOW`; a new thing worth a mark on the timeline a line in
  `edges` or a call of `FG.replay.event`. Code that acts while flying (keys, timers) must stay still when `FG.pilot.replaying`.
  Looks that run by the clock take `FG.pilot.clock(now)` (view3d.js does), so they stop, slow down and go back with it.
  `G.replayTime` is the game time of the sun and weather then. Raise `FORMAT` when old recordings can't be played any more.
- One look, two apps: the Rust app's menu (its `src/home.rs`, `src/style.rs`) is this one again and builds in
  `css/style.css` and `css/themes.css` (the colour variables), `fonts/`, `img/` and `fly/src/data/missions.js`. Keep the
  variables' names and formats (`#hex`, `rgba()`), and change a menu page in both. Selected things take `--accent`, stars
  `--gold`, corners `--round`, text `--font`: no colours of a page's own.
- `js/modes.js` counts the missions and the aircraft for the menu (`MISSIONS`, `AIRCRAFT`); `FILMS` says which modes have a
  film (the career has only its picture so far, `img/career.webp`).
- The menu's films (`img/<mode>.mp4`): `node tools/videos.mjs` (H.264 without B-frames, or the Rust app can't play them).

## Every push

- Run the smoke test first: `node tools/smoke.mjs`. Push only when it ends with `✓ smoke test passed`.
  See "The smoke test" below.
- `index.html` loads every CSS/JS file with `?v=<timestamp>`. Bump all of them (sed the `?v=`) on
  every push, or browsers mix the new page with old cached files. ES modules imported by other modules
  (`./models3d.js`, `./livery.js`, `./gear3d.js`) get theirs through the import map in index.html: a new
  module imported that way needs an entry there too, or its changes don't reach players for a while.
- When a ROADMAP.md item gets built, tick it and move it to the `## Done` section.
- Keep README.md current when gameplay or controls change.

## The smoke test

`node tools/smoke.mjs` (from the repo root) plays the game in headless Chrome for about 2 minutes:
- **Setup:** it serves the repo on a free port, starts a new airline and flies two planes on a timetable.
- **Sections and time:** it runs at full speed while opening every section, then plays 30 more game days.
- **Airport editor:** it adds a stand, then deletes part of a made-up layout and undoes it.
- **3D and saving:** it opens the 3D view and follows a plane, then saves and reloads.
- **What fails it:** any script error, `console.error` or missing game file. Map tiles or CDNs that are
  slow or down only print `⚠` warnings.

- Needs Node 22+ and Chrome or Chromium (`CHROME=/path/to/chrome` if it isn't found). Its ports are
  random and its Chrome is its own, so it never touches another session's server or browser.
- `✗ smoke test failed` lists each error with file and line. Fix them before you push. If the error
  comes from someone else's code, tell them (SendMessage, or the user) instead of pushing around it.
- A step that fails as `test stopped: …` is usually a test step that no longer fits the game (for
  example, a renamed button). Update `tools/smoke.mjs` in the same commit as the change that caused it.
- Adding a feature? Add a step for it in `tools/smoke.mjs`. Page code runs through `evaluate(fn, ...args)`,
  where `G` is `FG.game`. Use `waitFor(fn, ms, 'what')` to wait, `errors.push(...)` to fail and
  `step(...)` to log. Keep a run under the 6-minute limit.
- To test a change by hand, copy the script's server and CDP part to your scratchpad. Don't edit the
  shared test for one-off experiments.

## Code map and contracts

- `js/game.js` is the simulation and has no DOM. Its public object is `G`.
- `js/ui.js` holds the 2D map, sidebar, start screen and `FG.ui` hook. `js/planner.js` renders the
  Schedule, Slots and Airports sections.
- `js/view3d.js` is the 3D view (ES module, loaded `async`). It depends on
  `G.flightState(p, t)`, `G.flightTrack(p)`, `G.legTrack(type, from, to)`, `G.gateOf(code, planeId)` and
  `G.apronOf(code)`, so keep those signatures.
- Flight heights: `G.flightState` returns `altFt` above sea level, `fieldFt` (the runways' height there; the 3D
  view draws `altFt - fieldFt` above them) and `ground`. Tracks follow the ground from `js/ground.js`
  (`FG.ground`; `FG.terrain` is the 3D view's airport-site check) and the type's `G.perf(type)`; a flight takes
  as long as it really takes and waits at the gate (phase `boarding`) for the rest of its block time.
- Windows: `js/windows.js` (`FG.win.movable(el, handleSelector, key)` for a panel, `FG.win.open(key, opts)` for a
  new window); positions are kept in localStorage `flightgame.win.<key>`. `js/planewin.js` is the plane window
  (`FG.planeWin.open(id)`, from `ui.js selectPlane`) and the timetable window (planner's `editorHtml()`; clicks go
  to `FG.planner.action/change/input` as in the sidebar). Its camera is `FG.view3d.chase(container, id)` in
  view3d.js: a second small MapLibre map with its own plane layer (`chaseLayer`, models posed by `placeModel`).
- Plane stats (as OpenTTD's vehicle details): game.js keeps each plane's records in `p.stats` through `record(p, add, t)`
  (totals, `year`/`last`, 12 `weeks`, the 8 `recent` flights; `stats.profit` stays the sum of flight results).
  `G.planeStats(p)` is what the stats window shows (`FG.planeWin.openStats(id)` in planewin.js, drawn with
  `FG.ui.chart`). Anything new that earns or costs money for one plane should go through `record` too.
- `js/devtools.js` (F2) only uses public `G` methods (addPlane, crash, incident, infraOf,
  finishProjects, eventContext, refreshMarket). Keep those working.
- Leaflet is in the repo (`js/vendor/leaflet`, 1.9.4), not loaded from unpkg: when that CDN was slow or down the game
  hung on the loading screen for good. Only the optional 3D view and fonts come from CDNs. The inline script after
  `#loading` in index.html shows a Reload message when a game file fails or the screen is up for 30 s.
- Use `G.home()` and `G.bankruptcyLimit()`, not `C.startAirport` or `C.bankruptcyLimit`.
- For anything animated, use `FG.ui.time` (exact fractional game time), not `G.state.time`.
- The game ticks come from a worker's timer (ui.js `startTicks`), so the game runs on in a background tab.
  While `document.hidden`, `loop()` only advances the game: nothing is drawn and newspapers wait.
- 3D layers: over terrain, MapLibre paints each run of flat layers (fill, line, raster, hillshade, background) into a
  2048 px texture per terrain tile. `transformStyle` puts every flat layer first, so there is one run: a flat layer
  after a label, extrusion, circle or the planes costs another 22 MB per tile (six runs reached 2.6 GB low over the
  ground and iPhones reloaded the page; the smoke test checks the order). On touch devices `phoneDrapes` makes the
  textures 1024 px.
- Weather (looks only, flights never wait for it): the model is js/wxmodel.js (`FG.wxModel.sample(lat, lon, t, ctx,
  lite, elevM)`, `aloft`): the real climate (js/data/climate.js, 5° grid × 12 months, built by tools/build_climate.py
  from NASA POWER) plus weather systems (`REGIONS`: lows and tropical cyclones, spawned per 6 h slot by hash, cached
  per 10 min) and a texture noise drifting east by `G.WX_DRIFT`; or live (`FG.wxModel.mode = 'live'`, grids from
  Open-Meteo fetched by js/weather.js `liveTick`, `setLive`). The Rust app's src/weather.rs is the same model number
  for number: change both together and compare a few samples (its test `weather::tests::samples` prints them).
  Local weather: `base()` is the wide weather with a mesoscale noise (~70 and ~25 km: patches of cloud, rain and fog);
  single showers and storms are cells on a 0.55° grid (`FG.wxModel.cells(box, t, ctx)` → {lat, lon, r km, s strength,
  k grown 0…1, top}, living 150 min; `s >= STORMY` is a thunderstorm), `under()` the weather below one; `sample` joins
  both. `G.stormCells(box, t)` gives them to the drawing (2D lumps, view3d `putTower`, photo3d `towers()`): puffs never
  make towers themselves. A weather picked in the photo mode varies too (`FG.photo`'s `at(lat, lon)`, its own cells).
  game.js wraps it: `weatherAt(lat, lon, t, lite, elevM)` (storm events with `weather: 'storm'` or a "Storm …"
  label, placed winds), `G.windAt(lat, lon, t, altFt)`, `G.airportWeather(code)`; `windFrom(lat, lon, day)` is the
  day's runway wind (the model's surface wind averaged over four times of the day, kept per day; `G.liveArrived()`
  clears it once when real weather arrives). `G.flightState` returns `crab` (heading = track + crab: ui.js planePosition and view3d
  `attitude` add it), `windFrom`, `windKt`, `gusty`. js/weather.js draws it: `FG.weather.puffs(box, t, max)`, the 2D
  canvas (an `L.Renderer` in the 'clouds' pane, the "Clouds and weather" overlay = `FG.weather.enabled()`), the
  `#wx-fx` CSS overlay and chip; view3d.js draws the same puffs as one `THREE.Points` in planeLayer
  (`cloudPoints`/`updateClouds`: each puff a heap of flattened lumps, in rings out to the horizon when the view is tilted)
  and greys the sky (`skyOf` through `daylight3d`, map.setSky, no layers). Developer tools → Wind
  places winds by hand: `state.winds` via `G.placeWind/setWind/removeWind/clearWinds`; `placedWind(lat, lon)` blends
  them into weatherAt, windAt and `surfaceFrom` (what pickRunway uses); `G.windRev` keys the route-line tracks.
  Weather set by hand (the Weather window, F4, js/wxwin.js `FG.wxWin`): `state.wxAreas` via `G.placeWeather/setWeather/
  removeWeather/clearWeather`, handed to the model as `ctx.areas`; js/wxmodel.js `areaAt` (the strongest area at a
  place: its own patchy cover/rain, fog patches and storm cells on a 45 km grid, `areaCell`) is blended in `sample`
  (lite too) and `cells` (the model's cells under an area are left out). The Rust app has the same (src/weather.rs
  `Area`, test `weather::tests::areas` prints samples to compare) and saves the same `wxAreas` key.
- Time and the sun (game.js): the game clock (`G.state.time`) is the time at the home base. Every airport has its own
  local time from `js/data/timezones.js` (built by `tools/build_timezones.py` from GeoNames: UTC offsets in winter
  and summer and the days the clocks change; airports missing there take their nearest neighbour's): `G.utcOffset(code,
  t)`, `G.utcOf(t)`, `G.localTime(code, t)`, `G.fmtLocal`, `G.fmtZone`. `G.sunPoint(t)`, `G.sunAt(lat, lon, t, sp)`
  (elevation, azimuth), `G.daylight(lat, lon, t, sp)` (1 day … 0 night), `G.sunTimes(code, t)`. Timetables keep
  home-base times; `C.curfew` is local at the departure airport: `G.curfewOpen(code, t)`, `G.curfewOpensAt`,
  `G.aheadOf(code, t)` (minutes ahead of home, today's: timetable times are times of day), `curfewStarts` for the fit;
  the planner's first-departure slider is local at the first stop (`toLocal`/`toHome` in planner.js). Every time shown to the player is local at its airport (departures where they leave, arrivals where they land): `G.fmtAt(code, m)`, `G.fmtLegDep(dep, days, code)`, `G.fmtDue(t, code)`, `atClock` in ui.js; the planner's legs table is typed in local time; only the top clock and the day bars run on home time. js/daynight.js (`FG.daynight`) draws the night on the 2D map (pane 'night',
  under the game's layers; the "Day and night" overlay, `FG.daynight.enabled()` also switches the 3D night).
  view3d.js `daylight3d(map, layer, lat, lon, t, now, weather)` turns the planes' light by the sun at the view centre
  and, on a change, sets the sky (`skyOf(w, sun)`, from zoom 5), `fg-night` (zoomed out: an image of the night side
  of the world, `nightImage`; from zoom 7-9 `fg-night-local`, one darkness from the centre's sun),
  `fg-taxi-lights`, `terminalColors(night)` and every other extrusion's colour, and `map.setLight`. Runway, approach
  and tower lights: js/airportlights.js (`FG.airportLights.of(code)`: every light's spot, colour, size, the way it
  faces, kind; approach systems by `system(len, size)`, no open data has them) and view3d.js `lightsLayer` (custom
  layer 'fg-lights' before the planes, and 'fg-chase-lights' in the plane window's camera): one `THREE.Points` per
  airport in `lightsWanted` (up to `LIGHTS_MAX` round the view centre from `LIGHTS_MINZOOM`), heights from
  `FG.flat.heightsAt`, never under a few pixels so they show from far off, tested against MapLibre's depth (terrain
  and buildings hide them), lit by each airport's own night (and fog); flashers and the beacon keep it drawing. Aircraft lights
  are `navLights(type, model)` (points read off the model, `navSpotsOf`), switched by phase in `setNavLights`. Each
  aircraft and cloud is dimmed for the light where it is (livery.js OWN_UNIFORM `livLight`, set in `placeModel`; the
  clouds' `lit` attribute): never light the whole view from its centre (zoomed out that lit New York at night).
- Sound (js/sound.js, `FG.sound`, off until turned on; prefs in localStorage `flightgame.sound`): Web Audio voices
  made up as they play. No recordings now (the ElevenLabs ones were removed): `RECORDINGS`, `BANKS` and `BED` are
  empty; new ones go in `sounds/` (16 kHz mono WAV: an MP3's lead-in silence would stutter in a loop). The jets' rumble, roar and screech come from `BANKS` (several takes each,
  loaded when a voice first wants one: `takeBuf`; `takeOf(pr, M, bank)` is the mixer's pick, parts `PICKS`
  bassSound/roarSound/screechSound, or 'auto' by the type's name hash, old jets from the `for: 'old'` screeches; a
  new pick rebuilds the voices playing, `remix`/`again`; a screech take's `hz` is its pitch). The screech plays through
  the grain player `js/grains.js` (AudioWorklet 'fg-grains', loaded in `build` from `GRAINS_URL`; `screechPlayer`/
  `screechRate`, params pitch and speed, `GRAIN` options; `FG.sound.grains` says it loaded), so the mixer's
  screechPitch and screechSpeed act apart and at once; without a worklet the take loops at one rate (both together).
  Don't stretch takes by WSOLA again: slowed down it locked onto the steadiest tone and droned. Keep screech takes
  broadband (spectral flatness well above a steady tone's 0.03): the user hears tonal takes as drones. `far` (a distant
  airliner's wash) takes over from the made-up voice between `FAR` metres (`FAR_LEVEL`), `start` (not a loop) plays
  once over a jet's made-up start (`oneShot`, `START_LEVEL` × the style's whine). `load` brings each in after the
  first click and rebuilds the voices; made up until then or if it fails (`FG.sound.recorded` lists what loaded).
  ▶ Preview has a 'far' part (heard from 6 km, made louder); `preview({ d })` hears it all from d metres. `engines(p, t)` says
  what a plane's engines do from its `G.flightState` phase and the game clock (start over `START` game minutes from the pushback, the levers by phase, run-down after `land`
  from `p.readyAt - G.turnaroundMin`), smoothed in game time (`SPOOL`). `listener()` is where it is heard from: the
  3D camera (`cameraAt`: back from the centre by the tilt, up from `map.getCenterElevation()`; MapLibre 6 has no
  getFreeCameraOptions), the fly-by spot, or above the 2D map's centre (`mpp * 60`); the followed plane
  (`v3.follow`, `FG.ui.following`, `FG.planeWin.id`) is heard as from close by. `pick` gives the `VOICES` loudest
  planes a voice (4×/s), `play` sets them (20×/s). Roar and air are pink noise, rumble the recording (white noise filtered
  sounded like static to the user); whines stay within about an octave (high pitches while throttling bothered
  them); a low shelf adds bass. `FG.sound.spectrum()` measures centroid, flatness, hiss (hf) and bass (one reading of
  noise jumps about: compare `await FG.sound.spectrumOver(n)`, the median of n). The smoke test runs Chrome with
  `--autoplay-policy=no-user-gesture-required` and `--mute-audio` (measured, never heard on the speakers: test
  silently), reads `FG.sound.meter()` and fails on hiss.
  Styles (`STYLES`: standard, deep, open, soft; `FG.sound.set({ style })`) are the same voices with other numbers,
  read when a voice is made (`v.S`; a new style rebuilds the playing voices, `restyle`). ▶ Preview (`FG.sound.preview()`,
  `DEMO` segments, `demoTick`) plays a made-up flight on its own voice through the same `sound()` as the game's planes,
  paused or not; `FG.sound.preview({ kind, from, hold })` holds a segment to measure it (the smoke test does).
- 3D cameras (view3d.js): following, `v.cam` is 'chase' (`chaseTick`; a drag turns it round the plane through
  `v.orbit`, MapLibre's own dragging is off while following), 'flyby' (`flybyTick`, spot in `v.flyby`) or 'wing'
  (`wingTick`, spot in `WING_CAM`). Keys V/B/N and `camera(mode)`. Fly-by and wing place the camera with
  `map.calculateCameraOptionsFromTo` (pitch up to 175, roll), and draw the followed plane at real size, always posed.
- 3D ground: `setSatellite(on)` in view3d.js (🛰 button, and ui.js `setBasemap` through `FG.view3d.setSatellite`:
  Settings → Map style sets 2D and 3D) switches the satellite layer, the map layers under it (`v.underSatellite`) and
  the background (`LOADING_GROUND`, dark, where pictures are still loading) on the 3D map and the plane windows'
  cameras. The 3D buttons sit at the bottom centre: top left, the plane window covered them.
- 3D terrain at airports: js/flatground.js (`FG.flat`) levels it. view3d.js `demSource` points the terrain and
  hillshade sources at `fgdem://` (`FG.flat.protocol`): tiles from zoom 11 on with an airport in them come back with
  its area (runways + strips, taxiways, aprons, buildings, closed over 400 m gaps) set to a robust plane through the
  ground there, tilt capped (`MAX_TILT`), feathered back over 300 m. Mapterhorn's heights are partly older than the
  airports (Istanbul: open-pit mines, 120 m up and down under the runways) and partly surface models (buildings,
  trees). `REAL` lists the airports whose runway really slopes (only smoothed). Planes' heights in the air come from
  `FG.flat.heightsAt` (view3d `groundOf`), so they match the drawn ground. When an airport's runways/layout change,
  `relevel()` (from refreshGates) rebuilds it and reloads the terrain tiles (`setTiles` with a new `?r=`).
- Moving parts (looks only), in the livery's vertex shader (js/livery.js `VERT_BODY`): the wings bend by `livFlex` (tip
  rise in half spans); vertices with the attribute `livHub` (x, z of a hub, 1; `markEngines`: propellers are thin pieces
  in front of the engines, grouped, turning round the middle of their vertices; a jet's fan is `spinFans`: the widest
  round ring of flat parts inside each engine's cowlings, or the meshes named in `FAN_MESH`) turn by `livSpin`; `livSurf` (kind 1 aileron, 2 flap, 3 elevator,
  4 rudder, hinge y, z; `markSurfaces`: wing and tailplane read in strips across the span from flat faces, split at the
  empty gap between them, hinge lines interpolated over strips without vertices; the tailplane (at the height of most
  flat area behind the gap) and the fin again as straight edges from their faces, `edgeLines`, and their faces cut
  along the hinge, `cutAlong`, since coarse models have no vertex there) turns by
  `livAil`/`livFlap`/`livElev`/`livRud`. Flaps are cut out of the wing's geometry (`cutFlaps`: two straight parts
  fitted to the strips, none behind nacelles that reach past the trailing edge, none on a delta; their vertices are
  their own, `livSurf.w` = flap chord, 0 for the old uncut kind) and slide back and down as they turn; FRAG_BODY
  paints them in the wing's livery with darker seams (`vLivFlap`, `livFlapSpan`). Slats (`SLATS` per model, the A320's
  and A320neo's): `cutSlats` cuts the leading edge off (none at the pylon; `detach` gives them vertices of their own),
  marked as kind 2 with a negative `livSurf.w`; the shader runs them forward and down whenever the flaps are out (18°
  to 27°, no uniform of their own). Gear doors (gear3d.js): a bay's long front doors are shut again once the gear is
  down (`transit`), the short rear ones stay open. Thrust reversers: `markEngines` makes
  each jet engine from its cowlings (overlapping ones, and pieces in line behind each other; only round ones with a
  fan or core inside and about the biggest size: not the A350's wing tip) and gives
  their vertices `livEng` (axis x, z, radius, 0 at the lip .. 1 at the exhaust) and `livEngL` (length; a nacelle
  with two engines side by side, Concorde's, gives each round nozzle at its back instead, looked up by `own` box);
  `scene.userData.revX` lists the engines' |x|. `cutSleeves` cuts each engine's outer skin round at the sleeve's front
  edge and the rear part again along four doors' sides, doubling the vertices on the cuts with a band of faces between
  (zero wide while stowed): `livSleeve` (how far a vertex slides back) and `livDoor`. Without the cuts the coarse cowls'
  faces stretched and the opening covered most of the engine (the user: "a black strip WAY too long"). The shader moves
  them by `livRev` (0..1) as `livRevKind` says (1 sleeve slides back, 2 four doors swing out about their front edge,
  3 two buckets close behind the exhaust) on the engines `livRevX` picks; the opening is painted dark (`vLivRev`),
  ribbed for a cascade. Each type's kind is `FG.data.reversers` (js/data/reversers.js,
  `reverserOf`, `reverserText`); view3d.js `reverserUniforms(type, scene)` and `revTarget(pose)` (touchdown to 60 kt),
  sound.js `profile().rev` (`FG.data.reverseShare`: share of the thrust that reverses) and `.flat`; game.js
  `brakeDecel(type)` (1.25 m/s² brakes alone .. 1.6 all reversed) sets the landing run (`stopM`), so the exit taken. These `OWN_UNIFORMS` are per material: each drawn aircraft gets its own copies
  (view3d.js `ownMaterials`), set in `placeModel` from `wingFlex`, `propRate` and `surfaceAngles` (the elevators are
  pulled for the rotation, the climb-out, the flare and the nose wheel coming down, besides following the pitch rate). The fuselage width
  (`measure`) falls back to `FG.data.modelSize` where nacelles reach forward (DC-3, Ju 52, Twin Otter).
- Liveries: `FG.liveries` (js/data/liveries.js): `all()`, `find(id)`, `of(p)` / `FG.livery(p)` (a plane's own
  `p.livery`, else the airline's `state.livery`), `key(l)` (id@rev: what painted models, pictures and icons are cached
  under; a design saved again gets a new `rev`), `library` (own designs and downloads, localStorage
  `flightgame.liveries`), `use(l)` (copies a non-built-in one into `state.liveries`, so the save carries it). Draw a plane
  with `FG.livery(p)`, never the airline's livery alone: view3d `planeModel(type, livery)`, `FG.planeShots.get(type,
  livery)`, `FG.planeIcons.get(type, livery)`. js/liverywin.js is the window (F7); `models3d.js paintFresh` paints
  the designer's draft without caching. The Rust app reads `FG.data.liveries` from this file when it builds
  (github.com/lianhirter-arch/flightgame-rust, src/view3d.rs): keep it a plain literal.
  Materials: a livery's `finish` (gloss, metal, wingGloss, wingMetal, bellyGloss, bellyMetal; js/livery.js `FINISH`
  defaults, `finishUniforms`) sets the shader's `livRough`/`livMetal` per part (body, wing, belly, stripes and titles,
  lips and nozzles bare metal, glass); they replace `roughnessFactor`/`metalnessFactor`. There is no environment map:
  `livEnv` adds a blurred sky-over-ground reflection by roughness (that is what makes metal and gloss show). The planes'
  layers draw with an identity view matrix (MapLibre's matrix is the projection), so three's view direction is wrong
  there: view3d.js sets the eye with `eyeFrom(projectionMatrix)` before each render and `eyeFrom(null)` after
  (`livViewDir`). Also `finCap` (a fin tip in another colour), `finFrom` (where the fin colour starts), `wingletMark`
  (the cross on SWISS sharklets), `titleFont`/`titleSpacing`. The A350-900 has its own model (`a359-9`, real fans and
  cockpit windows); the other A350s keep `a359`.
- Landing gear (js/gear3d.js, view3d.js `gearFor`/`oleo`): `setGear` folds it, `setBogies` tilts the bogies, `setOleo`
  slides each leg's piston and wheels (the 'slider' group; the torque link 'link' is posed from its pins, `poseLink`).
  `scene.userData.oleo` (metres: strokes, bogie, nose arm, main wheel spots) drives view3d's `oleo()`: damped springs
  in real time (`OLEO`), paused with the game, so a touchdown looks the same at any game speed. `tyreSmoke` puts a
  `THREE.Points` puff batch on the plane at touchdown (in the touchdown spot's frame; `smokeTick` ages it).
- Landing gear with real doors (js/gearrig.js; types in `FG.data.gearRigs`, js/data/models.js: `FAMILY` has the sizes, in
  metres; everything else keeps gear3d.js' simpler gear). `addGear` hands over to `addRig`; `setGear`, `setBogies` and
  `setOleo` do too for such a gear (`isRig`). `Skin` holds the painted triangles near the gear, `Cutter` cuts the door
  holes and what lies inside the bays out of them, `Builder` makes the parts; the cut geometries and the 'rig' group are
  built once per gear and model (`built`), never written into the model's own geometry (other types share it).
  The doors' outsides are meshes of the model's own faces with all their attributes in the livery's material
  (`userData.skin`), so they wear any livery; they and the seals (`keep`) are always drawn, the rest only while the gear
  isn't up. The motion is all in userData, for the Rust app does the same sums (src/browser_pose.rs `DoorGear`:
  change both together, then export the models again): `hinge` + `keys` (gear position, angle, …; `by`: driven by a
  leg), `act` (a cylinder between two points), `bar` (two arms and a knee), sliders (`dir`, `ext`), bogies (`tilt`).
  Gear position 1 is down with the big doors shut, 0 up with all shut. A model whose wells are open or whose doors
  are painted on is mended first (`mend`: the A350-1000's). To add a type, measure where the belly fairing meets the
  wing (`root`) and where the main legs' tops are (`main`), and look at it from below at 1, 0.5, 0.2 and 0.
- Photo mode (F9): js/photo.js (`FG.photo`: the mode, panel, camera, saving; a classic script) and js/photo3d.js (the High/Ultra
  renderer, a custom layer added last in view3d.js: takes the finished canvas' colour and depth and draws sky, volume
  clouds, shadows, haze and grading over it, one sample more per frame while `st.ref` (camera, scene, planes) stays the
  same). While `photoOn()` nothing in 3D may move by the clock: use `animNow()` instead of `performance.now()` for
  looks, or the picture never finishes. `G.sunTime` and `G.photoWx` override sun and weather for drawing only and
  must be null outside. `fineGround`/`PHOTO_LOD` give it sharper ground. The flying page
  has it too: `FG.pilot.hold(on)` makes its flight wait, `pilotPose()` keeps the pose, and the flight deck, drawn after
  the photo, gets the same look from `photoRenderer.grade()`.
- 3D only repaints while something moves. Anything new that animates in 3D must trigger a repaint
  itself.
- Airport layouts: 116 airports have files in `js/data/layouts`. Every other airport is read from the
  OpenFreeMap vector tiles by `js/osmairports.js` and cached in IndexedDB (`js/idb.js`, loaded once at
  start so `FG.layouts.get` stays synchronous). Bump `FORMAT` in `js/layouts.js` when the reader changes.
  localStorage is for the save game and settings only: don't put big caches there. Don't depend on the Overpass API at runtime, because it
  was unreliable.
- Airport editor (F3): `js/airportedit.js` edits airports and `js/fixes.js` applies the saved fixes
  (`js/data/fixes.js`). Saving goes through `tools/serve.py`, which `./play.sh` starts. Where too little is
  mapped, game.js `apronOf` makes a layout up. The editor lists those parts too (`madeUp(code)`): the first
  change turns them all into fix ops, so a made-up apron can be deleted. Never let an airport lose its last
  stand: the game would make it up again.
- Build mode (the player's airport building): `FG.airportEdit.build(code)` opens the same editor with
  `ed.player` set. It has no popups: `showPopup` and `banner` draw the panel instead (`playerPanel`, tools in
  `TOOLS`/`BUILD`, map clicks in `buildClick`, what is selected or going on in `buildContext`); building never
  calls the map-data lookup (`auto`), so it can't replace anything. Runways and terminals are placed whole
  (`ed.place`, `placeAt`/`placeHtml`/`terminalPlan`) and ordered as construction: `G.orderRunway(code, r)` (project
  kind 'runway' with `geo.runway`) and `G.orderBuild(code, ops, info)` (kind 'build': its ops join
  `FG.fixes.player` when done). New airports are sites (`a.site`): `layApron` gives them only what the player built
  (`emptyApron` before that, nothing made up), `G.siteChecklist(code)` and `G.openAirport(code)`. Its ops go to `FG.fixes.player` (kept in `G.state.airportOps`, handed over by
  `G.registerBuilt` on every new or loaded game), never to `js/data/fixes.js`. `FG.fixes.ops(code)` is still
  the developer fixes only; `FG.fixes.all(code)` is both, and that is what the layouts get. No runway ops in
  build mode: runways are construction placed by the player (`connectRunway` adds their taxiways as player ops
  where the airport has a layout of its own; `placeRunway` only serves old games' runway projects). Prices: `C.airports.build`,
  charged in `commit` through `G.payForBuilding`. The first change at a made-up airport adopts the whole
  made-up layout (else the airport would be left with only the new piece).
- 3D building looks: `js/facades.js` (`FG.facades.parts(b, roof, toward)`) splits each terminal, hangar, car park
  and other building into extruded parts in metres (walls, parapet, roof slab, window bands, mullions, glass
  fronts, landside doors, hangar doors facing the apron); view3d.js draws them in the `fg-terminals` layer with
  `col`. Roof colours are read off the Esri photo per airport (`roofsOf`, through `FG.taxiFit.photo(pts, pad, z)`
  at z17-15) and kept in IndexedDB (`flightgame.roofs2.<CODE>`). MapLibre extrusion patterns change size with the
  zoom, so they aren't used.
- Runway choice: `pickRunway(code, day, need, pick)` in game.js (auto: the shortest that fits within 45° of the
  wind). A plane's choices are `p.runways[code]` (a `runwayKey`, `G.setRunway`, `G.runwayChoices`); a flight copies
  them into `f.rw` when it starts (`G.legRunways(p, from, to)`), so changing them never moves a flight already under
  way; only one still boarding at the gate takes them at once (`G.runwayTakes(p, code)` says which). The flight track
  cache key includes `f.rw`. Route lines pass the choices to `G.legTrack(type, from, to, rw)` (rw optional).
- Crossing runways: `G.runwayCover(r, others)` says where other runways lie on a runway; ui.js `drawRunway` and
  view3d.js `runwayPaint` leave their lines and paint out there.
- Taxiway widths: a taxiway fix op may carry `w` (metres). fixes.js puts it on the line (`line.w`), and
  `G.taxiwaysOf` / `G.drawnTaxiways` pass it on, so 2D and 3D draw that width (default 23 m at size ≥3, else
  15 m). `js/taxifit.js` (`FG.taxiFit.fit(line, { keep })`) reads the Esri satellite picture across the line,
  recentres it and measures the paved width. The editor runs it on every taxiway drawn there and with "Fit to
  satellite"; there is also a width field.
- Airport checklist (F8): `js/airportcheck.js`, marks in `js/data/checks.js`. When you check airports, take
  them from `node tools/checks.mjs next` and mark each with `node tools/checks.mjs mark CODE --note "what you
  checked or fixed"` (blue). Never mark an airport good (green): only a person approves.
  The tools for looking, fixing, tidying and pushing are in `tools/agent/` (see its README.md). Push after every
  2 airports (the user asked for that).
- Bug reports (F5): `js/bugreport.js` (loaded right after config.js, so it catches script errors from the start;
  `FG.bugs.details()` is the report's details block). Reports go to GitHub issues (`FG.fixes.github.createIssue`),
  to `BUGS.md` via `tools/serve.py` POST /__bugs, or to GitHub's new-issue page. Look in `BUGS.md` and the repo's
  issues for open bugs, and delete a `BUGS.md` entry once it is fixed.
- Parking: a stand's point is where the middle of the plane parks. `gateOf(code, planeId, type)` moves the plane back
  along the stand line (`parkBack`, kept per apron and type) until its nose is `NOSE_GAP` (4 m) short of the nearest
  wall ahead (terminal, hangar, other buildings on the ground; not jet bridges, roads, roofs), and shortens its
  pushback by as much (never under 15 m), so flights still start and end there. The smoke test checks Zurich.
- Planning uses timetables only (`p.schedule.legs`). Slots are shared, and one slot equals one stand.
- Ultra long-haul timetables: `p.schedule.days` > 1 (missing = 1, a daily one). Then `leg.dep` counts minutes from the
  start of a round (0 … days × 1440, rising leg by leg; a daily one keeps the time of day) and `schedule.offset` says
  where the plane's rounds start (`G.anchorRound`, on saving and starting). Every timetable call takes `days`
  (`checkTimetable`, `setTimetable`, `groundTimes`, `slotFit`, `timetableSlots`, `crewsFor`; slotUsage's `draft.days`);
  departures come from `legDue` (game.js), never from `nextAt(dep)` alone. Built by `G.buildLongTimetable`, round length
  `G.cycleDays(type, legs)`, offered only where `G.ultraCapable(type)` (the planner's 🌏 checkbox, `draft.ultra`).
  Show departures with `G.fmtLegDep(dep, days)` ("day 2 06:00") or `G.fmtDue(schedule.due)`.
- The home base parks your planes off the stands: `G.parksAtBase(q, code)` (at `G.home()`, no running timetable) keeps
  them out of `staysUntil`, `slotFreeAt`, `slotOccupants` and `slotUsage`, so a plane can always be sent home and a
  parked one never blocks the slot (a friend's 787 got stuck in Las Vegas when Zurich's one small slot was taken).
  Elsewhere a plane needs room: `G.roomReason(type, code, planeId)` (a slot of its class not filled by parked planes),
  used by sendPlane and the market's deliveries.
- Crews: a timetable with more than `C.crewMaxDutyMin` block time a day gets `C.crewsMax` crews (`crew.sets`,
  `G.crewsFor(type, legs)`, set in setTimetable/clearTimetable, paid through `G.crewWeekly`); a rested crew always
  flies one leg however long. One round of a timetable, turnarounds included, still has to fit into a day.
- Stand classes (game.js): `typeClass(type)` from `FG.data.looks[type].span`; `classifyStands` sets `st.cls`/`st.room`
  on every apron once (apronOf wraps layApron). Slots by class: `G.mySlotClasses(code)` (`state.slots[code].byClass`,
  guessed for old saves), `G.slotTable(code)` { cap, mine, held, free }, `G.leaseSlot(code, cls)`, `G.dropSlot(code, cls)`;
  checks go through `slotsFit(have, needs)`. `airportSize` is the derived size (demand, fees, map);
  `baseSize` is the data's (+ old terminal levels) and is what layouts are generated from: use it in apronOf and
  anything apronOf calls, or the size and the layout call each other.

## What the user wants

- Airports should look just as they do in real life, not the same everywhere.
- The exact-dimension 2D hangar drawings were stopped on purpose. Don't resume them unprompted. Real
  3D aircraft models will come later and will replace `planeModel()` in view3d.js. Unfinished work
  is kept in `~/dev/Flightgame-hangar-wip`.

## Testing

- The smoke test (above) is the minimum before every push.
- `node --check` misses runtime errors such as undefined variables after a merge. Load the page.
- Copy the project to your scratchpad and inject a test script. Replace the full `<script src=...>`
  tag, because a loose sed on `t.js` also matches `aircraft.js`. Serve it with `python3 -m http.server`.
- Other sessions use test ports 8790–8793. Pick a free high port (`ss -ltn`) and start the server with
  `run_in_background`, because a server in a subshell dies. Don't `pkill -f "http.server ..."`: it
  matches its own shell.
- Headless 3D with the real GPU (60 fps):
  `chromium --headless=new --enable-gpu --use-angle=gl-egl --ignore-gpu-blocklist`.
  Swiftshader only reaches about 1 fps.
- For timing, drive chromium with `--remote-debugging-port` from a Node script (Node has a built-in
  WebSocket). `--dump-dom` with a virtual-time budget hides CPU cost. Give every headless run a kill
  timer.
- For phone layout tests, use CDP `Emulation.setDeviceMetricsOverride` (mobile) +
  `setTouchEmulationEnabled` + `Input.dispatchTouchEvent`. The phone layout applies at ≤640 px wide.
- The Chrome extension's tab can sit in a hidden window, where rAF and timers pause. Use it to check
  how 3D looks, not for timing.

## Status page (flightgame-hub)

https://noname-ch.github.io/flightgame-hub/ lists which app (web game, Fly, Rust app) has which feature, and every
aircraft by category. Its data is `board.json` in noname-ch/flightgame-hub (clone it next to this repo as
`flightgame-hub`). Read its CLAUDE.md once. In short:
- At the start of a session, check what people asked for on the page: `../flightgame-hub/tools/board.py requests`
  (GitHub issues labelled `request`; each names a feature and an app). Take the ones for this repo when the user
  agrees, and close them when done.
- When you start a feature here, set its cell to `doing`; when it is pushed, `done`
  (`tools/board.py set "<row>" <web|fly|rust> <state>`, then commit and push the hub). Add a row if there is none.
- The page is public: plain feature names only, no hashes, paths or private details.

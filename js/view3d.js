// 3D view: MapLibre globe with terrain and 3D buildings, aircraft drawn with three.js.
// Toggled with the "3D" button (or V). Reads the game state directly; selection goes through FG.ui.
// The aircraft are glTF models from models/ (see js/data/models.js); types without one use the placeholder.
import * as maplibregl from 'maplibre-gl';
import * as THREE from 'three';
import { loadModel, modelSize, facing, patchFacing } from './models3d.js';
import { setGear, setBogies, setOleo, setGearDetail } from './gear3d.js';
import { waterLayer } from './water3d.js';
import { photoLayer, VOLUME_ZOOM } from './photo3d.js';
import { inPart, regTexture, eyeFrom } from './livery.js';
// The A350s' 3D flight deck lives with Fly it yourself (github.com/noname-ch/flightgame-fly, src/cockpit3d.js): that
// page sets FG.cockpit3d. The game itself draws no cockpit.
const cockpit3d = {
  has: (type) => !!(FG.cockpit3d && FG.cockpit3d.has && FG.cockpit3d.has(type)),
  draw: (...a) => FG.cockpit3d.draw(...a),
  get EYE_X() { return FG.cockpit3d ? FG.cockpit3d.EYE_X : 0; },
};

const G = FG.game;
const D = FG.data;

const PREF_KEY = 'flightgame.view3d';
const EARTH_R = 6371008.8;
const EARTH_CIRC = 40075016.686;
const PLANE_PX = 30;            // on-screen length of an aircraft when zoomed out
const SHARE_DEPTH_ZOOM = 13.5;  // from here in planes are drawn at about their real size and share MapLibre's depth
const COLORS = { own: '#007aff', other: '#8e8e93', home: '#34c759', selected: '#ff9500', route: '#007aff', ferry: '#af52de' };

const v = {
  on: false,
  map: null,
  ready: false,
  follow: false,
  cam: 'chase',        // while following: 'chase' (V, turn round it by dragging), 'flyby' (B) or 'wing' (N)
  orbit: { yaw: 0, pitch: null, base: null }, // chase camera: angle to the plane's heading, tilt, eased heading
  flyby: null,         // fly-by camera spot { id, lat, lon, alt, min }
  wingSide: -1,        // wing camera: -1 left wing, 1 right
  satellite: false,
  planes: {},          // id -> { obj, world: Vector3, lngLat }
  sig: { airports: '', routes: '', gates: '' },
  gatesDirty: true,    // map moved: rebuild the aprons in view
  clock: { time: -1, at: 0 },
};

// The photo mode (js/photo.js, its renderer js/photo3d.js): `photoOn` while it is open (the game stands still, the planes
// are drawn at their real size, nothing animates), `photoHq` while its renderer draws its own sky and clouds.
const photoOn = () => !!(FG.photo && FG.photo.active);
const photoHq = (map) => photoOn() && map === v.map && FG.photo.s.quality !== 'game' && map.getZoom() >= VOLUME_ZOOM && !photoRenderer.st.error;
// (what flashes, flows or turns by the clock: stopped there)
const animNow = () => (photoOn() ? FG.photo.frozenAt : performance.now());

function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { return {}; }
}
function savePrefs() {
  try { localStorage.setItem(PREF_KEY, JSON.stringify({ on: v.on, satellite: v.satellite })); } catch (e) { /* private mode */ }
}

// ---------- flight position ----------
// Game time with a fraction, so planes move smoothly between the 100 ms game ticks.
// The time this frame is shown at: the frame's own timestamp (the same for everything drawn in it, and
// evenly spaced with the screen's refresh), not the moment the code happens to run.
const frameNow = () => (document.timeline && document.timeline.currentTime != null ? document.timeline.currentTime : performance.now());
function smoothTime(at) {
  if (at != null && FG.ui && FG.ui.timeAt) return FG.ui.timeAt(at); // game time at that moment, from ui.js
  if (FG.ui && FG.ui.time != null) return FG.ui.time; // exact fractional game time from ui.js
  const s = G.state;
  const now = performance.now();
  if (s.time !== v.clock.time) { v.clock = { time: s.time, at: now }; }
  const speed = FG.ui ? FG.ui.speed : 0;
  return s.time + Math.min(now - v.clock.at, 150) * speed / 60000;
}

const CRUISE_M = { turboprop: 7000, regional: 10000, narrowbody: 11000, widebody: 11500, classic: 9000 };

const DEG = Math.PI / 180;
const wrap180 = (d) => ((((d % 360) + 540) % 360) - 180);
const AIRBORNE = { climb: 1, cruise: 1, descent: 1, approach: 1 };
const ROTATE_DEG = 8; // nose up at lift-off
// Nose up at touchdown (degrees): the plane flares onto its main wheels and holds the nose wheel off a few seconds.
const TOUCH_DEG = { turboprop: 3, regional: 5, narrowbody: 5.5, widebody: 5.5, classic: 4 };
const FLARE_FT = 120; // the nose comes up from here down
const smooth01 = (x) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
// The last metres before touchdown, drawn: the track comes down its glide path all the way to the runway, but
// a plane flares and sinks onto it slowly, so over the last SINK_M metres it is drawn coming down a little faster
// at first (a quarter more at most) and at a quarter of its sink rate at the end, onto the same touchdown point.
const SINK_M = 15;
function flaredM(m) {
  if (m >= SINK_M) return m;
  const u = m / SINK_M;
  return SINK_M * u * (0.25 + u * (1.5 - 0.75 * u));
}

// Planes drawn shorter than this (pixels) get no landing gear drawn.
const GEAR_PX = 45;

// The landing gear (js/gear3d.js): down on the ground; after lift-off it folds away between 300 and 700 ft,
// on the way down it comes out between 2200 and 1800 ft. From the height, so it moves at any game speed.
function gearFor(e, pose) {
  const gear = e.obj.userData.gear;
  const st = pose.st;
  if (!gear) return;
  if (pose.pilot) { setGear(gear, pose.pilot.gear); return; } // (flown by hand: Fly it yourself, flightgame-fly)
  const agl = st ? (st.altFt || 0) - (st.fieldFt || 0) : 0;
  let f = 1;
  if (pose.flying && (!st || AIRBORNE[st.phase])) {
    if (!st || st.phase === 'cruise') f = 0;
    else if (st.phase === 'climb') f = 1 - (agl - 300) / 400;
    else f = (2200 - agl) / 400;
  }
  setGear(gear, Math.max(0, Math.min(1, f)));
  // too small on the screen to make out (zoomed out): not drawn at all, it only costs draw calls
  setGearDetail(gear, e.pxLen ?? 1e4, GEAR_PX);
  // a tail-wheel aircraft sits nose up on the ground and flies level
  if (e.obj.userData.sit) gear.parent.rotation.x = f >= 1 && pose.altM < 1 ? e.obj.userData.sit : 0;
}

// Flight attitude from the track around time t: heading along the actual motion (so corners are
// flown as curves), bank from the turn rate, pitch from the climb or descent angle, plus the
// rotation at lift-off and the flare before touchdown. Angles in degrees.
function attitude(p, st, t) {
  const dt = 0.12; // game minutes either side
  const a = G.flightState(p, t - dt);
  const b = G.flightState(p, t + dt);
  const moved = G.distanceKm(a, b) * 1000;
  let heading = st.heading || 0;
  if (st.phase !== 'pushback' && moved > 3) heading = G.bearing(a, b);
  heading += st.crab || 0; // crabbing into a crosswind (G.flightState; straightened out before touchdown)
  const vMs = st.speedKmh / 3.6;
  const pf = G.perf(p.type);
  const vLift = pf.vLof; // the type's lift-off speed
  const agl = st.aglM != null ? st.aglM / 0.3048 : (st.altFt || 0) - (st.fieldFt || 0); // above the runways (ft)
  // (a very long fuselage rotates and lands flatter, or its tail would strike the runway: looks.js `rotate`)
  const rotate = (D.looks[p.type] && D.looks[p.type].rotate) || ROTATE_DEG;
  const touch = Math.min(rotate, TOUCH_DEG[(D.aircraft[p.type] || {}).category] ?? 5);
  let bank = 0;
  let pitch = 0;
  if (AIRBORNE[st.phase] || (st.phase === 'takeoff' && !st.ground)) {
    if (G.distanceKm(a, st) * 1000 > 3 && G.distanceKm(st, b) * 1000 > 3) {
      const turn = wrap180(G.bearing(st, b) - G.bearing(a, st)) * DEG / (dt * 60); // rad/s
      const most = pf.bank + 5;
      bank = Math.max(-most, Math.min(most, Math.atan(vMs * turn / 9.81) / DEG));
    }
    const climbM = ((b.altFt || 0) - (a.altFt || 0)) * 0.3048;
    pitch = Math.atan2(climbM, Math.max(1, moved)) / DEG + 2.5;
    if (st.phase === 'approach' && agl < FLARE_FT) pitch += (touch - pitch) * smooth01(1 - agl / FLARE_FT); // flare
    // Gusty wind or a thunderstorm low down: the plane bumps about a little (looks only; js/weather.js wind).
    if (st.gusty && agl < 10000) {
      const k = Math.min(1, Math.max(0.15, (st.windKt - 12) / 25)) * (agl < 3000 ? 1 : 0.5);
      const ph = p.id.charCodeAt(p.id.length - 1) * 0.7;
      const s = animNow() / 1000;
      bank += k * 4 * (0.6 * Math.sin(s * 1.9 + ph) + 0.4 * Math.sin(s * 4.3 + ph * 2));
      pitch += k * 1.2 * Math.sin(s * 2.7 + ph);
    }
    if (st.phase === 'climb' && agl < 300) pitch = Math.max(pitch, rotate); // (just off the runway: still rotated)
  } else if (st.phase === 'takeoff') {
    // Rotation: the nose comes up over the last tenth of the run (3-4 s at its usual pace, about 2.5° a second),
    // and the plane leaves the runway at ROTATE_DEG. (It used to start at three quarters of the lift-off speed,
    // half way down the runway, and the tail dragged along the ground.)
    pitch = rotate * Math.max(0, Math.min(1, ((st.rollT ?? 0) - 0.9) / 0.1));
  } else if (st.phase === 'landing') {
    // On the main wheels with the nose held up for the first 7% of the run (3 s or so in real time), then the nose
    // wheel comes down over the next 10%. (It used to follow the speed, which is averaged over half a minute, so
    // the nose was already coming down as the main wheels met the runway.)
    pitch = st.landT != null ? touch * (1 - smooth01((st.landT - 0.07) / 0.1))
      : 4 * Math.max(0, Math.min(1, (st.speedKmh - vLift * 0.5) / (vLift * 0.5)));
  }
  return { heading, bank, pitch };
}

// { lat, lon, altM, heading, bank, pitch } of a plane. Uses G.flightState when the game provides it
// (`st`: its result for time t, when already at hand).
function planePose(p, t, st0) {
  if (p.status === 'flying' && G.flightState) {
    const st = st0 || G.flightState(p, t);
    if (st) {
      const att = attitude(p, st, t);
      // (altM: above the runways, as the 3D heights are drawn from their ground; sinking slowly onto them)
      let altM = st.aglM != null ? st.aglM : Math.max(0, (st.altFt || 0) - (st.fieldFt || 0)) * 0.3048;
      if (st.phase === 'approach') altM = flaredM(altM);
      return { lat: st.lat, lon: st.lon, altM, flying: true, st, ...att };
    }
  }
  if (p.status === 'flying' && p.flight) {
    const f = p.flight;
    const a = G.airportByCode[f.from];
    const b = G.airportByCode[f.to];
    const frac = Math.min(1, Math.max(0, (t - f.dep) / (f.arr - f.dep)));
    const [lat, lon] = G.interpolate(a, b, frac);
    const ahead = G.interpolate(a, b, Math.min(frac + 0.01, 1));
    const heading = frac < 0.99 ? G.bearing({ lat, lon }, { lat: ahead[0], lon: ahead[1] }) : G.bearing(a, b);
    // Climb over the first 15%, descend over the last 20%.
    const up = Math.min(1, frac / 0.15, (1 - frac) / 0.2);
    const ease = up * up * (3 - 2 * up);
    const cruise = CRUISE_M[D.aircraft[p.type].category] || 10000;
    return { lat, lon, altM: cruise * ease, heading, flying: true, pitch: frac < 0.15 ? 7 : frac > 0.8 ? -3 : 0 };
  }
  // Parked at its gate.
  if (G.gateOf) {
    const g = G.gateOf(p.location, p.id);
    return { lat: g.lat, lon: g.lon, altM: 0, heading: g.heading, flying: false, gate: true };
  }
  const ap = G.airportByCode[p.location];
  return { lat: ap.lat, lon: ap.lon, altM: 0, heading: 0, flying: false };
}

// ---------- aircraft models ----------
// glTF models in models/ (see models/README.md); FG.data.models says which type uses which file. Local axes:
// x = right wing, y = nose, z = up; each file is centred and 1 unit long, and is scaled to the type's real
// length (FG.data.looks). Types without a model keep the placeholder. js/models3d.js loads and paints them.

// The aircraft to draw for a type: the placeholder at first, replaced by the glTF model once it has loaded.
// `livery`: the one to paint it in (FG.livery(p) for a plane; the airline's if none is given); `reg`: its registration.
function planeModel(type, livery = FG.livery(), reg = null) {
  const g = placeholderModel(type);
  const file = D.models[type];
  const look = D.looks && D.looks[type];
  if (!file || !look) return g;
  // Placeholder at the type's real length while the model loads.
  const fit = look.len / g.userData.len;
  for (const part of g.children) { part.position.multiplyScalar(fit); part.scale.multiplyScalar(fit); }
  g.userData.len = look.len;
  loadModel(type, livery).then((scene) => {
    const model = scene.clone();
    const size = modelSize(type);
    model.scale.set(size.wide, size.len, size.wide);
    g.userData.liv = ownMaterials(model, reg);
    g.userData.wingFlexScale = scene.userData.wingFlexScale ?? 1;
    g.userData.rev = reverserUniforms(type, scene);
    // On the ground it stands on its wheels: how far they are below its middle (m), and the gear to raise.
    model.updateMatrixWorld(true);
    g.userData.lift = -new THREE.Box3().setFromObject(model).min.z;
    g.userData.gear = model.getObjectByName('gear');
    g.userData.sit = scene.userData.sit || 0;
    // where the main wheels are (m ahead of the middle: behind it, so less than 0), which the plane pitches about
    // on the ground, and the model's width (the gear's unit)
    g.userData.mainY = (scene.userData.mainY ?? -0.05) * size.len;
    g.userData.wide = size.wide;
    g.userData.oleo = scene.userData.oleo;   // (the shock absorbers' strokes, metres: oleo())
    const lights = navLights(type, model);
    g.userData.nav = lights.material.uniforms;
    const nozzles = nozzlesOf(model, size.file) || (REHEAT.has(type) && scene.userData.revEngines);
    if (nozzles && nozzles.length) g.userData.reheat = reheatFlames(model, nozzles, size);
    // its propeller discs (js/models3d.js propDiscs), with a material of its own to fade them in
    const discs = model.getObjectByName('propDiscs');
    if (discs) {
      const material = discs.children[0].material.clone();
      for (const d of discs.children) d.material = material;
      g.userData.disc = { group: discs, material };
    }
    g.clear();
    g.add(model, lights);
  }, () => {});
  return g;
}

// ---------- aircraft lights ----------
// Red and green position lights on the wing tips and a white one on the tail, a red beacon flashing on top of and
// under the fuselage while the engines run, white strobes flashing twice on the tips and tail from the runway on,
// and a landing light under the nose for take-off and landing (dimmer, the taxi light, on the taxiways). Points of
// a fixed size in pixels, added onto what is behind: bright at night, faint by day (the strobes stay bright).
// Where they go is read off the model once per type (navSpotsOf).
const NAV_VS = `
uniform float uPx; uniform float uTime; uniform float uPhase; uniform vec4 uOn;
uniform vec3 uCut; // a wing broken off beyond these half spans (left, right; 0: whole), the half span in metres
uniform float uFlex; uniform vec2 uWing; // the wings' bend (livFlex) and half span and fuselage half width (model units)
attribute float kind; attribute vec3 tint;
varying vec3 vCol; varying float vA;
void main() {
  // (the wing tip lights go up and down with the bending wing, as js/livery.js bends it)
  vec3 p = position;
  float out_ = max(abs(p.x) - 1.1 * uWing.y, 0.0) / max(uWing.x - 1.1 * uWing.y, 0.001);
  p.z += uFlex * uWing.x * out_ * out_;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  float t = uTime + uPhase;
  float a = 0.0, size = 5.0;
  if (kind < 0.5) a = uOn.x;
  else if (kind < 1.5) { a = uOn.y * step(fract(t), 0.12); size = 7.0; }
  else if (kind < 2.5) { float f = fract(t / 1.3); a = uOn.z * (step(f, 0.04) + step(0.11, f) * step(f, 0.15)); size = 10.0; }
  else { a = uOn.w; size = 12.0; }
  float cut = position.x < 0.0 ? uCut.x : uCut.y;
  if (cut > 0.0 && abs(position.x) > cut * uCut.z) a = 0.0; // (its light went with the wing tip)
  gl_PointSize = a > 0.0 ? size * uPx : 0.0;
  vCol = tint; vA = a;
}`;
const NAV_FS = `
varying vec3 vCol; varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float glow = smoothstep(1.0, 0.0, d);
  float core = smoothstep(0.38, 0.0, d);
  gl_FragColor = vec4(mix(vCol, vec3(1.0), core * 0.7) * (glow * 0.6 + core * 0.8) * vA, 1.0);
}`;
const navSpots = {}; // type -> [x, y, z, kind, r, g, b, ...] in metres
function navSpotsOf(type, model) {
  if (navSpots[type]) return navSpots[type];
  const look = D.looks && D.looks[type];
  const len = look ? look.len : 30;
  const dia = look && look.dia ? look.dia : len * 0.1;
  const inGear = (o) => { for (; o; o = o.parent) if (o.name === 'gear') return true; return false; };
  const p = new THREE.Vector3();
  let L = null, R = null, aft = null, top = -Infinity, bottom = Infinity, nose = Infinity;
  const tips = [];
  let wing = [0, 0]; // (the livery's half span and fuselage half width, in the model's units: the wings' bend)
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!o.isMesh || inGear(o)) return;
    const lu = o.material && o.material.userData;
    if (!wing[0] && lu && lu.livSpanOf && lu.livHalfOf != null) {
      const sx = new THREE.Vector3().setFromMatrixScale(o.matrixWorld).x;
      wing = [lu.livSpanOf * sx, lu.livHalfOf * sx];
    }
    if (o.userData.nav) {
      // (sharklets and fences, js/models3d.js addWingTips: the wing tip lights sit where the wing ends, not on their tops)
      for (const s of o.userData.nav) tips.push(new THREE.Vector3(s[0], s[1], s[2]).applyMatrix4(o.matrixWorld));
      return;
    }
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (!L || p.x < L.x) L = p.clone();
      if (!R || p.x > R.x) R = p.clone();
      if (!aft || p.y < aft.y) aft = p.clone();
      if (Math.abs(p.x) < dia * 0.25) {
        if (p.y > -0.05 * len && p.y < 0.1 * len) { top = Math.max(top, p.z); bottom = Math.min(bottom, p.z); }
        if (p.y > 0.3 * len && p.y < 0.4 * len) nose = Math.min(nose, p.z);
      }
    }
  });
  if (!L) return (navSpots[type] = []);
  for (const t of tips) if (t.x < 0) L = t; else R = t;
  if (!Number.isFinite(top)) { top = dia / 2; bottom = -dia / 2; }
  if (!Number.isFinite(nose)) nose = bottom;
  const red = [1, 0.12, 0.08], green = [0.15, 1, 0.35], white = [1, 1, 1];
  const out = [];
  const add = (x, y, z, kind, c) => out.push(x, y, z, kind, ...c);
  add(L.x - 0.1, L.y, L.z, 0, red);
  add(R.x + 0.1, R.y, R.z, 0, green);
  add(0, aft.y - 0.1, aft.z, 0, white);
  add(0, 0.02 * len, top + 0.15, 1, red);
  add(0, -0.05 * len, bottom - 0.15, 1, red);
  add(L.x - 0.1, L.y - 0.3, L.z, 2, white);
  add(R.x + 0.1, R.y - 0.3, R.z, 2, white);
  add(0, aft.y - 0.2, aft.z + 0.2, 2, white);
  add(0, 0.35 * len, nose - 0.2, 3, [1, 0.95, 0.82]);
  out.wing = wing;
  return (navSpots[type] = out);
}
function navLights(type, model) {
  const spots = navSpotsOf(type, model);
  const n = spots.length / 7;
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3), kind = new Float32Array(n), tint = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos.set(spots.slice(i * 7, i * 7 + 3), i * 3);
    kind[i] = spots[i * 7 + 3];
    tint.set(spots.slice(i * 7 + 4, i * 7 + 7), i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('kind', new THREE.BufferAttribute(kind, 1));
  g.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: { uPx: { value: window.devicePixelRatio || 1 }, uTime: { value: 0 }, uPhase: { value: Math.random() * 10 }, uOn: { value: new THREE.Vector4() },
      uCut: { value: new THREE.Vector3(0, 0, Math.max(1, ...Array.from({ length: n }, (_, i) => Math.abs(spots[i * 7])))) },
      uFlex: { value: 0 }, uWing: { value: new THREE.Vector2(...(spots.wing || [0, 0])) } },
    vertexShader: NAV_VS, fragmentShader: NAV_FS, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = 5;
  return pts;
}
// Which lights are on, from what the plane is doing, and how bright for the light where it is (v.sp: the sun
// this frame, lightAt). Sets e.flashing while the beacon or strobes flash (the 3D view keeps drawing then).
function setNavLights(e, pose, now, light) {
  const u = e.obj.userData.nav;
  if (!u) return;
  const st = pose.st;
  const ph = st ? st.phase : null;
  const night = 1 - light;
  const running = !!(pose.flying && ph && ph !== 'boarding');
  const air = !!(ph && (AIRBORNE[ph] || ph === 'takeoff' || ph === 'landing'));
  const agl = st ? (st.altFt || 0) - (st.fieldFt || 0) : 0;
  const land = ph === 'takeoff' || ph === 'landing' || ((ph === 'approach' || ph === 'climb' || ph === 'descent') && agl < 10000);
  const taxi = ph === 'taxi-out' || ph === 'taxi-in';
  // (flown by hand in flightgame-fly: the overhead's switches say which are on, 0 … 1 each)
  const sw = pose.pilot && pose.pilot.lights;
  if (sw) {
    u.uOn.value.set(sw.nav * (0.3 + 0.7 * night), sw.beacon * (0.45 + 0.55 * night), sw.strobe * (0.75 + 0.25 * night), sw.land * (0.2 + 0.8 * night));
    u.uTime.value = now / 1000;
    e.flashing = !!(sw.beacon || sw.strobe);
    return;
  }
  u.uOn.value.set(pose.flying ? 0.3 + 0.7 * night : 0, running ? 0.45 + 0.55 * night : 0, air ? 0.75 + 0.25 * night : 0,
    land ? 0.2 + 0.8 * night : taxi ? 0.1 + 0.5 * night : 0);
  u.uTime.value = now / 1000;
  e.flashing = running;
}

// Gives a clone of a model its own copies of the shared livery materials (same shader program), so its wings
// bend, its propellers turn and its control surfaces move on their own. Returns their userData: the
// OWN_UNIFORMS of js/livery.js.
function ownMaterials(model, reg = null) {
  const copies = new Map();
  model.traverse((o) => {
    if (!o.isMesh || !o.material.userData.livFlex) return;
    if (!copies.has(o.material)) {
      const m = o.material.clone();
      m.onBeforeCompile = o.material.onBeforeCompile;
      m.customProgramCacheKey = o.material.customProgramCacheKey;
      // (the clone's userData is a JSON copy: the vectors become their own again)
      for (const k of ['livCut', 'livKeep']) if (m.userData[k]) m.userData[k] = { value: new THREE.Vector4(0, 0, 0, 0) }; // (not THREE's default w = 1: the rudder broken off)
      // (and the plane's registration, painted on its rear fuselage: js/livery.js regTexture)
      if (m.userData.livReg) m.userData.livReg = { value: regTexture(reg) };
      copies.set(o.material, m);
    }
    o.material = copies.get(o.material);
  });
  return [...copies.values()].map((m) => m.userData);
}

// A type's thrust reversers (FG.data.reversers) on its model: livRevKind and livRevX of js/livery.js. Where only some
// engines have them, the model's engines (scene.userData.revX: their distances from the middle, nearest first) say
// which: inner ones on a four-engined model, the outer one of each pair, or the side engines of a tri-jet (its tail
// engine is in the fuselage, not one of the model's). A model with fewer engines than the type shows them on all it has.
const REV_KINDS = { cascade: 1, doors: 2, buckets: 3 };
function reverserUniforms(type, scene) {
  const r = D.reverserOf ? D.reverserOf(type) : { kind: 'none' };
  const xs = scene.userData.revX || [];
  let x = 0;
  if ((r.on === 'inner' || r.on === 'outer') && xs.length >= 4) x = (r.on === 'inner' ? 1 : -1) * (xs[1] + xs[2]) / 2;
  else if (r.on === 'center') x = xs.length ? xs[0] / 2 : 0;   // (none of the model's)
  return { kind: REV_KINDS[r.kind] || 0, x, prop: r.kind === 'prop' };
}
// Reversers out (0..1) for a pose: from touchdown down to about 60 kt.
const revTarget = (pose) => (pose.pilot ? pose.pilot.rev : pose.st && pose.st.phase === 'landing' && pose.st.ground && pose.st.speedKmh > 110 ? 1 : 0);

// How fast the propellers and fans turn (rad/s, js/livery.js livHub): off at the gate, slow while taxiing, fastest
// for take-off and climb. Jet fans turn at FAN_RATE, slow enough not to strobe; propellers about as fast as real
// ones (PROP_RATE; a turboprop's 1200 rpm are 125 rad/s). Up to SEEN rad/s their blades are drawn turning; faster
// they would strobe, so they blur into the propeller disc (js/models3d.js propDiscs) between SEEN and BLURRED, and
// the shader hides them beyond (livBlur). Flown by hand they follow the N1, propellers as much faster.
const FAN_RATE = { pushback: 5, 'taxi-out': 7, takeoff: 15, climb: 14, cruise: 12, descent: 9, approach: 10, landing: 9, 'taxi-in': 7 };
const PROP_RATE = { pushback: 8, 'taxi-out': 30, takeoff: 125, climb: 120, cruise: 105, descent: 85, approach: 100, landing: 80, 'taxi-in': 30 };
const SEEN = 22;
const BLURRED = 45;
function propRate(pose, prop) {
  if (pose.pilot) return (2 + 13 * Math.max(0, pose.pilot.n1 - 20) / 80) * (prop ? PROP_RATE.takeoff / FAN_RATE.takeoff : 1);
  if (!pose.st || !(FG.ui && FG.ui.speed > 0)) return 0; // (paused: still)
  return (prop ? PROP_RATE : FAN_RATE)[pose.st.phase] || 0;
}

// Where the control surfaces go (radians; js/livery.js livSurf): flaps out for take-off and further for landing;
// ailerons, elevators and rudder while the plane still rolls, pitches or turns towards its attitude (`toGo`, in
// degrees), which includes the bumps in gusts and the steering on the ground. The elevators are pulled up besides
// (`pull`, degrees): for the rotation at the end of the take-off run, a little less while the plane climbs away,
// for the flare, and while the nose wheel is let down after touchdown (as in attitude()). With the pitch rate alone
// they hardly moved: the nose comes up at about 2.5° a second.
const MAX_AIL = 18 * DEG, MAX_ELEV = 20 * DEG, MAX_RUD = 20 * DEG;
function surfaceAngles(pose, toGo) {
  const st = pose.st;
  const pl = pose.pilot;
  if (pl) return { flap: pl.flap * DEG, ail: pl.ail * MAX_AIL, elev: -pl.elev * MAX_ELEV, rud: pl.rud * MAX_RUD };
  let flap = 0, pull = 0;
  if (st) {
    const agl = (st.altFt || 0) - (st.fieldFt || 0);
    if (st.phase === 'taxi-out' || st.phase === 'takeoff') flap = 12;
    else if (st.phase === 'climb') flap = agl < 1500 ? 12 : agl < 3000 ? 5 : 0;
    else if (st.phase === 'approach') flap = agl < 1500 ? 35 : agl < 4000 ? 20 : 8;
    else if (st.phase === 'landing') flap = 35;
    if (st.phase === 'takeoff') pull = st.ground ? 15 * Math.max(0, Math.min(1, ((st.rollT ?? 0) - 0.86) / 0.06)) : 10;
    else if (st.phase === 'climb') pull = 1 + 9 * Math.max(0, 1 - agl / 1000);
    else if (st.phase === 'approach') pull = 2 + (agl < 150 ? 12 * (1 - agl / 150) : 0);
    else if (st.phase === 'landing') pull = 2 * (pose.pitch || 0);
  }
  const clamp = (v, m) => Math.max(-m, Math.min(m, v));
  const ground = !st || st.ground || st.phase === 'landing' || st.phase === 'taxi-in' || st.phase === 'taxi-out' || st.phase === 'pushback';
  return {
    flap: flap * DEG,
    ail: ground ? 0 : clamp(toGo.bank * 1.5 * DEG, MAX_AIL),
    elev: clamp((-pull - toGo.pitch * 6) * DEG, MAX_ELEV),
    rud: clamp(toGo.heading * (ground ? 4 : 1.5) * DEG, ground ? MAX_RUD : MAX_RUD / 2),
  };
}

// How far the wing tips are bent up, in half spans (looks only). On the ground they droop under their own
// weight; as the lift builds on the take-off run they come up, more in turns, pulling up into a climb and in
// gusts, less in a descent. Bigger aircraft have the softer wings. `ph`: the plane's own phase of the flutter.
function wingFlex(type, pose, ph) {
  const st = pose.st;
  const look = D.looks && D.looks[type];
  const soft = 0.6 + 0.4 * Math.min(1, (look ? look.len : 40) / 60);
  if (!st) return -0.012 * soft;
  // flown by hand (Fly it yourself, flightgame-fly): the real load on the wings, nz (on the wheels: the share of the weight they carry
  // already). They bow up pulling out of a dive or in a hard turn, unload in a stall or pushing over, and droop below 0 g.
  if (pose.pilot && Number.isFinite(pose.pilot.nz)) {
    const nz = Math.max(-1, Math.min(3, pose.pilot.nz));
    const carried = Math.max(0, Math.min(1, nz));
    return soft * (-0.015 * (1 - carried) + 0.06 * nz);
  }
  const vLift = G.perf(type).vLof;
  const air = AIRBORNE[st.phase] || (st.phase === 'takeoff' && !st.ground);
  const lift = air ? 1 : Math.min(1, (st.speedKmh / Math.max(1, vLift)) ** 2);
  let g = 1 / Math.cos(Math.min(60, Math.abs(pose.bank || 0)) * DEG) + 0.03 * ((pose.pitch || 0) - 2.5);
  const agl = (st.altFt || 0) - (st.fieldFt || 0);
  const s = animNow() / 1000;
  if (st.windKt > 8) {
    // wind: a little flutter, gusts (js/weather.js) bump the wings up and down
    const k = Math.min(1, (st.windKt - 8) / 30) * (st.gusty && agl < 10000 ? 1 : 0.3);
    g += k * 0.35 * (0.6 * Math.sin(s * 2.3 + ph) + 0.4 * Math.sin(s * 5.1 + ph * 1.7));
  }
  g = Math.max(0.5, Math.min(1.8, g));
  return soft * (-0.012 * (1 - lift) + 0.045 * g * lift);
}

// Placeholder low-poly aircraft, about real size in metres. Local axes: x = right wing, y = nose, z = up.
const MODEL_SHAPES = {
  turboprop: { len: 27, span: 27, fuselage: 1.4, engines: 2, highWing: true, prop: true },
  regional: { len: 32, span: 28, fuselage: 1.5, engines: 2, rearEngines: true },
  narrowbody: { len: 38, span: 35, fuselage: 2.0, engines: 2 },
  widebody: { len: 64, span: 62, fuselage: 3.0, engines: 2 },
  classic: { len: 45, span: 40, fuselage: 2.1, engines: 4 },
};
const modelCache = {};

function placeholderModel(type) {
  const cat = (D.aircraft[type] || {}).category || 'narrowbody'; // (the Global 7500 is flown, not sold: no D.aircraft entry)
  const sh = MODEL_SHAPES[cat] || MODEL_SHAPES.narrowbody;
  if (!modelCache[cat]) {
    const white = new THREE.MeshLambertMaterial({ color: 0xf4f4f6, side: THREE.DoubleSide });
    const tail = new THREE.MeshLambertMaterial({ color: 0xdc2626, side: THREE.DoubleSide });
    const grey = new THREE.MeshLambertMaterial({ color: 0x9aa0a6, side: THREE.DoubleSide });
    for (const m of [white, tail, grey]) { m.onBeforeCompile = patchFacing; m.customProgramCacheKey = () => 'facing'; }
    const parts = [];
    const add = (geo, mat, fn) => { const m = new THREE.Mesh(geo, mat); fn(m); parts.push(m); };
    const r = sh.fuselage;
    const L = sh.len;
    // Fuselage along y, nose cone and tail cone.
    add(new THREE.CylinderGeometry(r, r, L * 0.7, 14), white, (m) => { m.position.y = L * 0.02; });
    add(new THREE.ConeGeometry(r, L * 0.13, 14), white, (m) => { m.position.y = L * 0.435; });
    add(new THREE.ConeGeometry(r, L * 0.22, 14), white, (m) => { m.position.y = -L * 0.44; m.rotation.z = Math.PI; m.position.z = r * 0.3; });
    // Wings: swept trapezoid.
    const wingZ = sh.highWing ? r * 0.9 : -r * 0.4;
    const wing = new THREE.Shape();
    const half = sh.span / 2;
    const root = L * 0.18;
    const sweep = sh.prop ? 0.5 : L * 0.12;
    wing.moveTo(-half, -sweep - root * 0.25);
    wing.lineTo(0, root * 0.5);
    wing.lineTo(half, -sweep - root * 0.25);
    wing.lineTo(half, -sweep - root * 0.45);
    wing.lineTo(0, -root * 0.5);
    wing.lineTo(-half, -sweep - root * 0.45);
    wing.closePath();
    add(new THREE.ExtrudeGeometry(wing, { depth: 0.4, bevelEnabled: false }), white, (m) => { m.position.set(0, L * 0.02, wingZ); });
    // Horizontal stabiliser.
    const stab = new THREE.Shape();
    const sh2 = sh.span * 0.18;
    stab.moveTo(-sh2, -L * 0.47);
    stab.lineTo(0, -L * 0.36);
    stab.lineTo(sh2, -L * 0.47);
    stab.lineTo(sh2, -L * 0.5);
    stab.lineTo(-sh2, -L * 0.5);
    stab.closePath();
    add(new THREE.ExtrudeGeometry(stab, { depth: 0.3, bevelEnabled: false }), white, (m) => { m.position.z = sh.rearEngines ? r * 3 : r * 0.6; });
    // Fin (airline colour).
    const fin = new THREE.Shape();
    fin.moveTo(-L * 0.35, 0);
    fin.lineTo(-L * 0.5, r * 3.2);
    fin.lineTo(-L * 0.42, r * 3.2);
    fin.lineTo(-L * 0.25, 0);
    fin.closePath();
    add(new THREE.ExtrudeGeometry(fin, { depth: 0.4, bevelEnabled: false }), tail, (m) => {
      // Shape x -> nose axis, shape y -> up, extrusion -> sideways.
      m.rotation.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
        new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
      m.position.set(-0.2, 0, r * 0.6);
    });
    // Engines (or propellers).
    const eng = (x, y, z) => add(new THREE.CylinderGeometry(r * 0.45, r * 0.4, L * 0.12, 10), grey, (m) => { m.position.set(x, y, z); });
    if (sh.rearEngines) {
      eng(r * 1.5, -L * 0.3, r * 0.7);
      eng(-r * 1.5, -L * 0.3, r * 0.7);
    } else {
      const xs = sh.engines === 4 ? [half * 0.35, half * 0.62] : [half * 0.35];
      for (const x of xs) for (const sx of [1, -1]) {
        eng(sx * x, L * 0.1 - (x / half) * sweep, wingZ - r * (sh.highWing ? -0.1 : 0.55));
        if (sh.prop) add(new THREE.BoxGeometry(r * 2.6, 0.1, 0.25), grey, (m) => { m.position.set(sx * x, L * 0.18, wingZ); });
      }
    }
    modelCache[cat] = parts;
  }
  const g = new THREE.Group();
  for (const part of modelCache[cat]) g.add(part.clone());
  g.userData.len = sh.len;
  g.matrixAutoUpdate = false;
  return g;
}

// ---------- map data ----------
const AP_MINZOOM = [99, 7, 5.5, 4, 2.5, 0]; // index = airport size

function airportFeatures() {
  const s = G.state;
  const sel = FG.ui && FG.ui.selectedAirport;
  const feats = [];
  for (const a of D.airports) {
    if (a.factory) continue;
    const own = !!s.slots[a.code];
    const size = G.airportSize ? G.airportSize(a.code) : a.size;
    feats.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [a.lon, a.lat] },
      properties: {
        code: a.code, size, own: own ? 1 : 0,
        minz: own || a.code === sel ? 0 : AP_MINZOOM[Math.max(1, Math.min(5, size))] + (a.minor ? 1.5 : 0),
        color: a.code === sel ? COLORS.selected : a.code === G.home() && own ? COLORS.home : own ? COLORS.own : COLORS.other,
        label: own || a.code === sel ? `${a.code} · ${a.city}` : a.code,
      },
    });
  }
  return { type: 'FeatureCollection', features: feats };
}

// Runways, taxiways, aprons, buildings, jet bridges and stand markings of the airports in view when zoomed
// in (G.airportRunways, G.taxiwaysOf, G.apronOf). Parked planes stand on these stands (G.gateOf), push back
// from them and taxi along the taxiways. From zoom 12 every airport in view has them; from zoom 11 those within
// GATE_NEAR_KM of the view centre (tilted, the view reaches a hundred km and more: every layout there would load).
const GATE_MINZOOM = 11;
const GATE_ALL_ZOOM = 12;
const GATE_NEAR_KM = 30;
const RUNWAY_MINZOOM = 9;
// A strip `width` metres wide along the line a -> b ([lat, lon]), `ext` metres longer at both ends.
function strip(a, b, width, ext = 0) {
  const kx = 111320 * Math.cos(a[0] * DEG);
  const dx = (b[1] - a[1]) * kx;
  const dy = (b[0] - a[0]) * 111320;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const at = (p, along, across) => [p[0] + (uy * along - ux * across) / 111320, p[1] + (ux * along + uy * across) / kx];
  const w = width / 2;
  return [at(a, -ext, -w), at(b, ext, -w), at(b, ext, w), at(a, -ext, w)];
}
// Line width in pixels for `m` metres on the ground at latitude `lat`, at zoom 10 and zoom 22 (the layer
// interpolates exponentially between them, so the line keeps its real width at every zoom).
function metresWidth(m, lat) {
  const perPx = 78271.517 * Math.cos(lat * DEG); // metres per pixel at zoom 0 (512 px tiles)
  return { w10: (m * 2 ** 10) / perPx, w22: (m * 2 ** 22) / perPx };
}

// A paved runway r = [lat, lon, lat, lon, width] in metres: its length and width, a point `along` it from its
// first end and `across` to the right, and the other way round.
function runwayFrame(r) {
  const kx = 111320 * Math.cos(r[0] * DEG);
  const dx = (r[3] - r[1]) * kx;
  const dy = (r[2] - r[0]) * 111320;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  return {
    len, width: Math.max(18, r[4] || 30), hdg: (Math.atan2(dx, dy) / DEG + 360) % 360,
    at: (along, across) => [r[0] + (uy * along - ux * across) / 111320, r[1] + (ux * along + uy * across) / kx],
    of: (p) => { const x = (p[1] - r[1]) * kx, y = (p[0] - r[0]) * 111320; return [x * ux + y * uy, x * uy - y * ux]; },
  };
}

// The white paint of a paved runway, as rectangles: side stripes, the dashed centre line and, from both ends,
// the threshold stripes, the aiming point and the touchdown zone bars (fewer on short and narrow runways).
// And its two numbers, each read from its own end. `cover` (G.runwayCover): where another runway crosses it,
// none of it is painted, so that neither runway is painted over the other.
function runwayPaint(f, cover) {
  const { len, width: W } = f;
  const polys = [];
  const rect = (a0, a1, c, w) => {
    for (const [b0, b1] of cover ? cover.open(Math.min(a0, a1), Math.max(a0, a1), c - w / 2, c + w / 2) : [[a0, a1]]) {
      polys.push([f.at(b0, c - w / 2), f.at(b1, c - w / 2), f.at(b1, c + w / 2), f.at(b0, c + w / 2)]);
    }
  };
  for (const s of [-1, 1]) rect(0, len, s * (W / 2 - 1), 1);
  for (let x = 80; x + 30 <= len - 80; x += 50) rect(x, x + 30, 0, 1.2);
  const n = W >= 45 ? 12 : W >= 30 ? 8 : W >= 23 ? 6 : 4; // threshold stripes
  const sw = (W / 2 - 0.9) / n;
  const aim = len >= 2400 ? 400 : 300;
  const inner = W * 0.2; // the aiming point and the touchdown bars begin this far from the centre line
  for (const end of [0, 1]) {
    const X = (x) => (end ? len - x : x);
    for (let i = 0; i < n / 2; i++) for (const s of [-1, 1]) rect(X(6), X(36), s * sw * (1.5 + 2 * i), sw);
    if (len >= 1200) {
      const aw = W >= 45 ? 9 : W * 0.18;
      for (const s of [-1, 1]) rect(X(aim), X(aim + (len >= 2400 ? 60 : 45)), s * (inner + aw / 2), aw);
    }
    if (len < 1800 || W < 30) continue;
    for (const [x, bars] of [[150, 3], [300, 3], [450, 2], [600, 2], [750, 1], [900, 1]]) {
      if (Math.abs(x - aim) < 80) continue;
      for (let i = 0; i < bars; i++) for (const s of [-1, 1]) rect(X(x), X(x + 22.5), s * (inner + 0.9 + i * 3.3), 1.8);
    }
  }
  const num = (h) => String(Math.round(h / 10) % 36 || 36).padStart(2, '0');
  // (a number that would lie on the other runway is left out)
  const free = (x) => {
    if (!cover) return true;
    const o = cover.open(x - 20, x + 20, -W / 4, W / 4);
    return o.length === 1 && o[0][1] - o[0][0] >= 40;
  };
  return {
    polys,
    numbers: len < 400 ? [] : [{ at: f.at(50, 0), text: num(f.hdg), rot: f.hdg, x: 50 }, { at: f.at(len - 50, 0), text: num(f.hdg + 180), rot: (f.hdg + 180) % 360, x: len - 50 }].filter((n) => free(n.x)),
  };
}

// Holding positions: where the taxiway stretch p -> q comes up to the runway, two yellow bars across it,
// `width` metres long (as rectangles).
function holdBars(f, p, q, width) {
  const hold = f.width >= 45 ? 90 : f.width >= 30 ? 60 : 40; // metres from the runway centre line
  const c = f.of(p);
  const d = f.of(q);
  const bars = [];
  for (const s of [-1, 1]) {
    if ((c[1] - s * hold) * (d[1] - s * hold) >= 0) continue; // does not cross the line
    const t = (s * hold - c[1]) / (d[1] - c[1]);
    const along = c[0] + t * (d[0] - c[0]);
    if (along < -30 || along > f.len + 30) continue;
    const m = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
    const away = c[1] * s > d[1] * s ? p : q; // the end of the stretch that is further from the runway
    const kx = 111320 * Math.cos(m[0] * DEG);
    const dist = Math.hypot((away[1] - m[1]) * kx, (away[0] - m[0]) * 111320) || 1;
    const step = (k) => [m[0] + ((away[0] - m[0]) * k) / dist, m[1] + ((away[1] - m[1]) * k) / dist];
    bars.push(strip(step(0), step(0.9), width), strip(step(2.2), step(3.1), width));
  }
  return bars;
}

// `hide` gets the outlines the map's own buildings must stay out of (hideMapBuildings). `gatesFor`: true for all
// the airports, false for their runways only, or the Set of the airports that get the rest too.
function gateFeatures(list, gatesFor, hide = []) {
  const feats = [];
  const ring = (pts) => { const r = pts.map(([lat, lon]) => [lon, lat]); r.push(r[0]); return [r]; };
  const line = (pts) => pts.map(([lat, lon]) => [lon, lat]);
  const poly = (pts, properties) => feats.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: ring(pts) }, properties });
  const path = (pts, properties) => feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line(pts) }, properties });
  for (const a of list) {
    const gates = gatesFor === true || (!!gatesFor && gatesFor.has(a.code));
    const paved = []; // frames of the paved runways
    const rws = G.airportRunways(a.code);
    // (grass under paved, where they cross)
    for (const r of rws.slice().sort((x, y) => (x[5] ? 1 : 0) - (y[5] ? 1 : 0))) {
      const ends = [[r[0], r[1]], [r[2], r[3]]];
      const rw = strip(ends[0], ends[1], Math.max(18, r[4] || 30));
      poly(rw, { kind: 'runway', paved: r[5] ? 1 : 0 });
      if (!r[5] || !gates) continue;
      const cover = G.runwayCover(r, rws);
      for (const [a0, a1] of cover.open(0, cover.len, -2, 2)) path([cover.at(a0, 0), cover.at(a1, 0)], { kind: 'rwline' }); // from afar; close up the paint itself
      const f = runwayFrame(r);
      paved.push(f);
      const paint = runwayPaint(f, cover);
      for (const p of paint.polys) poly(p, { kind: 'rwpaint' });
      const size = metresWidth(f.width >= 45 ? 15 : f.width / 3, a.lat); // height of the numbers
      for (const n of paint.numbers) {
        feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [n.at[1], n.at[0]] }, properties: { kind: 'rwnum', name: n.text, rot: n.rot, s13: size.w10 * 8, s19: size.w10 * 512 } });
      }
    }
    // Developer tools: where construction at the selected airport would go (G.expansionPreview).
    if (FG.devPreview && FG.ui && FG.ui.selectedAirport === a.code) {
      const pv = G.expansionPreview(a.code);
      for (const { r, label } of pv.runways) {
        poly(strip([r[0], r[1]], [r[2], r[3]], Math.max(18, r[4] || 30)), { kind: 'preview' });
        feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [(r[1] + r[3]) / 2, (r[0] + r[2]) / 2] }, properties: { kind: 'pvlabel', name: label } });
      }
      for (const tw of pv.taxiways) poly(strip(tw[0], tw[1], 18, 9), { kind: 'preview' });
      for (const r of pv.aprons) poly(r, { kind: 'preview' });
      for (const b of pv.buildings) poly(b.ring, { kind: 'preview' });
      for (const st of pv.stands) path(st.lead, { kind: 'pvline' });
    }
    if (!gates) continue;
    // Its real layout is on the way: not the one the game makes up meanwhile (it would stand somewhere else).
    if (FG.layouts && FG.layouts.pending(a.code)) continue;
    const big = G.airportSize(a.code) >= 3;
    // Taxiways as wide lines along every bend, with round joints (not one box per line, whose corners stuck out).
    const width = big ? 23 : 15;
    const tww = metresWidth(width, a.lat);
    const edge = metresWidth(width + (big ? 14 : 7), a.lat); // with its shoulders
    for (const tw of G.drawnTaxiways(a.code)) { // (not across the aprons and pads: planes cross the open slab)
      // fitted to the satellite picture (`w`): that is the whole paved width, without shoulders round it
      const own = tw.w && metresWidth(tw.w, a.lat);
      path(tw, own ? { kind: 'taxiway', ...own, e10: own.w10, e22: own.w22 } : { kind: 'taxiway', ...tww, e10: edge.w10, e22: edge.w22 });
      path(tw, { kind: 'twline' });
      for (const f of paved) {
        for (let i = 1; i < tw.length; i++) for (const bar of holdBars(f, tw[i - 1], tw[i], (tw.w || width) * 0.85)) poly(bar, { kind: 'hold' });
      }
    }
    const ap = G.apronOf(a.code);
    for (const r of ap.aprons || [ap.apron]) poly(r, { kind: 'apron' });
    for (const r of ap.pads || []) poly(r, { kind: 'pad' }); // (airport fixes: open concrete)
    // Buildings with windows, doors and a roof coloured like the satellite photo (js/facades.js), where the
    // layout is real; made-up ones get the same looks with default roofs.
    const F = FG.facades;
    const roofs = F && ap.real ? F.roofsOf(a.code, ap.buildings) : null;
    ap.buildings.forEach((b, i) => {
      const ps = F && F.parts(b, roofs && roofs[i], [a.lat, a.lon]);
      if (ps) for (const q of ps) poly(q.ring, { kind: 'building', part: 'fac', base: q.base, h: q.h, col: q.color });
      else poly(b.ring, { kind: 'building', part: b.kind, base: b.base, h: b.h });
    });
    for (const b of ap.buildings) if (HIDES.has(b.kind)) hide.push(b.ring);
    if (!ap.real) hide.push(...(ap.aprons || [ap.apron])); // (a made-up apron may lie over real buildings)
    for (const m of ap.markings || []) path(m.line, { kind: m.kind === 'w' ? 'paint' : 'lead' });
    for (const st of ap.stands) {
      path(st.lead, { kind: 'lead' });
      path(st.stopBar, { kind: 'stop' });
      if (st.bridgePoly) poly(st.bridgePoly, { kind: 'bridge' });
      feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [st.lead[0][1], st.lead[0][0]] }, properties: { kind: 'label', name: st.name } });
    }
  }
  return { type: 'FeatureCollection', features: feats };
}

// The map's own buildings (OpenFreeMap) where the game draws one, or a made-up apron: else two stood in the
// same place, the map's in another colour and a bit off, and a terminal seemed to be on the map but not in
// the game. Every outline is drawn in by 1.5 m first, so that a building that only shares a wall with one of
// the game's stays. (MapLibre's 'within' doesn't take polygons; 'distance' does.)
const HIDES = new Set(['terminal', 'hall', 'hangar', 'other', 'tower', 'carpark']);
function inset(ring, d) {
  const lat0 = ring[0][0];
  const kx = 111320 * Math.cos(lat0 * DEG);
  const P = ring.map(([lat, lon]) => [(lon - ring[0][1]) * kx, (lat - lat0) * 111320]);
  let a2 = 0;
  for (let i = 0; i < P.length; i++) { const p = P[i]; const q = P[(i + 1) % P.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
  if (Math.abs(a2) / 2 < 8 * d * d) return null; // too small to draw in
  const s = a2 > 0 ? 1 : -1; // counter-clockwise: the inside is on the left of each edge
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const p = P[(i + P.length - 1) % P.length];
    const c = P[i];
    const n = P[(i + 1) % P.length];
    const e1 = [c[0] - p[0], c[1] - p[1]];
    const e2 = [n[0] - c[0], n[1] - c[1]];
    const l1 = Math.hypot(...e1) || 1;
    const l2 = Math.hypot(...e2) || 1;
    const n1 = [(-e1[1] / l1) * s, (e1[0] / l1) * s]; // inward normals
    const n2 = [(-e2[1] / l2) * s, (e2[0] / l2) * s];
    const b = [n1[0] + n2[0], n1[1] + n2[1]];
    const cos = (b[0] * n1[0] + b[1] * n1[1]) / (Math.hypot(...b) || 1);
    const m = Math.min(3 * d, d / Math.max(0.2, cos)); // the corner moves this far along the bisector
    const bl = Math.hypot(...b) || 1;
    out.push([c[0] + (b[0] / bl) * m, c[1] + (b[1] / bl) * m]);
  }
  return out.map(([x, y]) => [ring[0][1] + x / kx, lat0 + y / 111320]); // [lon, lat]
}
function hideMapBuildings(rings) {
  const polys = [];
  for (const r of rings) {
    const q = inset(r, 1.5);
    if (q) polys.push([[...q, q[0]]]);
  }
  const filter = polys.length ? ['>', ['distance', { type: 'MultiPolygon', coordinates: polys }], 0] : null;
  const sig = JSON.stringify(filter);
  if (sig === v.sig.hidden) return;
  v.sig.hidden = sig;
  for (const id of ['building', 'building-3d']) if (v.map.getLayer(id)) v.map.setFilter(id, filter);
}

// Real taxiways and buildings around the airports the game lays out itself, so that it keeps its own apron
// clear of them (game.js apronOf looks at FG.obstacles[code]). When such an airport comes into view from
// zoom 13, a hidden map of 2000 px at zoom 14 (about 3 km each way) is opened over it once and its vector
// tiles are read. The result is kept in the browser (IndexedDB: js/idb.js) for the airports seen last.
const OBSTACLE_KEY = 'flightgame.obstacles';
const OBSTACLES_KEPT = 60;
FG.obstacles = FG.obstacles || {};
FG.idb.adopt([OBSTACLE_KEY]).then(() => FG.idb.get(OBSTACLE_KEY)).then((kept) => {
  if (!kept) return;
  // (read in this session already: the newer one stays)
  for (const [code, o] of Object.entries(kept)) if (!FG.obstacles[code]) FG.obstacles[code] = o;
  if (FG.layouts) FG.layouts.version++;
  v.gatesDirty = true;
});
let obstacleBusy = false;
function readObstacles() {
  const map = v.map;
  if (obstacleBusy || map.getZoom() < 13) return;
  const b = map.getBounds();
  const real = new Set(D.layouts || []);
  // (only where no real layout came off the tiles either: js/osmairports.js)
  const a = D.airports.find((x) => !x.factory && !real.has(x.code) && !FG.obstacles[x.code] && b.contains([x.lon, x.lat])
    && FG.layouts.settled(x.code) && !FG.layouts.has(x.code));
  if (!a) return;
  obstacleBusy = true;
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:-9999px;top:0;width:2000px;height:2000px';
  document.body.appendChild(box);
  const side = new maplibregl.Map({ container: box, style: 'https://tiles.openfreemap.org/styles/liberty', center: [a.lon, a.lat], zoom: 14,
    interactive: false, pixelRatio: 1, attributionControl: false });
  const finish = () => {
    if (!box.isConnected) return;
    const r5 = (n) => Math.round(n * 1e5) / 1e5;
    const lines = [];
    const rings = [];
    for (const f of side.querySourceFeatures('openmaptiles', { sourceLayer: 'aeroway' })) {
      if (f.properties.class !== 'taxiway') continue;
      const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
      for (const l of parts) for (let i = 1; i < l.length; i++) lines.push([[r5(l[i - 1][1]), r5(l[i - 1][0])], [r5(l[i][1]), r5(l[i][0])]]);
    }
    for (const f of side.querySourceFeatures('openmaptiles', { sourceLayer: 'building' })) {
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
      // one point in three is enough to tell whether the building lies in a rectangle
      for (const p of polys) rings.push(p[0].filter((c, i) => i % 3 === 0).map((c) => [r5(c[1]), r5(c[0])]));
    }
    const sb = side.getBounds();
    side.remove();
    box.remove();
    // `reach`: how far from the airport the surroundings are known, in metres
    FG.obstacles[a.code] = { lines, rings, reach: Math.round((sb.getNorth() - sb.getSouth()) * 111320 / 2) };
    const keep = Object.keys(FG.obstacles).slice(-OBSTACLES_KEPT);
    FG.idb.set(OBSTACLE_KEY, Object.fromEntries(keep.map((k) => [k, FG.obstacles[k]])));
    if (FG.layouts) FG.layouts.version++; // layouts and taxi ways made without them are dropped
    v.gatesDirty = true;
    obstacleBusy = false;
  };
  side.once('idle', finish);
  setTimeout(finish, 45000);
}

function refreshGates() {
  const map = v.map;
  readObstacles();
  const infra = (FG.layouts ? `${FG.layouts.version}.${FG.layouts.looked}` : 0) + (FG.facades ? `f${FG.facades.version}` : '') + (FG.devPreview ? `pv${FG.ui && FG.ui.selectedAirport}` : '') + Object.entries(G.state.infra).map(([c, i]) => `${c}${i.terminal || 0}${i.runways ? i.runways.length : ''}`).join();
  if (!v.gatesDirty && infra === v.gatesInfra) return;
  v.gatesDirty = false;
  v.gatesInfra = infra;
  relevel();
  let list = [];
  const zoom = map.getZoom();
  let gates = zoom >= GATE_ALL_ZOOM;
  if (G.apronOf && zoom >= RUNWAY_MINZOOM) {
    // Bounds padded by ~8 km: zoomed in on a far corner of a big airport, its centre point is off screen,
    // but its runways and gates must stay.
    const b = map.getBounds();
    const pad = 0.075;
    const s = b.getSouth() - pad, n = b.getNorth() + pad;
    const kLon = pad / Math.max(0.2, Math.cos(Math.max(Math.abs(s), Math.abs(n)) * DEG));
    const w = b.getWest() - kLon, e = b.getEast() + kLon;
    list = D.airports.filter((a) => !a.factory && a.lat >= s && a.lat <= n
      && (w <= e ? a.lon >= w && a.lon <= e : a.lon >= w || a.lon <= e));
    if (!gates && zoom >= GATE_MINZOOM) {
      const c = map.getCenter();
      const kx = Math.cos(c.lat * DEG);
      gates = new Set(list.filter((a) => Math.hypot(a.lat - c.lat, wrap180(a.lon - c.lng) * kx) * 111.32 <= GATE_NEAR_KM).map((a) => a.code));
    }
  }
  const sig = (gates instanceof Set ? [...gates].join() : gates) + infra + list.map((a) => `${a.code}:${G.airportSize(a.code)}:${G.airportRunways(a.code).length}`).join(',');
  if (sig === v.sig.gates) return;
  v.sig.gates = sig;
  const hide = [];
  map.getSource('fg-gates').setData(gateFeatures(list, gates, hide));
  hideMapBuildings(hide);
}

// Great-circle polyline.
function arc(a, b, n = 48) {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(G.interpolate(a, b, i / n));
  return unwrap(pts);
}

// [lat, lon] points -> [lon, lat] with longitudes unwrapped across the antimeridian.
function unwrap(pts) {
  const out = [];
  let prev = null;
  for (const [lat, lon0] of pts) {
    let lon = lon0;
    if (prev !== null) while (lon - prev > 180) lon -= 360;
    if (prev !== null) while (prev - lon > 180) lon += 360;
    out.push([lon, lat]);
    prev = lon;
  }
  return out;
}

function routeFeatures() {
  const feats = [];
  const seen = new Set();
  const sel = FG.ui && FG.ui.selectedPlane;
  for (const p of G.state.planes) {
    const stops = p.schedule.stops;
    if (stops.length >= 2) {
      for (let i = 0; i < stops.length; i++) {
        const a = stops[i];
        const b = stops[(i + 1) % stops.length];
        const rw = G.legRunways ? G.legRunways(p, a, b) : null;
        const key = `${a}-${b}${rw ? `${rw.from}~${rw.to}` : ''}${p.id === sel ? '*' : ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // The planned runway-to-runway track when the game provides it (with the runways chosen for the plane), else
        // a great circle.
        const tr = G.legTrack && G.legTrack(p.type, a, b, rw);
        const coords = tr ? unwrap(tr.pts) : arc(G.airportByCode[a], G.airportByCode[b]);
        feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
          properties: { kind: 'route', selected: p.id === sel ? 1 : 0 } });
      }
    }
    if (p.status === 'flying' && p.flight.kind !== 'scheduled') {
      const tr = G.flightTrack && G.flightTrack(p);
      const coords = tr ? unwrap(tr.pts) : arc(G.airportByCode[p.flight.from], G.airportByCode[p.flight.to]);
      feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
        properties: { kind: 'ferry', selected: p.id === sel ? 1 : 0 } });
    }
  }
  return { type: 'FeatureCollection', features: feats };
}

function refreshData() {
  const map = v.map;
  const sel = FG.ui ? `${FG.ui.selectedAirport}|${FG.ui.selectedPlane}` : '';
  // Four times a second is enough (this runs after every frame), unless the selection or the view changed.
  const now = performance.now();
  if (sel === v.dataSel && !v.gatesDirty && now - v.dataAt < 250) return;
  v.dataSel = sel;
  v.dataAt = now;
  const aSig = `${Object.keys(G.state.slots).join(',')}|${D.airports.length}|${sel}`;
  if (aSig !== v.sig.airports) {
    v.sig.airports = aSig;
    map.getSource('fg-airports').setData(airportFeatures());
  }
  const rSig = `${G.state.planes.map((p) => `${p.id}:${p.schedule.stops.join('-')}:${p.status === 'flying' && p.flight.kind !== 'scheduled' ? p.flight.to : ''}${p.runways ? JSON.stringify(p.runways) : ''}`).join(',')}|${sel}|${G.windRev}`;
  if (rSig !== v.sig.routes) {
    v.sig.routes = rSig;
    map.getSource('fg-routes').setData(routeFeatures());
  }
  refreshGates();
}

// ---------- style ----------
const LOD = { zoomLevels: 13, tileRatio: 2 }; // see setLod
// photo mode: the distance sharp too, and the terrain's tiles (the pictures are painted on these, 22 MB each: `most`)
const PHOTO_LOD = { high: { zoomLevels: 7, tileRatio: 5, ground: [9.3, 3], most: 28 }, ultra: { zoomLevels: 5, tileRatio: 8, ground: [8, 5], most: 44 } };
// Tilted towards the horizon, far away tiles are loaded much coarser (and fewer of them) than MapLibre's default
// (9.3 zoom levels on screen, 3× the tiles of a flat view): the distance shows early as a rough picture, the detail
// only comes close to the camera.
// MapLibre picks each tile's zoom from how far it is from the camera and how steeply it is seen, measured from the
// height of the map's centre as if the ground were there. Following a plane the centre floats at the plane's height
// (setCenterClampedToGround(false)), only some metres under the camera: every tile then counted as seen edge-on at
// the horizon, and the ground under and ahead of a plane in the air came 3-5 zoom levels too coarse (blurred, and
// sharpening only once the plane was past). So the tiles are measured from the real ground under the camera:
// MapLibre's own sum, given the camera's height over the ground and a centre where its view meets the ground.
// MapLibre picks the terrain's own tiles by its default rule whatever the source says, with the same mistake: beside a
// plane in the air one tile 200 km wide took the ground from a few km on, and the pictures on it were blocks.
// In photo mode they go by the source's rule (the rest is MapLibre's own TerrainTileManager.update, 6.13).
function fineGround(map) {
  const tm = map.terrain && map.terrain.tileManager;
  if (!tm || tm.fgFine || typeof tm.update !== 'function' || !tm._tiles || !Array.isArray(tm._renderableTilesKeys)) return;
  tm.fgFine = true;
  const own = tm.update;
  tm.update = function update(transform, terrain) {
    const lod = PHOTO_LOD[map.fgLod], some = Object.values(this._tiles)[0];
    if (!lod || !some || !some.tileID.terrainRttPosMatrix32f) return own.call(this, transform, terrain);
    const rule = this.getSource().calculateTileZoom;
    let ids = [];
    for (let less = 0; less < 6; less++) { // (coarser until they are few enough)
      ids = map.coveringTiles({
        tileSize: this.tileSize, minzoom: this.minzoom, maxzoom: this.maxzoom, reparseOverscaled: false, terrain,
        calculateTileZoom: (zoom, ...a) => rule(zoom, ...a) - less * 0.5,
      });
      if (ids.length <= lod.most) break;
    }
    this.tileManager.update(transform, terrain);
    const keys = {};
    let changed = false;
    this._renderableTilesKeys = ids.map((id) => id.key);
    for (const id of ids) {
      keys[id.key] = true;
      if (this._tiles[id.key]) continue;
      id.terrainRttPosMatrix32f = new Float32Array(some.tileID.terrainRttPosMatrix32f);
      this._tiles[id.key] = new some.constructor(id, this.tileSize);
      this._lastTilesetChange = performance.now();
      changed = true;
    }
    for (const key of Object.keys(this._tiles)) {
      if (keys[key]) continue;
      this._tiles[key].releaseRTT(map.painter);
      delete this._tiles[key];
      changed = true;
    }
    return changed;
  };
}
function setLod(map, terrain = true, lod = LOD) {
  const lift = { key: null, h: 0 };
  // (how far the centre floats over the ground, in the units of MercatorCoordinate; once per camera move)
  const liftOf = () => {
    const c = map.getCenter();
    const el = map.getCenterElevation();
    const key = `${el},${c.lng},${c.lat}`;
    if (key !== lift.key) {
      lift.key = key;
      const ground = map.terrain ? map.queryTerrainElevation(c) || 0 : 0;
      const m = el - ground;
      lift.h = m > 1 ? maplibregl.MercatorCoordinate.fromLngLat(c, m).z : 0;
    }
    return lift.h;
  };
  const wrap = () => {
    for (const id of Object.keys(map.getStyle().sources)) {
      const s = map.getSource(id);
      const own = s && s.calculateTileZoom;
      if (!own) continue;
      s.calculateTileZoom = (zoom, dist2d, distZ, distCenter, fov) => {
        const h = liftOf();
        if (!h || !(distCenter > 0)) return own(zoom, dist2d, distZ, distCenter, fov);
        const height = distZ + h;
        const ground = height / Math.max(0.02, distZ / distCenter); // (along the view to the ground)
        return own(zoom + Math.log2(distCenter / ground), dist2d, height, ground, fov);
      };
    }
  };
  map.setSourceTileLodParams(lod.zoomLevels, lod.tileRatio);
  // (the plane windows' cameras keep MapLibre's own for the ground's heights: 9.314 and 3 are its defaults)
  // (the pictures are painted on the ground's tiles: for a photo these must be as fine)
  map.setSourceTileLodParams(...(lod.ground || (terrain ? [LOD.zoomLevels + 2, 1.5] : [9.314, 3])), 'terrain');
  map.setSourceTileLodParams(terrain ? LOD.zoomLevels + 2 : 9.314, terrain ? 1.5 : 3, 'hillshade');
  wrap();
}
// The flat layers are painted onto the terrain through a texture per terrain tile, 2048 px square (22 MB).
// On phones half that (5.6 MB): a little softer, and iPhones close the page when it uses too much memory.
// (MapLibre 6.13 has no option for it: the size is fixed when the terrain is set up, so it is set after that.)
function phoneDrapes(map) {
  const rtt = map.painter && map.painter.renderToTexture;
  if (!window.matchMedia('(pointer: coarse)').matches || !map.terrain || !rtt || typeof rtt.rttSize !== 'number') return;
  map.terrain.qualityFactor = 1;
  rtt.rttSize = map.terrain.tileManager.tileSize;
}
const LOADING_GROUND = '#3a4236'; // under the satellite pictures where they are still loading
const NIGHT_GROUND = '#030817';
// The buildings' colours; at night (0 day … 1 night) they darken (the map's light only shades them) and the glass
// and the tower cab glow with the lights inside.
function terminalColors(night) {
  const k = Math.min(0.8, night * 0.85);
  const c = (day) => (k > 0.01 ? mixHex(day, NIGHT_GROUND, k) : day);
  const lit = (day, glow) => (night > 0.05 ? mixHex(day, glow, Math.min(1, night * 1.2)) : day);
  const own = k > 0.01 ? ['interpolate', ['linear'], ['literal', k], 0, ['to-color', ['get', 'col']], 1, NIGHT_GROUND] : ['get', 'col'];
  return ['case', ['has', 'col'], own, ['match', ['get', 'part'], 'tower', c('#aab4c2'), 'cab', lit('#27313f', '#c9e3ff'), 'hangar', c('#7b8590'),
    'carpark', c('#6b7280'), 'hall', c('#9aa7b8'), 'bridge', c('#c3ccd8'), 'glass', lit('#35506a', '#f5c66e'), 'roof', c('#e3e7ed'), 'plant', c('#6d7682'),
    'canopy', c('#dfe5ec'), 'road', c('#3b4048'), 'mast', c('#d1d5db'), c('#8a96a8')]];
}
const satSource = { on: false }; // fgsat:// registered (js/scenery.js)
let demRev = 0; // goes up when airports are levelled again (the tiles are loaded again)
function demSource(maxzoom) {
  if (FG.flat && !demSource.on) { maplibregl.addProtocol('fgdem', FG.flat.protocol); demSource.on = true; }
  const tiles = [demSource.on ? `fgdem://{z}/{x}/{y}?r=${demRev}` : 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'];
  return { type: 'raster-dem', tiles, tileSize: 512, encoding: 'terrarium', maxzoom, attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>' };
}
// An airport's runways or layout changed: level it again where its tiles are drawn already.
function relevel() {
  if (!FG.flat || !FG.flat.check()) return;
  demRev++;
  runwayGround.clear();
  for (const map of [v.map, ...chaseMaps]) {
    for (const id of ['terrain', 'hillshade']) {
      const src = map && map.getSource(id);
      if (src && src.setTiles) src.setTiles(demSource(src.maxzoom).tiles);
    }
  }
}
function transformStyle(_prev, style) {
  style.projection = { type: 'globe' };
  // Terrain heights from zoom 12 on are only made larger, not loaded finer: runways are flat, and the
  // finer tiles cost a lot of downloads and memory when zoomed in on an airport.
  // The tiles come through fgdem:// (js/flatground.js): the airports in them levelled, so runways and taxiways
  // don't go over the old ground's pits and humps or the buildings and trees in the heights.
  style.sources.terrain = demSource(12);
  style.sources.hillshade = demSource(13);
  // Esri's aerial imagery, the same as the 2D map: sharp down to single aircraft (Sentinel-2 stopped at 10 m).
  // (through fgsat://, js/scenery.js: from the prepared scenery's cache where an area was prepared, else Esri)
  if (FG.scenery && FG.scenery.ok && !satSource.on) { maplibregl.addProtocol('fgsat', FG.scenery.protocol); satSource.on = true; }
  style.sources.satellite = {
    type: 'raster', tileSize: 256, maxzoom: 18,
    tiles: [satSource.on ? 'fgsat://{z}/{y}/{x}' : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
  };
  style.terrain = { source: 'terrain', exaggeration: TERRAIN_EXAG };
  style.sky = {
    'sky-color': '#7fb4ec', 'horizon-color': '#dbe9f7', 'fog-color': '#e6eef7',
    'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 8, 0],
  };
  const firstSymbol = style.layers.findIndex((l) => l.type === 'symbol');
  // The map's own land, water and roads lie under the satellite picture: not drawn (nor their tiles
  // read) while it shows. The background stays for where an aerial tile is still loading, dark then: the
  // map's cream land with the labels on it looked like the plain map had come back (following a plane, the
  // tiles near it are often still on their way).
  v.underSatellite = style.layers.slice(0, firstSymbol).filter((l) => l.type !== 'background').map((l) => l.id);
  for (const l of style.layers.slice(0, firstSymbol)) {
    if (v.underSatellite.includes(l.id)) l.layout = { ...l.layout, visibility: v.satellite ? 'none' : (l.layout && l.layout.visibility) || 'visible' };
  }
  const bg = style.layers.find((l) => l.type === 'background');
  if (bg) {
    v.landColor = (bg.paint && bg.paint['background-color']) || '#f8f4f0';
    bg.paint = { ...bg.paint, 'background-color': v.satellite ? LOADING_GROUND : v.landColor };
  }
  style.layers.splice(firstSymbol, 0,
    { id: 'satellite', type: 'raster', source: 'satellite', layout: { visibility: v.satellite ? 'visible' : 'none' } },
    { id: 'hills', type: 'hillshade', source: 'hillshade', paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#47402f' } });
  style.sources['fg-airports'] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  style.sources['fg-routes'] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  style.sources['fg-gates'] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  const visible = ['>=', ['zoom'], ['get', 'minz']];
  const kind = (k) => ['==', ['get', 'kind'], k];
  style.layers.push(
    { id: 'fg-taxiway-shoulders', type: 'line', source: 'fg-gates', minzoom: 13, filter: kind('taxiway'),
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#5f6670', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 10, ['get', 'e10'], 22, ['get', 'e22']] } },
    { id: 'fg-taxiways', type: 'line', source: 'fg-gates', minzoom: GATE_MINZOOM, filter: kind('taxiway'),
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#4a515c', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 10, ['get', 'w10'], 22, ['get', 'w22']] } },
    { id: 'fg-taxi-lines', type: 'line', source: 'fg-gates', minzoom: 14, filter: kind('twline'),
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#e3b70f', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.8, 17, 1.6, 19, 3] } },
    { id: 'fg-runways', type: 'fill', source: 'fg-gates', minzoom: RUNWAY_MINZOOM, filter: kind('runway'),
      paint: { 'fill-color': ['case', ['==', ['get', 'paved'], 1], '#2b2f36', '#6f9a55'] } },
    { id: 'fg-apron', type: 'fill', source: 'fg-gates', minzoom: GATE_MINZOOM, filter: kind('apron'),
      paint: { 'fill-color': '#3a4049', 'fill-opacity': 1 } }, // (solid: the satellite's planes must not show through)
    { id: 'fg-pad', type: 'fill', source: 'fg-gates', minzoom: GATE_MINZOOM, filter: kind('pad'),
      paint: { 'fill-color': '#6b7280', 'fill-opacity': 1, 'fill-outline-color': '#cbd5e1' } },
    { id: 'fg-runway-lines', type: 'line', source: 'fg-gates', minzoom: GATE_MINZOOM, maxzoom: 14, filter: kind('rwline'),
      paint: { 'line-color': '#f3f4f6', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 16, 2], 'line-dasharray': [6, 5] } },
    { id: 'fg-runway-paint', type: 'fill', source: 'fg-gates', minzoom: 14, filter: kind('rwpaint'),
      paint: { 'fill-color': '#eef0f3', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.75, 16, 0.95] } },
    { id: 'fg-holds', type: 'fill', source: 'fg-gates', minzoom: 15, filter: kind('hold'), paint: { 'fill-color': '#f2c40f' } },
    { id: 'fg-paint', type: 'line', source: 'fg-gates', minzoom: 15, filter: kind('paint'),
      paint: { 'line-color': '#e5e7eb', 'line-width': 1, 'line-opacity': 0.8 } },
    { id: 'fg-stands', type: 'line', source: 'fg-gates', minzoom: 14, filter: ['in', ['get', 'kind'], ['literal', ['lead', 'stop']]],
      layout: { 'line-cap': 'butt' },
      paint: { 'line-color': '#facc15', 'line-width': ['case', ['==', ['get', 'kind'], 'stop'], 3, 1.2] } },
    { id: 'fg-terminals', type: 'fill-extrusion', source: 'fg-gates', minzoom: GATE_MINZOOM, filter: kind('building'),
      paint: {
        'fill-extrusion-color': terminalColors(0),
        'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 1,
      } },
    { id: 'fg-bridges', type: 'fill-extrusion', source: 'fg-gates', minzoom: 13, filter: kind('bridge'),
      paint: { 'fill-extrusion-color': '#b8c2cf', 'fill-extrusion-base': 3, 'fill-extrusion-height': 6.5 } },
    { id: 'fg-preview', type: 'fill', source: 'fg-gates', minzoom: RUNWAY_MINZOOM, filter: kind('preview'),
      paint: { 'fill-color': '#22d3ee', 'fill-opacity': 0.28, 'fill-outline-color': '#67e8f9' } },
    { id: 'fg-preview-lines', type: 'line', source: 'fg-gates', minzoom: 13, filter: kind('pvline'),
      paint: { 'line-color': '#22d3ee', 'line-width': 1.5, 'line-dasharray': [2, 2] } },
    { id: 'fg-preview-labels', type: 'symbol', source: 'fg-gates', minzoom: RUNWAY_MINZOOM, filter: kind('pvlabel'),
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true },
      paint: { 'text-color': '#a5f3fc', 'text-halo-color': '#083344', 'text-halo-width': 1.4 } },
    { id: 'fg-runway-numbers', type: 'symbol', source: 'fg-gates', minzoom: 14, filter: kind('rwnum'),
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-rotate': ['get', 'rot'], 'text-rotation-alignment': 'map', 'text-pitch-alignment': 'map',
        'text-size': ['interpolate', ['exponential', 2], ['zoom'], 13, ['get', 's13'], 19, ['get', 's19']], 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': '#eef0f3' } },
    { id: 'fg-gate-labels', type: 'symbol', source: 'fg-gates', minzoom: 16, filter: kind('label'),
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true },
      paint: { 'text-color': '#facc15', 'text-halo-color': '#000', 'text-halo-width': 1.2 } },
  );
  // Night (daylight3d): the ground darkens under the routes, airports and planes, and the taxiway
  // centre lines light up. All flat, so they stay in the one run of draped layers.
  // Zoomed out the night side of the world (an image, nightImage); from zoom 7 to 9 that hands over to one darkness for
  // the view, from the sun at its centre (MapLibre doesn't draw a picture of the world that close in, and the view
  // is a few km across there anyway).
  style.sources['fg-night'] = { type: 'image', url: CLEAR_PNG, coordinates: NIGHT_CORNERS };
  style.layers.push(
    { id: 'fg-night', type: 'raster', source: 'fg-night', maxzoom: 9,
      paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 7, 1, 9, 0], 'raster-fade-duration': 0, 'raster-resampling': 'linear' } },
    // (a background layer, not a fill over the world: a fill is drawn from its tiles, and where those hadn't come yet
    // on a new bit of ground, ahead of a followed plane, it was day there under the night sky)
    { id: 'fg-night-local', type: 'background', minzoom: 7,
      paint: { 'background-color': NIGHT_GROUND, 'background-opacity': 0 } },
    { id: 'fg-taxi-lights', type: 'line', source: 'fg-gates', minzoom: 13, filter: kind('twline'),
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': '#4ade80', 'line-opacity': 0, 'line-blur': 0.5,
        'line-width': ['interpolate', ['exponential', 2], ['zoom'], 14, 1, 17, 2, 19, 3.2],
        'line-dasharray': [0.2, 5] } },
  );
  style.layers.push(
    {
      id: 'fg-routes', type: 'line', source: 'fg-routes',
      layout: { 'line-cap': 'round' },
      paint: {
        'line-color': ['match', ['get', 'kind'], 'ferry', COLORS.ferry, COLORS.route],
        'line-width': ['case', ['==', ['get', 'selected'], 1], 4, 2.2],
        'line-opacity': 0.85,
      },
    },
    {
      id: 'fg-airports', type: 'circle', source: 'fg-airports', filter: visible,
      paint: {
        'circle-color': ['get', 'color'],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, ['+', 1.5, ['*', 0.8, ['get', 'size']]], 10, ['+', 4, ['*', 1.6, ['get', 'size']]]],
        'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5,
      },
    },
    {
      id: 'fg-airport-labels', type: 'symbol', source: 'fg-airports', filter: visible,
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 12,
        'text-anchor': 'left', 'text-offset': [0.8, 0], 'symbol-sort-key': ['-', 10, ['+', ['get', 'size'], ['*', 10, ['get', 'own']]]],
      },
      paint: { 'text-color': '#1f2328', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
    });
  // Over terrain, MapLibre paints each run of flat layers (one not broken by labels, 3D buildings or
  // circles) into a texture of its own per terrain tile, 2048 px square (22 MB). Mixed in style order there
  // were six runs: low and tilted, 18 tiles × 6 = 2.4 GB, and iPhones closed the page. All flat layers come
  // first now (in their order), so there is one run; what stands on them is drawn over them anyway.
  const DRAPED = ['background', 'fill', 'line', 'raster', 'hillshade', 'color-relief'];
  style.layers = [...style.layers.filter((l) => DRAPED.includes(l.type)), ...style.layers.filter((l) => !DRAPED.includes(l.type))];
  return style;
}

// ---------- three.js layer ----------
const TERRAIN_EXAG = 1; // real hill heights (1.5 made the mountains look far too high); flight heights are stretched the same

// Shown ground height (already exaggerated) at an airport, remembered once the terrain there has loaded.
function fieldElevation(map, code) {
  v.elev = v.elev || {};
  if (v.elev[code] != null) return v.elev[code];
  const a = G.airportByCode[code];
  const e = a ? map.queryTerrainElevation([a.lon, a.lat]) : null;
  if (e != null && e !== 0) v.elev[code] = e;
  return e || 0;
}
// The ground a flight's heights are drawn from: the ground at its lift-off point, then at its touchdown point
// ({ e0, e1 }, shown metres). Read from the terrain tiles themselves at the finest zoom the 3D map draws (12):
// the map's own queryTerrainElevation answers from whatever tile has loaded there, and the field height kept
// from a zoomed-out look was up to 100 m off (Bern: 617 m instead of 509 m), so planes jumped up when they left
// the runway (or dropped onto it on landing). fieldElevation until the tile is in.
const runwayGround = new Map(); // "lat,lon" -> metres, null while its tile loads
function groundOf(pt) {
  const key = `${pt[0].toFixed(5)},${pt[1].toFixed(5)}`;
  if (!runwayGround.has(key)) {
    if (runwayGround.size > 600) runwayGround.clear();
    runwayGround.set(key, null);
    (FG.flat ? FG.flat.heightsAt([pt], 12) : heightsAt([pt], 12)).then(([h]) => { runwayGround.set(key, h); if (v.map) v.map.triggerRepaint(); }, () => {});
  }
  return runwayGround.get(key);
}
function fieldBase(map, p) {
  const tr = G.flightTrack(p);
  const at = (i, code) => {
    const h = tr ? groundOf(tr.pts[i]) : null;
    return h != null ? h * TERRAIN_EXAG : fieldElevation(map, code);
  };
  return { e0: at(tr ? tr.idx.lift : 0, p.flight.from), e1: at(tr ? tr.idx.touch : 0, p.flight.to) };
}
// Height a plane is drawn at: heights in the game are above the airports, from the departure runway's ground
// to the arrival runway's, stretched like the hills, and never below the terrain under the plane; always
// clearly above the ground when zoomed out (shownAlt). The clearance kept over the terrain grows with the
// height, so leaving the runway is not a jump.
function drawnAlt(map, p, pose, len, exag, lift) {
  const under = map.queryTerrainElevation([pose.lon, pose.lat]) || 0;
  let base = under;
  if (pose.st && pose.altM > 0) {
    const f = pose.st.airFrac;
    const { e0, e1 } = fieldBase(map, p);
    base = e0 * (1 - f) + e1 * f;
  }
  const rise = shownAlt(pose.altM * TERRAIN_EXAG, len, exag, lift);
  return Math.max(base + rise, under + Math.min(rise, 150 * TERRAIN_EXAG) + Math.min(len * exag * 0.12, pose.altM * TERRAIN_EXAG));
}
// `lift` (m): how far the model's wheels are below its middle (planeModel); the placeholder hovers.
function shownAlt(altM, len, exag, lift = 0.12 * len) {
  return Math.max(altM, (altM / 11000) * len * exag * 1.2) + lift * exag;
}

const tmp = { up: new THREE.Vector3(), east: new THREE.Vector3(), north: new THREE.Vector3(), fwd: new THREE.Vector3(), right: new THREE.Vector3(), pos: new THREE.Vector3() };

// The longitude of the view being drawn (set by each layer's render before it places anything): flat, points are
// put in the copy of the world nearest it, so a plane over the Pacific beyond ±180° isn't drawn a world away.
let lonRef = 0;
// World frame for a point: sphere (radius 1) on the globe, mercator 0..1 otherwise (`keep`: the longitude as it is,
// for a line already unwrapped).
function frameAt(lat, lon, altM, globe, keep) {
  const { up, east, north, pos } = tmp;
  if (globe) {
    const la = lat * Math.PI / 180;
    const lo = lon * Math.PI / 180;
    up.set(Math.sin(lo) * Math.cos(la), Math.sin(la), Math.cos(lo) * Math.cos(la));
    east.set(Math.cos(lo), 0, -Math.sin(lo));
    north.crossVectors(up, east);
    pos.copy(up).multiplyScalar(1 + altM / EARTH_R);
    return 1 / EARTH_R; // world units per metre
  }
  if (!keep) lon += 360 * Math.round((lonRef - lon) / 360);
  const mc = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], altM);
  pos.set(mc.x, mc.y, mc.z);
  east.set(1, 0, 0);
  north.set(0, -1, 0);
  up.set(0, 0, 1);
  return mc.meterInMercatorCoordinateUnits();
}

// three.js and MapLibre share the WebGL context: reset it and make MapLibre re-apply its own state.
function restoreGl(renderer, map) {
  renderer.resetState();
  if (map.painter && map.painter.context && map.painter.context.setDirty) map.painter.context.setDirty();
}

// Pose a plane's model (planeLayer and the chase camera): at the pose, `altM` up, `exag` times its real size,
// heading, bank and pitch eased towards the pose's (frame-rate independent). `lineUp`: parked planes (index
// at their airport) are lined up beside each other where they are drawn too big to stand at their gates.
function placeModel(e, pose, altM, exag, globe, now, lineUp) {
  const len = e.obj.userData.len;
  // (real seconds since the last frame; none while the game is paused, so a bounce or smoke waits)
  const dtR = e.lastFrame == null || photoOn() || (FG.ui && !FG.ui.speed && !e.pilot) ? 0 : Math.min(0.25, Math.max(0, (now - e.lastFrame) / 1000));
  const unit = frameAt(pose.lat, pose.lon, altM, globe);
  const light = v.sp && nightOn() ? G.daylight(pose.lat, pose.lon, 0, v.sp) : 1; // (where the plane is)
  // Ease heading, bank and pitch towards the target, so the plane turns, rolls and pitches
  // smoothly instead of snapping (frame-rate independent).
  // (a photo: nothing eases or spins on, and everything is where it belongs at once; the hand-flown plane as it was)
  const held = photoOn(), still = held && !e.pilot;
  const k = e.att && !e.pilot && !still ? 1 - Math.exp(-Math.min(0.25, (now - e.lastFrame) / 1000) / 0.35) : 1;
  if (!e.att) e.att = { heading: pose.heading, bank: 0, pitch: 0 };
  // (how far the attitude still has to go: what the control surfaces are doing, see surfaceAngles())
  const toGo = { bank: (pose.bank || 0) - e.att.bank, pitch: (pose.pitch || 0) - e.att.pitch, heading: wrap180(pose.heading - e.att.heading) };
  e.att.heading = (e.att.heading + wrap180(pose.heading - e.att.heading) * k + 360) % 360;
  e.att.bank += ((pose.bank || 0) - e.att.bank) * k;
  e.att.pitch += ((pose.pitch || 0) - e.att.pitch) * k;
  const liv = e.obj.userData.liv;
  if (liv && liv.length) {
    const target = wingFlex(e.type, pose, e.obj.id * 1.7) * e.obj.userData.wingFlexScale;
    // propellers and fans spin up and down with the engines (looks only); propellers blur into their disc when fast
    const dt = e.lastFrame == null || held ? 0 : Math.min(0.25, Math.max(0, (now - e.lastFrame) / 1000));
    if (e.pilot && Number.isFinite(e.flex) && Number.isFinite(e.flexV || 0)) {
      // flown by hand: the wing is a lightly damped spring (about one swing a second), so a sharp pull or a bump
      // makes the tips overshoot and bounce a few times before they settle
      const w = 2 * Math.PI * 1.0, zeta = 0.15;
      e.flexV = e.flexV || 0;
      for (let left = dt; left > 1e-6; left -= 1 / 120) {
        const h = Math.min(1 / 120, left);
        e.flexV += (w * w * (target - e.flex) - 2 * zeta * w * e.flexV) * h;
        e.flex += e.flexV * h;
      }
    } else { e.flex = !Number.isFinite(e.flex) ? target : e.flex + (target - e.flex) * k; e.flexV = 0; }
    // thrust reversers deploy in about a second and stow again below 60 kt; reversing propellers spin up
    const rev = e.obj.userData.rev;
    e.rev = (e.rev || 0) + (revTarget(pose) - (e.rev || 0)) * (still ? 1 : 1 - Math.exp(-dt / 0.4));
    if (e.rev < 0.002) e.rev = 0;
    if (e.obj.userData.reheat) reheatTick(e.obj.userData.reheat, pose, dt, held ? animNow() : now, light);
    const disc = e.obj.userData.disc;
    const rate = propRate(pose, !!disc) * (rev && rev.prop ? 1 + 0.5 * e.rev : 1);
    e.spinRate = (e.spinRate || 0) + (rate - (e.spinRate || 0)) * (1 - Math.exp(-dt / 1.5));
    e.spin = ((e.spin || 0) + Math.min(e.spinRate, SEEN) * dt) % (2 * Math.PI);
    const blur = disc ? Math.min(1, Math.max(0, (e.spinRate - SEEN) / (BLURRED - SEEN))) : 0;
    if (disc) { disc.group.visible = blur > 0.01; disc.material.opacity = blur; }
    // control surfaces move over a few tenths of a second, flaps over a few seconds
    const c = surfaceAngles(pose, toGo);
    if (!e.ctl) e.ctl = c;
    const kq = still ? 1 : 1 - Math.exp(-dt / 0.3), kf = still ? 1 : 1 - Math.exp(-dt / 3);
    for (const n of ['ail', 'elev', 'rud']) e.ctl[n] += (c[n] - e.ctl[n]) * kq;
    e.ctl.flap += (c.flap - e.ctl.flap) * kf;
    if (e.obj.userData.nav) e.obj.userData.nav.uFlex.value = e.flex;
    for (const u of liv) {
      u.livFlex.value = e.flex;
      if (u.livLight) u.livLight.value = 0.15 + 0.85 * light;
      u.livSpin.value = e.spin;
      u.livBlur.value = blur;
      u.livAil.value = e.ctl.ail;
      u.livFlap.value = e.ctl.flap;
      u.livElev.value = e.ctl.elev;
      u.livRud.value = e.ctl.rud;
      u.livRev.value = rev ? e.rev : 0;
      u.livRevKind.value = rev ? rev.kind : 0;
      u.livRevX.value = rev ? rev.x : 0;
      // the parts broken off it (drawPilot), or the one part it is (pilotPieces)
      if (u.livCut) u.livCut.value.copy(e.cut || NO_PARTS);
      if (u.livKeep) u.livKeep.value.copy(e.keep || NO_PARTS);
    }
  }
  e.lastFrame = now;
  setNavLights(e, pose, photoOn() ? animNow() : now, light);
  const ud = e.obj.userData;
  // the shock absorbers: how much higher the plane is drawn as it settles onto its legs, and the nose's bounce
  const ol = ud.oleo && ud.gear && ud.mainY != null && !ud.sit ? oleo(e, ud, pose, exag, dtR) : null;
  const h = e.att.heading * DEG;
  const pitch = e.att.pitch * DEG + (ol ? ol.dPitch : 0);
  const bank = e.att.bank * DEG;
  const { fwd, right, up, east, north, pos } = tmp;
  fwd.copy(north).multiplyScalar(Math.cos(h)).addScaledVector(east, Math.sin(h));
  right.copy(east).multiplyScalar(Math.cos(h)).addScaledVector(north, -Math.sin(h));
  // Pitch about the wing axis, then bank about the nose (right turn = right wing down).
  const nose = fwd.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(up, Math.sin(pitch));
  const lift = up.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(fwd, -Math.sin(pitch));
  const wing = right.clone().multiplyScalar(Math.cos(bank)).addScaledVector(lift, -Math.sin(bank));
  const top = lift.clone().multiplyScalar(Math.cos(bank)).addScaledVector(right, Math.sin(bank));
  right.copy(wing);
  // Pitched about the main wheels, not the middle: they stay on the runway as the nose comes up at rotation or
  // down after touchdown (the tail used to dip into it and the main wheels sink in). Tail-wheel aircraft are left.
  if (ud.mainY != null && !ud.sit) {
    const raise = ud.lift * (Math.cos(pitch) - 1) - ud.mainY * Math.sin(pitch) + (ol ? ol.lift : 0);
    pos.addScaledVector(up, raise * exag * unit);
    // the bogies: flat on the runway, tilted in the air, the lowest wheels touching first
    if (ud.gear) setBogies(ud.gear, (ol ? ol.wheels : (pose.altM || 0) * TERRAIN_EXAG / exag) / ud.wide, pitch / DEG, ud.wide);
  }
  // Zoomed out, enlarged parked planes would overlap at their gates: line them up instead.
  if (lineUp != null && !pose.flying && (!pose.gate || exag > 2.5)) {
    pos.addScaledVector(east, lineUp * len * exag * 1.1 * unit).addScaledVector(north, len * exag * 0.9 * unit);
  }
  const s = unit * exag;
  e.obj.matrix.makeBasis(right.multiplyScalar(s), nose.multiplyScalar(s), top.multiplyScalar(s)).setPosition(pos);
  e.obj.matrixWorldNeedsUpdate = true;
  if (ol && ol.touch) tyreSmoke(e, ud, pose, exag, unit, h);
  if (e.smoke) smokeTick(e, dtR);
}

// ---------- shock absorbers and tyre smoke ----------
// The legs' shock absorbers (js/gear3d.js setOleo) as damped springs in real time, so they work the same at any game
// speed: in the air the pistons hang out at full length (a tilted bogie below that), coming down the lowest wheels
// meet the runway first, the bogie is pushed flat and the plane settles onto its legs, pushing them in a little
// further than they stand and bouncing back; the nose leg the same as the nose wheel comes down. All in metres at
// the model's size (the pose's height / exag). Returns how much higher the plane is drawn than its pose (`lift`),
// the nose's extra pitch (radians), how high the main wheels are and whether they have just touched down.
// (kick, noseKick: m/s more downwards as the main wheels and the nose wheel meet the runway: the weight coming onto
// the legs, which the plane drawn coming down slowly in its last metres doesn't give)
const OLEO = { hz: 1.6, damp: 0.3, noseHz: 2.2, noseDamp: 0.4, kick: 1.3, noseKick: 0.7 };
function spring(s, target, hz, damp, dt, min) {
  const w = 2 * Math.PI * hz;
  const n = Math.ceil(dt / 0.008);
  for (let i = 0; i < n; i++) {
    s.v += (w * w * (target - s.y) - 2 * damp * w * s.v) * (dt / n);
    s.y += s.v * (dt / n);
    if (s.y < min) { s.y = min; s.v = Math.max(0, s.v); }   // (bottomed out)
  }
}
function oleo(e, ud, pose, exag, dt) {
  const o = ud.oleo;
  const h = Math.max(0, (pose.altM || 0) * TERRAIN_EXAG / exag);   // the pose's height above standing on the runway
  // the lowest wheels touch from here down (a tilted bogie's hang below a flat one's, more or less with the pitch)
  const reach = o.main + (o.tilt ? o.half * Math.sin(Math.max(0, Math.sign(o.tilt) * (o.tilt + e.att.pitch)) * DEG) : 0);
  const T = Math.min(h, reach);
  const s = e.oleo || (e.oleo = { m: { y: T, v: 0 }, n: null, up: false });
  spring(s.m, T, OLEO.hz, OLEO.damp, dt, -0.5 * o.main);
  const body = h - T + s.m.y;   // how high the plane is drawn above standing
  const wheels = Math.max(0, body - o.main);   // (the bogie pivots' height above the runway, legs out)
  // the nose wheel: where the pitch puts it (the plane pitches about the main wheels), at most its leg's length up;
  // nose down on the runway (braking hard: the hand-flown A350's pose tips forward) its leg is pushed in, most of
  // its stroke at most (further down the nose is held up: the wheel stays on the runway)
  const Tw = Math.min(o.nose, body + o.arm * Math.sin(e.att.pitch * DEG));
  const Tn = Math.max(-0.7 * o.nose, Tw);
  if (!s.n) s.n = { y: Tn, v: 0 };
  if (s.n.y > 0.05 && Tn <= 0 && dt > 0 && pose.flying) s.n.v -= OLEO.noseKick;
  spring(s.n, Tn, OLEO.noseHz, OLEO.noseDamp, dt, -0.75 * o.nose);
  setOleo(ud.gear, s.m.y, s.n.y, ud.wide);
  // touchdown: the main wheels on the runway after being well clear of it, at landing speed
  let touch = false;
  if (wheels > 0.5) s.up = true;
  else if (s.up && wheels < 0.01) {
    s.up = false;
    touch = !!(pose.st && pose.st.speedKmh > 120 && (pose.st.phase === 'landing' || pose.st.phase === 'approach'));
    if (touch) s.m.v -= OLEO.kick;
  }
  return { lift: s.m.y - T, dPitch: o.arm > 0 ? (s.n.y - Tw) / o.arm : 0, wheels, touch };
}

// Tyre smoke: at touchdown the main wheels, standing still, are spun up by the runway and leave a puff of burnt rubber
// each, dragged forward a little, left hanging behind as the plane rolls on, drifting with the wind, rising, spreading
// and fading. The puffs are points in the touchdown spot's frame (metres, along the runway), kept as a child of the
// plane (its matrix undoes the plane's own, so they stay where they were made) and sized in pixels from how far
// across the screen their metres reach.
const SMOKE = { puffs: 16, life: 4, spin: 0.6 };   // (spin: the seconds the wheels take to spin up, letting smoke out)
const SMOKE_VS = `
uniform float uAge; uniform float uLife; uniform vec2 uView; uniform vec3 uWind;
attribute vec3 vel; attribute float t0; attribute float size; attribute float shade;
varying float vA; varying float vShade;
vec2 ndc(vec3 p) { vec4 c = projectionMatrix * modelViewMatrix * vec4(p, 1.0); return c.xy / max(c.w, 1e-9); }
void main() {
  float age = uAge - t0;
  float t = max(age, 0.0);
  vec3 p = position + vel * (1.0 - exp(-2.5 * t)) / 2.5 + uWind * t + vec3(0.0, 0.0, 0.7 * t);
  float s = size * (1.0 + 2.0 * sqrt(t));
  vec4 c = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  gl_Position = c;
  vec2 o = c.xy / max(c.w, 1e-9);
  float px = max(length(ndc(p + vec3(s, 0.0, 0.0)) - o), max(length(ndc(p + vec3(0.0, s, 0.0)) - o), length(ndc(p + vec3(0.0, 0.0, s)) - o))) * 0.5 * max(uView.x, uView.y);
  float u = t / uLife;
  vA = age < 0.0 || u >= 1.0 ? 0.0 : smoothstep(0.0, 0.12, t) * (1.0 - u) * (1.0 - u) * 0.8;
  vShade = shade;
  gl_PointSize = c.w > 0.0 && vA > 0.0 ? min(px, 2048.0) : 0.0;
}`;
const SMOKE_FS = `
uniform float uLight;
varying float vA; varying float vShade;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float a = vA * (1.0 - smoothstep(0.2, 0.5, length(q)));
  if (a < 0.01) discard;
  vec3 col = mix(vec3(0.94, 0.94, 0.95), vec3(0.66, 0.66, 0.69), vShade) * (0.86 + 0.2 * (1.0 - gl_PointCoord.y));
  col *= mix(vec3(0.3, 0.32, 0.38), vec3(1.0), uLight);   // (lit by the runway lights at night)
  gl_FragColor = vec4(col, a);
}`;
const smokeView = new THREE.Vector2();
function tyreSmoke(e, ud, pose, exag, unit, heading) {
  const o = ud.oleo;
  const n = o.mains.length * SMOKE.puffs;
  if (!e.smoke || e.smoke.userData.n !== n) {
    const g = new THREE.BufferGeometry();
    for (const [a, k] of [['position', 3], ['vel', 3], ['t0', 1], ['size', 1], ['shade', 1]]) g.setAttribute(a, new THREE.BufferAttribute(new Float32Array(n * k), k));
    const m = new THREE.ShaderMaterial({
      uniforms: { uAge: { value: 0 }, uLife: { value: SMOKE.life }, uView: { value: new THREE.Vector2(1, 1) }, uWind: { value: new THREE.Vector3() }, uLight: { value: 1 } },
      vertexShader: SMOKE_VS, fragmentShader: SMOKE_FS, transparent: true, depthWrite: false,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.matrixAutoUpdate = false;
    pts.renderOrder = 9;
    pts.userData = { n, at: new THREE.Matrix4(), inv: new THREE.Matrix4() };
    pts.onBeforeRender = (renderer, scene) => {
      renderer.getDrawingBufferSize(smokeView);
      m.uniforms.uView.value.copy(smokeView);
      m.uniforms.uLight.value = scene.userData.light ?? 1;
    };
    if (e.smoke) e.obj.remove(e.smoke);
    e.obj.add(pts);
    e.smoke = pts;
  }
  const g = e.smoke.geometry;
  const tyre = o.main / 0.42;   // (about the main tyres' size: their legs pull out 0.42 of it)
  // the wheels move on along the smoke's frame while it is let out (at the speed drawn, real seconds)
  const runM = Math.min(60, ((pose.st.speedKmh / 3.6) * (pose.pilot ? 1 : FG.ui ? FG.ui.speed || 1 : 1)) / exag);
  let i = 0;
  for (const [x, y] of o.mains) {
    for (let k = 0; k < SMOKE.puffs; k++, i++) {
      const t0 = (k / SMOKE.puffs) * SMOKE.spin * (0.85 + Math.random() * 0.3);
      g.attributes.position.setXYZ(i, x + (Math.random() - 0.5) * tyre * 0.5, y + runM * t0, -ud.lift + tyre * 0.35);
      g.attributes.vel.setXYZ(i, Math.sign(x) * Math.random() * 2.5, 5 + Math.random() * 9, 0.4 + Math.random() * 1.2);
      g.attributes.t0.setX(i, t0);
      g.attributes.size.setX(i, tyre * (1 + Math.random() * 0.9) * (1.3 - 0.6 * k / SMOKE.puffs));   // (less as they spin up)
      g.attributes.shade.setX(i, Math.random());
    }
  }
  for (const a of Object.values(g.attributes)) a.needsUpdate = true;
  // the wind in the frame along the runway (m/s, at the model's size)
  const st = pose.st;
  const to = ((st.windFrom || 0) + 180) * DEG - heading;
  const ms = (st.windKt || 0) * 0.514 / exag;
  e.smoke.material.uniforms.uWind.value.set(Math.sin(to) * ms, Math.cos(to) * ms, 0);
  // the frame: where the plane is, along its heading, upright, metres at the model's size
  const { up, east, north, pos } = tmp;
  const f = north.clone().multiplyScalar(Math.cos(heading)).addScaledVector(east, Math.sin(heading)).multiplyScalar(unit * exag);
  const r = east.clone().multiplyScalar(Math.cos(heading)).addScaledVector(north, -Math.sin(heading)).multiplyScalar(unit * exag);
  e.smoke.userData.at.makeBasis(r, f, up.clone().multiplyScalar(unit * exag)).setPosition(pos);
  e.smoke.userData.age = 0;
  e.smoke.visible = true;
}
// The smoke's age, and its matrix: the touchdown frame seen from the plane, which has moved on.
function smokeTick(e, dt) {
  const sm = e.smoke;
  if (!sm.visible) return;
  sm.userData.age += dt;
  if (sm.userData.age > SMOKE.life + 0.4) { sm.visible = false; return; }
  sm.material.uniforms.uAge.value = sm.userData.age;
  sm.matrix.copy(sm.userData.inv.copy(e.obj.matrix).invert()).multiply(sm.userData.at);
  sm.matrixWorldNeedsUpdate = true;
}

// ---------- afterburners (reheat) ----------
// Concorde's Olympus 593s light their reheat for take-off and for the climb through Mach 1: a flame out of each
// round nozzle (js/livery.js markEngines: scene.userData.revEngines), a bright core with its shock diamonds inside a
// longer orange plume going violet at its tip, flickering. Added onto what is behind it: strong at night, faint by
// day. Hand-flown: each engine at full thrust with the levers at the take-off detent (pose.pilot.reheat, one per
// engine, left outer first); the airline's: on the take-off roll and climb-out below 1500 ft, and from FL280 to
// FL430 on the way up (the transonic acceleration).
const REHEAT = new Set(['CONCORDE']);   // (and every model with FG.data.nozzles: the F-15's afterburners)
const FLAME_VS = `
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = -mv.xyz; vN = normalMatrix * normal;
  gl_Position = projectionMatrix * mv;
}`;
const FLAME_FS = `
uniform float uOn; uniform float uTime; uniform float uLight; uniform float uCore; uniform float uSeed;
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main() {
  float t = 1.0 - vUv.y;                                       // 0 at the nozzle, 1 at the flame's tip
  float rim = abs(dot(normalize(vN), normalize(vV)));          // (seen through its middle: thicker, brighter)
  float flick = 0.82 + 0.18 * sin(uTime * 47.0 + uSeed + t * 17.0 + vUv.x * 18.85) * sin(uTime * 29.0 + uSeed * 2.0);
  vec3 col; float a;
  if (uCore > 1.5) {                                           // the nozzle's glowing disc, seen from behind
    float d = length(vUv - 0.5) * 2.0;
    col = mix(vec3(1.0, 0.97, 0.85), vec3(1.0, 0.55, 0.15), d);
    a = (1.0 - d * d) * 0.9;
  } else if (uCore > 0.5) {
    float diamonds = 0.45 + 0.55 * pow(abs(cos(t * 3.14159 * 4.5)), 8.0) * (1.0 - t);
    col = mix(vec3(1.0, 0.96, 0.82), vec3(1.0, 0.6, 0.2), t);
    a = min(1.0, 1.3 * pow(1.0 - t, 1.1) * diamonds * pow(rim, 0.7));
  } else {
    col = mix(vec3(1.0, 0.55, 0.18), vec3(0.55, 0.25, 0.6), smoothstep(0.3, 1.0, t));
    a = 0.8 * pow(1.0 - t, 1.6) * pow(rim, 1.2);
  }
  a *= flick * uOn * mix(1.0, 0.45, uLight);
  if (a < 0.003) discard;
  gl_FragColor = vec4(col, a);
}`;
// A fighter's afterburners come out of the nozzles named in its model (FG.data.nozzles: the F-15's engines are inside
// its fuselage, so markEngines finds none): each one's middle, radius and length, in model units.
function nozzlesOf(model, file) {
  const names = FG.data.nozzles && FG.data.nozzles[file];
  if (!names) return null;
  const out = [];
  for (const name of names) {
    const m = model.getObjectByName(name);
    if (!m || !m.geometry) continue;
    m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox;
    out.push({ x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2,
      r: (b.max.x - b.min.x + b.max.z - b.min.z) / 4, len: b.max.y - b.min.y });
  }
  return out;
}
function reheatFlames(model, nozzles, size) {
  const time = { value: 0 }, light = { value: 1 };
  const list = [...nozzles].sort((a, b) => a.x - b.x); // (left outer first: engine 1)
  return list.map((n, i) => {
    const on = { value: 0 };
    const meshes = [[1, 0.82, 0.3, 6], [0, 1.0, 0.65, 15]].map(([core, top, bottom, lenM]) => {
      const h = lenM / size.len;
      const geo = new THREE.CylinderGeometry(top * n.r, bottom * n.r, h, 20, 1, true).translate(0, -h / 2, 0);
      const mat = new THREE.ShaderMaterial({
        uniforms: { uOn: on, uTime: time, uLight: light, uCore: { value: core }, uSeed: { value: i * 1.7 + core } },
        vertexShader: FLAME_VS, fragmentShader: FLAME_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(n.x, n.y - n.len / 2 + 0.002, n.z);
      m.renderOrder = 10;
      m.visible = false;
      m.frustumCulled = false;
      model.add(m);
      return m;
    });
    // (a flame seen end on is all edges: from behind, the nozzle's hot disc and the core seen through it)
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.85 * n.r, 24).rotateX(Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { uOn: on, uTime: time, uLight: light, uCore: { value: 2 }, uSeed: { value: i } },
      vertexShader: FLAME_VS, fragmentShader: FLAME_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    }));
    disc.position.set(n.x, n.y - n.len / 2 - 0.001, n.z);
    disc.renderOrder = 10;
    disc.visible = false;
    model.add(disc);
    meshes.push(disc);
    return { eng: i, on: 0, u: on, time, light, meshes };
  });
}
function reheatTarget(pose) {
  if (pose.pilot) return pose.pilot.reheat || 0;
  const st = pose.st;
  if (!st) return 0;
  const agl = (st.altFt || 0) - (st.fieldFt || 0);
  if (st.phase === 'takeoff') return st.ground && st.speedKmh < 20 ? 0 : 1;
  return st.phase === 'climb' && (agl < 1500 || (st.altFt > 28000 && st.altFt < 43000)) ? 1 : 0;
}
function reheatTick(flames, pose, dt, now, light) {
  const tg = reheatTarget(pose);
  for (const f of flames) {
    const want = Array.isArray(tg) ? tg[f.eng] || 0 : tg;
    // (it lights in a moment, with a flicker, and goes out quicker)
    f.on += (want - f.on) * (1 - Math.exp(-dt / (want > f.on ? 0.3 : 0.15)));
    if (f.on < 0.005) f.on = 0;
    f.u.value = f.on * (want > 0 && f.on < 0.9 ? 0.7 + 0.3 * Math.random() : 1);
    f.time.value = (now / 1000) % 1000;
    f.light.value = light;
    for (const m of f.meshes) m.visible = f.on > 0;
  }
}

// ---------- fire trails (the hand-flown plane's pose.fire and its pieces' fire) ----------
// Fuel pouring out of a torn wing burns as it streams away: each frame the burning places on the drawn model (the
// stump's broken end, a burning piece's middle, the wing roots of a wreck sliding along) let out flames and black
// smoke where they are, at least one every couple of metres they moved, so a trail of fire stays behind them in the
// air or along the ground. The flames keep a little of the speed they were let out at and burn out in a second or
// two; the smoke rises and drifts for longer. One batch of sprites (the crash blasts' shader) near the aircraft.
const TRAIL_MAX = 3000;
const trail = { parts: [], next: 0, globe: null, src: new Map(), pts: null };
v.trail = trail; // (for tests)
function trailEmit(id, P, up, east, unit, f, scale, dt, now) {
  let src = trail.src.get(id);
  if (!src) { src = { p: P.clone(), acc: 0, n: 0 }; trail.src.set(id, src); }
  src.seen = now;
  const moved = src.p.distanceTo(P) / unit;
  const vel = dt > 0 && moved < 400 * dt ? P.clone().sub(src.p).divideScalar(dt) : new THREE.Vector3();
  src.acc += Math.min(120, moved / 1.6 + dt * 35 * f);
  const n = Math.floor(src.acc);
  src.acc -= n;
  const rnd = Math.random, S = scale * (0.6 + 0.4 * f);
  for (let j = 0; j < n; j++) {
    const k = (j + 1) / n;
    const at = src.p.clone().lerp(P, k);
    const smoke = ++src.n % 2 === 0;
    const q = { p: [at.x, at.y, at.z], up: up.clone().multiplyScalar(unit), east: east.clone().multiplyScalar(unit), t0: now / 1000 - (1 - k) * dt,
      v: vel.clone().multiplyScalar(smoke ? 0.08 : 0.2).add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(3 * unit)),
      smoke, rnd: rnd() };
    if (smoke) Object.assign(q, { life: 6 + 6 * rnd(), s0: (1 + rnd()) * S, grow: 1.2 * S, rise: 2.5 + 2 * rnd(), drag: 0.8 });
    else Object.assign(q, { life: 0.6 + 1.1 * rnd() * (0.6 + 0.4 * f), s0: (0.6 + 0.9 * rnd()) * S, grow: 2.2 * S, rise: 3 + 3 * rnd(), drag: 2.5 });
    if (trail.parts.length < TRAIL_MAX) trail.parts.push(q); else { trail.parts[trail.next] = q; trail.next = (trail.next + 1) % TRAIL_MAX; }
  }
  src.p.copy(P);
}
// The broken end of a wing (its last few hundredths of a half span still on), or the middle of a stretch of it, in
// the model's own frame (metres), from its vertices: once per model.
function wingSpot(e, side, from, to) {
  const key = `${side}:${from}:${to}`;
  if (!e.spots) e.spots = new Map();
  if (!e.spots.has(key)) e.spots.set(key, partMiddle(e.obj, { kind: 'wing', side, cut: from, out: to }));
  return e.spots.get(key);
}
// Where engine i of n burns (left to right): the back of its nacelle, from the reverser's cowlings js/livery.js found
// (each engine's middle in the vertices' own `livEng`), else under the wing where such an engine hangs; and the tail's end.
function engineSpot(e, i, n) {
  if (!e.engSpots || e.engSpots.length !== n) {
    const found = [], p = new THREE.Vector3();
    e.obj.traverse((o) => {
      const g = o.isMesh && o.geometry, eng = g && g.attributes.livEng, pos = g && g.attributes.position;
      if (!eng || !pos) return;
      const m = new THREE.Matrix4(); for (let k = o; k && k !== e.obj; k = k.parent) { k.updateMatrix(); m.premultiply(k.matrix); }
      for (let j = 0; j < pos.count; j++) {
        if (!(eng.getZ(j) > 0)) continue; // (its radius)
        p.fromBufferAttribute(pos, j).applyMatrix4(m);
        let q = found.find((f) => Math.abs(f.x0 - eng.getX(j)) < 0.05);
        if (!q) found.push(q = { x0: eng.getX(j), n: 0, sum: new THREE.Vector3(), back: null });
        q.sum.add(p); q.n++; if (!q.back || eng.getW(j) > q.back.w) q.back = { w: eng.getW(j), p: p.clone() };
      }
    });
    const spots = found.filter((f) => f.n > 20).map((f) => { const q = f.sum.divideScalar(f.n); return q.lerp(f.back.p, 0.45); }).sort((a, b) => a.x - b.x);
    if (spots.length !== n) { // (none read off the model: at the wings' engines' usual places)
      const w = [1, -1].map((s) => [0.34, 0.6].map((k) => wingSpot(e, -s, k - 0.05, k + 0.05)));
      spots.length = 0; for (let j = 0; j < n; j++) { const left = j < n / 2, k = n > 2 ? (left ? 1 - j : j - 2) : 0, q = w[left ? 0 : 1][k]; if (q) spots.push(q.clone()); }
    }
    e.engSpots = spots;
  }
  return e.engSpots[i] || null;
}
function tailSpot(e) {
  if (!e.tailAt) {
    let best = null; const p = new THREE.Vector3();
    e.obj.traverse((o) => {
      const g = o.isMesh && o.material.userData && o.material.userData.livFlex && o.geometry, pos = g && g.attributes.position, eng = g && g.attributes.livEng;
      if (!pos) return;
      const m = new THREE.Matrix4(); for (let k = o; k && k !== e.obj; k = k.parent) { k.updateMatrix(); m.premultiply(k.matrix); }
      for (let j = 0; j < pos.count; j += 2) { p.fromBufferAttribute(pos, j); if (Math.abs(p.x) > 0.6 || (eng && eng.getZ(j) > 0)) continue; const y = p.y; if (!best || y < best.y) best = { y, p: p.clone().applyMatrix4(m) }; }
    });
    e.tailAt = best ? best.p : wingSpot(e, 1, 0, 0.1);
  }
  return e.tailAt;
}
function updateTrails(layer, globe, mpp, centerW, now) {
  if (!trail.pts) trail.pts = blastPoints(TRAIL_MAX);
  if (trail.pts.parent !== layer.world) layer.world.add(trail.pts); // (the layer made afresh: a new map style)
  const pts = trail.pts;
  if (trail.globe !== globe) { trail.parts = []; trail.next = 0; trail.src.clear(); trail.globe = globe; }
  const e = v.pilotE, pose = e && e.pose;
  // (real seconds since the last frame, up to one: a slow frame lets out the trail it left behind, aged as it should be)
  if (trail.last != null && (now < trail.last - 1 || now > trail.last + 3000)) { trail.parts = []; trail.next = 0; trail.src.clear(); trail.last = null; } // (a replay moved to another moment)
  const dt = trail.last == null ? 0 : Math.min(1, Math.max(0, (now - trail.last) / 1000));
  trail.last = now;
  if (e && pose && e.obj.userData.liv && pilotOn()) {
    const fire = pose.fire;
    if (e.obj.matrixAutoUpdate) e.obj.updateMatrix();
    const unit = frameAt(pose.lat, pose.lon, e.altM || 0, globe);
    const up = tmp.up.clone(), east = tmp.east.clone();
    const emit = (id, local, f, scale) => { if (local && f > 0) trailEmit(id, local.clone().applyMatrix4(e.obj.matrix), up, east, unit, f, scale, dt, now); };
    if (fire && !pose.gone) {
      for (const k of [0, 1]) {
        const side = k ? 1 : -1, c = (fire.cut && fire.cut[k]) || 0;
        // (torn off: out of its broken end; worn through, still whole: out of its outer half)
        if (fire.wing[k]) emit(`w${k}`, c ? wingSpot(e, side, c - 0.06, c) : wingSpot(e, side, 0.55, 0.8), fire.wing[k], 1);
        if (fire.slide) emit(`s${k}`, wingSpot(e, side, 0.38, 0.5), fire.slide, 1.4);
      }
      // (an engine burning: flames and smoke out of its nacelle; the APU: out of the tail)
      (fire.eng || []).forEach((f, i) => { if (f > 0) emit(`e${i}`, engineSpot(e, i, fire.eng.length), f, 0.55); });
      if (fire.apu > 0) emit('apu', tailSpot(e), fire.apu, 0.45);
    }
    for (const q of pose.pieces || []) {
      const pc = e.pieces && e.pieces.get(q.id);
      if (q.fire > 0 && pc && pc.mid) {
        if (pc.obj.matrixAutoUpdate) pc.obj.updateMatrix();
        trailEmit(q.id, pc.mid.clone().applyMatrix4(pc.obj.matrix), up, east, unit, q.fire, q.part.kind === 'wing' ? 0.8 : 0.5, dt, now);
      }
    }
  }
  for (const [id, src] of trail.src) if (src.seen !== now) trail.src.delete(id); // (a fire gone out starts afresh)
  if (!trail.parts.length) { pts.visible = false; return false; }
  // the sprites, from the aircraft (32-bit floats: whole-world positions would put them metres off)
  const origin = e ? e.world : new THREE.Vector3(...trail.parts[0].p);
  pts.position.copy(origin);
  const dpr = window.devicePixelRatio || 1;
  const u = pts.material.uniforms;
  u.uScale.value = (centerW / mpp) * dpr;
  u.uDpr.value = dpr;
  u.uClipOn.value = 0;
  const g = pts.geometry, P = g.attributes.position.array, C = g.attributes.col.array, Sz = g.attributes.size.array, M = g.attributes.minPx.array, A = g.attributes.alpha.array;
  const ts = now / 1000;
  let i = 0, alive = 0;
  for (const q of trail.parts) {
    const a = ts - q.t0, f = a / q.life;
    if (a < 0 || f >= 1) { A[i] = 0; i++; continue; }
    alive++;
    const kd = (1 - Math.exp(-q.drag * a)) / q.drag, rise = q.rise * a + 0.4 * a * a * (q.smoke ? 0.3 : 1);
    const drift = q.smoke ? 3 * a : 0; // (the wind takes the smoke east)
    for (let c = 0; c < 3; c++) P[3 * i + c] = q.p[c] - origin.getComponent(c) + q.v.getComponent(c) * kd + q.up.getComponent(c) * rise + q.east.getComponent(c) * drift;
    const col = q.smoke ? blastRamp(BLACK_COL, f) : blastRamp(FIRE_COL, Math.min(1, 0.15 + f));
    C[3 * i] = col[0]; C[3 * i + 1] = col[1]; C[3 * i + 2] = col[2];
    Sz[i] = q.s0 + q.grow * (q.smoke ? a : f);
    M[i] = q.smoke ? 2.5 : 3.5;
    A[i] = q.smoke ? 0.45 * Math.min(1, a / 0.8) * (1 - f) : 0.85 * (f < 0.5 ? 1 : (1 - f) / 0.5) * (0.75 + 0.25 * Math.sin(a * 41 + q.rnd * 6.28));
    i++;
  }
  if (!alive) { trail.parts = []; trail.next = 0; pts.visible = false; return false; }
  for (const at of Object.values(g.attributes)) at.needsUpdate = true;
  g.setDrawRange(0, trail.parts.length);
  pts.visible = true;
  return true;
}

// ---------- crashes (G.blasts, js/game.js) ----------
// A crash site is a fireball, a column of smoke, flares (sparks) and a flash: one batch of sprites in the planes'
// layer, positioned in metres from the crash. Each sprite has a least size in pixels (BLAST_PX), so the blast still
// shows when the whole world is in view. It burns for BLAST_SECS real seconds and stands still while the game is paused.
// A blast may say how big it is (scale: 1 a small airliner's fuel; the fireball rises as it burns), and be a fire
// that goes on burning where wreckage lies (kind 'pool': flames and a column of black smoke for `secs` seconds).
const BLAST_SECS = 24;
const BLAST_MAX = 8;               // blasts drawn at once (the newest)
const BLAST_N = 110;               // sprites per blast: 40 fire, 44 smoke, 24 flares, 1 flash
const BLAST_PX = [44, 16, 12, 90]; // least size in pixels: fire, smoke, flares, flash
const BLAST_VS = `
uniform float uScale; uniform float uDpr; uniform vec4 uClip; uniform float uClipOn;
attribute float size; attribute float minPx; attribute float alpha; attribute vec3 col;
varying vec3 vCol; varying float vA;
void main() {
  vec4 c = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = c;
  float px = c.w > 0.0 ? size * uScale / c.w : 0.0;
  float a = alpha;
  if (uClipOn > 0.5 && dot(uClip.xyz, position) + uClip.w < -0.002) a = 0.0; // behind the globe
  gl_PointSize = a > 0.0 ? clamp(max(px, minPx * uDpr), 1.0, 1000.0) : 0.0;
  vCol = col; vA = a;
}`;
const BLAST_FS = `
varying vec3 vCol; varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.1, d) * vA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vCol, a);
}`;
const blastState = new WeakMap(); // G blast -> { parts, age, last }

function blastParts(b) {
  const parts = [];
  const rnd = Math.random;
  const S = Math.max(0.3, Math.min(3, b.scale || 1)), sq = Math.sqrt(S);
  if (b.kind === 'pool') return poolParts(S);
  for (let i = 0; i < BLAST_N; i++) {
    const kind = i < 40 ? 0 : i < 84 ? 1 : i < 108 ? 2 : 3;
    const a = rnd() * Math.PI * 2;
    const q = { kind, rnd: rnd(), t0: 0, life: 1, drag: 0.001, vx: 0, vy: 0, vz: 0, s0: 0, grow: 0, rise: 0 };
    if (kind === 0) {        // fireball: bursts out every way (most up) into a ball, rises as it burns, then cools into smoke
      const el = Math.asin(0.15 + 0.85 * rnd()), r = (20 + rnd() * 25) * S;
      Object.assign(q, { life: (4 + rnd() * 4) * sq, drag: 1.6, vx: Math.cos(a) * Math.cos(el) * r, vy: Math.sin(a) * Math.cos(el) * r, vz: Math.sin(el) * r + 4 * S,
        s0: (16 + rnd() * 16) * S, grow: 18 * S, rise: 3.5 * sq * (0.6 + 0.4 * rnd()) });
    } else if (kind === 1) { // smoke: rises out of the fire, slow, spreading and drifting (burning fuel: black)
      Object.assign(q, { t0: 0.8 + rnd() * 2.5, life: (14 + rnd() * 8) * sq, drag: 0.25, vx: Math.cos(a) * 4 * rnd() * S, vy: Math.sin(a) * 4 * rnd() * S, vz: (9 + rnd() * 6) * sq, s0: (30 + rnd() * 25) * S, grow: 9 * S,
        rise: 0.6 * sq, black: S >= 0.8 });
    } else if (kind === 2) { // flares: sparks thrown out fast, falling, flickering
      const r = (40 + rnd() * 70) * sq;
      Object.assign(q, { life: 1.2 + rnd() * 2.2, drag: 1.2, vx: Math.cos(a) * r, vy: Math.sin(a) * r, vz: (10 + rnd() * 30) * sq, s0: 3 * sq });
    } else {                 // the flash
      Object.assign(q, { life: 0.9, s0: 110 * S });
    }
    // (b.v, m/s east, north: the aircraft's way on, which the burning fuel keeps: the fireball rolls on a little the
    // way it was going, its smoke and sparks a little less and more)
    if (b.v && kind < 3) { const f = [1, 0.25, 0.9][kind] * (0.8 + 0.4 * rnd()); q.vx += b.v[0] * f; q.vy += b.v[1] * f; }
    parts.push(q);
  }
  return parts;
}
// A fire where the wreckage lies: flames licking up over a patch of burning fuel, embers, and black smoke rising
// in a column, each sprite coming back as it burns out (loop), for as long as the blast's `secs`.
function poolParts(S) {
  const parts = [];
  const rnd = Math.random;
  for (let i = 0; i < BLAST_N; i++) {
    const kind = i < 46 ? 0 : i < 100 ? 1 : 2;
    const a = rnd() * Math.PI * 2, r = 7 * S * Math.sqrt(rnd());
    const q = { kind, rnd: rnd(), loop: true, x0: Math.cos(a) * r, y0: Math.sin(a) * r, drag: 0.6, vx: 0, vy: 0, vz: 0, grow: 0, rise: 0 };
    if (kind === 0) Object.assign(q, { life: 1.1 + rnd() * 1.5, vx: (rnd() - 0.5) * 2, vy: (rnd() - 0.5) * 2, vz: (4 + rnd() * 4) * Math.sqrt(S), s0: (5 + rnd() * 7) * S, grow: 6 * S, rise: 1.5, px: 7 });
    else if (kind === 1) Object.assign(q, { life: 12 + rnd() * 10, drag: 0.15, vx: (rnd() - 0.5) * 3, vy: (rnd() - 0.5) * 3, vz: (6 + rnd() * 4) * Math.sqrt(S), s0: (4 + rnd() * 5) * S, grow: 2 * S, px: 5, black: true });
    else Object.assign(q, { life: 1 + rnd() * 1.5, drag: 0.8, vx: (rnd() - 0.5) * 8, vy: (rnd() - 0.5) * 8, vz: 6 + rnd() * 10, s0: 1.5, px: 3 });
    q.t0 = -rnd() * q.life; // (each already part way through its life: the fire is going from the start)
    parts.push(q);
  }
  return parts;
}
// Colour along a particle's life: [life fraction, r, g, b] stops.
function blastRamp(stops, f) {
  for (let i = 1; i < stops.length; i++) {
    if (f <= stops[i][0]) {
      const [f0, ...c0] = stops[i - 1];
      const [f1, ...c1] = stops[i];
      const k = (f - f0) / (f1 - f0);
      return c0.map((c, j) => c + (c1[j] - c) * k);
    }
  }
  return stops[stops.length - 1].slice(1);
}
const FIRE_COL = [[0, 1, 0.93, 0.65], [0.1, 1, 0.72, 0.25], [0.35, 1, 0.42, 0.06], [0.65, 0.75, 0.2, 0.04], [1, 0.16, 0.13, 0.12]];
const SMOKE_COL = [[0, 0.16, 0.16, 0.18], [1, 0.46, 0.46, 0.48]];
const BLACK_COL = [[0, 0.05, 0.045, 0.04], [0.5, 0.12, 0.115, 0.11], [1, 0.3, 0.3, 0.31]]; // (burning fuel: black)
// Where a sprite is `age` seconds into the blast, in metres from the crash (east, north, up): null when it is gone.
function blastPart(q, age) {
  let a = age - q.t0;
  if (q.loop) a %= q.life;
  if (a < 0 || a > q.life) return null;
  const f = a / q.life;
  const k = (1 - Math.exp(-q.drag * a)) / q.drag;    // (air slows it: the distance covered by the speed so far)
  let x = q.vx * k + (q.x0 || 0);
  let y = q.vy * k + (q.y0 || 0);
  let z = q.vz * k + 0.5 * q.rise * a * a;           // (rise: hot gas goes on rising)
  if (q.kind < 2) z = Math.max(z, 0.4 * (q.s0 + q.grow * Math.min(1, f))); // (fire and smoke above the ground, not cut off by it)
  if (q.kind === 0) {
    return { x, y, z, size: q.s0 + q.grow * f, alpha: 0.95 * (f < 0.6 ? 1 : (1 - f) / 0.4), col: blastRamp(FIRE_COL, q.loop ? 0.3 + 0.7 * f : f) };
  }
  if (q.kind === 1) {
    x += 3 * a;                                          // the wind carries it east
    if (q.black) return { x, y, z, size: q.s0 + q.grow * a, alpha: 0.6 * Math.min(1, a / 1.2) * (1 - f), col: blastRamp(BLACK_COL, f) };
    return { x, y, z, size: q.s0 + q.grow * a, alpha: 0.6 * Math.min(1, a / 1.5) * (1 - f), col: blastRamp(SMOKE_COL, f) };
  }
  if (q.kind === 2) {
    z -= 2.5 * a * a;                                    // (falling)
    return { x, y, z, size: q.s0, alpha: (1 - f) * (0.55 + 0.45 * Math.sin(a * 37 + q.rnd * 6.28)), col: [1, 0.9, 0.55] };
  }
  return { x: 0, y: 0, z: 0, size: q.s0 * (1 + 0.5 * f), alpha: (1 - f) * (1 - f), col: [1, 0.97, 0.88] };
}

function blastPoints(N = BLAST_MAX * BLAST_N) {
  const g = new THREE.BufferGeometry();
  const attr = (n) => new THREE.BufferAttribute(new Float32Array(N * n), n).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', attr(3));
  g.setAttribute('col', attr(3));
  for (const a of ['size', 'minPx', 'alpha']) g.setAttribute(a, attr(1));
  g.setDrawRange(0, 0);
  const m = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 1 }, uDpr: { value: 1 }, uClip: { value: new THREE.Vector4() }, uClipOn: { value: 0 } },
    vertexShader: BLAST_VS, fragmentShader: BLAST_FS, transparent: true, depthWrite: false, depthTest: true,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = 11;
  pts.visible = false;
  return pts;
}
// The sprites of the newest blasts, each frame. Returns true while one still burns (so 3D keeps repainting).
function updateBlasts(layer, map, globe, mpp, centerW, now) {
  const pts = layer.blastPts;
  if (!pts) return false;
  const list = G.blasts.slice(-BLAST_MAX);
  const dpr = window.devicePixelRatio || 1;
  const u = pts.material.uniforms;
  u.uScale.value = (centerW / mpp) * dpr;
  u.uDpr.value = dpr;
  u.uClipOn.value = v.clip ? 1 : 0;
  if (v.clip) u.uClip.value.set(v.clip[0], v.clip[1], v.clip[2], v.clip[3]);
  const g = pts.geometry;
  const P = g.attributes.position.array;
  const C = g.attributes.col.array;
  const S = g.attributes.size.array;
  const M = g.attributes.minPx.array;
  const A = g.attributes.alpha.array;
  let alive = false;
  list.forEach((b, k) => {
    let st = blastState.get(b);
    if (!st) { st = { parts: blastParts(b), age: 0, last: now }; blastState.set(b, st); }
    const dt = Math.min(0.1, Math.max(0, (now - st.last) / 1000));
    st.last = now;
    if (b.clock != null) st.age = b.clock; // (a replay says how old it is: fly/src/replay.js)
    else if ((FG.ui && FG.ui.speed > 0) || b.real) st.age += dt; // (real: the hand-flown plane's, in real time)
    const secs = b.secs || BLAST_SECS;
    const burning = st.age <= secs;
    if (burning) alive = true;
    // (a lasting fire flares up over two seconds and dies down over its last fifteen)
    const fade = b.kind === 'pool' ? Math.min(1, st.age / 2, (secs - st.age) / 15) : 1;
    const cosLat = Math.cos(b.lat * DEG);
    st.parts.forEach((q, j) => {
      const i = k * BLAST_N + j;
      const s = burning ? blastPart(q, st.age) : null;
      if (!s) { A[i] = 0; return; }
      // metres from the crash to a lat/lon, then a point in the world
      frameAt(b.lat + s.y / 111320, b.lon + s.x / (111320 * cosLat), b.altM + s.z, globe);
      P[3 * i] = tmp.pos.x; P[3 * i + 1] = tmp.pos.y; P[3 * i + 2] = tmp.pos.z;
      C[3 * i] = s.col[0]; C[3 * i + 1] = s.col[1]; C[3 * i + 2] = s.col[2];
      S[i] = s.size;
      M[i] = q.px || BLAST_PX[q.kind] * (q.kind === 2 ? 1 + 0.5 * q.rnd : 1);
      A[i] = s.alpha * fade;
    });
  });
  for (const a of Object.values(g.attributes)) a.needsUpdate = true;
  g.setDrawRange(0, list.length * BLAST_N);
  pts.visible = alive;
  return alive;
}

// ---------- fragments of a crash (G.debris: flightgame-fly src/pilot.js crash) ----------
// A crash throws out a shower of fragments: { lat, lon, altM (the ground there), hdg (° it was going), len, span (m),
// n, vh, vn (m/s along the ground and into it), V, slide (false: into a hillside), S (how hard it hit), grip (2 off a
// runway), burn (0…1 charred) }. Each fragment starts somewhere on the airframe, keeps the aircraft's momentum less
// what the impact took from it, is thrown a little up and aside, spinning, slowed by the air (small sheets much more
// than heavy bits), bounces where it lands and skids to a stop. In the livery's colours, bare metal and soot; one
// instanced mesh for all of them, the newest showers first.
const DEBRIS_MAX = 1400;
const debrisState = new WeakMap();
function debrisMesh() {
  // a bent, torn sheet: five points, four triangles, both sides
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.3, 0, 0.5, -0.45, 0.05, 0.35, 0.42, 0, -0.42, 0.33, 0.1, 0.02, 0, 0.16]), 3));
  g.setIndex([0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]);
  g.computeVertexNormals();
  const mesh = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), DEBRIS_MAX);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(DEBRIS_MAX * 3), 3);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}
function debrisParts(b, liv) {
  const rnd = Math.random, sym = (a) => (rnd() * 2 - 1) * a;
  const h = b.hdg * DEG, S = b.S;
  const body = new THREE.Color(liv && liv.body || '#e9ecef'), fin = new THREE.Color(liv && (liv.fin || liv.wing) || '#c9ced6');
  const metal = new THREE.Color(0.62, 0.63, 0.65), soot = new THREE.Color(0.07, 0.065, 0.06);
  const spread = Math.min(0.9, 0.08 + 0.06 * S), spin = Math.min(14, 2 + 1.2 * S);
  const parts = [];
  for (let i = 0; i < b.n; i++) {
    const size = (0.25 + 2.4 * rnd() ** 3) * Math.max(0.5, Math.min(1.6, b.len / 40)); // (many small, a few big)
    // where on the airframe it was: along the fuselage, or out along a wing
    const along = sym(0.5) * b.len, out = rnd() < 0.35 ? sym(0.5) * b.span : sym(2);
    const x = along * Math.sin(h) + out * Math.cos(h), y = along * Math.cos(h) - out * Math.sin(h);
    // (however steep it went in, some of its speed along the ground carries on)
    const keep = Math.max(b.vh * (0.08 + 0.25 * rnd()), b.slide ? Math.max(0, b.vh - (0.4 + 1.1 * rnd()) * b.vn) * (0.6 + 0.5 * rnd()) : b.V * (0.05 + 0.45 * rnd()));
    const dir = h + sym(spread), side = sym(2 + 1.5 * S);
    const vx = keep * Math.sin(dir) + side * Math.cos(dir), vy = keep * Math.cos(dir) - side * Math.sin(dir);
    const vz = Math.min(45, b.vn * (0.05 + 0.4 * rnd()) + rnd() * (2 + 2 * S));
    const c = rnd(), col = (c < 0.55 ? body : c < 0.7 ? fin : c < 0.88 ? metal : soot).clone();
    col.lerp(soot, Math.min(1, (b.burn || 0) * (0.4 + rnd())));
    col.multiplyScalar(0.7 + 0.3 * rnd());
    parts.push({ p: [x, y, 1 + 3 * rnd()], v: [vx, vy, vz], size, axis: new THREE.Vector3(sym(1), sym(1), sym(1)).normalize(), ang: rnd() * 6.3,
      w: sym(spin) / Math.sqrt(size), mu: (0.6 + 0.6 * rnd()) * (b.grip || 1), col, rest: false });
  }
  return parts;
}
function debrisStep(q, dt) {
  const v = q.v, p = q.p;
  if (p[2] > 0.02 || v[2] > 0) {
    // in the air: the drag of a sheet of skin, more for a small one (its weight per area is the same, its area less
    // edge-on: the small ones flutter down)
    const V = Math.hypot(v[0], v[1], v[2]), k = 0.012 / (0.3 + q.size);
    for (let i = 0; i < 3; i++) v[i] -= k * V * v[i] * dt;
    v[2] -= 9.81 * dt;
  } else {
    const vh = Math.hypot(v[0], v[1]);
    const f = vh > 0 ? Math.max(0, vh - q.mu * 9.81 * dt) / vh : 0;
    v[0] *= f; v[1] *= f;
    q.w *= Math.exp(-dt / 0.3);
    if (vh < 0.2 && Math.abs(q.w) < 0.05) q.rest = true;
  }
  for (let i = 0; i < 3; i++) p[i] += v[i] * dt;
  q.ang += q.w * dt;
  if (p[2] < 0) {
    p[2] = 0;
    if (v[2] < -2.5) { v[2] = -v[2] * 0.3; v[0] *= 0.75; v[1] *= 0.75; q.w *= 0.6; } else v[2] = 0; // (a bounce)
  }
}
function updateDebris(layer, globe, now) {
  const mesh = layer.debris;
  const list = (G.debris || []).slice(-3);
  if (!mesh) return false;
  if (!list.length) { mesh.count = 0; mesh.visible = false; return false; }
  const e = v.pilotE;
  const liv = FG.livery((FG.pilot && FG.pilot.hideId != null && G.plane) ? G.plane(FG.pilot.hideId) : null);
  const light = e && e.obj.userData.liv && e.obj.userData.liv[0].livLight ? e.obj.userData.liv[0].livLight.value : 1;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), qb = new THREE.Quaternion(), sc = new THREE.Vector3(), at = new THREE.Vector3(), basis = new THREE.Matrix4();
  const c = new THREE.Color();
  let k = 0, moving = false, origin = null;
  for (const b of list.slice().reverse()) {
    let st = debrisState.get(b);
    // (a replay says how long ago it was, b.clock: run on to there, from the start again when it went back)
    if (!st || (b.clock != null && b.clock < st.t - 0.001)) { st = { parts: debrisParts(b, liv), last: now, t: 0 }; debrisState.set(b, st); }
    const dt = b.clock != null ? Math.min(40, b.clock - st.t) : Math.min(0.05, Math.max(0, (now - st.last) / 1000));
    st.last = now; st.t += dt;
    const unit = frameAt(b.lat, b.lon, b.altM * TERRAIN_EXAG, globe);
    const { east, north, up, pos } = tmp;
    basis.makeBasis(east, north, up);
    qb.setFromRotationMatrix(basis);
    // (the mesh sits at the newest crash and each fragment is placed from there: whole-world positions in the GPU's
    // 32-bit floats would put them a metre or more off)
    if (!origin) { origin = pos.clone(); mesh.position.copy(origin); }
    for (const part of st.parts) {
      if (k >= DEBRIS_MAX) break;
      if (!part.rest) {
        // (in steps of at most 1/60 s, so a fast one doesn't go through the ground between two frames)
        for (let left = dt; left > 1e-6; left -= 1 / 60) debrisStep(part, Math.min(left, 1 / 60));
        moving = true;
      }
      at.copy(pos).sub(origin).addScaledVector(east, part.p[0] * unit).addScaledVector(north, part.p[1] * unit).addScaledVector(up, (part.p[2] + 0.05 * part.size) * unit * TERRAIN_EXAG);
      q.copy(qb).multiply(new THREE.Quaternion().setFromAxisAngle(part.axis, part.ang));
      sc.setScalar(part.size * unit);
      mesh.setMatrixAt(k, m.compose(at, q, sc));
      mesh.setColorAt(k, c.copy(part.col).multiplyScalar(light));
      k++;
    }
  }
  mesh.count = k;
  mesh.visible = k > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return moving;
}

// ---------- the track ring (js/trackring.js) ----------
// The ring round the plane being followed, on the screen; hidden while the plane is behind the globe.
function updateTrackRing() {
  const map = v.map;
  if (!v.ring) v.ring = FG.trackRing.make(map.getContainer());
  const sel = v.follow && FG.ui && FG.ui.selectedPlane;
  const e = sel && v.planes[sel];
  const c = map.getCanvas();
  FG.trackRing.place(v.ring, e && !photoOn() ? planeScreen(e) : null, c.clientWidth, c.clientHeight);
}

// ---------- clouds (js/weather.js puffs) ----------
// One batch of sprites in the planes' layer: one draw call however many clouds there are. Each puff is a point
// with its size in metres; the vertex shader turns that into pixels from how far it is (clip w) compared with the
// view centre, so they shrink with distance. Puffs the camera is right in fade out (and save the GPU the fill).
// Each cloud is a heap of lumps, flattened as seen from where the camera is (`asp`: height to width); round the view
// there are rings of ever bigger clouds out to the horizon, so the sky is full when one looks along it.
const CLOUD_MAX = 7000;
const CLOUD_VS = `
uniform float uScale; uniform vec4 uClip; uniform float uClipOn; uniform float uMaxPx; uniform float uAlpha;
attribute float size; attribute float shade; attribute float alpha; attribute float rot; attribute float lit; attribute float asp;
varying float vAsp; varying float vShade; varying float vAlpha; varying float vRot; varying float vLit;
void main() {
  vec4 c = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = c;
  float px = c.w > 0.0 ? size * uScale / c.w : 0.0;
  float a = alpha * uAlpha * clamp((uMaxPx - px) / (uMaxPx * 0.5), 0.0, 1.0);
  if (uClipOn > 0.5 && dot(uClip.xyz, position) + uClip.w < -0.002) a = 0.0; // behind the globe
  gl_PointSize = a > 0.0 ? px : 0.0;
  vShade = shade; vAlpha = a; vRot = rot; vLit = lit; vAsp = asp;
}`;
const CLOUD_FS = `
uniform sampler2D uTex;
varying float vLit; varying float vAsp;
varying float vShade; varying float vAlpha; varying float vRot;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float up = clamp(0.5 - q.y / vAsp, 0.0, 1.0);
  q.y /= vAsp;
  if (dot(q, q) > 0.25) discard;
  float cs = cos(vRot), sn = sin(vRot);
  vec4 t = texture2D(uTex, vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y) + 0.5);
  float a = smoothstep(0.1, 0.8, t.a) * vAlpha; // (firmer edges than the sprite's: heaps, not smoke)
  if (a < 0.01) discard;
  vec3 col = mix(vec3(1.0), vec3(0.36, 0.4, 0.46), vShade) * (0.74 + 0.32 * up); // lit from above
  col *= mix(vec3(0.07, 0.09, 0.15), vec3(1.0), vLit); // (dark where it is night)
  gl_FragColor = vec4(col, a);
}`;
function cloudPoints() {
  const g = new THREE.BufferGeometry();
  const attr = (n) => new THREE.BufferAttribute(new Float32Array(CLOUD_MAX * n), n).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', attr(3));
  for (const a of ['size', 'shade', 'alpha', 'rot', 'lit', 'asp']) g.setAttribute(a, attr(1));
  g.setDrawRange(0, 0);
  const tex = new THREE.CanvasTexture(FG.weather.sprite());
  const m = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: tex }, uScale: { value: 1 }, uClip: { value: new THREE.Vector4() }, uClipOn: { value: 0 }, uMaxPx: { value: 700 }, uAlpha: { value: 1 } },
    vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, transparent: true, depthWrite: false, depthTest: true,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = 10;
  return pts;
}
// The puffs round the view centre (about three screens wide), again when the view or the game time changed,
// at most four times a second; the size uniform every frame.
function updateClouds(layer, map, globe, mpp, centerW, now) {
  const pts = layer.clouds;
  const on = !!(pts && FG.weather && (FG.weather.enabled() || (photoOn() && G.photoWx)) && !photoHq(map));
  if (!pts) return;
  pts.visible = on;
  if (!on) { FG.weather.n3d = 0; return; }
  const u = pts.material.uniforms;
  u.uScale.value = (centerW / mpp) * (window.devicePixelRatio || 1);
  u.uClipOn.value = v.clip ? 1 : 0;
  if (v.clip) u.uClip.value.set(v.clip[0], v.clip[1], v.clip[2], v.clip[3]);
  u.uMaxPx.value = 700 * (window.devicePixelRatio || 1);
  u.uAlpha.value = 1;
  const c = map.getCenter();
  const cosLat = Math.max(0.2, Math.cos(c.lat * DEG));
  const halfKm = Math.min(9000, (map.getCanvas().clientWidth * mpp / 1000) * 1.6);
  // where the camera is: km east and north of the view centre, and up
  const pitch = map.getPitch() * DEG, bearing = map.getBearing() * DEG;
  const distKm = ((map.transform && map.transform.cameraToCenterDistance) || map.getCanvas().clientHeight * 1.5) * mpp / 1000;
  const camE = -Math.sin(bearing) * Math.sin(pitch) * distKm, camN = -Math.cos(bearing) * Math.sin(pitch) * distKm, camUp = Math.cos(pitch) * distKm;
  const t = G.state.time;
  const sp = nightOn() ? G.sunPoint(t) : null;
  const key = `${c.lat.toFixed(2)},${c.lng.toFixed(2)},${halfKm.toPrecision(3)},${Math.round(pitch * 12)},${Math.round(bearing * 12)},${globe},${t},${!!sp},${photoOn() ? FG.photo.version : ''}`;
  if (key === v.cloudKey || now - (v.cloudAt || 0) < (photoOn() ? 50 : 250)) return;
  v.cloudKey = key;
  v.cloudAt = now;
  // the rings: the view's own clouds, and looking along the sky more and more of them out to where it ends
  const rings = [Math.max(9, halfKm)];
  const far = pitch > 0.7 ? Math.min(420, 130 + 113 * Math.sqrt(Math.max(0, camUp))) : 0;
  while (rings[rings.length - 1] < far * 0.8 && rings.length < 4) rings.push(Math.min(far, Math.max(60, rings[rings.length - 1] * 3)));
  const end = rings[rings.length - 1];
  // close to an airport the clouds between the camera and the ground thin out, so it stays in view
  const thin = Math.max(0.3, Math.min(1, 1 - (map.getZoom() - 9) * 0.25));
  const g = pts.geometry;
  const at = g.attributes;
  const P = at.position.array, S = at.size.array, H = at.shade.array, A = at.alpha.array, R = at.rot.array, Lt = at.lit.array, F = at.asp.array;
  const kmE = (lon) => (((lon - c.lng + 540) % 360) - 180) * 111.32 * cosLat, kmN = (lat) => (lat - c.lat) * 111.32;
  // the showers and thunderstorms, each one solid tower
  const dC = Math.min(end, 260) / 111.32;
  const towers = halfKm > 900 ? [] : G.stormCells({ s: c.lat - dC, n: c.lat + dC, w: c.lng - dC / cosLat, e: c.lng + dC / cosLat }, t);
  let n = 0;
  const put = (lat, lon, alt, size, half, shade, a, rot, lit) => { // one lump: its middle's height, half its width and height (m)
    if (n >= CLOUD_MAX) return;
    const gd = Math.hypot(kmE(lon) - camE, kmN(lat) - camN), dz = camUp - alt / 1000, d3 = Math.max(0.1, Math.hypot(gd, dz));
    frameAt(lat, lon, alt * TERRAIN_EXAG, globe);
    P[n * 3] = tmp.pos.x; P[n * 3 + 1] = tmp.pos.y; P[n * 3 + 2] = tmp.pos.z;
    S[n] = size * 2.4; // (the blob fills about 85% of its sprite)
    F[n] = Math.min(1, Math.hypot((half / size) * gd / d3, dz / d3)); // (an ellipsoid's outline from there)
    H[n] = shade; A[n] = a; R[n] = rot; Lt[n] = lit;
    n++;
  };
  // A shower or thunderstorm: rings of lumps on each other, dark at the base, and the anvil drawn out to the east.
  const putTower = (o, under) => {
    const lit = sp ? G.daylight(o.lat, o.lon, 0, sp) : 1, r = o.r * 1000 * (0.55 + 0.45 * o.k), base = 900;
    const top = base + (o.top - base) * (0.25 + 0.75 * o.k), storm = o.s >= FG.wxModel.STORMY, a = Math.min(1, o.k * 2) * under;
    const at2 = (e, no, alt, size, half, shade, rot) => put(o.lat + no / 111320, o.lon + e / (111320 * cosLat), alt, size, half, shade, a, rot, lit);
    const body = storm ? 0.86 : 1, levels = Math.max(3, Math.round((top - base) * body / (r * 0.42)));
    for (let l = 0; l < levels; l++) {
      const h = (l + 0.4) / levels, w = r * (l ? 0.95 - 0.3 * h : 1) * (storm || h < 0.6 ? 1 : 0.8), alt = base + (top - base) * body * h;
      const shade = Math.max(0.02, (0.75 * o.s + 0.1) * (1 - h * 2.2)), half = Math.max((top - base) * body / levels * 0.95, w * 0.35);
      at2(0, 0, alt, w * 0.85, half, shade, l * 1.3);
      for (let i = 0; i < 6; i++) {
        const b = i * 1.047 + l * 0.61 + o.lat, j = 0.5 + 0.5 * Math.sin(i * 12.9 + l * 7.7 + o.lon * 31);
        at2(Math.cos(b) * w * 0.62, Math.sin(b) * w * 0.62, alt + half * 0.5 * (j - 0.5), w * (0.4 + 0.2 * j), half * (0.75 + 0.35 * j), shade, b + j);
      }
    }
    if (!storm || o.k < 0.45) return;
    const spread = r * (0.75 + 0.75 * o.k), deep = (top - base) * 0.17;
    for (let i = 18; i >= 0; i--) { // (thinner and higher towards its edge)
      const b = i * 2.4, f = Math.sqrt(i / 18), q = f * spread, j = Math.sin(i * 7.3 + o.lat * 40);
      at2(Math.cos(b) * q * 1.2 + spread * 0.4 * f, Math.sin(b) * q, top - deep * (0.95 - 0.3 * f + 0.12 * j), spread * (0.5 - 0.14 * f), deep * (1 - 0.45 * f), 0.03 + 0.06 * (1 - f), b);
    }
  };
  // (the far ones first: they are drawn in this order)
  for (let ring = rings.length - 1; ring >= 0; ring--) {
    const r1 = rings[ring], r0 = ring ? rings[ring - 1] : 0;
    const dLat = Math.min(85, r1 / 111.32), dLon = Math.min(180, dLat / cosLat);
    const keep = rings.length < 2 ? null : (lat, lon) => {
      const x = kmE(lon), y = kmN(lat), d = Math.hypot(x, y);
      if (d < r0 || d > r1) return false;
      return !ring || (x - camE) * Math.sin(bearing) + (y - camN) * Math.cos(bearing) > 0; // (not those behind)
    };
    const list = FG.weather.puffs({ s: c.lat - dLat, n: c.lat + dLat, w: c.lng - dLon, e: c.lng + dLon }, t, ring ? 1300 : rings.length > 1 ? 900 : 1800, true, keep);
    for (const o of towers) { const d = Math.hypot(kmE(o.lon), kmN(o.lat)); if (d >= r0 && d < r1) list.push({ lat: o.lat, lon: o.lon, cell: o }); }
    if (pitch > 0.7) list.sort((a, b) => Math.hypot(kmE(b.lon) - camE, kmN(b.lat) - camN) - Math.hypot(kmE(a.lon) - camE, kmN(a.lat) - camN));
    const lumps = halfKm > 900 ? 1 : list.length < 350 ? 8 : list.length < 800 ? 5 : 3;
    for (const p of list) {
      const x = kmE(p.lon), y = kmN(p.lat);
      if (p.cell) { putTower(p.cell, camUp > 3 && !ring ? Math.max(0.5, thin) : 1); continue; }
      const under = camUp * 1000 > p.alt && !ring ? thin : 1;
      const edge = rings.length > 1 ? Math.min(1, Math.max(0, (end - Math.hypot(x, y)) / (end * 0.2))) : 1;
      const lit = sp ? G.daylight(p.lat, p.lon, 0, sp) : 1;
      for (let i = 0; i < lumps; i++) {
        // a few wide lumps at the bottom, smaller ones heaped on them
        const h1 = (Math.sin(p.rot * 91.7 + i * 12.9898) * 43758.5453) % 1, h2 = (Math.sin(p.rot * 47.3 + i * 78.233) * 24634.6345) % 1; // (-1 … 1)
        const low = i < Math.ceil(lumps * 0.6), one = lumps === 1;
        const size = one ? p.r : p.r * (low ? 0.62 + 0.14 * h2 : 0.4 + 0.1 * h2);
        const off = one ? 0 : p.r * (low ? 0.6 : 0.3), ang = i * 2.4 + p.rot;
        const high = Math.min(size, one ? 2500 : low ? 850 : 800); // (half its height, m: however wide, clouds are only so deep)
        const de = Math.cos(ang) * off * (0.6 + 0.4 * h1), dn = Math.sin(ang) * off * (0.6 + 0.4 * h1);
        put(p.lat + dn / 111320, p.lon + de / (111320 * cosLat), p.alt + high * (low ? 0.55 : 1.45), size, high,
          Math.min(1, p.shade + (low && !one ? 0.1 : 0)), Math.min(1, p.a * 0.85) * under * edge, p.rot + i * 1.7, lit);
      }
    }
  }
  for (const a of ['position', 'size', 'shade', 'alpha', 'rot', 'lit', 'asp']) g.attributes[a].needsUpdate = true;
  g.setDrawRange(0, n);
  FG.weather.n3d = n;
}
// The sky greys over under cloud and rain, and the haze comes closer in fog (map.setSky, only when it changes).
const SKY = { sky: '#7fb4ec', horizon: '#dbe9f7', fog: '#e6eef7' };
const GREY = { sky: '#8d99a6', horizon: '#c3cad2', fog: '#c9d0d7' };
const STORMY = { sky: '#56606b', horizon: '#848d97', fog: '#8f979f' };
function mixHex(a, b, k) {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (sh) => Math.round(((pa >> sh) & 255) * (1 - k) + ((pb >> sh) & 255) * k);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
}
// Dusk turns the horizon orange and night the whole sky dark blue (`sun`: lightAt).
const DUSK = { sky: '#4b5f92', horizon: '#ee9a5c', fog: '#c2927e' };
const NIGHT = { sky: '#040a1d', horizon: '#16233f', fog: '#0d162b' };
function skyOf(w, sun = DAYLIGHT) {
  const grey = w ? Math.min(1, w.cover * 0.7 + w.rain * 0.4) : 0;
  const storm = w && w.storm ? 0.8 : 0;
  const dusk = Math.max(0, 1 - Math.abs(sun.elev - 1) / 9) * (1 - grey * 0.7);
  const col = (k) => mixHex(mixHex(mixHex(mixHex(SKY[k], GREY[k], grey), STORMY[k], storm), DUSK[k], dusk * 0.85), NIGHT[k], 1 - sun.light);
  return {
    'sky-color': col('sky'), 'horizon-color': col('horizon'), 'fog-color': col('fog'),
    'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': w && w.fog ? 0.35 : w && w.rain > 0.5 ? 0.7 : 0.85,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 8, 0],
  };
}
// ---------- day and night (game.js G.sunAt) ----------
// How light it is at the view centre and where the sun is. Every frame the planes are lit from the sun (dim and
// bluish under the moon at night); a few times a second, when it has changed, the map's sky (with the weather on
// the main map), the dark ground, runway and taxiway lights, lit windows and the buildings' light follow. (Those
// redraw the ground, so only on a change.)
const DAYLIGHT = { light: 1, elev: 45, az: 200 };
const nightOn = () => !!G.sunAt && (!FG.daynight || FG.daynight.enabled());
function lightAt(lat, lon, t) {
  if (!nightOn()) return DAYLIGHT;
  v.sp = G.sunPoint(t);
  const sun = G.sunAt(lat, lon, t, v.sp);
  return { light: G.daylight(lat, lon, t, v.sp), elev: sun.elev, az: sun.az };
}
// The night side of the world as a picture for the ground (the source 'fg-night'): Web Mercator rows from 85° N to
// 85° S, dark blue as far as the sun is under the horizon (0.7 at night, dusk in between). Zoomed out the whole globe
// shows, half in daylight: one darkness for all of it, from the view centre, lit New York at night when Europe was in
// the middle. Made again when the sun has moved on a little (a third of a degree), shared by the 3D maps.
const NIGHT_W = 360, NIGHT_H = 256;
const nightPic = { key: null, url: null };
function nightImage(t) {
  const sp = G.sunPoint(t);
  const key = `${Math.round(sp.lon * 3)},${Math.round(sp.lat * 10)}`;
  if (key === nightPic.key) return nightPic;
  const c = nightPic.canvas || (nightPic.canvas = Object.assign(document.createElement('canvas'), { width: NIGHT_W, height: NIGHT_H }));
  const g = c.getContext('2d');
  const img = g.createImageData(NIGHT_W, NIGHT_H);
  const d = img.data;
  const sinD = Math.sin(sp.lat * DEG), cosD = Math.cos(sp.lat * DEG);
  const col = parseInt(NIGHT_GROUND.slice(1), 16);
  const cosH = [];
  for (let x = 0; x < NIGHT_W; x++) cosH.push(Math.cos(((x + 0.5) / NIGHT_W * 360 - 180 - sp.lon) * DEG));
  for (let y = 0, i = 0; y < NIGHT_H; y++) {
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / NIGHT_H)));
    const sf = Math.sin(lat) * sinD, cf = Math.cos(lat) * cosD;
    for (let x = 0; x < NIGHT_W; x++, i += 4) {
      const elev = Math.asin(Math.max(-1, Math.min(1, sf + cf * cosH[x]))) / DEG;
      const k = Math.min(1, Math.max(0, (elev + 9) / 13));
      d[i] = col >> 16; d[i + 1] = (col >> 8) & 255; d[i + 2] = col & 255;
      d[i + 3] = Math.round(0.7 * (1 - k * k * (3 - 2 * k)) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  nightPic.key = key;
  nightPic.url = c.toDataURL('image/png');
  return nightPic;
}
const NIGHT_CORNERS = [[-180, 85.0511], [180, 85.0511], [180, -85.0511], [-180, -85.0511]];
const CLEAR_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// (tmp: the frame at the view centre, frameAt)
// The planes are dimmed one by one for the light where each is (placeModel, livLight); the scene's lights keep their
// daytime strength, coloured and turned by the sun at the view centre when zoomed in. The sky follows the centre's
// sun from zoom 5 on (zoomed out it is the globe's atmosphere, day and night side alike).
function daylight3d(map, layer, lat, lon, t, now, weather) {
  const sun = lightAt(lat, lon, t);
  const L = sun.light;
  const zoom = map.getZoom();
  const local = zoom >= 7;
  layer.light = L;
  layer.scene.userData.light = local ? L : 1; // (the tyre smoke's)
  layer.amb.intensity = 1.6;
  layer.sun.intensity = 2.2;
  if (local && L > 0.05 && sun.elev > -3) {
    const e = Math.max(5, sun.elev) * DEG;
    const az = sun.az * DEG;
    layer.sun.color.set(mixHex('#ffb070', '#ffffff', Math.min(1, Math.max(0, sun.elev / 20))));
    layer.sun.position.copy(tmp.pos).addScaledVector(tmp.up, Math.sin(e))
      .addScaledVector(tmp.east, Math.sin(az) * Math.cos(e)).addScaledVector(tmp.north, Math.cos(az) * Math.cos(e));
  } else {
    layer.sun.color.set(local && L < 0.3 ? '#9db2df' : '#ffffff');
    layer.sun.position.copy(tmp.pos).addScaledVector(tmp.up, 1).addScaledVector(tmp.east, -0.6).addScaledVector(tmp.north, 0.4);
  }
  layer.sun.target.position.copy(tmp.pos);
  const st = map.fgDay || (map.fgDay = {});
  if (now - (st.at || 0) < (photoOn() ? 50 : 300)) return;
  st.at = now;
  const w = weather && FG.weather && FG.weather.enabled() && zoom >= 6 ? G.weatherAt(lat, lon, G.state.time) : null;
  const skySun = zoom >= 5 ? sun : DAYLIGHT;
  const sky = skyOf(w, skySun);
  // (the photo mode's own sky and haze go over the picture: none of MapLibre's under them)
  const hq = photoHq(map);
  if (map === v.map) {
    const fine = hq ? FG.photo.s.quality : 'game';
    if ((map.fgLod || 'game') !== fine) { map.fgLod = fine; setLod(map, true, PHOTO_LOD[fine] || LOD); fineGround(map); }
  }
  if (hq) { sky['fog-ground-blend'] = 1; sky['atmosphere-blend'] = 0; }
  const night = Math.round((1 - L) * 20) / 20;
  const pic = nightOn() ? nightImage(t) : null;
  const key = JSON.stringify([sky['sky-color'], sky['horizon-color'], sky['fog-color'], sky['fog-ground-blend'], hq, night, Math.round(sun.az / 10), Math.round(sun.elev / 5), pic && pic.key]);
  if (key === st.key) return;
  const was = st.night;
  st.key = key;
  st.night = night;
  setTimeout(() => { // (not inside the layer's render)
    const src = map.getSource('fg-night');
    if (!src) return;
    map.setSky(sky);
    const url = pic ? pic.url : CLEAR_PNG;
    if (url !== st.url) { st.url = url; st.pic = pic && pic.key; src.updateImage({ url, coordinates: NIGHT_CORNERS }); }
    map.setPaintProperty('fg-night-local', 'background-opacity', ['interpolate', ['linear'], ['zoom'], 7, 0, 9, 0.7 * night]);
    const lamps = Math.max(0, Math.min(1, (night - 0.25) / 0.4));
    // (the runway and approach lights are points: airportLights, lit by each airport's own night)
    map.setLayoutProperty('fg-taxi-lights', 'visibility', lamps > 0 ? 'visible' : 'none');
    map.setPaintProperty('fg-taxi-lights', 'line-opacity', lamps);
    if (was == null || Math.round(was * 5) !== Math.round(night * 5)) {
      map.setPaintProperty('fg-terminals', 'fill-extrusion-color', terminalColors(night));
      // the town's buildings and the jet bridges darken too (their own colours kept for the day)
      const k = Math.min(0.8, night * 0.85);
      st.own = st.own || {};
      for (const l of map.getStyle().layers) {
        if (l.type !== 'fill-extrusion' || l.id === 'fg-terminals') continue;
        if (!(l.id in st.own)) st.own[l.id] = map.getPaintProperty(l.id, 'fill-extrusion-color') || '#aaaaaa';
        const day = st.own[l.id];
        map.setPaintProperty(l.id, 'fill-extrusion-color', k > 0.01 ? ['interpolate', ['linear'], ['literal', k], 0, day, 1, NIGHT_GROUND] : day);
      }
    }
    // the buildings lit from the sun, or faintly from above at night
    map.setLight({ anchor: 'map', intensity: 0.12 + 0.38 * L, color: L > 0.3 ? '#ffffff' : '#a9bbe6',
      position: [1.15, L > 0.05 ? sun.az : 210, L > 0.05 ? Math.min(80, Math.max(20, 90 - sun.elev)) : 30] });
    if (map === v.map && photoOn()) photoRenderer.touch();
  }, 0);
}

// ---------- airport lights (js/airportlights.js) ----------
// Approach, runway edge, threshold, centre-line, touchdown zone and PAPI lights of the airports round the view, as
// glowing points: one batch per airport, its points relative to the airport (precise as 32-bit floats). A light
// never gets smaller than a few pixels, so the lights show from far away as at real airports at night; further
// off they only dim. They are tested against MapLibre's depth (terrain and buildings in front hide them), each
// moved a little towards the camera so the ground it stands on doesn't. Directional lights are seen from the side
// they face only, the PAPI shows white or red by the camera's angle above it, the flashers run in towards the
// runway twice a second and the tower's beacon turns (those two keep the view drawing). On where it is night at the
// airport (or foggy); off in daylight.
const LIGHTS_MINZOOM = 8;
const LIGHTS_MAX = 60; // airports with lights drawn at once, nearest the view centre first
const LIGHTS_VS = `
uniform float uScale; uniform float uMinPx; uniform float uMaxPx; uniform float uTime; uniform float uOn; uniform float uM;
uniform vec3 uCam; uniform vec3 uOrigin; uniform float uGlobe; uniform vec4 uClip; uniform float uClipOn;
attribute vec3 color; attribute float size; attribute float bright; attribute vec3 dir; attribute float kind; attribute float extra;
varying vec3 vColor; varying float vAlpha;
void main() {
  vec3 toCam = uCam - position;
  float dist = length(toCam);
  vec3 tc = toCam / max(dist, 1e-12);
  float a = bright * uOn;
  vec3 col = color;
  vec3 up = uGlobe > 0.5 ? normalize(uOrigin + position) : vec3(0.0, 0.0, 1.0);
  if (kind > 2.5) {
    // the beacon turns (dir: east there): each lamp flashes as its beam sweeps past the camera
    vec3 h = tc - up * dot(tc, up);
    float ang = atan(dot(h, cross(up, dir)), dot(h, dir)) - uTime * 2.4 - extra * 3.14159;
    a *= pow(max(0.0, cos(ang)), 24.0) * 0.9 + 0.1;
  } else if (dot(dir, dir) > 0.5) a *= smoothstep(-0.05, 0.35, dot(tc, dir));
  if (kind > 1.5 && kind < 2.5) {
    float el = degrees(asin(clamp(dot(tc, up), -1.0, 1.0)));
    col = mix(vec3(1.0, 0.12, 0.08), vec3(1.0, 0.93, 0.8), smoothstep(extra - 0.06, extra + 0.06, el));
  } else if (kind > 0.5 && kind < 1.5) {
    float d = fract(uTime * 2.0) - extra * 0.8;
    a *= d >= 0.0 && d < 0.07 ? 1.0 - d / 0.07 : 0.0;
  }
  vec3 p = position + tc * min(dist * 0.004 + 3.0 * uM, dist * 0.5);
  vec4 c = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  gl_Position = c;
  float raw = c.w > 0.0 ? size * uScale / c.w : 0.0;
  a *= clamp(sqrt(raw / uMinPx), 0.6, 1.0);
  if (uClipOn > 0.5 && dot(uClip.xyz, uOrigin + position) + uClip.w < -0.002) a = 0.0;
  gl_PointSize = a > 0.01 ? clamp(raw, uMinPx * clamp(bright, 0.7, 1.6), uMaxPx) : 0.0; // (the bright ones bigger from afar too)
  vColor = col; vAlpha = a;
}`;
const LIGHTS_FS = `
varying vec3 vColor; varying float vAlpha;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r2 = dot(q, q) * 4.0;
  if (r2 > 1.0) discard;
  float glow = exp(-r2 * 4.0) * (1.0 - r2);
  float core = exp(-r2 * 28.0);
  gl_FragColor = vec4(vColor * glow + vec3(core * 0.7), vAlpha);
}`;
const lightsMaterial = () => new THREE.ShaderMaterial({
  uniforms: {
    uScale: { value: 1 }, uMinPx: { value: 2 }, uMaxPx: { value: 24 }, uTime: { value: 0 }, uOn: { value: 0 }, uM: { value: 1 },
    uCam: { value: new THREE.Vector3() }, uOrigin: { value: new THREE.Vector3() }, uGlobe: { value: 0 }, uClip: { value: new THREE.Vector4() }, uClipOn: { value: 0 },
  },
  vertexShader: LIGHTS_VS, fragmentShader: LIGHTS_FS, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending,
});
// An airport's lights at their heights: the ground there as the 3D map draws it (FG.flat), approach lights level
// with the threshold where the ground falls away (on masts), never more than 2% below it.
function lightsGeometry(e, globe) {
  const { lights } = e.set;
  const n = lights.length;
  const pos = new Float32Array(n * 3), dir = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const size = new Float32Array(n), bright = new Float32Array(n), kind = new Float32Array(n), extra = new Float32Array(n);
  const a = G.airportByCode[e.code];
  frameAt(a.lat, a.lon, 0, globe);
  const origin = tmp.pos.clone();
  e.unit = frameAt(a.lat, a.lon, 0, globe);
  for (let i = 0; i < n; i++) {
    const l = lights[i];
    let h = e.heights[i];
    if (l.app) h = Math.max(h, e.thr.get(`${l.app[0]},${l.app[1]}`) - 0.02 * l.app[2]);
    frameAt(l.p[0], l.p[1], h * TERRAIN_EXAG + (l.up || 0.6), globe);
    pos[i * 3] = tmp.pos.x - origin.x; pos[i * 3 + 1] = tmp.pos.y - origin.y; pos[i * 3 + 2] = tmp.pos.z - origin.z;
    if (l.k === 3) dir.set([tmp.east.x, tmp.east.y, tmp.east.z], i * 3); // (the beacon turns from east)
    else if (l.d != null) {
      const s = Math.sin(l.d * DEG), c = Math.cos(l.d * DEG);
      dir[i * 3] = tmp.east.x * s + tmp.north.x * c; dir[i * 3 + 1] = tmp.east.y * s + tmp.north.y * c; dir[i * 3 + 2] = tmp.east.z * s + tmp.north.z * c;
    }
    col.set(l.c, i * 3);
    size[i] = l.s; bright[i] = l.b; kind[i] = l.k; extra[i] = l.x;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('dir', new THREE.BufferAttribute(dir, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  for (const [k, arr] of Object.entries({ size, bright, kind, extra })) g.setAttribute(k, new THREE.BufferAttribute(arr, 1));
  e.origin = origin;
  e.lon = a.lon;
  e.flashers = e.set.lights.some((l) => l.k === 1 || l.k === 3);
  return g;
}
// Which airports have their lights drawn: those with lights round the view centre (further out the further the
// view reaches), nearest first. Their heights are read a few airports at a time. In daylight only those in fog or
// heavy rain (`st.always`: all of them, for the smoke test).
function lightsWanted(map, st) {
  const zoom = map.getZoom();
  if (zoom < LIGHTS_MINZOOM || !FG.airportLights) return [];
  const c = map.getCenter();
  const t = G.state.time;
  const day = !st.always && (!nightOn() || G.daylight(c.lat, c.lng, t, G.sunPoint(t)) > 0.9);
  const wx = FG.weather && FG.weather.enabled();
  if (day && !wx) return [];
  const km = Math.min(150, Math.max(25, 40 * 2 ** (12 - zoom)));
  const dLat = km / 111.32;
  const dLon = Math.min(180, dLat / Math.max(0.05, Math.cos(c.lat * DEG)));
  const near = [];
  for (const a of D.airports) {
    if (a.factory || Math.abs(a.lat - c.lat) > dLat || Math.abs(wrap180(a.lon - c.lng)) > dLon) continue;
    const d = Math.hypot(a.lat - c.lat, wrap180(a.lon - c.lng) * Math.cos(c.lat * DEG));
    if (d * 111.32 <= km) near.push({ a, d });
  }
  near.sort((x, y) => x.d - y.d);
  const out = [];
  for (const { a } of near) {
    if (!(G.airportRunways(a.code) || []).length) continue;
    if (day) { const w = G.weatherAt(a.lat, a.lon, t); if (!w.fog && !(w.rain > 0.6)) continue; }
    const set = FG.airportLights.of(a.code);
    if (set.lights.length) out.push({ code: a.code, set });
    if (out.length >= LIGHTS_MAX) break;
  }
  return out;
}
function lightsLayer(id, rendererOf) {
  const st = { airports: new Map(), at: 0, busy: 0, globe: null };
  return {
    id,
    type: 'custom',
    renderingMode: '3d',
    st, // (for debugging: the airports lit, FG.view3d.lights.st)
    onAdd(map) {
      this.map = map;
      this.camera = new THREE.Camera();
      this.scene = new THREE.Scene();
      this.world = new THREE.Group();
      this.scene.add(this.world);
      this.matrix = new THREE.Matrix4();
      this.inv = new THREE.Matrix4();
      this.shift = new THREE.Matrix4();
      this.v4 = new THREE.Vector4();
      this.cam = new THREE.Vector3();
    },
    render(gl, args) {
      const map = this.map;
      const renderer = rendererOf();
      if (!renderer || (map === v.map && !v.on)) return;
      const now = performance.now();
      if (now - st.at > 500) { st.at = now; this.pick(map); }
      if (!st.airports.size) return;
      const pd = args.defaultProjectionData;
      const globe = map.getProjection().type === 'globe' && pd.projectionTransition >= 0.5;
      this.matrix.fromArray(globe ? pd.mainMatrix : pd.fallbackMatrix);
      this.camera.projectionMatrix.copy(this.matrix);
      // where the camera is: the point the projection sends to w = 0 in the middle of the view
      this.v4.set(0, 0, 1, 0).applyMatrix4(this.inv.copy(this.matrix).invert());
      this.cam.set(this.v4.x / this.v4.w, this.v4.y / this.v4.w, this.v4.z / this.v4.w);
      const center = map.getCenter();
      lonRef = center.lng;
      const mpp = EARTH_CIRC * Math.cos(center.lat * DEG) / (512 * 2 ** map.getZoom());
      frameAt(center.lat, center.lng, 0, globe);
      const centerW = this.v4.set(tmp.pos.x, tmp.pos.y, tmp.pos.z, 1).applyMatrix4(this.matrix).w;
      this.world.position.copy(tmp.pos).negate();
      this.camera.projectionMatrix.multiply(this.shift.makeTranslation(tmp.pos.x, tmp.pos.y, tmp.pos.z));
      const t = smoothTime(frameNow());
      const sp = nightOn() ? G.sunPoint(t) : null;
      const wx = FG.weather && FG.weather.enabled();
      const px = window.devicePixelRatio || 1;
      let shown = 0, running = false;
      for (const e of st.airports.values()) {
        if (!e.heights) { if (e.pts) e.pts.visible = false; continue; }
        if (!e.pts || e.globe !== globe || Math.abs(e.lon - lonRef) > 180) {
          if (e.pts) { this.world.remove(e.pts); e.pts.geometry.dispose(); }
          e.pts = new THREE.Points(lightsGeometry(e, globe), e.mat || (e.mat = lightsMaterial()));
          e.pts.frustumCulled = false;
          e.globe = globe;
          this.world.add(e.pts);
        }
        // how lit: night at the airport (as the runway's own darkness), or fog there
        if (now - (e.litAt || 0) > (photoOn() ? 100 : 2000)) {
          e.litAt = now;
          const a = G.airportByCode[e.code];
          const night = sp ? 1 - G.daylight(a.lat, a.lon, 0, sp) : 0;
          const w = wx ? G.weatherAt(a.lat, a.lon, G.state.time) : null;
          e.on = Math.max(Math.max(0, Math.min(1, (night - 0.25) / 0.4)), w && (w.fog || w.rain > 0.6) ? 0.6 : 0);
        }
        e.pts.visible = e.on > 0.01;
        if (!e.pts.visible) continue;
        shown++;
        if (e.flashers) running = true;
        e.pts.position.copy(e.origin);
        const u = e.mat.uniforms;
        u.uOn.value = e.on;
        u.uCam.value.copy(this.cam).sub(e.origin);
        u.uOrigin.value.copy(e.origin);
        u.uGlobe.value = globe ? 1 : 0;
        u.uM.value = e.unit;
        u.uScale.value = (centerW / mpp) * px;
        u.uMinPx.value = 2.6 * px;
        u.uMaxPx.value = 26 * px;
        u.uTime.value = (map === v.map ? animNow() : now) / 1000;
        u.uClipOn.value = globe ? 1 : 0;
        if (globe) u.uClip.value.fromArray(pd.clippingPlane);
      }
      if (!shown) return;
      renderer.resetState();
      renderer.render(this.scene, this.camera);
      restoreGl(renderer, map);
      if (running && !(map === v.map && photoOn())) map.triggerRepaint(); // (the flashers)
    },
    // the airports to light, and their heights a few at a time
    pick(map) {
      const want = lightsWanted(map, st);
      const keep = new Set(want.map((w) => w.code));
      for (const [code, e] of st.airports) {
        if (keep.has(code)) continue;
        if (e.pts) { this.world.remove(e.pts); e.pts.geometry.dispose(); }
        if (e.mat) e.mat.dispose();
        st.airports.delete(code);
      }
      for (const w of want) {
        let e = st.airports.get(w.code);
        if (e && e.set !== w.set) { if (e.pts) { this.world.remove(e.pts); e.pts.geometry.dispose(); e.pts = null; } e.set = w.set; e.heights = null; e.asked = false; }
        if (!e) st.airports.set(w.code, (e = { code: w.code, set: w.set }));
        if (e.heights || e.asked || st.busy >= 3) continue;
        e.asked = true;
        st.busy++;
        const set = e.set;
        const thr = [...new Set(set.lights.filter((l) => l.app).map((l) => `${l.app[0]},${l.app[1]}`))];
        const pts = set.lights.map((l) => l.p).concat(thr.map((k) => k.split(',').map(Number)));
        (FG.flat ? FG.flat.heightsAt(pts, 12) : heightsAt(pts, 12)).then((h) => {
          if (e.set !== set) return;
          e.heights = h.slice(0, set.lights.length);
          e.thr = new Map(thr.map((k, i) => [k, h[set.lights.length + i]]));
          map.triggerRepaint();
        }, () => { e.asked = false; }).finally(() => { st.busy--; });
      }
    },
  };
}
const airportLights = lightsLayer('fg-lights', () => planeLayer.renderer);
// The water (js/water3d.js): OpenStreetMap's water areas as moving, sunlit water over the ground, before the lights.
const water = waterLayer('fg-water', {
  rendererOf: () => planeLayer.renderer,
  isOn: (map) => map === v.map && v.on,
  frameAt, tmp, restoreGl, lightAt, skyOf,
  setLonRef: (lon) => { lonRef = lon; },
  time: () => smoothTime(frameNow()),
  weatherOn: () => !!(FG.weather && FG.weather.enabled()),
  weatherAt: (lat, lon, t) => G.weatherAt(lat, lon, t),
  heightsAt: (pts) => (FG.flat ? FG.flat.heightsAt(pts, 12) : heightsAt(pts, 12)),
  exag: TERRAIN_EXAG,
  still: photoOn, now: animNow,
});

// The photo mode's renderer, over everything (js/photo3d.js).
const photoRenderer = photoLayer('fg-photo', {
  renderer: () => planeLayer.renderer,
  isOn: () => v.on && photoOn(),
  scene: () => (planeLayer.renderer ? FG.photo.scene() : null),
  frameAt, tmp, restoreGl,
  setLonRef: (lon) => { lonRef = lon; },
  get planes() { return planeLayer; },
  light: (lat, lon) => lightAt(lat, lon, smoothTime(frameNow())),
  // (changes when a plane comes into view or its model has loaded)
  planesKey: () => [...Object.values(v.planes), ...(v.pilotE ? [v.pilotE] : [])].map((e) => (e.obj.visible ? `${e.obj.id}.${e.obj.children.length}.${e.obj.userData.liv ? e.obj.userData.liv.length : 0}` : '')).join(),
  weatherAt: (lat, lon) => G.weatherAt(lat, lon, G.state.time, true),
  cells: (box) => G.stormCells(box, G.state.time),
  heightsAt: (pts, z) => (FG.flat ? FG.flat.heightsAt(pts, z) : heightsAt(pts, z)),
  // The plane the sharp shadows are for (and the focus, when it is the selected one): the selected plane if it shows,
  // else the nearest. { at: its middle in metres round the view centre, radius, above: metres over the ground, selected }
  focusPlane(C) {
    const back = C.frame.clone().invert();
    let best = null;
    const list = Object.entries(v.planes).map(([id, e]) => [id, e]);
    if (v.pilotE) list.push(['pilot', v.pilotE]);
    for (const [id, e] of list) {
      if (!e.obj.visible || !e.lngLat || e.altM == null) continue;
      frameAt(e.lngLat[1], e.lngLat[0], e.altM, C.globe);
      const p = tmp.pos.clone().applyMatrix4(back);
      const d = Math.hypot(p.x - C.cam[0], p.y - C.cam[1], p.z - C.cam[2]);
      const selected = FG.ui && (id === FG.ui.selectedPlane || (id === 'pilot' && pilotOn()));
      const len = e.obj.userData.len * (e.exag || 1);
      if (!selected && d > 12000) continue;
      const k = selected ? d * 0.01 : d;
      if (!best || k < best.k) best = { k, d, at: [p.x, p.y, p.z], len, selected, lngLat: e.lngLat };
    }
    if (!best) return null;
    const ground = v.map.queryTerrainElevation(best.lngLat) || 0;
    return { at: best.at, selected: best.selected, radius: Math.max(best.len * 0.8, Math.min(500, best.d * 0.45)), above: Math.max(0, best.at[2] - ground) };
  },
});

// A plane moving faster than this across the screen (pixels a second) is drawn every frame; slower ones less
// often (each frame still moves them under a pixel).
const SMOOTH_PX = 10;

const planeLayer = {
  id: 'fg-planes',
  type: 'custom',
  renderingMode: '3d',
  onAdd(map, gl) {
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();
    this.amb = new THREE.AmbientLight(0xffffff, 1.6);
    this.scene.add(this.amb);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.scene.add(this.sun, this.sun.target);
    // Everything is drawn relative to the view centre (see render): the aircraft and the track live in here.
    this.world = new THREE.Group();
    this.scene.add(this.world);
    if (FG.weather) { this.clouds = cloudPoints(); this.world.add(this.clouds); }
    this.blastPts = blastPoints();
    this.world.add(this.blastPts);
    this.debris = debrisMesh();
    this.world.add(this.debris);
    this.v4 = new THREE.Vector4();
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
    this.matrix = new THREE.Matrix4();
    this.shift = new THREE.Matrix4();
    // Creating the renderer changes the shared GL state too: hand it back to MapLibre clean, or the
    // first terrain tiles are drawn blank and stay cached that way (an empty map until a restyle).
    restoreGl(this.renderer, map);
  },
  render(gl, args) {
    if (!v.on) return;
    const map = v.map;
    const pd = args.defaultProjectionData;
    const globe = map.getProjection().type === 'globe' && pd.projectionTransition >= 0.5;
    this.matrix.fromArray(globe ? pd.mainMatrix : pd.fallbackMatrix);
    this.camera.projectionMatrix.copy(this.matrix);
    v.globe = globe;
    v.clip = globe ? pd.clippingPlane : null;

    const now = performance.now();
    // The follow camera was put where the plane is at v.nextT (followTick): draw it there too.
    const t = v.nextT != null && now - v.nextAt < 1000 ? v.nextT : smoothTime(frameNow());
    v.nextT = null;
    const zoom = map.getZoom();
    const center = map.getCenter();
    const mpp = EARTH_CIRC * Math.cos(center.lat * Math.PI / 180) / (512 * 2 ** zoom); // metres per pixel
    const px = PLANE_PX * 2 ** (-Math.max(0, zoom - 8) * 0.5); // shrink towards real size when close
    const sel = FG.ui && FG.ui.selectedPlane;
    // Fly-by and wing cameras: the plane at its real size, always posed (the camera needs it), no flight path line.
    const cine = v.follow && v.cam !== 'chase' ? sel : null;

    // Light from the sun (or the moon) at the view centre.
    lonRef = center.lng;
    frameAt(center.lat, center.lng, 0, globe);
    const centerW = this.v4.set(tmp.pos.x, tmp.pos.y, tmp.pos.z, 1).applyMatrix4(this.matrix).w; // (cloud sizes)
    daylight3d(map, this, center.lat, center.lng, t, now, true);
    // Draw relative to the view centre: world coordinates (mercator 0..1, or a sphere of radius 1) are
    // too coarse as 32-bit floats, an aircraft's vertices would snap to a grid of about a metre.
    this.world.position.copy(tmp.pos).negate();
    this.camera.projectionMatrix.multiply(this.shift.makeTranslation(tmp.pos.x, tmp.pos.y, tmp.pos.z));

    // Planes outside the view are not posed or drawn at all (zoomed out, half the globe is in view anyway).
    const view = zoom >= 5 ? viewBox(map) : null;
    const parked = {}; // airport code -> planes on the ground there so far
    let moving = 0; // fastest plane in view, in pixels per second
    let animating = false; // a plane in view, big enough to see, turns its propellers or flutters its wings
    const alive = new Set();
    const livery = FG.liveries.key(FG.livery());
    for (const p of G.state.planes) {
      alive.add(p.id);
      let e = v.planes[p.id];
      const liv = FG.livery(p); // (its own livery, else the airline's: js/data/liveries.js)
      const livKey = FG.liveries.key(liv);
      if (!e || e.type !== p.type || e.livery !== livKey) { // (a new plane, or it or the airline changed livery)
        if (e) this.world.remove(e.obj);
        e = v.planes[p.id] = { obj: planeModel(p.type, liv, p.id), type: p.type, livery: livKey, world: new THREE.Vector3() };
        this.world.add(e.obj);
      }
      if (pilotOn() && p.id === FG.pilot.hideId) { e.obj.visible = false; continue; } // (the player flies it now)
      const flying = p.status === 'flying';
      const n = flying ? 0 : (parked[p.location] = (parked[p.location] || 0) + 1) - 1;
      const st = flying && G.flightState ? G.flightState(p, t) : null;
      if (view && p.id !== cine) {
        const at = st || (G.gateOf ? G.gateOf(p.location, p.id) : G.airportByCode[p.location]);
        if (at && !inBox(view, at.lat, at.lon)) {
          e.obj.visible = false;
          e.att = e.flex = e.ctl = e.oleo = null; // eased afresh when it comes back (its wings not still bent as when it left)
          continue;
        }
      }
      const pose = planePose(p, t, st);
      if (st && st.speedKmh) moving = Math.max(moving, (st.speedKmh / 3.6) * (FG.ui ? FG.ui.speed : 0) / mpp);
      const len = e.obj.userData.len;
      // (the selected plane a little bigger where all are drawn enlarged; close up, real size like the others)
      const exag = p.id === cine || (photoOn() && FG.photo.s.realSize) ? 1 : Math.max(1, px * mpp / len * (p.id === sel ? 1.35 : 1));
      // Shown height: real cruise height, but always clearly above the ground when zoomed out.
      const altM = drawnAlt(map, p, pose, len, exag, e.obj.userData.lift);
      gearFor(e, pose);
      if (p.id === sel && !cine && !photoOn()) this.drawTrack(p, len, exag, globe, e.obj.userData.lift);
      placeModel(e, pose, altM, exag, globe, now, n);
      if ((e.spinRate > 0.3 || (st && st.windKt > 8)) && len * exag / mpp > 40) animating = true;
      if (e.flashing && ((this.light ?? 1) < 0.85 || len * exag / mpp > 40)) animating = true; // (beacons and strobes flash)
      if ((e.smoke && e.smoke.visible) || (e.oleo && Math.abs(e.oleo.m.v) + Math.abs(e.oleo.n ? e.oleo.n.v : 0) > 0.02)) animating = true; // (tyre smoke, a bounce)
      const { pos } = tmp;
      e.world.copy(pos);
      e.lngLat = [pose.lon, pose.lat];
      e.heading = e.att.heading;
      e.altM = altM;
      e.exag = exag;
      e.pose = pose;
      e.pxLen = len * exag / mpp; // on-screen length, for clicking
      // Hide planes behind the globe.
      e.obj.visible = !v.clip || pos.x * v.clip[0] + pos.y * v.clip[1] + pos.z * v.clip[2] + v.clip[3] > -0.002;
    }
    for (const id of Object.keys(v.planes)) {
      if (!alive.has(id)) { this.world.remove(v.planes[id].obj); delete v.planes[id]; }
    }
    this.drawPilot(globe, now, livery);
    // (a photo: smoke, fire and debris hang where they are; a replay: they go by its clock)
    const played = pilotOn() && FG.pilot.replaying ? FG.pilot.clock(now) : photoOn() ? animNow() : now;
    if (this.track && (cine || photoOn() || !(sel && v.planes[sel] && G.plane(sel) && G.plane(sel).status === 'flying'))) this.track.visible = false;
    if (updateBlasts(this, map, globe, mpp, centerW, played)) animating = true;
    if (updateDebris(this, globe, played)) animating = true;
    if (updateTrails(this, globe, mpp, centerW, played)) animating = true;
    updateClouds(this, map, globe, mpp, centerW, now);

    this.renderer.resetState();
    // Zoomed out, the planes get their own depth buffer: sharing MapLibre's lets the (exaggerated) terrain and the
    // coarse depth precision cut holes into the models, so they are drawn over everything. Close in, where they are
    // drawn at their real size, they share it: buildings and hills in front of a plane hide it (they used to show
    // through every terminal).
    // (in the photo mode always: its renderer needs the ground's depth)
    if (zoom < SHARE_DEPTH_ZOOM && !photoOn()) this.renderer.clearDepth();
    // The flat map's projection is mirrored: tell the double-sided materials (see js/models3d.js).
    facing.value = this.camera.projectionMatrix.determinant() < 0 ? 1 : -1;
    // (where the camera is, for the paint's reflections: js/livery.js livEye)
    eyeFrom(this.camera.projectionMatrix);
    this.renderer.render(this.scene, this.camera);
    eyeFrom(null);
    facing.value = 1;
    // three.js and MapLibre share the WebGL context: put the GL state back and make MapLibre
    // re-apply its own, or real GPUs draw an empty map (texture uploads, framebuffer bindings).
    restoreGl(this.renderer, map);
    // Next frame: right away while a plane in view visibly moves or the camera follows one; planes that
    // crawl across the screen less often; when nothing in view moves (paused), once a second for the
    // planes that come into view.
    if (photoOn() && !(FG.ui && FG.ui.speed > 0)) return; // (a still picture: the photo renderer asks for the frames it needs)
    if (v.follow || pilotOn() || moving > SMOOTH_PX || (animating && FG.ui && FG.ui.speed > 0)) map.triggerRepaint();
    else repaintIn(moving > 0 ? Math.min(250, 1000 / moving) : 1000);
  },
  // The plane the player flies by hand (Fly it yourself, flightgame-fly): real size, posed from its own physics, hidden from the cockpit.
  drawPilot(globe, now, livery) {
    let e = v.pilotE;
    if (FG.pilot && FG.pilot.clock) now = FG.pilot.clock(now); // (a replay: propellers, wings and wheels move by its clock)
    if (!pilotOn()) {
      if (e) { this.world.remove(e.obj); v.pilotE = null; }
      return;
    }
    const P = FG.pilot;
    const own = P.hideId != null && G.plane ? G.plane(P.hideId) : null; // (the airline's plane taken over, in its livery)
    const liv = FG.livery(own);
    if (!e || e.type !== P.type || e.livery !== FG.liveries.key(liv)) {
      if (e) this.world.remove(e.obj);
      e = v.pilotE = { obj: planeModel(P.type, liv), type: P.type, livery: FG.liveries.key(liv), world: new THREE.Vector3(), pilot: true };
      this.world.add(e.obj);
    }
    const pose = pilotPose();
    const altM = pilotAlt(pose, e);
    gearFor(e, pose);
    placeModel(e, pose, altM, 1, globe, now);
    e.world.copy(tmp.pos);
    e.lngLat = [pose.lon, pose.lat];
    e.heading = e.att.heading;
    e.altM = altM;
    e.exag = 1;
    e.pose = pose;
    const { pos } = tmp;
    e.obj.visible = !pose.gone && !(v.follow && v.cam === 'cockpit') && (!v.clip || pos.x * v.clip[0] + pos.y * v.clip[1] + pos.z * v.clip[2] + v.clip[3] > -0.002);
    // what broke off it (pose.dmg) and the parts falling away or lying on the ground (pose.pieces): pilotPieces
    const d = pose.dmg;
    if (!e.cut) e.cut = new THREE.Vector4(0, 0, 0, 0);
    // (the nose, the tail section, the cockpit, the tail cone broken off: livCut.w bits 2, 4, 8, 16)
    const body = (d && d.body) || [0, 0];
    e.cut.set(d ? d.cut[0] || 0 : 0, d ? d.cut[1] || 0 : 0, d ? d.elev || 0 : 0,
      (d ? d.rud || 0 : 0) + (body[0] ? 2 : 0) + (body[1] ? 4 : 0) + (body[2] ? 8 : 0) + (body[3] ? 16 : 0));
    if (e.obj.userData.nav && e.obj.userData.nav.uCut) { e.obj.userData.nav.uCut.value.x = e.cut.x; e.obj.userData.nav.uCut.value.y = e.cut.y; }
    // broken across the fuselage: what isn't cut with it (the window strips; the glass is: js/livery.js solidGlass) goes
    const broken = body.some(Boolean);
    if (e.broken !== broken && e.obj.userData.liv) {
      e.broken = broken;
      e.obj.traverse((o) => { if (o.isMesh && !(o.material.userData && o.material.userData.livFlex)) o.visible = !broken; });
      // (and the gear hides again what doesn't show as it is now)
      const gear = e.obj.userData.gear, f = gear && gear.userData.f;
      if (!broken && f != null) { gear.userData.f = null; setGear(gear, f); }
    }
    // a wreck is charred as it burns (pose.burn 0…1)
    if (pose.burn && e.obj.userData.liv) for (const u of e.obj.userData.liv) if (u.livLight) u.livLight.value *= 1 - 0.8 * pose.burn;
    pilotPieces(this, e, pose, globe, now, liv);
  },
};
const pilotOn = () => !!(FG.pilot && FG.pilot.active);
// Where the hand-flown plane is; in the photo mode where it was as that opened (its pose shakes and burns by the clock).
function pilotPose() {
  if (!photoOn()) { v.heldPose = null; return FG.pilot.pose(); }
  return v.heldPose || (v.heldPose = FG.pilot.pose());
}
const NO_PARTS = new THREE.Vector4(0, 0, 0, 0); // (w 0: THREE's Vector4() has w = 1, livCut's bit for a rudder broken off)

// ---------- parts broken off the hand-flown plane ----------
// The fly page's pose has `pieces`: [{ id, part: { kind: 'wing' | 'elev' | 'rud' | 'body', side: -1 left | 1 right | 0 both
// (a fuselage section: 1 nose, -1 tail, 2 cockpit, -2 tail cone; out: livKeep.w bits),
// cut: half spans, for a wing, out: where its own tip broke off before }, d: [east, north, up] metres moved since it
// broke off (up from the wheels' height there), rot: [yaw, roll, pitch] radians turned since then (about up, the nose
// and the wing as they were), down: lying on the ground }]. Each is the plane's own model with
// only that part drawn (livKeep, js/livery.js PARTS), placed where the plane was when the part broke off, then moved
// by `d` and turned about the part's own middle. Pieces gone from the pose are taken away.
function pilotPieces(layer, e, pose, globe, now, liv) {
  const list = pose.pieces || [];
  if (!e.pieces) e.pieces = new Map();
  const seen = new Set();
  for (const q of list) {
    seen.add(q.id);
    let pc = e.pieces.get(q.id);
    if (!pc) {
      // where the plane is now: the part broke off here (same frame: the pose came with it)
      const kind = { wing: 1, elev: 2, rud: 3, body: 4 }[q.part.kind] || 3;
      pc = { obj: planeModel(e.type, liv), keep: new THREE.Vector4(kind, q.part.side || 0, q.part.cut || 0, q.part.out || 0),
        at: { lat: pose.lat, lon: pose.lon, alt: e.altM, heading: e.att.heading, pitch: e.att.pitch, bank: e.att.bank, lift: e.obj.userData.lift || 0 }, mid: null };
      // (a replay may come in long after it broke off: it says where the plane was then)
      if (q.at) { Object.assign(pc.at, q.at, { alt: pilotAlt(q.at, e) }); if (q.down) pc.sink = 1; }
      pc.obj.matrixAutoUpdate = false;
      pc.obj.visible = false;
      e.pieces.set(q.id, pc);
      layer.world.add(pc.obj);
    }
    const ud = pc.obj.userData;
    if (!ud.liv) continue; // (still loading: its placeholder is not drawn)
    if (!pc.mid) {
      // the part's middle in the model, which it turns about; the rest of the model (gear, lights) goes, but not the
      // gear's doors: they are the plane's own skin (js/gearrig.js)
      pc.mid = partMiddle(pc.obj, q.part);
      pc.obj.traverse((o) => {
        if ((o.isMesh && !(o.material.userData && o.material.userData.livFlex)) || o.isPoints) o.visible = false;
      });
      if (!pc.mid) { pc.obj.visible = false; continue; }
    }
    for (const u of ud.liv) {
      u.livKeep.value.copy(pc.keep);
      u.livCut.value.set(0, 0, 0, 0);
      u.livFlex.value = 0;
      if (u.livLight && e.obj.userData.liv && e.obj.userData.liv[0].livLight) u.livLight.value = e.obj.userData.liv[0].livLight.value / (1 - 0.8 * (pose.burn || 0)) * (1 - 0.8 * (q.burn || 0));
    }
    // the plane's basis where the part broke off, then turned by rot, the part's middle moved by d
    const unit = frameAt(pc.at.lat, pc.at.lon, pc.at.alt, globe);
    const { east, north, up, pos } = tmp;
    const h = pc.at.heading * DEG, pitch = pc.at.pitch * DEG, bank = pc.at.bank * DEG;
    const fwd = north.clone().multiplyScalar(Math.cos(h)).addScaledVector(east, Math.sin(h));
    const right = east.clone().multiplyScalar(Math.cos(h)).addScaledVector(north, -Math.sin(h));
    const nose = fwd.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(up, Math.sin(pitch));
    const lift = up.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(fwd, -Math.sin(pitch));
    const wing = right.clone().multiplyScalar(Math.cos(bank)).addScaledVector(lift, -Math.sin(bank));
    const top = lift.clone().multiplyScalar(Math.cos(bank)).addScaledVector(right, Math.sin(bank));
    const m0 = new THREE.Matrix4().makeBasis(wing.multiplyScalar(unit), nose.clone().multiplyScalar(unit), top.multiplyScalar(unit));
    const midW = pc.mid.clone().applyMatrix4(m0).add(pos); // (the middle where it broke off)
    const [yaw, roll, pt] = q.rot || [0, 0, 0];
    const turn = new THREE.Quaternion().setFromAxisAngle(up.clone().normalize(), -yaw)
      .multiply(new THREE.Quaternion().setFromAxisAngle(nose.clone().normalize(), roll))
      .multiply(new THREE.Quaternion().setFromAxisAngle(wing.clone().normalize(), pt));
    const m = new THREE.Matrix4().makeRotationFromQuaternion(turn).multiply(m0);
    let [dE, dN, dU] = q.d || [0, 0, 0];
    // d up is from the wheels' height where it broke off: on the ground (down) it lies flat on it, its middle a little
    // above it rather than as high as it was on the aircraft (brought down over a second, so it doesn't jump)
    // (a fuselage section lies on its belly: its middle about its own radius up)
    const rest = q.part.kind === 'body' ? 0.8 * (bellyOf(e.obj, pc.at.lift) || 2) : 0.3;
    if (q.down) {
      const above = pc.at.lift + pc.mid.clone().applyMatrix4(m0).dot(up) / unit - rest;
      pc.sink = Math.min(1, (pc.sink || 0) + 0.02);
      dU -= above * pc.sink;
    } else if (pc.sink) dU -= (pc.at.lift + pc.mid.clone().applyMatrix4(m0).dot(up) / unit - rest) * pc.sink;
    midW.addScaledVector(east, dE * unit).addScaledVector(north, dN * unit).addScaledVector(up, dU * unit * TERRAIN_EXAG);
    m.setPosition(midW.sub(pc.mid.clone().applyMatrix4(new THREE.Matrix4().extractRotation(m)).multiplyScalar(unit)));
    pc.obj.matrix.copy(m);
    pc.obj.matrixWorldNeedsUpdate = true;
    pc.obj.visible = !v.clip || midW.x * v.clip[0] + midW.y * v.clip[1] + midW.z * v.clip[2] + v.clip[3] > -0.002;
  }
  for (const [id, pc] of e.pieces) if (!seen.has(id)) { layer.world.remove(pc.obj); e.pieces.delete(id); }
}
// The middle of a part of a loaded model, in the model's own frame (metres along its wing, nose and up), from the
// vertices the shader draws for it (js/livery.js inPart).
function partMiddle(obj, part) {
  const sum = new THREE.Vector3();
  let n = 0;
  const p = new THREE.Vector3();
  obj.traverse((o) => {
    if (!o.isMesh || !o.material.userData || !o.material.userData.livFlex) return;
    const g = o.geometry, pos = g.attributes.position, surf = g.attributes.livSurf;
    const span = o.material.userData.livSpanOf, brk = o.material.userData.livBreakOf, hw = o.material.userData.livHalfOf || 0;
    if (!pos || !span) return;
    const m = new THREE.Matrix4();
    for (let k = o; k && k !== obj; k = k.parent) { k.updateMatrix(); m.premultiply(k.matrix); }
    for (let i = 0; i < pos.count; i += 1) {
      if (!inPart(part, pos.getX(i), surf ? surf.getX(i) : 0, span, pos.getY(i), brk, hw)) continue;
      sum.add(p.fromBufferAttribute(pos, i).applyMatrix4(m)); n++;
    }
  });
  return n ? sum.divideScalar(n) : null;
}
// The 3D flight deck round the cockpit camera (flightgame-fly src/cockpit3d.js), drawn last over the whole map with planeLayer's
// renderer. Its own depth: the world's is cleared under it (a layer after it would draw into the windows).
const cockpitLayer = {
  id: 'fg-cockpit',
  type: 'custom',
  renderingMode: '3d',
  render(gl) {
    if (!v.on || !cockpitShown() || !planeLayer.renderer) return;
    const r = planeLayer.renderer;
    r.resetState();
    drawCockpit(r, gl, smoothTime(frameNow()));
    restoreGl(r, v.map);
    if (photoOn()) photoRenderer.grade(); // (the photo's look on the deck too)
  },
};
// Height the hand-flown plane's middle is drawn at: its wheels at its height above sea level (the physics take the
// ground from the drawn terrain), the middle `lift` above them.
function pilotAlt(pose, e) {
  const lift = e.obj.userData.lift ?? 0.12 * e.obj.userData.len;
  // (a wreck with its gear gone lies on its belly: the model's lowest point without the gear)
  return pose.altMSL * TERRAIN_EXAG + (pose.belly ? bellyOf(e.obj, lift) : lift);
}
function bellyOf(obj, lift) {
  const ud = obj.userData;
  if (ud.belly == null && ud.liv) {
    const box = new THREE.Box3(), b = new THREE.Box3();
    obj.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
    obj.traverse((o) => {
      if (!o.isMesh || !o.geometry.attributes.position) return;
      for (let k = o; k && k !== obj; k = k.parent) if (k.name === 'gear') return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box.union(b.copy(o.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)));
    });
    ud.belly = box.isEmpty() ? lift : Math.max(0, -box.min.z);
  }
  return ud.belly ?? lift;
}

// Draw again in `ms`, or sooner when a plane or airport is selected or the camera starts following one.
function repaintIn(ms) {
  clearTimeout(v.repaintTimer);
  const due = performance.now() + ms;
  const check = () => {
    if (!v.on) return;
    const sel = FG.ui ? `${FG.ui.selectedAirport}|${FG.ui.selectedPlane}` : '';
    if (v.follow || sel !== v.dataSel || performance.now() >= due) v.map.triggerRepaint();
    else v.repaintTimer = setTimeout(check, Math.min(100, due - performance.now()));
  };
  v.repaintTimer = setTimeout(check, Math.min(100, ms));
}

// The part of the globe in view (padded so planes at the edge, drawn larger than life, don't pop),
// and whether a point lies in it (also across the antimeridian).
function viewBox(map) {
  const b = map.getBounds();
  const padLat = (b.getNorth() - b.getSouth()) * 0.25;
  const padLon = (b.getEast() - b.getWest()) * 0.25;
  return { s: b.getSouth() - padLat, n: b.getNorth() + padLat, w: b.getWest() - padLon, e: b.getEast() + padLon };
}
function inBox(box, lat, lon) {
  if (lat < box.s || lat > box.n) return false;
  if (box.e - box.w >= 360) return true;
  return [lon, lon - 360, lon + 360].some((x) => x >= box.w && x <= box.e);
}

// The selected plane's whole flight path as a line in the air (needs G.flightTrack).
const trackLons = new WeakMap(); // track -> its longitudes unwrapped
planeLayer.drawTrack = function (p, len, exag, globe, lift) {
  const tr = p.status === 'flying' && G.flightTrack ? G.flightTrack(p) : null;
  if (!this.track) {
    this.track = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff9500 }));
    this.track.frustumCulled = false;
    this.world.add(this.track);
  }
  if (!tr) { this.track.visible = false; return; }
  const map = v.map;
  const { e0, e1 } = fieldBase(map, p);
  // (flat: unwrapped at ±180°, and as a whole in the copy of the world nearest the view, like the plane)
  if (!trackLons.has(tr)) trackLons.set(tr, unwrap(tr.pts).map((c) => c[0]));
  const lons = trackLons.get(tr);
  const mid = lons[lons.length >> 1];
  const shift = globe ? 0 : 360 * Math.round((lonRef - mid) / 360);
  const key = `${p.id}|${p.flight.dep}|${Math.round(Math.log2(exag) * 4)}|${globe}|${shift}|${Math.round(e0)}|${Math.round(e1)}|${tr.pts.length}|${tr.cruiseAlt}`;
  this.track.visible = true;
  if (this.track.userData.key === key) return;
  this.track.userData.key = key;
  // Same heights as the plane: between the two field elevations, stretched like the hills, above the terrain.
  const sLift = tr.cum[tr.idx.lift];
  const sTouch = tr.cum[tr.idx.touch];
  const pts = [];
  for (let i = 0; i < tr.pts.length; i++) {
    const lat = tr.pts[i][0];
    const lon = lons[i] + shift;
    const air = tr.cum[i] > sLift && tr.cum[i] < sTouch;
    const altM = air ? Math.max(0, tr.altAt(tr.cum[i]) - (tr.fieldAt ? tr.fieldAt(tr.cum[i]) : 0)) * 0.3048 : 0;
    const under = map.queryTerrainElevation([wrap180(lon), lat]) || 0;
    const f = Math.min(1, Math.max(0, (tr.cum[i] - sLift) / Math.max(0.001, sTouch - sLift)));
    const rise = shownAlt(altM * TERRAIN_EXAG, len, exag, lift);
    const base = air ? e0 * (1 - f) + e1 * f : under;
    frameAt(lat, lon, Math.max(base + rise, under + Math.min(rise, 150 * TERRAIN_EXAG)), globe, true);
    pts.push(tmp.pos.clone());
  }
  this.track.geometry.dispose();
  // Points relative to the first one: 32-bit positions are too coarse for world coordinates.
  const base = pts[0].clone();
  this.track.geometry = new THREE.BufferGeometry().setFromPoints(pts.map((q) => q.sub(base)));
  this.track.position.copy(base);
};

// Screen position of a plane (for clicks), or null when hidden.
function planeScreen(e) {
  if (!e.obj.visible) return null;
  const c = new THREE.Vector4(e.world.x, e.world.y, e.world.z, 1).applyMatrix4(planeLayer.matrix);
  if (c.w <= 0) return null;
  const canvas = v.map.getCanvas();
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  return { x: (c.x / c.w + 1) / 2 * w, y: (1 - c.y / c.w) / 2 * h };
}

// The plane under a screen point: within its drawn size, but never less than 18 px.
function planeAt(point) {
  let best = null;
  let bestD = Infinity;
  for (const [id, pe] of Object.entries(v.planes)) {
    const sp = planeScreen(pe);
    if (!sp) continue;
    const d = Math.hypot(sp.x - point.x, sp.y - point.y);
    const reach = Math.max(18, Math.min(80, (pe.pxLen || 0) * 0.6));
    if (d < reach && d < bestD) { best = id; bestD = d; }
  }
  return best;
}

const PHASE_TEXT = {
  boarding: 'Boarding', pushback: 'Pushing back', 'taxi-out': 'Taxiing to the runway', takeoff: 'Taking off', climb: 'Climbing',
  cruise: 'Cruising', descent: 'Descending', approach: 'On final', landing: 'Landing', 'taxi-in': 'Taxiing to the gate',
};

function hoverText(id) {
  const p = G.plane(id);
  const e = v.planes[id];
  if (!p || !e) return '';
  const ac = D.aircraft[p.type];
  let line;
  const st = e.pose && e.pose.st;
  if (p.status === 'flying' && st) {
    const f = p.flight;
    line = `${PHASE_TEXT[st.phase] || 'Flying'} · ${f.from} → ${f.to}<br>` +
      `${st.ground ? '' : `${Math.round(st.altFt / 100) * 100} ft · `}${st.speedKmh} km/h`;
  } else {
    line = `${p.status === 'turnaround' ? 'Turnaround' : 'At the gate'} · ${p.location}`;
  }
  return `<b>${G.planeLabel ? G.planeLabel(p) : p.id}</b> · ${ac.name}<br>${line}`;
}

function onMove(e) {
  if (photoOn()) { v.hoverId = null; updateHover(); return; }
  v.hoverId = planeAt(e.point);
  v.map.getCanvas().style.cursor = v.hoverId ? 'pointer' : '';
  updateHover();
}

// Info box above the plane under the mouse; follows the plane while it moves.
function updateHover() {
  const e = v.hoverId && v.planes[v.hoverId];
  const sp = e && planeScreen(e);
  if (!sp) {
    if (v.hover) { v.hover.remove(); v.hover = null; }
    return;
  }
  if (!v.hover) {
    v.hover = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 18, className: 'plane-hover' })
      .addTo(v.map);
  }
  const html = hoverText(v.hoverId);
  if (html !== v.hoverHtml) { v.hover.setHTML(html); v.hoverHtml = html; }
  v.hover.setLngLat(v.map.unproject([sp.x, sp.y]));
}

function onClick(e) {
  if (performance.now() - (v.dragEnd || 0) < 400) return; // (the end of turning the camera round a plane)
  if (photoOn()) { FG.photo.click(e.point); return; } // (what to focus on)
  // "Build a new airport": the click picks the site, as on the 2D map.
  if (FG.ui.buildMode) { FG.ui.buildAt(e.lngLat.lat, e.lngLat.lng); return; }
  const best = planeAt(e.point);
  if (best) { FG.ui.selectPlane(best); return; }
  const hits = v.map.queryRenderedFeatures([[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]], { layers: ['fg-airports'] });
  if (hits.length) { FG.ui.selectAirport(hits[0].properties.code); return; }
  FG.ui.clearSelection();
  setFollow(false);
}

// ---------- camera ----------
function networkBounds() {
  const pts = Object.keys(G.state.slots).map((c) => G.airportByCode[c]).filter(Boolean);
  if (!pts.length) return null;
  const b = new maplibregl.LngLatBounds();
  for (const a of pts) b.extend([a.lon, a.lat]);
  return b;
}

function fitNetwork() {
  const b = networkBounds();
  if (!b) return;
  v.map.fitBounds(b, { padding: 80, maxZoom: 7, pitch: 45, duration: 1200 });
}

function setFollow(on, cam) {
  const wasCine = v.follow && v.cam !== 'chase';
  v.follow = on && (pilotOn() || !!(FG.ui && FG.ui.selectedPlane));
  v.cam = v.follow ? cam || 'chase' : 'chase';
  v.followStart = v.follow;
  v.flyby = null;
  // (back from the fly-by or wing camera: the chase camera's usual tilt, not their view along the ground)
  v.orbit = { yaw: 0, pitch: wasCine ? 62 : null, base: null };
  camButtons();
  const map = v.map;
  if (!map) return;
  // While following, the camera centre floats at the plane's height instead of sitting on the ground.
  if (map.setCenterClampedToGround) map.setCenterClampedToGround(!v.follow);
  // ... and a drag turns the camera round the plane (see createMap) instead of moving the map.
  for (const h of [map.dragPan, map.dragRotate, map.touchPitch]) if (h) { if (v.follow) h.disable(); else h.enable(); }
  if (map.touchZoomRotate) { if (v.follow) map.touchZoomRotate.disableRotation(); else map.touchZoomRotate.enableRotation(); }
  // The fly-by camera looks up at planes passing over it and the wing camera rolls with the plane.
  const cine = v.follow && v.cam !== 'chase';
  // (following, the chase camera may tilt on past level to look up at the plane: chaseTick's maxPitch)
  map.setMaxPitch(v.follow ? 175 : 80);
  if (!cine && map.getRoll && map.getRoll()) map.jumpTo({ roll: 0 });
}
function camButtons() {
  for (const [cls, cam] of [['follow', 'chase'], ['flyby', 'flyby'], ['wing', 'wing']]) {
    document.querySelector(`#view3d .${cls}`)?.classList.toggle('active', v.follow && v.cam === cam);
  }
}

// The cameras of DCS: V the chase camera (F2 there), B the fly-by (F3), N the wing camera (F4). They follow the
// selected plane (the first one in the air if none is), and open the 3D view first. Pressed again, the fly-by
// moves on ahead and the wing camera changes wings.
function camera(mode) {
  if (!FG.ui || !G.state.planes.length) return;
  if (!G.plane(FG.ui.selectedPlane)) FG.ui.selectPlane((G.state.planes.find((p) => p.status === 'flying') || G.state.planes[0]).id);
  const go = () => {
    if (v.follow && v.cam === mode) {
      if (mode === 'flyby') v.flyby = null;
      if (mode === 'wing') v.wingSide = -v.wingSide;
    } else setFollow(true, mode);
    if (v.map) v.map.triggerRepaint();
  };
  if (v.on) go(); else confirm3d(() => { setOn(true); go(); });
}

// Following: the camera is put where the plane will be in the next frame, and the plane is drawn there (render
// uses v.nextT): centring on the last frame's position left the plane running ahead of the camera. The next frame is
// shown one frame interval after this one's timestamp: taking the clock whenever this code ran instead
// made the steps uneven (one short, the next long), which shows as stutter.
function followTick() {
  if (pilotOn()) { pilotTick(); return; }
  if (!v.follow) return;
  const p = G.plane(FG.ui.selectedPlane);
  const e = v.planes[FG.ui.selectedPlane];
  if (!p || !e) { setFollow(false); return; }
  const map = v.map;
  const at = frameNow();
  if (v.lastFrameAt != null) v.frameMs = 0.9 * (v.frameMs || 16.7) + 0.1 * Math.min(100, Math.max(4, at - v.lastFrameAt));
  v.lastFrameAt = at;
  v.nextT = smoothTime(at + (v.frameMs || 16.7));
  v.nextAt = performance.now();
  const pose = planePose(p, v.nextT);
  if (v.cam === 'flyby') flybyTick(map, p, e, pose);
  else if (v.cam === 'wing') wingTick(map, p, e, pose);
  else chaseTick(map, p, e, pose);
}

// Chase camera: behind the selected plane, turning with it; dragging turns it round the plane (it keeps that
// angle to the plane as the plane turns). Starts close in; the wheel still zooms.
function chaseTick(map, p, e, pose) {
  // (a plane that was out of view has no drawn heading and height yet)
  const drawn = e.obj.visible && e.altM != null;
  const heading = drawn ? e.heading : pose.heading;
  const o = v.orbit;
  if (o.base == null) o.base = drawn ? map.getBearing() : heading;
  o.base += wrap180(heading - o.base) * (drawn && !photoOn() ? 0.06 : 1);
  // How far the drag may tilt the camera: past level and on round under the plane (up to 170°), as long as the
  // camera stays above the ground (it is `dist` metres from the plane, which is `agl` above the ground).
  const st = pose.st || {};
  const agl = pose.pilot ? pose.altM : Math.max(0, ((st.altFt || 0) - (st.fieldFt || 0)) * 0.3048) * TERRAIN_EXAG;
  const mpp = (40075016 * Math.cos(pose.lat * DEG)) / (512 * 2 ** map.getZoom());
  const dist = ((map.transform && map.transform.cameraToCenterDistance) || map.getCanvas().clientHeight * 1.5) * mpp;
  o.maxPitch = Math.max(80, Math.min(170, Math.acos(Math.max(-1, Math.min(1, (3 - agl) / Math.max(1, dist)))) / DEG));
  if (o.pitch != null && o.pitch > o.maxPitch) o.pitch = o.maxPitch;
  const opts = { center: [pose.lon, pose.lat], bearing: o.base + o.yaw, pitch: o.pitch != null ? o.pitch : Math.max(map.getPitch(), 62) };
  if (v.followStart) {
    // Close behind the plane, in the air too: its real length about a quarter of the view across (at zoom 12 in the
    // air the camera started kilometres away, GitHub issue #6).
    const w = map.getCanvas().clientWidth || 1000;
    const z = Math.log2((40075016 * Math.cos(pose.lat * DEG) * 0.25 * w) / (512 * e.obj.userData.len));
    opts.zoom = Math.max(15, Math.min(19.5, z));
    v.followStart = false;
  } else {
    opts.zoom = Math.max(map.getZoom(), 6.5);
  }
  // (at the height it is drawn at in that frame, not the last one: else a climbing plane bobs up and down)
  if (map.setCenterClampedToGround) opts.elevation = !p ? pilotAlt(pose, e) : drawn ? drawnAlt(map, p, pose, e.obj.userData.len, e.exag, e.obj.userData.lift) : pose.altM * TERRAIN_EXAG;
  map.jumpTo(opts);
}

// Where along its way the plane will be about a kilometre on (game minutes ahead, searched in growing steps);
// null when it won't get that far (parked, or at the end of its flight).
function poseAhead(p, t, km) {
  const now = planePose(p, t);
  for (let dt = 0.05; dt <= 30; dt *= 1.15) {
    const q = planePose(p, t + dt);
    if (G.distanceKm(now, q) >= km) return q;
  }
  return null;
}
const offsetLL = (lat, lon, east, north) => [lat + north / 111320, lon + east / (111320 * Math.cos(lat * DEG))];

// Fly-by camera (B): it waits about a kilometre ahead on the plane's way, a little to the side (on the ground: at
// eye height beside the taxiway or runway; in the air: just under its path), and turns to keep the plane in view
// as it passes. Once the plane is well past, it moves on ahead again. Planes are drawn at their real size.
function flybyTick(map, p, e, pose) {
  const len = e.obj.userData.len;
  const alt = altOf(map, p, pose, e);
  const id = p ? p.id : 'pilot';
  let c = v.flyby;
  const d = c && c.id === id ? G.distanceKm(pose, c) : Infinity;
  if (c && d < c.min) c.min = d;
  if (!c || c.id !== id || d > 3 || d > c.min + 0.6) {
    const ahead = p ? poseAhead(p, v.nextT, 1) : pilotAhead(pose, 1);
    const q = ahead || pose;
    const side = ahead ? 50 + len : 2 * len + 30; // metres to the right of its way (or of a parked plane)
    const [lat, lon] = offsetLL(q.lat, q.lon, Math.cos(q.heading * DEG) * side, -Math.sin(q.heading * DEG) * side);
    const ground = map.queryTerrainElevation([lon, lat]) || 0;
    const qAlt = altOf(map, p, q, e);
    c = v.flyby = { id, lat, lon, alt: Math.max(ground + 4, q.altM > 30 ? qAlt - 12 : ground + 4), min: Infinity };
    c.min = G.distanceKm(pose, c);
  }
  // (the same point: nothing to look along)
  if (G.distanceKm(pose, c) * 1000 < 1 && Math.abs(alt - c.alt) < 1) return;
  const o = map.calculateCameraOptionsFromTo(new maplibregl.LngLat(c.lon, c.lat), c.alt, new maplibregl.LngLat(pose.lon, pose.lat), alt);
  map.jumpTo({ ...o, roll: 0 });
}

// Wing camera (N): fixed on the plane above the wing, out towards the tip and behind it, looking ahead along the
// plane; it turns, pitches and rolls with it (as drawn: the eased attitude of the last frame).
function wingTick(map, p, e, pose) {
  const len = e.obj.userData.len;
  const look = D.looks && D.looks[e.type];
  const span = (look && look.span) || len;
  const att = e.att || pose;
  const h = att.heading * DEG, th = (att.pitch || 0) * DEG, ph = (att.bank || 0) * DEG;
  // Body axes in metres east, north, up (as placeModel turns the model).
  const fwd = [Math.sin(h), Math.cos(h), 0], right = [Math.cos(h), -Math.sin(h), 0], up = [0, 0, 1];
  const comb = (a, ka, b, kb) => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
  const nose = comb(fwd, Math.cos(th), up, Math.sin(th));
  const lift = comb(up, Math.cos(th), fwd, -Math.sin(th));
  const wing = comb(right, Math.cos(ph), lift, -Math.sin(ph));
  const top = comb(lift, Math.cos(ph), right, Math.sin(ph));
  const at = (side, ahead, above) => [0, 1, 2].map((i) => wing[i] * side + nose[i] * ahead + top[i] * above);
  const s = v.wingSide;
  const cam = at(s * WING_CAM.out * span, -WING_CAM.back * len, WING_CAM.up * span + 1);
  const aim = at(s * WING_CAM.aimOut * span, WING_CAM.aimAhead * len, -WING_CAM.aimDown * len);
  const alt = altOf(map, p, pose, e);
  const [cLat, cLon] = offsetLL(pose.lat, pose.lon, cam[0], cam[1]);
  const [aLat, aLon] = offsetLL(pose.lat, pose.lon, aim[0], aim[1]);
  const o = map.calculateCameraOptionsFromTo(new maplibregl.LngLat(cLon, cLat), alt + cam[2], new maplibregl.LngLat(aLon, aLat), alt + aim[2]);
  map.jumpTo({ ...o, roll: att.bank || 0 });
}
// Height a followed plane is drawn at, at real size (`p` null: the plane flown by hand).
const altOf = (map, p, pose, e) => (p ? drawnAlt(map, p, pose, e.obj.userData.len, 1, e.obj.userData.lift) : pilotAlt(pose, e));
// The hand-flown plane `km` on along its heading and flight path (for the fly-by camera).
function pilotAhead(pose, km) {
  const known = FG.pilot.ahead && FG.pilot.ahead(km); // (a replay: where it will really be)
  if (known) return { ...pose, ...known };
  const [lat, lon] = offsetLL(pose.lat, pose.lon, Math.sin(pose.heading * DEG) * km * 1000, Math.cos(pose.heading * DEG) * km * 1000);
  const up = Math.tan(((pose.pilot && pose.pilot.gamma) || 0) * DEG) * km * 1000;
  return { ...pose, lat, lon, altMSL: pose.altMSL + up, altM: Math.max(0, pose.altM + up) };
}

// ---------- flying by hand (Fly it yourself: flightgame-fly's src/pilot.js sets FG.pilot) ----------
// Every frame: the physics step on by the frame's time, then the camera goes where the plane now is (it is drawn
// there in the next frame). Cameras: chase, cockpit, wing and fly-by.
function pilotTick() {
  const at = frameNow();
  const dt = v.pilotAt != null ? Math.min(0.25, Math.max(0, (at - v.pilotAt) / 1000)) : 0;
  v.pilotAt = at;
  if (!photoOn()) FG.pilot.step(dt); // (a photo: the flight waits)
  const e = v.pilotE;
  if (!v.follow || !e || !pilotOn()) return;
  const map = v.map;
  const pose = pilotPose();
  if (v.cam === 'cockpit') cockpitTick(map, e, pose);
  else if (v.cam === 'wing') wingTick(map, null, e, pose);
  else if (v.cam === 'flyby') flybyTick(map, null, e, pose);
  else if (v.cam === 'spot') spotTick(map, e, pose);
  else chaseTick(map, null, e, pose);
}
// Spotter camera (replays): someone standing beside the runway with a long lens (FG.pilot.spot(): { lat, lon, up: m above
// the ground }), turning with the plane and zooming so that it stays about as big. Away from any runway: the fly-by.
function spotTick(map, e, pose) {
  const c = FG.pilot.spot && FG.pilot.spot();
  const lens = (deg) => { if (map.setVerticalFieldOfView && Math.abs(map.getVerticalFieldOfView() - deg) > 0.01) map.setVerticalFieldOfView(deg); };
  if (!c) { if (v.fov0 != null) lens(v.fov0); flybyTick(map, null, e, pose); return; }
  const alt = pilotAlt(pose, e), h = map.queryTerrainElevation([c.lon, c.lat]);
  const eye = (h != null && isFinite(h) ? h : pose.altMSL - pose.altM) + c.up;
  const dist = Math.max(10, Math.hypot(G.distanceKm(pose, c) * 1000, alt - eye));
  const cv = map.getCanvas(), aspect = Math.max(0.6, (cv.clientWidth || 1) / (cv.clientHeight || 1));
  lens(Math.max(2.5, Math.min(52, 2 * Math.atan(e.obj.userData.len / (0.9 * dist * aspect)) / DEG)));
  const o = map.calculateCameraOptionsFromTo(new maplibregl.LngLat(c.lon, c.lat), eye, new maplibregl.LngLat(pose.lon, pose.lat), alt);
  map.jumpTo({ ...o, roll: 0 });
}
// A replay moved to another moment: nothing of the drawn plane eases, bounces or smokes on from where it was.
v.pilotJump = () => {
  const e = v.pilotE;
  if (!e) return;
  Object.assign(e, { att: null, flex: null, flexV: 0, ctl: null, oleo: null, rev: null, lastFrame: null });
  if (e.smoke) e.smoke.visible = false;
};
// Cockpit camera: the captain's eyes (about 4.6 m behind the nose, 7.6 m above the wheels on an A350), looking
// FG.pilot.LOOK_DOWN° under the nose; it pitches and rolls with the plane. The plane itself is not drawn.
const EYE = { back: 4.6, up: 7.6 };
const AIM_EYES = 20; // (how far ahead the map's centre is put, in eye heights: cockpitTick)
// The 3D flight deck (flightgame-fly src/cockpit3d.js) is drawn round the camera for the types it has (the A350s): then the eye
// sits in the captain's seat, and a drag turns the head (v.look; a double click looks ahead again).
const cockpitShown = () => !v.noPit && pilotOn() && v.follow && v.cam === 'cockpit' && cockpit3d.has(FG.pilot.type);
v.look = { yaw: 0, pitch: 0 };
// The sun in the cockpit's frame (x right, y ahead, z up), from the plane's attitude.
function drawCockpit(renderer, gl, t) {
  const pose = pilotPose();
  const sp = G.sunAt(pose.lat, pose.lon, t);
  const day = G.daylight ? G.daylight(pose.lat, pose.lon, t) : 1;
  const el = sp.elev * DEG, az = sp.az * DEG;
  const sun = [Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el)]; // east, north, up
  const h = pose.heading * DEG, th = (pose.pitch || 0) * DEG, ph = (pose.bank || 0) * DEG;
  const fwd = [Math.sin(h), Math.cos(h), 0], right = [Math.cos(h), -Math.sin(h), 0], up = [0, 0, 1];
  const comb = (a, ka, b, kb) => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
  const nose = comb(fwd, Math.cos(th), up, Math.sin(th));
  const lift = comb(up, Math.cos(th), fwd, -Math.sin(th));
  const top = comb(lift, Math.cos(ph), right, Math.sin(ph));
  const rgt = comb(right, Math.cos(ph), lift, -Math.sin(ph));
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const fov = v.map.getVerticalFieldOfView ? v.map.getVerticalFieldOfView() : 55;
  cockpit3d.draw(renderer, gl, { sunB: sp.elev > -2 ? [dot(sun, rgt), dot(sun, nose), dot(sun, top)] : null, day, fov, look: v.look, lookDown: FG.pilot.LOOK_DOWN });
}
function cockpitTick(map, e, pose) {
  const len = e.obj.userData.len;
  const ud = e.obj.userData;
  const h = pose.heading * DEG, th = (pose.pitch || 0) * DEG, ph = (pose.bank || 0) * DEG;
  const fwd = [Math.sin(h), Math.cos(h), 0], right = [Math.cos(h), -Math.sin(h), 0], up = [0, 0, 1];
  const comb = (a, ka, b, kb) => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
  const nose = comb(fwd, Math.cos(th), up, Math.sin(th));
  const lift = comb(up, Math.cos(th), fwd, -Math.sin(th));
  const top = comb(lift, Math.cos(ph), right, Math.sin(ph));
  // pitched about the main wheels (as placeModel does): from where they touch the ground
  const mainY = ud.mainY != null ? ud.mainY : -0.05 * len;
  // (flightgame-fly's decks give the eye's place for each type: FG.cockpit3d.eye)
  const E = (FG.cockpit3d && FG.cockpit3d.eye && FG.cockpit3d.eye(FG.pilot.type)) || EYE;
  const ahead = 0.5 * len - E.back - mainY;
  const pit = cockpit3d.has(FG.pilot.type);
  const rgt = comb(right, Math.cos(ph), comb(up, Math.cos(th), fwd, -Math.sin(th)), -Math.sin(ph));
  const side = pit ? -cockpit3d.EYE_X : 0; // (in the captain's seat)
  const eye = [0, 1, 2].map((i) => fwd[i] * mainY + nose[i] * ahead + top[i] * E.up + rgt[i] * side);
  // looking down the nose, the head turned by v.look (only where there is a cockpit to look round)
  // (the map's own camera no further up than 75° above the nose: the deck draws its own camera beyond that)
  const yaw = pit ? v.look.yaw * DEG : 0, lp = pit ? Math.min(v.look.pitch, 75) * DEG : 0;
  const ld = (FG.pilot.LOOK_DOWN || 4) * DEG - lp;
  const ahead2 = comb(nose, Math.cos(yaw), rgt, Math.sin(yaw));
  const dir = comb(ahead2, Math.cos(ld), top, -Math.sin(ld));
  // The map's centre goes on the line of sight AIM_EYES eye heights ahead (about 100 m on an A320). MapLibre's near
  // plane is 1/50 of the view's height in front of the camera, so it grows with that distance, and MapLibre lifts
  // the camera until the near plane's lower corners clear the ground: aimed 2000 m ahead the near plane was 42 m out
  // and reached 27 m under the eye, so below 27 m over the runway the camera stopped coming down while the plane
  // went on, and the landing looked as if it suddenly climbed 20 m. 20 eye heights keep it within half the eye's height.
  const aim = [0, 1, 2].map((i) => eye[i] + dir[i] * AIM_EYES * E.up);
  const base = pose.altMSL * TERRAIN_EXAG;
  const [cLat, cLon] = offsetLL(pose.lat, pose.lon, eye[0], eye[1]);
  const [aLat, aLon] = offsetLL(pose.lat, pose.lon, aim[0], aim[1]);
  const o = map.calculateCameraOptionsFromTo(new maplibregl.LngLat(cLon, cLat), base + eye[2], new maplibregl.LngLat(aLon, aLat), base + aim[2]);
  map.jumpTo({ ...o, roll: pose.bank || 0 });
}
// FG.view3d.pilotCam(mode): follow the hand-flown plane with that camera ('chase', 'cockpit', 'wing', 'wing2' = the
// other wing, 'flyby'); null when the player leaves it.
function pilotCam(mode) {
  const map = v.map;
  const wideFov = (on) => {
    if (!map || !map.setVerticalFieldOfView || !map.getVerticalFieldOfView) return;
    if (on) { if (v.fov0 == null) v.fov0 = map.getVerticalFieldOfView(); map.setVerticalFieldOfView(55); }
    else if (v.fov0 != null) { map.setVerticalFieldOfView(v.fov0); v.fov0 = null; }
  };
  if (!mode) {
    wideFov(false);
    v.pilotAt = null;
    setFollow(false);
    if (map) map.triggerRepaint();
    return;
  }
  if (!v.on) setOn(true);
  if (mode === 'wing2') { v.wingSide = -v.wingSide; mode = 'wing'; }
  if (v.follow && v.cam === mode) { if (mode === 'flyby') v.flyby = null; } else setFollow(true, mode);
  if (v.fov0 != null && mode !== 'cockpit') wideFov(false);
  if (mode === 'spot') { if (map && map.getVerticalFieldOfView) v.fov0 = map.getVerticalFieldOfView(); } // (it zooms: spotTick)
  else wideFov(mode === 'cockpit');
  if (mode === 'cockpit') { v.look.yaw = 0; v.look.pitch = 0; }
  if (v.map) v.map.triggerRepaint();
}

// Wing camera spot (fractions of the span or length): out along the wing, behind the plane's centre, above the wing;
// it looks at a point ahead of the nose and below it.
const WING_CAM = { out: 0.3, back: 0.32, up: 0.08, aimOut: 0.12, aimAhead: 2.2, aimDown: 0.12 };

// ---------- terrain for new airports ----------
// FG.terrain.check(lat, lon): can an airport be built there? Resolves to null where the ground is fit for
// one, else to the reason. Fit is ground level enough for runways (heights from the terrain tiles the 3D view
// uses) that is neither water, ice nor a built-up area (from the map's vector tiles, read through a hidden
// map as for the obstacles). What cannot be found out (offline, a slow network) does not stand in the way.
const DEM = { url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp', z: 11, size: 512 }; // terrarium heights
const demTiles = new Map(); // "z/x/y" -> promise of the tile's pixels
function demTile(x, y, z = DEM.z) {
  const key = `${z}/${x}/${y}`;
  if (!demTiles.has(key)) {
    if (demTiles.size > 40) demTiles.clear();
    demTiles.set(key, fetch(DEM.url.replace('{z}', z).replace('{x}', x).replace('{y}', y))
      .then((r) => { if (!r.ok) throw new Error(`terrain tile ${r.status}`); return r.blob(); })
      .then((blob) => createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
      .then((img) => FG.flat.pixels(img))); // (not through a canvas: Brave puts 256 m spikes in those)
  }
  return demTiles.get(key);
}
// Heights in metres at [lat, lon] points (from the tiles of zoom z).
async function heightsAt(pts, z = DEM.z) {
  const n = 2 ** z;
  const where = pts.map(([lat, lon]) => {
    const x = ((lon + 180) / 360) * n;
    const s = Math.sin(Math.max(-85, Math.min(85, lat)) * DEG);
    const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
    return [((Math.floor(x) % n) + n) % n, Math.floor(y), Math.min(DEM.size - 1, Math.floor((x - Math.floor(x)) * DEM.size)), Math.min(DEM.size - 1, Math.floor((y - Math.floor(y)) * DEM.size))];
  });
  const tiles = {};
  await Promise.all([...new Set(where.map((w) => `${w[0]}/${w[1]}`))].map(async (k) => { tiles[k] = await demTile(...k.split('/').map(Number), z); }));
  return where.map(([tx, ty, px, py]) => {
    const d = tiles[`${tx}/${ty}`];
    const i = (py * DEM.size + px) * 4;
    return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  });
}
const around = (lat, lon, east, north) => [lat + north / 111320, lon + east / (111320 * Math.cos(lat * DEG))];

// Too steep? The ground under the first runways (800 m round the site) must be level within 70 m (the rest
// is earthworks), and the surroundings (2 km) must not be mountains.
async function slopeReason(lat, lon) {
  const inner = [];
  const outer = [];
  for (let e = -2000; e <= 2000; e += 200) {
    for (let n = -2000; n <= 2000; n += 200) {
      const r = Math.hypot(e, n);
      if (r <= 2000) (r <= 800 ? inner : outer).push(around(lat, lon, e, n));
    }
  }
  const h = await heightsAt([...inner, ...outer]);
  const spread = (list, lo, hi) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(hi * (s.length - 1))] - s[Math.floor(lo * (s.length - 1))]; };
  const near = spread(h.slice(0, inner.length), 0.1, 0.9);
  if (near > 70) return `Too steep here: the ground differs by ${Math.round(near)} m within 800 m. A runway needs level ground.`;
  const wide = spread(h, 0.25, 0.75);
  if (wide > 150) return `Too mountainous here: the ground differs by ${Math.round(wide)} m within 2 km.`;
  return null;
}

// Water, ice or a town? Looks at the site and at 16 points up to 1 km round it.
function coverReason(lat, lon) {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;left:-9999px;top:0;width:512px;height:512px';
    document.body.appendChild(box);
    const side = new maplibregl.Map({ container: box, style: 'https://tiles.openfreemap.org/styles/liberty', center: [lon, lat], zoom: 12,
      interactive: false, pixelRatio: 1, attributionControl: false });
    const pts = [[lat, lon]];
    for (const r of [500, 1000]) for (let i = 0; i < 8; i++) pts.push(around(lat, lon, r * Math.sin(i * Math.PI / 4), r * Math.cos(i * Math.PI / 4)));
    const inRing = (p, ring) => {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i], b = ring[j];
        if ((a[1] > p[0]) !== (b[1] > p[0]) && p[1] < ((b[0] - a[0]) * (p[0] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
      }
      return inside;
    };
    // How many of the points lie in the features of a layer (that `pick` lets through), and is the site one?
    const covered = (sourceLayer, pick) => {
      const polys = [];
      for (const f of side.querySourceFeatures('openmaptiles', { sourceLayer })) {
        if (!pick(f.properties)) continue;
        if (f.geometry.type === 'Polygon') polys.push(f.geometry.coordinates);
        else if (f.geometry.type === 'MultiPolygon') polys.push(...f.geometry.coordinates);
      }
      const hit = pts.map((p) => polys.some((poly) => poly.reduce((odd, ring) => odd !== inRing(p, ring), false)));
      return { site: hit[0], share: hit.filter(Boolean).length / pts.length };
    };
    let done = false;
    const finish = (known) => {
      if (done) return;
      done = true;
      let reason = null;
      if (known) {
        const water = covered('water', () => true);
        const ice = covered('landcover', (p) => p.class === 'ice');
        const town = covered('landuse', (p) => ['residential', 'commercial', 'industrial', 'retail'].includes(p.class));
        if (water.site || water.share > 0.3) reason = 'That is water: an airport needs dry ground.';
        else if (ice.site || ice.share > 0.3) reason = 'That is a glacier: no place for an airport.';
        else if (town.site || town.share > 0.3) reason = 'That is a built-up area: pick open land outside the town.';
      }
      side.remove();
      box.remove();
      resolve(reason);
    };
    side.once('idle', () => finish(true));
    side.on('error', () => {}); // (a tile that fails to load: what is there counts)
    setTimeout(() => finish(false), 12000);
  });
}

FG.terrain = {
  check(lat, lon) {
    return Promise.all([slopeReason(lat, lon).catch(() => null), coverReason(lat, lon).catch(() => null)]).then(([slope, cover]) => cover || slope);
  },
};

// ---------- setup ----------
function controls() {
  const box = document.createElement('div');
  box.className = 'view3d-controls';
  box.innerHTML = `<button class="home" title="Show my network">⌂</button>
    <button class="follow" title="Follow the selected plane; drag to look round it (V)">🎥<span> Follow</span></button>
    <button class="flyby" title="Fly-by: the camera waits ahead and watches the plane pass (B)">🎬<span> Fly-by</span></button>
    <button class="wing" title="Wing camera, on the plane's wing; again for the other wing (N)">🪽<span> Wing</span></button>
    <button class="sat" title="Satellite imagery">🛰<span> Satellite</span></button>
    <button class="weather" title="Weather (F4): set it here or anywhere, while the game runs">🌦<span> Weather</span></button>
    <button class="photo" title="Photo mode (F9): pause, set the light and weather, take a picture">📷<span> Photo</span></button>
    <button class="fly" title="Fly it yourself (P): opens the flying page with the selected plane">✈<span> Fly</span></button>`;
  // (on the fly page FG.pilot is there and opens its start screen; in the game, FG.flyLink opens that page)
  box.querySelector('.fly').onclick = () => (FG.pilot ? FG.pilot.open() : FG.flyLink && FG.flyLink.open());
  box.querySelector('.home').onclick = () => { setFollow(false); fitNetwork(); };
  box.querySelector('.follow').onclick = () => {
    if (!FG.ui.selectedPlane) { FG.ui.selectPlane(G.state.planes[0] && G.state.planes[0].id); }
    setFollow(!v.follow || v.cam !== 'chase');
  };
  box.querySelector('.flyby').onclick = () => camera('flyby');
  box.querySelector('.wing').onclick = () => camera('wing');
  box.querySelector('.sat').onclick = () => setSatellite(!v.satellite);
  box.querySelector('.photo').onclick = () => FG.photo && FG.photo.open();
  box.querySelector('.weather').onclick = () => FG.wxWin && FG.wxWin.toggle();
  box.querySelector('.sat').classList.toggle('active', v.satellite);
  return box;
}

// Satellite pictures or the map's own land, water and roads as the ground: the 🛰 button, and Settings → Map style
// (FG.view3d.setSatellite). On the 3D map and the plane windows' cameras alike.
const chaseMaps = new Set();
function setSatellite(on) {
  v.satellite = !!on;
  document.querySelector('#view3d .sat')?.classList.toggle('active', v.satellite);
  for (const map of [v.map, ...chaseMaps]) {
    if (!map || !map.getLayer('satellite')) continue;
    map.setLayoutProperty('satellite', 'visibility', v.satellite ? 'visible' : 'none');
    for (const id of v.underSatellite || []) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v.satellite ? 'none' : 'visible');
    const bg = map.getStyle().layers.find((l) => l.type === 'background');
    if (bg) map.setPaintProperty(bg.id, 'background-color', v.satellite ? LOADING_GROUND : v.landColor);
  }
  savePrefs();
}

function createMap(fit) {
  const el = document.getElementById('view3d');
  const home = G.airportByCode[G.home()];
  // Roof colours read off the satellite photo: draw the airport's buildings again.
  if (FG.facades) FG.facades.onChange = () => { v.gatesDirty = true; if (v.on && v.map) v.map.triggerRepaint(); };
  // (where the 2D map is; back in 3D right at the page load, the whole network instead)
  const at = fit ? null : view2d();
  const map = v.map = new maplibregl.Map({
    container: el,
    center: at ? at.center : [home.lon, home.lat],
    zoom: at ? at.zoom : 4.5,
    pitch: 45,
    maxPitch: 80,
    canvasContextAttributes: { antialias: !FG.lite },
    pixelRatio: FG.lite ? 1 : devicePixelRatio, // (light mode, Settings)
    attributionControl: { compact: true },
  });
  map.setStyle('https://tiles.openfreemap.org/styles/liberty', { transformStyle });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-left');
  map.addControl(new maplibregl.GlobeControl(), 'top-left');
  map.addControl(new maplibregl.ScaleControl(), 'bottom-left');
  el.appendChild(controls());
  map.once('style.load', () => {
    setLod(map);
    phoneDrapes(map);
    map.addLayer(planeLayer, 'fg-airport-labels');
    map.addLayer(airportLights, 'fg-planes');
    map.addLayer(water, 'fg-lights');
    map.addLayer(photoRenderer); // (over the whole world)
    map.addLayer(cockpitLayer); // (on top of everything: the windows show the world with its labels and lights)
    v.ready = true;
    refreshData();
    if (!at) fitNetwork();
  });
  map.on('sourcedata', (e) => { if (photoOn() && e.tile) photoRenderer.touch(); }); // (more of the ground came in)
  map.on('click', onClick);
  map.on('mousemove', onMove);
  map.on('mouseout', () => { v.hoverId = null; updateHover(); });
  map.on('mouseenter', 'fg-airports', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'fg-airports', () => { map.getCanvas().style.cursor = ''; });
  map.on('dragstart', () => setFollow(false));
  // Following, a drag (mouse, or one finger) turns the camera round the plane and tilts it, as in DCS's F2 view;
  // from the fly-by or wing camera it goes back to that one. (MapLibre's own dragging is off while following.)
  const touches = new Set();
  let drag = null;
  map.getCanvasContainer().addEventListener('pointerdown', (ev) => {
    touches.add(ev.pointerId);
    drag = v.follow && touches.size === 1 ? { x: ev.clientX, y: ev.clientY, moved: false } : null;
  });
  window.addEventListener('pointermove', (ev) => {
    if (!drag || !v.follow || touches.size !== 1) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    drag.x = ev.clientX;
    drag.y = ev.clientY;
    if (cockpitShown()) { // (in the 3D cockpit: the head turns)
      v.look.yaw = Math.max(-150, Math.min(150, v.look.yaw - dx * 0.25));
      v.look.pitch = Math.max(-60, Math.min(100, v.look.pitch + dy * 0.2)); // (up to straight overhead: the overhead panel)
      map.triggerRepaint();
      return;
    }
    if (v.cam !== 'chase') setFollow(true, 'chase');
    v.orbit.yaw = wrap180(v.orbit.yaw + dx * 0.35);
    v.orbit.pitch = Math.max(5, Math.min(v.orbit.maxPitch || 80, (v.orbit.pitch != null ? v.orbit.pitch : map.getPitch()) - dy * 0.25));
    map.triggerRepaint();
  });
  const up = (ev) => {
    touches.delete(ev.pointerId);
    if (drag && drag.moved) v.dragEnd = performance.now();
    if (!touches.size) drag = null;
  };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  map.getCanvasContainer().addEventListener('dblclick', () => { v.look.yaw = 0; v.look.pitch = 0; map.triggerRepaint(); });
  map.on('moveend', () => { v.gatesDirty = true; });
  map.on('render', () => { if (v.ready && v.on) { refreshData(); followTick(); updateTrackRing(); if (v.hoverId) updateHover(); } });
  // Keep mouse events away from the Leaflet map underneath.
  for (const t of ['mousedown', 'click', 'dblclick', 'wheel', 'touchstart', 'pointerdown', 'contextmenu']) {
    el.addEventListener(t, (ev) => ev.stopPropagation());
  }
}

// ---------- chase camera (the plane window, js/planewin.js) ----------
// A small 3D view of its own behind and above one plane, turning with it, as in OpenTTD's vehicle windows:
// v.chase(container, id) -> { setPlane(id), resize(), destroy() }. The planes near it are drawn at their real
// size, the airports round it with their runways, taxiways and gates. The wheel zooms; the rest follows.
const CHASE_KM = 25; // planes and airports drawn round the camera
function chaseLayer(cam) {
  return {
    id: 'fg-chase-planes',
    type: 'custom',
    renderingMode: '3d',
    onAdd(map, gl) {
      this.map = map;
      this.camera = new THREE.Camera();
      this.scene = new THREE.Scene();
      this.amb = new THREE.AmbientLight(0xffffff, 1.6);
      this.scene.add(this.amb);
      this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
      this.scene.add(this.sun, this.sun.target);
      this.world = new THREE.Group();
      this.scene.add(this.world);
      this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      this.renderer.autoClear = false;
      this.matrix = new THREE.Matrix4();
      this.shift = new THREE.Matrix4();
      restoreGl(this.renderer, map);
    },
    render(gl, args) {
      const map = this.map;
      const pd = args.defaultProjectionData;
      const globe = map.getProjection().type === 'globe' && pd.projectionTransition >= 0.5;
      this.matrix.fromArray(globe ? pd.mainMatrix : pd.fallbackMatrix);
      this.camera.projectionMatrix.copy(this.matrix);
      const now = performance.now();
      const t = cam.t != null ? cam.t : smoothTime(frameNow());
      const center = map.getCenter();
      lonRef = center.lng;
      frameAt(center.lat, center.lng, 0, globe);
      daylight3d(map, this, center.lat, center.lng, t, now, false);
      this.world.position.copy(tmp.pos).negate();
      this.camera.projectionMatrix.multiply(this.shift.makeTranslation(tmp.pos.x, tmp.pos.y, tmp.pos.z));
      const dLat = CHASE_KM / 111;
      const dLon = dLat / Math.max(0.05, Math.cos(center.lat * DEG));
      const alive = new Set();
      for (const p of G.state.planes) {
        const st = p.status === 'flying' && G.flightState ? G.flightState(p, t) : null;
        const pose = planePose(p, t, st);
        if (Math.abs(pose.lat - center.lat) > dLat || Math.abs(wrap180(pose.lon - center.lng)) > dLon) continue;
        alive.add(p.id);
        let e = cam.planes[p.id];
        const liv = FG.livery(p);
        const livery = FG.liveries.key(liv);
        if (!e || e.type !== p.type || e.livery !== livery) {
          if (e) this.world.remove(e.obj);
          e = cam.planes[p.id] = { obj: planeModel(p.type, liv, p.id), type: p.type, livery };
          this.world.add(e.obj);
        }
        e.obj.visible = true;
        e.altM = drawnAlt(map, p, pose, e.obj.userData.len, 1, e.obj.userData.lift);
        gearFor(e, pose);
        placeModel(e, pose, e.altM, 1, globe, now, null);
      }
      for (const id of Object.keys(cam.planes)) {
        if (!alive.has(id)) { this.world.remove(cam.planes[id].obj); delete cam.planes[id]; }
      }
      this.renderer.resetState();
      if (map.getZoom() < SHARE_DEPTH_ZOOM) this.renderer.clearDepth(); // (as in planeLayer)
      facing.value = this.camera.projectionMatrix.determinant() < 0 ? 1 : -1;
      eyeFrom(this.camera.projectionMatrix);
      this.renderer.render(this.scene, this.camera);
      eyeFrom(null);
      facing.value = 1;
      restoreGl(this.renderer, map);
    },
  };
}
function chase(container, id) {
  const cam = { id, t: null, bearing: null, zoom: null, userZoom: false, planes: {}, ready: false, dead: false, gatesSig: '', gatesAt: 0 };
  const map = new maplibregl.Map({
    container, center: [0, 0], zoom: 15, pitch: 72, maxPitch: 85,
    canvasContextAttributes: { antialias: true }, attributionControl: false,
    dragPan: false, dragRotate: false, keyboard: false, doubleClickZoom: false, touchZoomRotate: false, boxZoom: false,
  });
  map.setStyle('https://tiles.openfreemap.org/styles/liberty', { transformStyle });
  chaseMaps.add(map);
  if (map.setCenterClampedToGround) map.setCenterClampedToGround(false);
  map.once('style.load', () => {
    setLod(map, false);
    phoneDrapes(map);
    const planes = chaseLayer(cam);
    map.addLayer(planes, 'fg-airport-labels');
    map.addLayer(lightsLayer('fg-chase-lights', () => planes.renderer), 'fg-chase-planes');
    map.getSource('fg-airports').setData(airportFeatures());
    cam.ready = true;
  });
  // (the wheel zooms the camera in and out; it keeps that distance from then on)
  map.on('zoomend', (e) => { if (e.originalEvent) { cam.zoom = map.getZoom(); cam.userZoom = true; } });
  for (const t of ['mousedown', 'click', 'dblclick', 'wheel', 'touchstart', 'pointerdown', 'contextmenu']) {
    container.addEventListener(t, (ev) => ev.stopPropagation());
  }
  const tick = () => {
    if (cam.dead) return;
    cam.raf = requestAnimationFrame(tick);
    const p = G.plane(cam.id);
    if (!p || !cam.ready) return;
    cam.t = smoothTime(frameNow() + 16.7);
    const pose = planePose(p, cam.t);
    const e = cam.planes[p.id];
    const heading = e && e.att ? e.att.heading : pose.heading;
    cam.bearing = cam.bearing == null ? heading : (cam.bearing + wrap180(heading - cam.bearing) * 0.06 + 360) % 360;
    // (as close in the air as on the ground: the plane stays as big; the wheel takes the camera further out)
    if (!cam.userZoom) cam.zoom = 17.2;
    const opts = { center: [pose.lon, pose.lat], bearing: cam.bearing, pitch: 72, zoom: cam.zoom };
    if (map.setCenterClampedToGround) opts.elevation = e && e.altM != null ? e.altM : drawnAlt(map, p, pose, 40, 1);
    map.jumpTo(opts);
    // the airports round it, every two seconds
    const now = performance.now();
    if (now - cam.gatesAt > 2000) {
      cam.gatesAt = now;
      const list = D.airports.filter((a) => !a.factory && Math.abs(a.lat - pose.lat) < CHASE_KM / 111 && Math.abs(a.lon - pose.lon) < CHASE_KM / 111 / Math.max(0.05, Math.cos(pose.lat * DEG)));
      const sig = (FG.layouts ? `${FG.layouts.version}.${FG.layouts.looked}` : '') + list.map((a) => `${a.code}:${G.airportRunways(a.code).length}`).join(',');
      if (sig !== cam.gatesSig) { cam.gatesSig = sig; map.getSource('fg-gates').setData(gateFeatures(list, true)); }
    }
    map.triggerRepaint();
  };
  cam.raf = requestAnimationFrame(tick);
  return {
    setPlane(n) { if (n !== cam.id) { cam.id = n; cam.bearing = null; cam.zoom = null; cam.userZoom = false; } },
    resize() { map.resize(); },
    destroy() { cam.dead = true; cancelAnimationFrame(cam.raf); chaseMaps.delete(map); map.remove(); },
  };
}
v.chase = chase;

// 2D and 3D show the same place: switching keeps the centre and the scale (tilt and turn stay the 3D
// view's own). Leaflet counts zoom in 256 px tiles, MapLibre in 512 px ones: the same scale is one level apart.
function view2d() {
  const m2 = FG.ui && FG.ui.map;
  if (!m2) return null;
  const c = m2.getCenter();
  return { center: [c.lng, c.lat], zoom: m2.getZoom() - 1 };
}
function from2d() {
  const at = view2d();
  if (!at || !v.map) return;
  setFollow(false);
  v.map.jumpTo(at);
}
function to2d() {
  const m2 = FG.ui && FG.ui.map;
  if (!m2 || !v.map) return;
  const c = v.map.getCenter();
  m2.setView([c.lat, c.lng], Math.round(v.map.getZoom() + 1), { animate: false });
}

function setOn(on, atLoad) {
  v.on = on;
  document.getElementById('view3d').hidden = !on;
  document.getElementById('view3d-toggle').classList.toggle('active', on);
  document.body.classList.toggle('in-3d', on);
  if (on) {
    if (!v.map) createMap(atLoad);
    else { from2d(); v.map.resize(); v.map.triggerRepaint(); }
  } else {
    if (pilotOn()) FG.pilot.stop();
    to2d();
    setFollow(false);
  }
  savePrefs();
}

// The 3D view is made for strong devices: the first time it opens (in every session, until "don't ask again")
// a warning says so, with the graphics chip the browser reports.
const OK3D_KEY = 'flightgame.3d-ok';
let ok3dSession = false;
const ok3d = () => { try { return ok3dSession || !!localStorage.getItem(OK3D_KEY); } catch (e) { return ok3dSession; } };
function gpuName() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return null;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return name;
  } catch (e) {
    return null;
  }
}
function confirm3d(then) {
  if (ok3d()) { then(); return; }
  if (document.getElementById('warn3d')) return;
  const gpu = gpuName();
  const soft = !gpu || /swiftshader|llvmpipe|software|basic render/i.test(gpu);
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const el = document.createElement('div');
  el.id = 'warn3d';
  el.innerHTML = `<div class="w3-card" role="dialog" aria-modal="true" aria-labelledby="w3-title">
    <h2 id="w3-title"><span>⚠</span>3D view: for strong devices</h2>
    <p>The 3D view draws the terrain, satellite pictures, airports and every aircraft in 3D. It needs a fast graphics
      chip – a gaming PC, or a recent laptop or Mac.</p>
    <p>On phones, tablets and older computers it can be slow, make the device hot and drain the battery. The 2D map
      shows everything too.</p>
    <div class="w3-gpu${soft ? ' slow' : ''}">${!gpu ? 'Your browser has no 3D graphics (WebGL): the 3D view will not work here.'
      : soft ? `Your browser draws 3D without a graphics chip (${gpu}): the 3D view will be very slow.`
        : `Graphics chip: ${gpu}`}${touch ? '<br>This looks like a phone or tablet.' : ''}</div>
    <label class="check"><input type="checkbox" id="w3-again"> Don't ask again on this device</label>
    <div class="row"><button data-w3="no">Stay in 2D</button><button class="primary" data-w3="yes">Open 3D view</button></div>
  </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-w3]');
    if (!b && e.target !== el) return;
    const yes = !!b && b.dataset.w3 === 'yes';
    if (yes) {
      ok3dSession = true;
      try { if (el.querySelector('#w3-again').checked) localStorage.setItem(OK3D_KEY, '1'); } catch (err) { /* private mode */ }
    }
    el.remove();
    if (yes) then();
  });
}
const toggle3d = () => (v.on ? setOn(false) : confirm3d(() => setOn(true)));

function init() {
  const prefs = loadPrefs();
  v.satellite = prefs.satellite !== false; // satellite imagery unless switched off
  document.getElementById('view3d-toggle').addEventListener('click', toggle3d);
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!document.getElementById('start-screen').hidden) return;
    // V: back to the chase camera from the fly-by or wing camera, else 2D ⇄ 3D. B: fly-by, N: wing camera.
    if (e.key === 'v' || e.key === 'V') { if (v.on && v.follow && v.cam !== 'chase') setFollow(true, 'chase'); else toggle3d(); }
    if (e.key === 'b' || e.key === 'B') camera('flyby');
    if (e.key === 'n' || e.key === 'N') camera('wing');
    if (e.key === 'Escape' && document.getElementById('warn3d')) document.getElementById('warn3d').remove();
  });
  // (back in 3D as last time only on a device where the warning was answered for good)
  if (prefs.on && ok3d()) setOn(true, true);
}

if (FG.ui) init();
else window.addEventListener('fg-ui-ready', init, { once: true });

// Used by the plane strip in ui.js: double-click a plane to follow it.
v.setFollow = (on) => setFollow(on);
v.setOn = (on) => setOn(on);
v.setSatellite = (on) => setSatellite(on); // Settings → Map style
v.from2d = () => from2d(); // the 2D map moved while 3D is open (a new game, a loaded save)
v.lights = airportLights;
v.photo = photoRenderer; // (js/photo.js)
v.camera = (mode) => camera(mode);
v.open3d = (then) => { if (v.on) then(); else confirm3d(() => { setOn(true); then(); }); };
v.water = water;
v.pilotCam = (mode) => pilotCam(mode); // (flightgame-fly src/pilot.js)
v.deck = () => pilotOn() && cockpit3d.has(FG.pilot.type); // (a 3D flight deck to look round in: js/photo.js)
v.fov = () => (v.map && v.map.getVerticalFieldOfView ? v.map.getVerticalFieldOfView() : 36.87);
FG.view3d = v; // for debugging

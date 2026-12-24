// The Airbus flight decks round the cockpit camera when you fly it yourself (src/pilot.js, camera C):
//   - 'a350' (A350s, A380): the real flight deck, measured from photos (buildA350, the A350 numbers): its six windows,
//     the glareshield raised over the FCU and EFIS panels, five landscape screens across (information system outboard,
//     PFD + ND in front of each pilot, the engine and warning display in the middle), the systems display laid back on
//     the pedestal; every panel, the FCU and the screens' frames too, a plate of its own (src/a350panels.js). Until its
//     cabin has come, a simple one (build);
//   - the A320s, A330s and A340s: FlightGear's real A320-family flight deck (cockpits/A320-family.fgck, played by
//     src/fgdeck.js: buildFg, fgSync, fgLight below), once its pack has come; until then, or with ?built, these:
//   - 'a320' (A320): a narrower deck with the A320 family's six square screens (PFD, ND, the E/WD over the SD in the
//     middle, ND, PFD), the standby instrument, the gear lever and the autobrake beside them, the two MCDUs at the
//     front of the pedestal;
//   - the A330s and A340s: the same deck in their wider nose, each version as it was built (src/panels.js deckOf):
//     'a330' (A330-200, -300) LCD screens and the ISIS; 'a330neo' (A330-900) the same with the trackball and the
//     airport map (OANS) on the NDs; 'a340' (A340-300) CRT screens and the three round standby instruments; 'a346'
//     (A340-600) LCDs, the ISIS and the TAXI CAMERA's picture on the SD. Their overhead HYD and FUEL panels are
//     their own (no PTU; the trim tank; the A340's four feed tanks and cross-feed valves).
// Their panels are modules laid out per deck (src/panels.js LAYOUTS: move a module, or give another deck one, there),
// all working: click them in 3D (src/systems.js, src/aircraft.js and src/radio.js do what they switch; FG.fmgc what
// the FCU's knobs and buttons ask). The screens go dark without power, show a failed IR's flags and dim with
// their brightness knobs.
// Knobs: the mouse wheel turns them, a click pushes, a right-click pulls (a click on their left or right edge
// turns them a step). Switches: a click on their upper half moves them up, on the lower half down. Hover shows
// what a control is. The levers, sticks, gear lever, wipers and screens move with the plane; the dome, flood and
// panel lighting follow the INT LT knobs.
//
// It is drawn after the world by the game's view3d.js planeLayer (`draw`) with its own camera in the cockpit's own
// frame (the cockpit moves with the camera, so it never needs the world's matrices), over a cleared depth buffer;
// the windows are holes, the world shows through them. Laid out after photos of the real decks: only the layout,
// proportions and colours are followed.
//
// Cockpit space: metres, x right, y ahead, z up, from the middle of the cockpit at the pilots' eye height and
// station; the captain's eye is at x = -EYE_X.
import * as THREE from 'three';

// (the panels' modules and layouts, then the systems: lights, fire, APU, engines; then the aircraft's other systems
// and the radios, which plug into them; all with this file's own version, so a browser never mixes old and new)
const V = new URL(import.meta.url).search;
const { canvas, texture, panelArt, tools, LIT, annTest, annDim, surface, deckOf } = await import(`./panels.js${V}`);
const { makePlates } = await import(`./a350panels.js${V}`);
const { cabin, load: cabinLoad, makeCabin } = await import(`./a350cabin.js${V}`);
const { tablet, paint: paintTablet, click: tapTablet, tipAt } = await import(`./tablet.js${V}`);
let sysLoaded = false; // (the A350's plates want src/a350sys.js there when they are made)
import(`./systems.js${V}`).then(() => Promise.all([import(`./aircraft.js${V}`), import(`./radio.js${V}`)])).then(() => import(`./a350sys.js${V}`)).catch((e) => console.warn('systems', e)).finally(() => { sysLoaded = true; });

// ---------- the decks' sizes ----------
const DECKS = {
  a350: { HALF: 1.36, ROOF: 0.50, REAR: -1.75, FLOOR: -1.32, EYE_X: 0.53, wsY: 1.15, wsK: 0.294, wsZ: 0.767, scr: 1.19 },
  a320: { HALF: 1.12, ROOF: 0.46, REAR: -1.50, FLOOR: -1.25, EYE_X: 0.50, wsY: 0.98, wsK: 0.33, wsZ: 0.80, scr: 0.98, six: true },
};
// (the A330's and A340's: the A320's panels in a wider, roomier nose; six: the A320 family's six square screens)
const WIDE = { ...DECKS.a320, HALF: 1.24, ROOF: 0.50, REAR: -1.70, EYE_X: 0.53, wsK: 0.30, scr: 1.04 };
DECKS.a330 = { ...WIDE };
DECKS.a330neo = { ...WIDE, oans: true };
DECKS.a340 = { ...WIDE, crt: true, stby3: true };
DECKS.a346 = { ...WIDE, taxiCam: true };
const kindOf = deckOf; // (which deck a type flies with: src/panels.js)
export const has = (type) => !!kindOf(type);
// The current deck's numbers (set by build()).
let D = DECKS.a350, HALF = D.HALF, ROOF = D.ROOF, REAR = D.REAR, FLOOR = D.FLOOR;
export let EYE_X = D.EYE_X;
function useDeck(kind) {
  D = DECKS[kind];
  ({ HALF, ROOF, REAR, FLOOR } = D);
  EYE_X = D.EYE_X;
}
// The windscreens' plane (one each side of the centre post): y at (x, z).
const frontY = (x, z) => D.wsY - D.wsK * Math.abs(x) - D.wsZ * (z + 0.3);
// The side wall's front edge (where it meets the windscreen's plane) at height z.
const wallFrontY = (z) => frontY(HALF, z);

const COL = {
  lining: 0xc9ced3, // light grey walls and ceiling
  frame: 0x1d1f22, // window frames and posts
  shield: 0x0f1012, // the glareshield (matt black: no reflections in the windscreen)
  panel: 0x4b5058, // main panel, pedestal and overhead: Airbus's darker grey
  console: 0x575c64,
  floor: 0x2c2f35,
  seat: 0x3d434d,
  bezel: 0x101214,
  metal: 0x8a9099,
};
const P_ = () => FG.pilot;
const SYS = () => (FG.systems && FG.systems.ready && FG.systems.ready() ? FG.systems : null);
const FM = () => (FG.fmgc && FG.fmgc.on ? FG.fmgc : null);

// (the panels: modules laid out per deck, src/panels.js)
// The main panel's face round the screens (the modules on it: src/panels.js LAYOUTS[kind].main).
function mainFace(kind) {
  return (T, b, g, W, H) => {
    const six = DECKS[kind] && DECKS[kind].six;
    for (const cx of six ? [200, 824] : [W * 0.27, W * 0.73]) {
      b.fillStyle = '#2f3339'; for (let i = 0; i < 9; i++) b.fillRect(cx - 30 + i * 7, six ? 220 : H * 0.84, 3, 22);
    }
  };
}

// ---------- geometry ----------
// A flat polygon (cockpit space) from 2D points through `to(u, v) → [x, y, z]`, with holes.
function shapeMesh(outer, holes, to, mat) {
  const sh = new THREE.Shape(outer.map(([u, v]) => new THREE.Vector2(u, v)));
  for (const h of holes) sh.holes.push(new THREE.Path(h.map(([u, v]) => new THREE.Vector2(u, v))));
  const geo = new THREE.ShapeGeometry(sh, 8);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = to(p.getX(i), p.getY(i));
    p.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}
// A window's outline grown outwards by d (its frame's outer edge): each corner moved along the bisector.
function grow(poly, d) {
  const n = poly.length, out = [];
  let area = 0;
  for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const sgn = area > 0 ? 1 : -1; // (counter-clockwise: the outside is to the right of each edge)
  for (let i = 0; i < n; i++) {
    const a = poly[(i + n - 1) % n], b = poly[i], c = poly[(i + 1) % n];
    const n1 = norm([(b[1] - a[1]) * sgn, -(b[0] - a[0]) * sgn]), n2 = norm([(c[1] - b[1]) * sgn, -(c[0] - b[0]) * sgn]);
    const m = norm([n1[0] + n2[0], n1[1] + n2[1]]);
    const k = d / Math.max(0.3, m[0] * n1[0] + m[1] * n1[1]);
    out.push([b[0] + m[0] * k, b[1] + m[1] * k]);
  }
  return out;
}
function norm(v) { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; }
// A box between two corners, turned by `rot` (Euler, radians) about its centre.
function box(w, d, h, mat, x, y, z, rot) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), mat);
  m.position.set(x, y, z);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  return m;
}
// A rounded box (side-stick grips, lever knobs, cushions).
function rounded(w, d, h, r, mat) {
  const s = new THREE.Shape();
  const x0 = -w / 2, y0 = -d / 2;
  s.moveTo(x0 + r, y0); s.lineTo(x0 + w - r, y0); s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
  s.lineTo(x0 + w, y0 + d - r); s.quadraticCurveTo(x0 + w, y0 + d, x0 + w - r, y0 + d);
  s.lineTo(x0 + r, y0 + d); s.quadraticCurveTo(x0, y0 + d, x0, y0 + d - r);
  s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0);
  const geo = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelThickness: r * 0.6, bevelSize: r * 0.6, bevelSegments: 3, curveSegments: 4 });
  geo.translate(0, 0, -h / 2);
  return new THREE.Mesh(geo, mat);
}
// A flat quad between four corners (cockpit space) as the viewer sees them: top-left, top-right, bottom-left,
// bottom-right; the canvas's top-left at the top-left.
function quad(tl, tr, bl, br, mat) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([...tl, ...tr, ...bl, ...br], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
  geo.setIndex([0, 2, 1, 1, 2, 3]); geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

function build(kind, nEng, graftOn = false, shell = null) {
  useDeck(kind);
  // (with the free model's walls, roof, floor, seats and consoles: src/a350shell below; its numbers)
  if (shell) { D = { ...D, ...SHELL_DECK }; ({ HALF, ROOF, REAR, FLOOR } = D); EYE_X = D.EYE_X; }
  // (with the A320's 3D modules grafted on: its layout without the painted glareshield and keyboards, the glareshield's
  // face leaning back as theirs do)
  const lay = graftOn ? `${kind}g` : kind, faceY = graftOn ? [0.03, 0.004] : [0, 0.03];
  const a320 = !!D.six; // (the A320 family's six square screens: the A320, A330, A340)
  // The windows (2D outlines): the windscreen in its plane (u = |x|, v = z), the side windows in the wall's (u = y, v = z).
  const k = D.scr / 1.19;
  const SCREEN = [[0.075, -0.25], [1.13 * k, -0.25], [1.19 * k, -0.19], [1.19 * k, 0.17], [1.08 * k, 0.27], [0.075, 0.27]];
  const SIDE1 = [[wallFrontY(-0.17) - 0.09, -0.17], [-0.02, -0.17], [-0.02, 0.24], [wallFrontY(0.24) - 0.09, 0.24]];
  const SIDE2 = [[-0.14, -0.15], [-0.74 * k, -0.13], [-0.74 * k, 0.18], [-0.14, 0.22]];
  const root = new THREE.Group();
  const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide, ...extra });
  const M = {
    lining: std(COL.lining, { roughness: 0.9 }),
    frame: std(COL.frame, { roughness: 0.6 }),
    shield: std(COL.shield, { roughness: 1 }),
    panel: std(COL.panel),
    console: std(COL.console),
    floor: std(COL.floor, { roughness: 1 }),
    seat: std(COL.seat, { roughness: 0.95 }),
    leather: std(0x23262b, { roughness: 0.55 }),
    bezel: std(COL.bezel, { roughness: 0.4 }),
    metal: std(COL.metal, { roughness: 0.35, metalness: 0.7 }),
    knob: std(0x2a2d31, { roughness: 0.45 }),
    glass: new THREE.MeshBasicMaterial({ color: 0x9fb8c8, transparent: true, opacity: 0.045, depthWrite: false, side: THREE.DoubleSide }),
  };
  const lit = []; // materials with a glow map (night lighting)
  const panels = []; // live panels (painted again when their controls change)
  const clickables = []; // meshes a click can hit
  const livePanelMat = (p) => { const m = std(0xffffff, { map: p.map, emissiveMap: p.glow, emissive: 0x000000, roughness: 0.7 }); lit.push(m); panels.push(p); return m; };
  const clickable = (mesh, panel) => { mesh.userData.panel = panel; clickables.push(mesh); return mesh; };
  const wipers = [];

  // (the deck's own walls, windows, roof, floor and door, unless the free model's shell is there)
  if (!shell) {
    // windscreens and the walls round them, either side of the centre post
    for (const s of [-1, 1]) {
      const to = (u, v) => [s * u, frontY(u, v), v];
      const outer = [[0, -0.40], [HALF, -0.40], [HALF, ROOF], [0, ROOF]]; // (below the glareshield's top: hidden)
      const ring = grow(SCREEN, 0.045);
      root.add(shapeMesh(outer, [ring], to, M.lining));
      root.add(shapeMesh(ring, [SCREEN], (u, v) => { const p = to(u, v); p[1] -= 0.012; return p; }, M.frame));
      root.add(shapeMesh(SCREEN, [], (u, v) => { const p = to(u, v); p[1] += 0.01; return p; }, M.glass));
      // side wall with its two windows (u = y ahead, v = z), and their frames
      const toW = (u, v) => [s * (HALF - 0.004 * (v - FLOOR)), u, v];
      const wall = [[wallFrontY(FLOOR), FLOOR], [REAR, FLOOR], [REAR, ROOF], [wallFrontY(ROOF), ROOF]];
      const r1 = grow(SIDE1, 0.05), r2 = grow(SIDE2, 0.05);
      root.add(shapeMesh(wall, [r1, r2], toW, M.lining));
      for (const [r, w] of [[r1, SIDE1], [r2, SIDE2]]) {
        root.add(shapeMesh(r, [w], (u, v) => { const p = toW(u, v); p[0] -= s * 0.012; return p; }, M.frame));
        root.add(shapeMesh(w, [], (u, v) => { const p = toW(u, v); p[0] += s * 0.008; return p; }, M.glass));
      }
      // a sun visor folded up against the frame
      const vx = 0.62 * k;
      root.add(box(0.55 * k, 0.012, 0.16, std(0x2b2f35, { transparent: true, opacity: 0.8 }), s * vx, frontY(vx, 0.3) - 0.08, 0.36, [-0.2, 0, 0]));
      // the wiper: it turns about its foot at the bottom outboard corner of the windscreen, across the glass
      const footX = 0.86 * k, footZ = -0.235;
      const piv = new THREE.Group();
      piv.position.set(s * footX, frontY(footX, footZ) - 0.022, footZ);
      // (the windscreen's plane: its normal, the axis the wiper turns about)
      const nrm = new THREE.Vector3(s * D.wsK, 1, D.wsZ).normalize();
      piv.userData = { axis: nrm, side: s };
      const arm = box(0.50 * k, 0.008, 0.010, M.frame, -s * 0.25 * k, 0, 0);
      // (lying along the bottom of the glass, inward)
      const tilt = new THREE.Group();
      tilt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nrm.clone());
      tilt.add(arm); arm.rotation.z = 0;
      piv.add(tilt);
      root.add(piv);
      wipers.push(piv);
    }
    // the centre post
    root.add(shapeMesh([[-0.045, -0.25], [0.045, -0.25], [0.045, 0.30], [-0.045, 0.30]], [], (u, v) => [u, frontY(u, v) - 0.014, v], M.frame));

    // roof, floor, rear wall
    root.add(shapeMesh([[-HALF, REAR], [HALF, REAR], [HALF, wallFrontY(ROOF)], [0, frontY(0, ROOF)], [-HALF, wallFrontY(ROOF)]], [], (u, v) => [u, v, ROOF], M.lining));
    root.add(shapeMesh([[-HALF, REAR], [HALF, REAR], [HALF, 1.2], [-HALF, 1.2]], [], (u, v) => [u, v, FLOOR], M.floor));
    root.add(shapeMesh([[-HALF, FLOOR], [HALF, FLOOR], [HALF, ROOF], [-HALF, ROOF]], [[[-0.4, FLOOR + 0.02], [0.4, FLOOR + 0.02], [0.4, 0.38], [-0.4, 0.38]]], (u, v) => [u, REAR, v], M.lining));
    root.add(box(0.82, 0.05, 1.72, std(0x3a3e44), 0, REAR + 0.02, (FLOOR + 0.38) / 2)); // the door
  }

  // the glareshield: its top from the windscreen's sill back to its lip, the face with the FCU and EFIS panels
  const lipY = (x) => (a320 ? 0.62 : 0.71) - (a320 ? 0.28 : 0.36) * Math.pow(Math.abs(x) / HALF, 2);
  const GT = -0.245, GF = 0.085; // top height, face height
  const pts = [];
  for (let i = 0; i <= 20; i++) { const x = -HALF + (2 * HALF * i) / 20; pts.push([x, lipY(x)]); }
  const topOutline = [...pts, ...pts.slice().reverse().map(([x]) => [x, frontY(x, GT) + 0.02])];
  root.add(shapeMesh(topOutline, [], (u, v) => [u, v, GT], M.shield));
  {
    const span = a320 ? 0.86 : 1.05;
    const gp = surface('glareshield', lay, nEng);
    const mat = livePanelMat(gp);
    const n = 40, pos = [], uv = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const x = -span + (2 * span * i) / n, y = lipY(x) + 0.004;
      pos.push(x, y + faceY[0], GT, x, y + faceY[1], GT - GF);
      uv.push(i / n, 1, i / n, 0);
      if (i < n) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    root.add(clickable(new THREE.Mesh(geo, mat), gp));
    // the face's ends out to the walls, plain
    for (const s of [-1, 1]) {
      const pos2 = [], idx2 = [];
      for (let i = 0; i <= 8; i++) {
        const x = s * (span + ((HALF - span) * i) / 8), y = lipY(x) + 0.004;
        pos2.push(x, y + faceY[0], GT, x, y + faceY[1], GT - GF);
        if (i < 8) idx2.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
      }
      const g2 = new THREE.BufferGeometry();
      g2.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3));
      g2.setIndex(idx2); g2.computeVertexNormals();
      root.add(new THREE.Mesh(g2, M.shield));
    }
    // the underside of the lip (seen from below: shadows the top of the screens)
    const under = [...pts.map(([x, y]) => [x, y + 0.03]), ...pts.slice().reverse().map(([x, y]) => [x, y + 0.10])];
    root.add(shapeMesh(under, [], (u, v) => [u, v, GT - GF], M.shield));
  }

  // the main panel: the middle flat, the outer parts turned towards the pilots; the screens in it
  const P = a320
    ? { top: GT - GF - 0.005, bot: -0.80, y: 0.70, lean: 0.12, mid: 0.20, wing: 14 * Math.PI / 180, end: 0.92 }
    : { top: GT - GF - 0.005, bot: -0.86, y: 0.84, lean: 0.14, mid: 0.66, wing: 24 * Math.PI / 180, end: 1.10 };
  const mainP = surface('main', kind, nEng, mainFace(kind));
  const panelMat = livePanelMat(mainP);
  // (u across the panel's face from the middle, v down from its top: cockpit space)
  const panelAt = (u, v) => {
    const s = Math.sign(u) || 1, a = Math.abs(u);
    const z = P.top - v, y = P.y + P.lean * (z - P.bot) / (P.top - P.bot) - 0.06;
    if (a <= P.mid) return [u, y, z];
    const d = a - P.mid;
    return [s * (P.mid + d * Math.cos(P.wing)), y - d * Math.sin(P.wing), z];
  };
  const panelFaceNormal = (u) => {
    const a = Math.abs(u), s = Math.sign(u) || 1;
    const n = new THREE.Vector3(0, -1, P.lean / (P.top - P.bot)).normalize();
    if (a > P.mid) n.applyAxisAngle(new THREE.Vector3(0, 0, 1), -s * P.wing);
    return n;
  };
  {
    const n = 48, m = 6, pos = [], uv = [], idx = [];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      const u = -P.end + (2 * P.end * i) / n, v = ((P.top - P.bot) * j) / m;
      pos.push(...panelAt(u, v)); uv.push(i / n, 1 - j / m);
      if (i < n && j < m) { const a = i * (m + 1) + j, b = a + m + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    root.add(clickable(new THREE.Mesh(geo, panelMat), mainP));
  }
  // the screens: bezel boxes standing out of the panel, each face a canvas the instruments are drawn on
  const screens = [];
  const addScreen = (u, vTop, w, h, kindS, canvasW = 1024) => {
    const at = new THREE.Vector3(...panelAt(u, vTop + h / 2));
    const nrm = panelFaceNormal(u);
    const g = new THREE.Group(); g.up.set(0, 0, 1);
    g.position.copy(at).addScaledVector(nrm, 0.012);
    g.lookAt(at.clone().addScaledVector(nrm, 1)); // (+z of the group towards the pilots)
    g.add(box(w + 0.03, h + 0.03, 0.024, M.bezel, 0, 0, -0.004));
    const cv = canvas(canvasW, Math.round(canvasW * h / w));
    const tex = texture(cv);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    face.position.z = 0.0085;
    g.add(face);
    // a faint reflection layer over the glass
    const sheen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.12, depthWrite: false }));
    sheen.position.z = 0.0095;
    g.add(sheen);
    root.add(g);
    screens.push({ kind: kindS, cv, ctx: cv.getContext('2d'), tex, side: u < 0 ? 0 : 1 });
    if (kindS.startsWith('ois')) { face.userData.panel = oisPanel(u < 0 ? 0 : 1, cv); clickables.push(face); } // (its tabs and the map's settings)
  };
  const vS = graftOn ? 0.045 : 0.012; // (lower under the grafted modules, which stand out of the glareshield)
  let isisAt, gearAt;
  if (a320) {
    // six square screens: PFD, ND · E/WD over SD · ND, PFD
    const S6 = 0.168;
    addScreen(-0.64, vS, S6, S6, 'pfd', 640);
    addScreen(-0.42, vS, S6, S6, 'nd', 640);
    addScreen(0.03, vS, S6, S6, 'ewd', 640);
    addScreen(0.03, vS + S6 + 0.03, S6, S6, 'sd', 640);
    addScreen(0.42, vS, S6, S6, 'nd', 640);
    addScreen(0.64, vS, S6, S6, 'pfd', 640);
    isisAt = [-0.135, 0.07]; gearAt = [0.165, 0.27];
  } else {
    const W = 0.305, H = 0.229;
    addScreen(-0.86, vS, W * 0.92, H, 'ois-c', 768);
    addScreen(-0.475, vS, W, H, 'pfdnd-c');
    addScreen(0, vS, W * 0.98, H, 'ewd');
    addScreen(0.475, vS, W, H, 'pfdnd-f');
    addScreen(0.86, vS, W * 0.92, H, 'ois-f', 768);
    addScreen(0, vS + H + 0.035, W * 0.95, H * 0.95, 'sd');
    isisAt = [-0.235, 0.10]; gearAt = [0.235, 0.12];
  }
  // the standby instrument (the ISIS, or the A340-300's three round ones: the horizon over the airspeed and the
  // altimeter) and the gear lever
  if (D.stby3) {
    const at = new THREE.Vector3(...panelAt(isisAt[0], isisAt[1] + 0.02)), nrm = panelFaceNormal(0);
    const g = new THREE.Group(); g.up.set(0, 0, 1); g.position.copy(at).addScaledVector(nrm, 0.01); g.lookAt(at.clone().addScaledVector(nrm, 1));
    g.add(box(0.13, 0.13, 0.02, M.bezel, 0, 0, 0));
    const cv = canvas(320, 320), tex = texture(cv);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.12), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    face.position.z = 0.0105; g.add(face);
    root.add(g);
    screens.push({ kind: 'stby3', cv, ctx: cv.getContext('2d'), tex });
  } else {
    const at = new THREE.Vector3(...panelAt(isisAt[0], isisAt[1])), nrm = panelFaceNormal(0);
    const g = new THREE.Group(); g.up.set(0, 0, 1); g.position.copy(at).addScaledVector(nrm, 0.01); g.lookAt(at.clone().addScaledVector(nrm, 1));
    g.add(box(0.095, 0.095, 0.02, M.bezel, 0, 0, 0));
    const cv = canvas(256, 256), tex = texture(cv);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.08), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    face.position.z = 0.0105; g.add(face);
    root.add(g);
    screens.push({ kind: 'isis', cv, ctx: cv.getContext('2d'), tex });
  }
  const gear = new THREE.Group();
  {
    const at = new THREE.Vector3(...panelAt(gearAt[0], gearAt[1])), nrm = panelFaceNormal(0);
    gear.up.set(0, 0, 1);
    gear.position.copy(at).addScaledVector(nrm, 0.012); gear.lookAt(at.clone().addScaledVector(nrm, 1));
    const plate = box(0.075, 0.2, 0.012, M.bezel, 0, 0, 0);
    gear.add(plate);
    gear.add(box(0.016, 0.15, 0.004, std(0x000000), 0, 0, 0.007));
    const arm = new THREE.Group(); arm.position.set(0, 0, 0.008); gear.add(arm);
    arm.add(box(0.012, 0.012, 0.07, M.metal, 0, 0, 0.035));
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.018, 18), std(0xdadfe4, { roughness: 0.5 }));
    wheel.rotation.z = Math.PI / 2; wheel.position.set(0, 0, 0.075); arm.add(wheel);
    gear.userData.arm = arm;
    for (const m of [plate, wheel]) { m.userData.click = { tip: 'Landing gear lever (G)', click: gearLever }; clickables.push(m); }
    // the three green triangles above it
    const tri = new THREE.MeshBasicMaterial({ color: 0x1fd15a, toneMapped: false });
    gear.userData.tris = [];
    for (const [dx, dy] of [[0, 0.125], [-0.022, 0.108], [0.022, 0.108]]) {
      const t = new THREE.Mesh(new THREE.CircleGeometry(0.008, 3), tri.clone());
      t.position.set(dx, dy, 0.007); t.rotation.z = -Math.PI / 2; gear.add(t); gear.userData.tris.push(t);
    }
    root.add(gear);
  }

  // the pedestal: from under the panel back between the seats
  const ped = a320 ? { w: 0.25, top: -0.72, front: 0.62, slope: 0.30, rear: -0.70 } : { w: 0.27, top: -0.76, front: 0.74, slope: 0.36, rear: -0.70 };
  {
    const pp = surface('pedestal', lay, nEng);
    const mat = livePanelMat(pp);
    // its top: the slope then flat (u = x, v = along)
    const prof = [[ped.front, P.bot + 0.02], [ped.slope, ped.top], [ped.rear, ped.top]];
    const len = prof.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - prof[i - 1][0], p[1] - prof[i - 1][1]) : 0), 0);
    const pos = [], uv = [], idx = [];
    let acc = 0;
    prof.forEach((p, i) => {
      if (i) acc += Math.hypot(p[0] - prof[i - 1][0], p[1] - prof[i - 1][1]);
      pos.push(-ped.w, p[0], p[1], ped.w, p[0], p[1]);
      uv.push(0, 1 - acc / len, 1, 1 - acc / len);
      if (i < prof.length - 1) idx.push(2 * i, 2 * i + 2, 2 * i + 1, 2 * i + 1, 2 * i + 2, 2 * i + 3);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    root.add(clickable(new THREE.Mesh(geo, mat), pp));
    for (const s of [-1, 1]) {
      const side = [[ped.front, P.bot + 0.02], [ped.slope, ped.top], [ped.rear, ped.top], [ped.rear, FLOOR], [ped.front + 0.1, FLOOR]];
      root.add(shapeMesh(side, [], (u, v) => [s * ped.w, u, v], M.console));
    }
  }
  // the levers on the pedestal: thrust (one per engine), speed brake (left), flaps (right)
  const levers = {};
  {
    const ly = a320 ? 0.02 : 0.08;
    const base = new THREE.Group(); base.position.set(0, ly, ped.top + 0.005); root.add(base);
    base.add(box(0.20, 0.30, 0.03, std(0x24272b), 0, 0, 0.012));
    levers.thrust = [];
    const xs = nEng > 2 ? [-0.066, -0.022, 0.022, 0.066] : [-0.04, 0.04];
    for (const x of xs) {
      const arm = new THREE.Group(); arm.position.set(x, 0, 0.02); base.add(arm);
      arm.add(box(0.012, 0.012, 0.20, M.metal, 0, 0, 0.10));
      const grip = rounded(nEng > 2 ? 0.04 : 0.075, 0.035, 0.035, 0.012, std(0x1d1f22, { roughness: 0.5 }));
      grip.position.set(nEng > 2 ? 0 : -x * 0.6, 0, 0.215); arm.add(grip);
      arm.add(box(nEng > 2 ? 0.03 : 0.05, 0.01, 0.015, std(0xb6bcc4), nEng > 2 ? 0 : -x * 0.6, -0.022, 0.20));
      levers.thrust.push(arm);
    }
    const sb = new THREE.Group(); sb.position.set(-0.17, ly + 0.02, ped.top + 0.01); root.add(sb);
    sb.add(box(0.01, 0.01, 0.12, M.metal, 0, 0, 0.06));
    const sbg = rounded(0.03, 0.05, 0.02, 0.008, std(0x23262b)); sbg.position.set(0, 0, 0.125); sb.add(sbg);
    levers.sb = sb;
    const fl = new THREE.Group(); fl.position.set(0.17, ly - 0.08, ped.top + 0.01); root.add(fl);
    fl.add(box(0.01, 0.01, 0.12, M.metal, 0, 0, 0.06));
    const flg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.035, 0.022), std(0xdfe3e8, { roughness: 0.5 })); flg.position.set(0, 0, 0.125); fl.add(flg);
    levers.flaps = fl;
  }

  // side consoles with the side-sticks and tillers
  const sticks = [];
  for (const s of [-1, 1]) {
    const x0 = s * (HALF - 0.38), x1 = s * (HALF - 0.01), y0 = 0.62, y1 = -0.75, zt = -0.60;
    if (!shell) {
      const mat = std(0xffffff, { map: consoleArt(s < 0).map, emissiveMap: consoleArt(s < 0).glow, emissive: 0x000000 });
      lit.push(mat);
      const xa = Math.min(x0, x1), xb = Math.max(x0, x1);
      root.add(quad([xa, y0, zt], [xb, y0, zt], [xa, y1, zt], [xb, y1, zt], mat)); // (forward at the picture's top)
      root.add(shapeMesh([[y0, zt], [y1, zt], [y1, FLOOR], [y0, FLOOR]], [], (u, v) => [x0, u, v], M.console));
      root.add(shapeMesh([[x0, zt], [x1, zt], [x1, FLOOR], [x0, FLOOR]], [], (u, v) => [u, y0, v], M.console));
    }
    // the side-stick: a boot, the grip leaning a little forward and outward (on the free model's console before
    // the pilot's knee where its shell is there)
    const stAt = shell ? D.stick : [HALF - 0.23, 0.30, zt + 0.004];
    const st = new THREE.Group(); st.position.set(s * stAt[0], stAt[1], stAt[2]); root.add(st);
    const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.03, 20), M.leather); boot.rotation.x = Math.PI / 2; boot.position.z = 0.015; st.add(boot);
    const grip = new THREE.Group(); grip.position.z = 0.03; st.add(grip);
    const g1 = rounded(0.038, 0.045, 0.11, 0.016, std(0x1c1e21, { roughness: 0.6 })); g1.position.z = 0.06; grip.add(g1);
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 10), std(0x1c1e21, { roughness: 0.6 })); top.position.z = 0.12; grip.add(top);
    grip.add(box(0.012, 0.012, 0.025, std(0xb33a2a), 0, 0.022, 0.09)); // (the take-over button is red)
    sticks.push({ side: s, grip });
    // tiller wheel ahead of the stick
    const tilAt = shell ? D.tiller : [HALF - 0.28, 0.50, zt + 0.012];
    const til = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.018, 24), M.knob); til.rotation.x = Math.PI / 2; til.position.set(s * tilAt[0], tilAt[1], tilAt[2]); root.add(til);
    // the rudder pedals under the panel
    for (const dx of [-0.09, 0.09]) root.add(box(0.07, 0.03, 0.14, M.knob, s * EYE_X + dx, P.y - 0.2, -1.05, [-0.5, 0, 0]));
  }

  // the overhead panel, under the ceiling from behind the windscreens back over the pilots' heads
  {
    const op = surface('overhead', kind, nEng);
    const mat = livePanelMat(op);
    // (sloped as the real one: its front end lower, over the windscreens; as long as its picture says)
    const w = a320 ? 0.42 : 0.46, zf = ROOF - 0.20, zb = ROOF - 0.02, f = frontY(0, zf) - 0.03;
    const len = (2 * w * op.H) / op.W, b = f - Math.sqrt(len * len - (zb - zf) * (zb - zf));
    // (aft is the top of the picture: looking up from the seat, aft is up)
    root.add(clickable(quad([-w, b, zb], [w, b, zb], [-w, f, zf], [w, f, zf], mat), op));
    for (const s of [-1, 1]) root.add(shapeMesh([[f, zf], [b, zb], [b, ROOF], [f, ROOF]], [], (u, v) => [s * w, u, v], M.panel));
    root.add(shapeMesh([[-w, zf], [w, zf], [w, ROOF], [-w, ROOF]], [], (u, v) => [u, f, v], M.panel));
  }

  // the seats (the captain's is behind the camera; the first officer's is seen looking right); or the free model's
  // walls, roof, floor, seats, side consoles and door
  if (shell) root.add(new THREE.Mesh(shell, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.04, side: THREE.DoubleSide })));
  else for (const s of [-1, 1]) {
    const g = new THREE.Group(); g.position.set(s * EYE_X, -0.42, 0); root.add(g);
    const cush = rounded(0.50, 0.50, 0.10, 0.05, M.seat); cush.position.set(0, 0.05, -0.80); g.add(cush);
    const back = rounded(0.50, 0.12, 0.70, 0.05, M.seat); back.position.set(0, -0.22, -0.40); back.rotation.x = -0.18; g.add(back);
    const head = rounded(0.30, 0.10, 0.16, 0.04, M.seat); head.position.set(0, -0.30, 0.06); head.rotation.x = -0.18; g.add(head);
    for (const dx of [-0.29, 0.29]) { const arm = rounded(0.06, 0.38, 0.05, 0.02, M.leather); arm.position.set(dx, -0.02, -0.62); g.add(arm); }
    g.add(box(0.12, 0.3, 0.45, M.metal, 0, 0, -1.08));
  }

  // lights: the sky through the windows, the sun, the dome light and the flood light under the glareshield
  const hemi = new THREE.HemisphereLight(0xdfeaff, 0x3a3630, 1.2);
  const sun = new THREE.DirectionalLight(0xfff3e0, 1.6);
  const amb = new THREE.AmbientLight(0xffffff, 0.35);
  const dome = new THREE.PointLight(0xffe2b8, 0, 4, 1); dome.position.set(0, -0.2, ROOF - 0.08);
  const flood = new THREE.PointLight(0xfff0d8, 0, 1.6, 1.2); flood.position.set(0, P.y - 0.25, GT - GF - 0.04);
  root.add(hemi, sun, sun.target, amb, dome, flood);

  const scene = new THREE.Scene();
  scene.add(root);
  return { kind, nEng, eyeX: D.EYE_X, D, shell: !!shell, scene, root, screens, gear, levers, sticks, lit, panels, clickables, wipers, hemi, sun, amb, dome, flood,
    at: { lipY, GT, GF, faceY, ped, P } }; // (`at`: where the grafted modules go)
}

// ---------- the A350's real flight deck ----------
// Its dashboard as measured from photos of the real one, every panel a plate with its buttons (src/a350panels.js),
// inside its real windows and walls (cockpits/A350-shell.bin: tools/build_a350_windows.py, which says how all of this
// was measured and how well it fits). Metres, in this file's frame; the right side's, the left is its mirror image.
const A350 = {
  du: [0.326, 0.203], // the six identical display units (32.6 cm across)
  lean: 0.2887, // the main panel leans back 16 degrees: metres ahead per metre up
  panel: { y: 0.745, z: -0.466, top: -0.330, bot: -0.598 }, // its face at the middle screen's centre; its edges
  duX: 0.4215, // the pilots' PFD + ND screens' middle
  wing: { from: 0.595, dir: [0.9037, -0.4211, 0.0768], du: 0.1765, end: 0.448 }, // the information systems, turned in 27 degrees
  low: { c: [0, 0.6345, -0.6555], down: [0, -0.741, -0.671] }, // the lower screen, laid back 48 degrees on the pedestal's front
  sfd: { u: -0.229, u2: 0.227, v: 0.054, s: 0.060 }, // the standby instruments either side of it: attitude, heading
  // the glareshield: a black padded lip, raised in the middle over the FCU and the EFIS panels; its face under it
  lip: { mid: [0.291, 0.504, -0.136], side: [0.372, 0.512, -0.186], end: [0.870, 0.500, -0.182] },
  face: { top: [0.566, -0.161], bot: [0.546, -0.243], sideTop: -0.207, endY: 0.531, end: 0.853 },
  // the pedestal, front to back: half its width, y, z (the lower screen's slope; the MCDUs and radios; a step; the rest)
  ped: { slope: [[0.287, 0.716, -0.582], [0.268, 0.530, -0.7505]], fore: [[0.256, 0.500, -0.726], [0.256, 0.100, -0.814]], aft: [[0.224, 0.100, -0.826], [0.220, -0.420, -0.866]] },
  mcdu: { x: 0.167, y: 0.372 }, thrust: { x: 0.043, y: 0.354, z: -0.790, len: 0.20 }, sb: [-0.107, 0.050], flaps: [0.134, 0.030],
  // the overhead panel: the front edge of its side columns, how steeply it goes up aft; its plates are laid out in
  // millimetres (373 its middle, 722 that edge, 773 the middle column's), `scale` of a metre each thousand
  ovh: { y: 0.415, z: 0.133, rise: 24, scale: 0.929, mid: 373, front: 722 },
  heat: { c: [0.9943, 0.5340, -0.6433], out: [0.9037, -0.4211, 0], down: [-0.0188, -0.546, -0.838] }, // the heating panel on the console's front
};
export function buildA350(nEng, cab) {
  useDeck('a350');
  D = { ...D, ...SHELL_DECK }; ({ HALF, ROOF, REAR, FLOOR } = D); EYE_X = D.EYE_X;
  const kind = 'a350', G = A350, V3 = (a) => new THREE.Vector3(...a);
  const root = new THREE.Group();
  const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide, ...extra });
  const M = {
    gap: std(0x1b1e22, { roughness: 1 }), // (what shows between the plates)
    panel: std(0x5a6e84), console: std(0x52667b), shield: std(0x17191c, { roughness: 1 }), under: std(0x0c0d0f, { roughness: 1 }),
    leather: std(0x23262b, { roughness: 0.55 }), bezel: std(0x2a2e34, { roughness: 0.5 }), dark: std(0x15171a, { roughness: 0.6 }),
    metal: std(COL.metal, { roughness: 0.35, metalness: 0.7 }), knob: std(0x2a2d31, { roughness: 0.45 }), frame: std(COL.frame, { roughness: 0.6 }),
  };
  const lit = [], panels = [], clickables = [], wipers = [], screens = [], levers = {}, plates = [];
  // rows of points, joined (uv: a picture over them, its u and v per point)
  const sheet = (rows, mat, uvs) => {
    const n = rows[0].length, pos = [], uv = [], idx = [];
    rows.forEach((r, i) => r.forEach((q, j) => {
      pos.push(...q); if (uvs) uv.push(...uvs[i][j]);
      if (i < rows.length - 1 && j < n - 1) { const a = i * n + j, b = a + n; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    }));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (uvs) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
  };
  const smooth = (t) => t * t * (3 - 2 * t), mix = (a, b, t) => a + (b - a) * t, clamp = (t) => Math.max(0, Math.min(1, t));

  // ----- the glareshield -----
  const L = G.lip, F = G.face;
  const hump = (x) => smooth(clamp((L.side[0] - Math.abs(x)) / (L.side[0] - L.mid[0]))); // (1 over the raised middle, 0 outboard)
  const out = (x) => clamp((Math.abs(x) - L.side[0]) / (L.end[0] - L.side[0]));
  const lipAt = (x) => { const h = hump(x), o = out(x); return [x, mix(mix(L.side[1], L.end[1], o), L.mid[1], h), mix(mix(L.side[2], L.end[2], o), L.mid[2], h)]; };
  const faceTop = (x) => { const h = hump(x), z = mix(F.sideTop, F.top[1], h), o = out(x); return [x, faceY(x, z, o), z]; };
  const faceY = (x, z, o) => mix(F.bot[0], F.endY, o) + (F.top[0] - F.bot[0]) * (z - F.bot[1]) / (F.top[1] - F.bot[1]);
  const faceBot = (x) => [x, faceY(x, F.bot[1], out(x)), F.bot[1]];

  // ----- the main panel: flat across the three middle screens, its ends turned in to the pilots -----
  function uOf(x) { return x <= G.wing.from ? x : G.wing.from + (x - G.wing.from) / G.wing.dir[0]; }
  // (u across from the middle, v down from the top edge, both along its face)
  function panelAt(u, v) {
    const s = Math.sign(u) || 1, a = Math.abs(u), z = G.panel.top - v * Math.cos(Math.atan(G.lean));
    const q = [Math.min(a, G.wing.from), G.panel.y + G.lean * (z - G.panel.z), z];
    if (a > G.wing.from) for (let k = 0; k < 3; k++) q[k] += (a - G.wing.from) * G.wing.dir[k];
    return [s * q[0], q[1], q[2]];
  }
  // something flat put on a face: its middle, the directions right and up along it
  const onFace = (c, right, upD) => {
    const r = V3(right).normalize(), n = r.clone().cross(V3(upD)).normalize(), u = n.clone().cross(r);
    const g = new THREE.Group(); g.matrixAutoUpdate = false; g.matrix.makeBasis(r, u, n).setPosition(V3(c)); root.add(g); return g;
  };
  const onPanel = (u, v) => { const a = panelAt(u, v), e = 0.001, r = panelAt(u + e, v), d = panelAt(u, v + e); return onFace(a, r.map((k, i) => k - a[i]), a.map((k, i) => k - d[i])); };
  const lowUp = G.low.down.map((k) => -k), onLow = (u, v) => onFace([u, G.low.c[1] + G.low.down[1] * v, G.low.c[2] + G.low.down[2] * v], [1, 0, 0], lowUp); // (v from the lower screen's middle)
  // the surfaces the plates lie on (src/a350panels.js): a frame at their top left corner; a dark sheet under them
  const mounts = {};
  const mount = (name, g, w, h) => { const o = new THREE.Group(); o.position.set(-w / 2, h / 2, 0.002); g.add(o); mounts[name] = o; const q = new THREE.Mesh(new THREE.PlaneGeometry(w, h), M.gap); q.position.z = 0.0015; g.add(q); };
  const screen = (g, w, h, k, px, side) => {
    // (its frame is a plate's: src/a350panels.js)
    const cv = canvas(px, Math.round(px * h / w)), tex = texture(cv);
    const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })); f.position.z = 0.0068; g.add(f);
    const sheen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.15, transparent: true, opacity: 0.12, depthWrite: false })); sheen.position.z = 0.0074; g.add(sheen);
    screens.push({ kind: k, cv, ctx: cv.getContext('2d'), tex, side });
    if (k.startsWith('ois') || k === 'mfd') { f.userData.panel = k === 'mfd' ? mfdPanel(cv) : oisPanel(side, cv); clickables.push(f); }
  };
  const [W, H] = G.du, vMid = (G.panel.top - G.panel.z) / Math.cos(Math.atan(G.lean)), uO = G.wing.from + G.wing.du;
  // the six display units, a frame round each (its corner: `above` over the glass's middle)
  const du = (k, g, above, w = 0.347) => { const o = new THREE.Group(); o.position.set(-w / 2, above, 0); g.add(o); mounts[`du${k}`] = o; return g; };
  screen(du(0, onPanel(-uO, vMid), 0.1235), W, H, 'ois-c', 1024, 0);
  screen(du(1, onPanel(-G.duX, vMid), 0.1235), W, H, 'pfdnd-c', 1024, 0);
  screen(du(2, onPanel(0, vMid), 0.1235), W, H, 'ewdsd', 1024, 0);
  screen(du(3, onPanel(G.duX, vMid), 0.1235), W, H, 'pfdnd-f', 1024, 1);
  screen(du(4, onPanel(uO, vMid), 0.1235), W, H, 'ois-f', 1024, 1);
  screen(du(5, onLow(0, 0), 0.1125, 0.349), W, H, 'mfd', 1024, 0);
  screen(onLow(G.sfd.u, G.sfd.v - H / 2), G.sfd.s, G.sfd.s, 'isis', 256, 0);
  screen(onLow(G.sfd.u2, G.sfd.v - H / 2), G.sfd.s, G.sfd.s, 'isnd', 256, 1);
  { const o = new THREE.Group(); o.position.set(-0.310, 0.115, 0.002); onLow(0, 0).add(o); mounts.low = o; }
  // the strips either side of the middle screen, the panels at the ends: as high as the screens' frames, their tops in line
  const lift = (n) => { mounts[n].position.z = 0.0052; }, vs = vMid - 0.0055;
  for (const [n, u] of [['stripL', -G.duX / 2], ['stripR', G.duX / 2]]) { mount(n, onPanel(u, vs), 0.068, 0.236); lift(n); }
  for (const s of [-1, 1]) { const n = s < 0 ? 'sideL' : 'sideR'; mount(n, onPanel(s * (G.wing.from + 0.398), vs), 0.090, 0.236); lift(n); }
  for (const s of [-1, 1]) {
    const q = (v) => [v[0] * s, v[1], v[2]], g = onFace(q(G.heat.c), q(G.heat.out).map((k) => k * s), G.heat.down.map((k, i) => (i ? -k : -k * s))), o = new THREE.Group();
    o.position.set(-0.0525, 0.045, 0.003); g.add(o); mounts[s < 0 ? 'heatL' : 'heatR'] = o;
  }
  // the glareshield's face: its middle (60 cm, from 4 mm over the face's top), and its ends beside that, 56.5 cm along
  // the face, from its bottom edge up to the lip
  {
    const up = [0, F.top[0] - F.bot[0], F.top[1] - F.bot[1]], o = new THREE.Group();
    o.position.set(-0.3, 0.0463, 0.002); onFace([0, (F.top[0] + F.bot[0]) / 2, (F.top[1] + F.bot[1]) / 2], [1, 0, 0], up).add(o); mounts.gsM = o;
  }
  for (const s of [-1, 1]) {
    const a = faceBot(s * 0.292), b = faceBot(s * 0.850), d = V3(b).sub(V3(a)).multiplyScalar(s), up = [0, F.top[0] - F.bot[0], F.top[1] - F.bot[1]];
    const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + up[1] / 2, a[2] + up[2] / 2], g = onFace(c, d.toArray(), up), o = new THREE.Group();
    o.position.set(-0.2825, 0.041, 0.002); g.add(o); mounts[s < 0 ? 'gsL' : 'gsR'] = o;
  }
  if (FG.a350) FG.a350.gear = gearLever; // (the lever on its plate)

  // ----- the pedestal -----
  const Q = G.ped;
  // (the plates' own corners: 52 and 46 cm across, as the photos were laid out; its front and sides are the cabin's)
  for (const [name, [a, b], w] of [['fore', Q.fore, 0.52], ['aft', Q.aft, 0.46]]) {
    const up = [0, a[1] - b[1], a[2] - b[2]], g = onFace([0, a[1], a[2]], [1, 0, 0], up), o = new THREE.Group();
    o.position.set(-w / 2, 0, 0.0015); g.add(o); mounts[name] = o;
  }

  // ----- the wipers -----
  for (const s of [-1, 1]) {
    // the wiper: parked upright beside the centre post, it sweeps outboard from its foot below the glass
    const n = V3([s * 0.356, 0.692, 0.628]).normalize(), at = (x, z, off = 0.03) => V3([s * x, (0.591 - 0.356 * x - 0.628 * z) / 0.692, z]).addScaledVector(n, off), foot = at(0.19, -0.44);
    const piv = new THREE.Group(); piv.position.copy(foot); piv.userData = { axis: n, side: s };
    for (const [a, b] of [[at(0.19, -0.44), at(0.062, -0.30)], [at(0.062, -0.36), at(0.052, 0.09)]]) {
      const d = b.clone().sub(a), arm = box(0.010, d.length(), 0.010, M.frame, 0, 0, 0); arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
      arm.position.copy(a).add(b).multiplyScalar(0.5).sub(foot); piv.add(arm);
    }
    root.add(piv); wipers.push(piv);
  }

  // ----- the overhead panel -----
  {
    const O = G.ovh, a = O.rise * Math.PI / 180, g = onFace([0, O.y, O.z], [1, 0, 0], [0, -Math.cos(a), Math.sin(a)]), o = new THREE.Group();
    o.scale.setScalar(O.scale); o.position.set(-O.mid / 1000 * O.scale, O.front / 1000 * O.scale, 0.0015); g.add(o); mounts.ovh = o;
  }

  // ----- every panel's plate, with its buttons (src/a350panels.js) -----
  for (const q of makePlates(nEng, cab && cab.info.plates)) {
    const { surf, x, y, w, h } = q.plate;
    q.mesh.position.set((x + w / 2) / 1000, -(y + h / 2) / 1000, 0); mounts[surf].add(q.mesh);
    q.mesh.receiveShadow = true; q.mesh.userData.plate = q; clickables.push(q.mesh); lit.push(q.mat); panels.push(q.panel); plates.push(q);
  }

  // ----- the walls, windows, ceiling, floor, seats, sticks and pedals: the cabin (src/a350cabin.js), its light baked in;
  // the side windows' cranks and the tablets are clicked -----
  const C = cab ? makeCabin(cab, tablet.texture()) : null;
  if (C) {
    root.add(C.root);
    for (const it of C.cranks) for (const m of it.meshes) { m.userData.click = { tip: () => windowTip(it.w), click: () => windowCrank(it.w, it.side) }; clickables.push(m); }
    for (const it of C.screens) for (const m of it.meshes) { m.userData.tablet = it.side; clickables.push(m); }
  }

  const hemi = new THREE.HemisphereLight(0xdfeaff, 0x3a3630, 1.2), sun = new THREE.DirectionalLight(0xfff3e0, 1.6), amb = new THREE.AmbientLight(0xffffff, 0.35);
  const dome = new THREE.PointLight(0xffe2b8, 0, 4, 1); dome.position.set(0, -0.4, 0.42);
  const flood = new THREE.PointLight(0xfff0d8, 0, 1.6, 1.2); flood.position.set(0, 0.60, F.bot[1] - 0.03);
  root.add(hemi, sun, sun.target, amb, dome, flood);
  // a lamp for each pilot; mist on the windows (a shell round the deck: only seen through the glass, ahead and at the
  // sides); smoke (a veil close before the eye)
  const lamps = [0, 1].map(() => { const l = new THREE.PointLight(0xffe9c8, 0, 1.5, 1.4); l.visible = false; root.add(l); return l; });
  const veil = (geo) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })); m.visible = false; m.renderOrder = 4; root.add(m); return m; };
  const mist = [[0, 0.80], [-1, 1.1], [1, 1.1]].map(([q, half]) => { const g = new THREE.CylinderGeometry(3, 3, 4, 24, 1, true, -half, 2 * half); g.rotateX(Math.PI / 2); g.rotateZ(Math.PI - q * 1.9); return veil(g); });
  const haze = veil(new THREE.SphereGeometry(0.12, 16, 10)); haze.renderOrder = 9;
  const scene = new THREE.Scene(); scene.add(root);
  return { kind, nEng, lamps, mist, haze, eyeX: D.EYE_X, D, shell: true, cabin: C, scene, root, screens, levers, sticks: [], lit, panels, plates, clickables, wipers, hemi, sun, amb, dome, flood };
}

// ---------- the real A320-family flight deck (FlightGear's, src/fgdeck.js) ----------
// The A320s, A330s and A340s fly with it once its pack has come (cockpits/A320-family.fgck); the deck built above
// stands in until then, or if it can't be read. Each version keeps what it has on its screens (the A340-300's CRT
// look and round standby instruments, the A340-600's taxi camera on the SD, the A330neo's airport map on the NDs);
// their own overhead panels are on the overhead page (0).
const FG_PACK = new URL('../cockpits/A320-family.fgck', import.meta.url).href;
const fg = { pack: null, loading: null, failed: false, Deck: null };
const fgKind = (kind) => ['a320', 'a330', 'a330neo', 'a340', 'a346'].includes(kind) && !fg.failed && !/[?&]built\b/.test(location.search);
// ---------- the A350's cabin round its dashboard (src/a350cabin.js) ----------
// Its walls, windows, seats, consoles, sticks and pedals with their light (cockpits/A350-cabin.bin): it stands in for the
// deck's own once it has come (not with ?built). Its numbers: the captain's eye at its seat, the walls further out.
// (`eye`: where the pilots' eyes are, ahead and up from this file's zero, for the A350: from photos with pilots in the
// seats, and from the view a pilot has to have, 17 degrees down over the glareshield and some 21 up)
const SHELL_DECK = { EYE_X: 0.53, eye: [0.07, -0.05], HALF: 1.55, ROOF: 0.6, FLOOR: -1.33, charm: [-0.25, 0.545, 0.13] };
const shellKind = (kind) => kind === 'a350' && !cabin.failed && !/[?&]built\b/.test(location.search);
function shellLoad() {
  if (!cabin.loading) cabinLoad().then(() => { if (FG.view3d && FG.view3d.map) FG.view3d.map.triggerRepaint(); });
}
// The side window: its crank opens and shuts it, slowly enough and low enough only.
const windowTip = (w) => `Side window: ${w.to ? 'shut' : 'open'} it with the crank`;
function windowCrank(w, side) {
  const P = FG.pilot, st = P.state, A = P.api, kt = A ? A.ias() : 0;
  if (!w.to && !st.onGround && (kt > 200 || st.h > 3048)) { if (A) A.say(kt > 200 ? 'The air stream holds the window shut: below 200 kt only' : 'The cabin\'s pressure holds the window shut: below 10,000 ft only', 'amber', 3500); return; }
  w.to = w.to ? 0 : 1;
  if (FG.cocksnd && FG.cocksnd.crank) FG.cocksnd.crank(side);
}
// how far open the windows are (0 … 1, both together at most 1): the wind's noise (src/cocksnd.js)
const windowOpen = () => (shown() && pit.cabin ? Math.min(1, pit.cabin.win[0].open + pit.cabin.win[1].open) : 0);
// (the A350s and the A380 keep their own deck, with the A320's 3D modules grafted on: graft below)
const graftKind = (kind) => kind === 'a350' && !fg.failed && !/[?&]built\b/.test(location.search);
function fgLoad() {
  if (fg.loading) return;
  fg.loading = import(`./fgdeck.js${V}`).then(async (m) => { fg.Deck = m.Deck; fg.pack = await m.load(FG_PACK); })
    .then(() => { for (const k of Object.keys(pits)) if ((fgKind(pits[k].kind) || graftKind(pits[k].kind)) && !pits[k].fg && !pits[k].cabin) delete pits[k]; if (FG.view3d && FG.view3d.map) FG.view3d.map.triggerRepaint(); })
    .catch((e) => { fg.failed = true; console.warn('the A320 family\'s flight deck (FlightGear) did not load:', e); });
}
// how bright a lamp the model lights (its emission colour × this)
const LAMP = 1.6;
function buildFg(kind, nEng) {
  const pack = fg.pack;
  // (pack space: the captain's eye at the origin; the middle of the deck halfway between the two PFDs)
  const mid = (sc) => { let x = 0; for (let i = 0; i < sc.pos.length; i += 3) x += sc.pos[i]; return x / (sc.pos.length / 3); };
  const pfds = pack.screens.filter((s) => s.screen === 'pfd');
  const cx = pfds.length === 2 ? (mid(pfds[0]) + mid(pfds[1])) / 2 : 0.5;
  D = { ...DECKS[kind], EYE_X: cx };
  ({ HALF, ROOF, REAR, FLOOR } = D); EYE_X = D.EYE_X;
  const root = new THREE.Group();
  root.position.set(-cx, 0, 0);
  const deck = pack.deck ? new fg.Deck(pack) : null;
  const def = deck && deck.def;
  // the textures (sRGB pictures, repeated)
  const texs = new Map();
  const texOf = (key) => {
    if (!key || !pack.textures.has(key)) return null;
    if (texs.has(key)) return texs.get(key);
    const img = new Image();
    const t = new THREE.Texture(img);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.flipY = false; // (the pack's texture places count from the top)
    img.onload = () => { t.needsUpdate = true; if (FG.view3d && FG.view3d.map) FG.view3d.map.triggerRepaint(); };
    img.src = URL.createObjectURL(pack.textures.get(key));
    t.userData.png = pack.textures.get(key).type === 'image/png';
    texs.set(key, t);
    return t;
  };
  const geoOf = (b, uv) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(b.nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv || b.uv, 2));
    g.setIndex(new THREE.BufferAttribute(b.idx, 1));
    g.computeBoundingSphere();
    return g;
  };
  // the nodes that move, light up or are clicked: a group each, posed from the deck
  const nodes = new Map();
  const nodeOf = (n) => {
    if (!n || !def || !def.nodes[n]) return root;
    if (!nodes.has(n)) { const g = new THREE.Group(); g.matrixAutoUpdate = false; root.add(g); nodes.set(n, g); }
    return nodes.get(n);
  };
  const litBy = (n) => !!(def && def.nodes[n] && def.nodes[n].anims.some((a) => def.anims[a].Emit));
  // materials: the parts with the same texture and colour share one, a part an animation lights has its own
  const shared = new Map(), mats = [];
  const clickables = [];
  const mcdus = [];
  for (const b of pack.parts) {
    const lamp = !!(def && def.nodes[b.node] && def.nodes[b.node].lamp), lit = litBy(b.node) ? b.node : 0;
    const key = `${b.tex}|${b.rgb}|${b.emis}|${lamp}`;
    // (the MCDUs' screens: the MCDU's pages, src/mcdu.js)
    let m = isMcduScreen(b) ? mcduScreen(mcdus, b).mat : lit ? null : shared.get(key);
    if (!m) {
      const map = texOf(b.tex);
      m = new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0x000000, roughness: 0.72, metalness: 0.04, side: THREE.DoubleSide, alphaTest: map && map.userData.png ? 0.5 : 0 });
      m.color.setRGB(b.rgb[0], b.rgb[1], b.rgb[2], THREE.SRGBColorSpace);
      const lin = b.rgb.map((c) => Math.pow(c, 2.2));
      // (a lamp of the model's own glows in its colour; a lamp an animation shows glows while shown)
      const own = b.emis > 0 ? lin.map((c) => c * b.emis * LAMP) : lamp ? lin.map((c) => c * LAMP * 0.6) : [0, 0, 0];
      mats.push({ m, own, node: lit, last: '' });
      if (!lit) shared.set(key, m);
    }
    const mesh = new THREE.Mesh(geoOf(b), m);
    nodeOf(b.node).add(mesh);
    if (def && b.node && def.nodes[b.node] && def.nodes[b.node].picks.length) { mesh.userData.fgNode = b.node; clickables.push(mesh); }
  }
  // the screens: each a canvas the instruments are drawn on (the A340-300's standby: its three round instruments)
  const screens = [];
  for (const s of pack.screens) {
    const kindS = s.screen === 'pfd' ? 'pfd' : s.screen === 'nd' ? 'nd' : s.screen === 'engines' ? 'ewd' : s.screen === 'systems' ? 'sd' : D.stby3 ? 'stby3' : 'isis';
    const px = kindS === 'isis' ? 256 : kindS === 'stby3' ? 320 : 640;
    const cv = canvas(px, px), tex = texture(cv);
    const uv = new Float32Array(s.uv.length);
    for (let i = 0; i < s.uv.length; i += 2) { uv[i] = Math.min(1, Math.max(0, s.uv[i])); uv[i + 1] = 1 - Math.min(1, Math.max(0, s.uv[i + 1])); }
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    root.add(new THREE.Mesh(geoOf(s, uv), mat));
    screens.push({ kind: kindS, cv, ctx: cv.getContext('2d'), tex, side: s.n ? 1 : 0 });
  }
  // the FCU's number windows
  const fcuTxt = def ? fcuDigits(root) : null;
  // lights: the sky through the windows, the sun, the dome light and the flood light under the glareshield
  const hemi = new THREE.HemisphereLight(0xdfeaff, 0x3a3630, 1.2);
  const sun = new THREE.DirectionalLight(0xfff3e0, 1.6);
  const amb = new THREE.AmbientLight(0xffffff, 0.35);
  const dome = new THREE.PointLight(0xffe2b8, 0, 4, 1); dome.position.set(0, -0.3, 0.35);
  const flood = new THREE.PointLight(0xfff0d8, 0, 1.8, 1.2);
  { const s = pack.screens.find((x) => x.screen === 'engines'); let y = 0.7, z = -0.2; if (s) { y = 0; z = 0; for (let i = 0; i < s.pos.length; i += 3) { y += s.pos[i + 1]; z += s.pos[i + 2]; } y /= s.pos.length / 3; z /= s.pos.length / 3; } flood.position.set(0, y - 0.3, z + 0.12); }
  const scene = new THREE.Scene();
  scene.add(root, hemi, sun, sun.target, amb, dome, flood);
  return { kind, nEng, eyeX: cx, D, scene, screens, lit: [], panels: [], clickables, hemi, sun, amb, dome, flood, mcdus, fg: { deck, nodes, poses: [...nodes], mats, gen: -1, glow: -1, fcuTxt } };
}
// ---------- the MCDUs of FlightGear's deck: their screens and keys ----------
// Their screens show the MCDU's pages (src/mcdu.js FG.mcdu.draw) and their keys press its keys (the pack's keys do
// nothing: FlightGear's MCDU is Nasal). The keys by the pack's node: line select keys, the page keys, the slew keys,
// the number pad and the letters, the captain's MCDU then the first officer's.
const isMcduScreen = (b) => !!b.tex && b.tex.includes('MCDU_screen');
function mcduScreen(list, b) {
  let x = 0;
  for (let i = 0; i < b.pos.length; i += 3) x += b.pos[i];
  const side = x / (b.pos.length / 3) > 0.45 ? 1 : 0; // (pack space: the deck's middle at 0.45 m right of the captain)
  const had = list.find((m) => m.side === side);
  if (had) return had;
  const cv = canvas(480, 448), tex = texture(cv);
  tex.flipY = false; // (the pack's texture places count from the top)
  const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide });
  const m = { side, cv, ctx: cv.getContext('2d'), tex, mat };
  list.push(m);
  return m;
}
const MCDU_KEYS = new Map();
{
  const rows = [
    ['lsk', ['L1', 'L2', 'L3', 'L4', 'L5', 'L6'], [600, 602, 604, 606, 608, 610], [601, 603, 605, 607, 609, 611]],
    ['lsk', ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'], [788, 790, 792, 794, 796, 798], [789, 791, 793, 795, 797, 799]],
    ['f', ['DIR', 'PROG', 'PERF', 'INIT', 'DATA'], [330, 776, 756, 581, 313], [331, 777, 757, 582, 314]],
    ['f', ['F-PLN', 'RAD NAV', 'FUEL PRED', 'ATC COMM', 'MCDU MENU'], [441, 864, 522, 86, 647], [442, 865, 523, 87, 648]],
    ['f', ['AIRPORT', '←', '↑', '→', '↓'], [55, 617, 945, 887, 334], [56, 618, 946, 888, 335]],
    ['k', ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '+/-'], [9, 11, 13, 15, 17, 19, 21, 23, 25, 3, 7, 1], [10, 12, 14, 16, 18, 20, 22, 24, 26, 4, 8, 2]],
    ['k', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').concat(['/', 'SP', 'OVFY', 'CLR']),
      [27, 254, 280, 311, 337, 443, 536, 564, 571, 592, 594, 598, 636, 667, 682, 747, 781, 786, 896, 920, 943, 947, 961, 973, 977, 985, 5, 909, 686, 300],
      [28, 255, 281, 312, 338, 444, 537, 565, 572, 593, 595, 599, 637, 668, 683, 748, 782, 787, 897, 921, 944, 948, 962, 974, 978, 986, 6, 910, 687, 301]],
  ];
  for (const [kind, keys, capt, fo] of rows) keys.forEach((k, i) => { MCDU_KEYS.set(capt[i], [kind, k]); MCDU_KEYS.set(fo[i], [kind, k]); });
  for (const n of [649, 650]) MCDU_KEYS.set(n, ['screen', '']);
}
const MCDU_TIPS = { lsk: (k) => `MCDU line select key ${k}`, f: (k) => `MCDU ${k}`, k: (k) => `MCDU ${k}`, screen: () => 'MCDU: the big MCDU, to type on the keyboard (Y)' };
function mcduKey(node) {
  const k = MCDU_KEYS.get(node);
  if (!k) return null;
  return { tip: MCDU_TIPS[k[0]](k[1]), click: () => { if (!FG.mcdu) return; if (k[0] === 'screen') FG.mcdu.toggle(); else FG.mcdu.press(k[0], k[1]); mcduAt = 0; } };
}
let mcduAt = 0;
function paintMcdus(now) {
  if (!pit.mcdus || !pit.mcdus.length || now - mcduAt < 200 || !FG.mcdu || !FG.mcdu.draw) return;
  mcduAt = now;
  for (const m of pit.mcdus) { FG.mcdu.draw(m.ctx, m.cv.width, m.cv.height); m.tex.needsUpdate = true; }
}

// ---------- the A320's modules in the A350 ----------
// The simple A350 deck (build), when its cabin can't be had, with FlightGear's A320 modules (its real 3D FCU, the two EFIS control panels, the
// two MCDUs) cut out of the pack and put where the A350 has them: the FCU in the middle of the glareshield, each EFIS
// panel before its pilot (MASTER WARN / CAUT stay the A350's own, outboard of them), the MCDUs on the front of the pedestal. They work as in the A320s (fgSync: the FCU's
// knobs and windows, the EFIS's ND mode, range, options, LS, FD, needles; the MCDUs' pages and keys).
// Each module: its box in pack space (a triangle is taken when all its corners are in it), where its middle goes in
// the A350 (x across; on the glareshield's curve or the pedestal's slope) and the module's own tilt.
const GRAFT = [
  { name: 'fcu', box: [0.322, 0.578], at: 0 },
  { name: 'efis', box: [0.17, 0.322], at: -0.44 },
  { name: 'efis', box: [0.578, 0.73], at: 0.44 },
  { name: 'mcdu', box: [0.193, 0.338], at: -0.17, ped: true },
  { name: 'mcdu', box: [0.562, 0.707], at: 0.17, ped: true },
];
const GLARE_BOX = [0.595, 0.68, -0.275, -0.18], MCDU_BOX = [0.52, 0.758, -0.86, -0.70];
// (the A320's: the face of its glareshield panels, the middle of its MCDUs, the lean of the MCDU's face)
const A320_FACE = { y: 0.648, z: -0.2275 }, A320_MCDU = { y: 0.64, z: -0.77, tilt: 0.165 };
function graft(p) {
  const pack = fg.pack, deck = pack.deck ? new fg.Deck(pack) : null, def = deck && deck.def;
  if (!def) return p;
  const texs = new Map();
  const texOf = (key) => {
    if (!key || !pack.textures.has(key)) return null;
    if (texs.has(key)) return texs.get(key);
    const img = new Image(), t = new THREE.Texture(img);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.flipY = false;
    img.onload = () => { t.needsUpdate = true; if (FG.view3d && FG.view3d.map) FG.view3d.map.triggerRepaint(); };
    img.src = URL.createObjectURL(pack.textures.get(key));
    t.userData.png = pack.textures.get(key).type === 'image/png';
    texs.set(key, t);
    return t;
  };
  const litBy = (n) => !!(def.nodes[n] && def.nodes[n].anims.some((a) => def.anims[a].Emit));
  const shared = new Map(), litMats = new Map(), mats = [], poses = [], mcdus = [];
  const matOf = (b) => {
    const lamp = !!(def.nodes[b.node] && def.nodes[b.node].lamp), lit = litBy(b.node) ? b.node : 0;
    const key = `${b.tex}|${b.rgb}|${b.emis}|${lamp}|${lit}`;
    const cache = lit ? litMats : shared;
    if (cache.has(key)) return cache.get(key);
    const map = texOf(b.tex);
    const m = new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0x000000, roughness: 0.72, metalness: 0.04, side: THREE.DoubleSide, alphaTest: map && map.userData.png ? 0.5 : 0 });
    m.color.setRGB(b.rgb[0], b.rgb[1], b.rgb[2], THREE.SRGBColorSpace);
    const lin = b.rgb.map((c) => Math.pow(c, 2.2));
    const own = b.emis > 0 ? lin.map((c) => c * b.emis * LAMP) : lamp ? lin.map((c) => c * LAMP * 0.6) : [0, 0, 0];
    mats.push({ m, own, node: lit, last: '' });
    cache.set(key, m);
    return m;
  };
  const A = p.at;
  let fcuTxt = null;
  for (const mod of GRAFT) {
    const [x0, x1] = mod.box, [y0, y1, z0, z1] = mod.ped ? MCDU_BOX : GLARE_BOX, e = 0.004;
    const inBox = (x, y, z) => x >= x0 - e && x <= x1 + e && y >= y0 - e && y <= y1 + e && z >= z0 - e && z <= z1 + e;
    // the module: pack space about its own middle, turned and put in place
    const g = new THREE.Group();
    const mid = new THREE.Vector3((x0 + x1) / 2, mod.ped ? A320_MCDU.y : A320_FACE.y, mod.ped ? A320_MCDU.z : A320_FACE.z);
    const inner = new THREE.Group(); inner.position.copy(mid).negate(); g.add(inner);
    if (mod.ped) {
      // on the pedestal's slope (from under the main panel up towards the seats), turned from the A320's lean to it
      const pd = A.ped, bot = A.P.bot + 0.02, slope = Math.atan2(pd.top - bot, pd.front - pd.slope);
      const y = pd.slope + (pd.front - pd.slope) * 0.45, z = pd.top - (pd.top - bot) * 0.45;
      g.position.set(mod.at, y, z + 0.009); // (its keys sit a centimetre under its face: the face just over the pedestal's)
      g.rotation.x = -(slope + A320_MCDU.tilt);
    } else {
      // on the glareshield's face, along its curve
      const y = A.lipY(mod.at), dy = (A.lipY(mod.at + 0.01) - A.lipY(mod.at - 0.01)) / 0.02;
      g.position.set(mod.at, y + (A.faceY[0] + A.faceY[1]) / 2 - 0.004, A.GT - A.GF / 2);
      g.rotation.z = Math.atan(dy);
    }
    p.root.add(g);
    const nodeGroups = new Map();
    const parentOf = (n) => {
      if (!n || !def.nodes[n]) return inner;
      if (!nodeGroups.has(n)) { const ng = new THREE.Group(); ng.matrixAutoUpdate = false; inner.add(ng); nodeGroups.set(n, ng); poses.push([n, ng]); }
      return nodeGroups.get(n);
    };
    for (const b of pack.parts) {
      const keep = [];
      for (let i = 0; i < b.idx.length; i += 3) {
        let all = true;
        for (let k = 0; k < 3 && all; k++) { const v = b.idx[i + k] * 3; all = inBox(b.pos[v], b.pos[v + 1], b.pos[v + 2]); }
        if (all) keep.push(b.idx[i], b.idx[i + 1], b.idx[i + 2]);
      }
      if (!keep.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(b.nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(b.uv, 2));
      geo.setIndex(keep);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, isMcduScreen(b) ? mcduScreen(mcdus, b).mat : matOf(b));
      parentOf(b.node).add(mesh);
      if (b.node && def.nodes[b.node] && def.nodes[b.node].picks.length) { mesh.userData.fgNode = b.node; p.clickables.push(mesh); }
    }
    if (mod.name === 'fcu') fcuTxt = fcuDigits(inner);
  }
  p.mcdus = mcdus;
  p.fg = { deck, nodes: new Map(), poses, mats, gen: -1, glow: -1, fcuTxt };
  return p;
}
// The FCU's number windows (SPD/MACH, HDG/TRK, ALT, V/S/FPA). FlightGear draws them as text in a seven-segment font
// (a320.flightdeck.xml: spd-text, hdg-text, alt-text, vs-text, vs-text-last-2-digits, fpa-text), and the pack has no
// text: here one canvas on the FCU's face where those texts sit. Their places are in FlightGear's flight deck frame
// (x aft, y right, z up; pack = (y + 0.45, 0.281 - x, z - 0.70): the A320's eye in src/fgcockpit.rs), the face
// leaning back (roll 72.81°), the digits 8 mm high, one every 5 mm.
const FCU_TXT = { x: -0.377, z: 0.50254, roll: 72.81, eye: [0.281, -0.45, 0.70], y0: -0.12, y1: 0.13, h: 0.016,
  spd: -0.08943, hdg: -0.04941, alt: 0.0432, vs: 0.0850, oo: 0.0977, fpa: 0.0860, em: 0.008, adv: 0.005 };
const FCU_PX = 8192; // (canvas pixels a metre)
function fcuDigits(root) {
  const T = FCU_TXT, r = T.roll * Math.PI / 180;
  const cv = canvas(Math.round((T.y1 - T.y0) * FCU_PX), Math.round(T.h * FCU_PX)), tex = texture(cv);
  // (lit segments added to the dark window: black is nothing)
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(T.y1 - T.y0, T.h), mat);
  // (the plane's x to the right, its y up the face, its normal out towards the eye; half a millimetre off the face)
  const up = new THREE.Vector3(0, Math.cos(r), Math.sin(r)), out = new THREE.Vector3(0, -Math.sin(r), Math.cos(r));
  mesh.matrix.makeBasis(new THREE.Vector3(1, 0, 0), up, out);
  mesh.matrix.setPosition(new THREE.Vector3((T.y0 + T.y1) / 2 - T.eye[1], T.eye[0] - T.x, T.z - T.eye[2]).addScaledVector(out, 0.0005));
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 2;
  root.add(mesh);
  return { cv, ctx: cv.getContext('2d'), tex, key: '' };
}
// seven segments: a top, b top right, c bottom right, d bottom, e bottom left, f top left, g middle
const SEG7 = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g', '+': 'g+', o: 'cdeg' };
function seg7(c, ch, x, y, w, h, t) {
  const segs = SEG7[ch];
  if (!segs) return;
  const k = t / 2, gap = t * 0.3;
  const hor = (x0, x1, yy) => { c.moveTo(x0 + gap, yy); c.lineTo(x0 + gap + k, yy - k); c.lineTo(x1 - gap - k, yy - k); c.lineTo(x1 - gap, yy); c.lineTo(x1 - gap - k, yy + k); c.lineTo(x0 + gap + k, yy + k); c.closePath(); };
  const ver = (xx, y0, y1) => { c.moveTo(xx, y0 + gap); c.lineTo(xx + k, y0 + gap + k); c.lineTo(xx + k, y1 - gap - k); c.lineTo(xx, y1 - gap); c.lineTo(xx - k, y1 - gap - k); c.lineTo(xx - k, y0 + gap + k); c.closePath(); };
  const L = x + k, R = x + w - k, Tp = y + k, M = y + h / 2, B = y + h - k;
  c.beginPath();
  if (segs.includes('a')) hor(L, R, Tp);
  if (segs.includes('b')) ver(R, Tp, M);
  if (segs.includes('c')) ver(R, M, B);
  if (segs.includes('d')) hor(L, R, B);
  if (segs.includes('e')) ver(L, M, B);
  if (segs.includes('f')) ver(L, Tp, M);
  if (segs.includes('g')) hor(L, R, M);
  if (segs.includes('+')) ver((L + R) / 2, M - (M - Tp) * 0.8, M + (B - M) * 0.8);
  c.fill();
}
// a string centred at y (FlightGear's y, metres): a digit every `adv`, the point narrow
function fcuText(c, str, yc, small = false) {
  const T = FCU_TXT, px = FCU_PX, H = c.canvas.height;
  const h = T.em * 0.88 * px * (small ? 0.9 : 1), w = h * 0.54, t = h * 0.135, a = T.adv * px;
  const adv = (ch) => (ch === '.' ? a * 0.4 : a);
  let x = (yc - T.y0) * px - [...str].reduce((s, ch) => s + adv(ch), 0) / 2;
  const top = H / 2 - h / 2;
  for (const ch of str) {
    if (ch === '.') c.fillRect(x + adv(ch) / 2 - t * 0.6, top + h - t * 1.2, t * 1.2, t * 1.2);
    else seg7(c, ch, x + (a - w) / 2, top, w, h, t);
    x += adv(ch);
  }
}
// the windows painted (only when what they show changed): nothing without power, 8s for ANN LT TEST, else the
// FCU's values (src/fcu.js windows(); dashes where null are the model's own), as bright as the FCU's DISPLAY knob
function fcuPaint(x, d, w) {
  const T = FCU_TXT;
  const on = d.get('systems/electrical/bus/ac-ess-shed') >= 110 && d.get('FMGC/FCU-working') === 1;
  const test = on && d.get('controls/switches/annun-test') === 1;
  const k = Math.max(0, Math.min(1, d.get('controls/lighting/fcu-digit-norm')));
  const key = !on ? 'off' : test ? `test${k.toFixed(2)}` : w ? `${w.spd}|${w.hdg}|${w.alt}|${w.vs}|${k.toFixed(2)}` : 'none';
  if (key === x.key) return;
  x.key = key;
  const c = x.ctx, W = x.cv.width, H = x.cv.height;
  c.clearRect(0, 0, W, H);
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  if (on && (test || w) && k > 0.01) {
    const b = 0.25 + 0.75 * k;
    c.fillStyle = `rgb(${Math.round(255 * b)},${Math.round(140 * b)},${Math.round(30 * b)})`;
    c.shadowColor = `rgba(255,120,0,${0.6 * b})`; c.shadowBlur = H * 0.06;
    if (test) { fcuText(c, '888', T.spd); fcuText(c, '888', T.hdg); fcuText(c, '88888', T.alt); fcuText(c, '+88', T.vs); fcuText(c, '88', T.oo); }
    else {
      if (w.spd != null) fcuText(c, w.spd, T.spd);
      if (w.hdg != null) fcuText(c, w.hdg, T.hdg);
      fcuText(c, w.alt, T.alt);
      if (w.vs != null && w.vs.endsWith('oo')) { fcuText(c, w.vs.slice(0, -2), T.vs); fcuText(c, 'oo', T.oo, true); }
      else if (w.vs != null) fcuText(c, w.vs, T.fpa);
    }
    c.shadowBlur = 0;
  }
  x.tex.needsUpdate = true;
}
// The FlightGear flight deck's switches from the systems, and its clicks to them: FlightGear's A320 properties
// (switches 0 / 0.5 / 1 from the bottom up; momentary buttons a pulse on their *-translate).
function fgProp(name, x, was) {
  const y = SYS(), P = P_();
  if (!y || !P) return;
  const S = y.S, on = x > 0.25, pulse = x !== 0 && was === 0, b = (v) => (v ? 1 : 0);
  const tri = (a, m, c) => (x < 0.25 ? a : x < 0.75 ? m : c);
  const eng = /engine\[(\d)\]/.test(name) ? +name.match(/engine\[(\d)\]/)[1] : 0;
  const set = (w, v, i) => y.set(w, v, i);
  const wide = S.hyd && S.hyd.plan;
  // (the A320 overhead's pumps on a widebody: its engine pumps per system, its electric pumps)
  const edp = (k) => { for (const key of Object.keys(S.hyd.edp)) if (key[0] === k && !!S.hyd.edp[key] !== on) set('edp', key); };
  const elecP = (k) => { if (!!S.hyd.elecP[k] !== on) set('elecPump', k); };
  switch (name) {
    case 'controls/switches/strobe': return set('strobe', tri('OFF', 'AUTO', 'ON'));
    case 'controls/switches/beacon': return set('beacon', b(on));
    case 'controls/switches/wing-lights': return set('wing', b(on));
    case 'controls/lighting/nav-lights-switch': return set('nav', b(on));
    case 'controls/lighting/turnoff-light-switch': return set('rwy', b(on));
    case 'controls/switches/landing-lights-l': case 'controls/switches/landing-lights-r': return set('land', tri('RETRACT', 'OFF', 'ON'));
    case 'controls/lighting/taxi-light-switch': return set('nose', tri('OFF', 'TAXI', 'TO'));
    case 'controls/switches/seatbelt-sign': return set('belts', b(on));
    case 'controls/switches/no-smoking-sign': return set('smoke', b(on));
    case 'controls/switches/emer-lights': return set('emerExit', tri('OFF', 'ARM', 'ON'));
    case 'controls/lighting/dome-norm': return set('dome', tri('OFF', 'DIM', 'BRT'));
    case 'controls/switches/annun-test': return set('ann', on ? 'TEST' : 'BRT');
    case 'controls/lighting/overhead-panel-knb': return set('integ', x);
    case 'controls/lighting/main-flood-knb': return set('flood', x);
    case 'controls/switches/wiperLspd': return set('wiper', Math.round(x), 0);
    case 'controls/switches/wiperRspd': return set('wiper', Math.round(x), 1);
    case 'controls/switches/terr_on_nd_l': return set('terrNd', b(on), 0);
    case 'controls/switches/terr_on_nd_r': return set('terrNd', b(on), 1);
    case 'controls/electrical/switches/bat-1': return set('bat', b(on), 0);
    case 'controls/electrical/switches/bat-2': return set('bat', b(on), 1);
    case 'controls/electrical/switches/gen-1': return set('gen', b(on), 0);
    case 'controls/electrical/switches/gen-2': return set('gen', b(on), S.eng.length - 1);
    case 'controls/electrical/switches/apu': return set('apuGen', b(on));
    case 'controls/electrical/switches/ext-pwr': return set('extPwr', b(on));
    case 'controls/electrical/switches/bus-tie': return set('busTie', b(on));
    case 'controls/electrical/switches/galley': return set('galley', b(on));
    case 'controls/electrical/switches/gen-1-line-contactor': return set('gen1Line', b(!on));
    case 'controls/electrical/switches/emer-elec-man-on': case 'controls/hydraulic/switches/rat-man': if (on) set('ratMan'); return;
    case 'controls/hydraulic/switches/green-edp': return wide ? edp('G') : set('engPump', b(on), 0);
    case 'controls/hydraulic/switches/yellow-edp': return wide ? edp('Y') : set('engPump', b(on), S.eng.length - 1);
    case 'controls/hydraulic/switches/ptu': return wide ? edp('B') : set('ptu', b(on));
    case 'controls/hydraulic/switches/yellow-elec': return wide ? elecP('Y') : set('yElec', b(on));
    case 'controls/hydraulic/switches/blue-elec': return wide ? elecP('B') : set('bElec', b(on));
    case 'controls/fuel/switches/pump-left-1': return set('fuelPump', b(on), 'L1');
    case 'controls/fuel/switches/pump-left-2': return set('fuelPump', b(on), 'L2');
    case 'controls/fuel/switches/pump-center-1': return set('fuelPump', b(on), 'CL');
    case 'controls/fuel/switches/pump-center-2': return set('fuelPump', b(on), 'CR');
    case 'controls/fuel/switches/pump-right-1': return set('fuelPump', b(on), 'R1');
    case 'controls/fuel/switches/pump-right-2': return set('fuelPump', b(on), 'R2');
    case 'controls/fuel/switches/crossfeed': return set('xfeed', b(on));
    case 'controls/fuel/switches/center-mode': return set('modeSel', on ? 'AUTO' : 'MAN');
    case 'controls/pneumatics/switches/bleed-1': return set('engBleed', b(on), 0);
    case 'controls/pneumatics/switches/bleed-2': return set('engBleed', b(on), S.eng.length - 1);
    case 'controls/pneumatics/switches/apu': return set('apuBleed', b(on));
    case 'controls/pneumatics/switches/pack-1': return set('pack', b(on), 0);
    case 'controls/pneumatics/switches/pack-2': return set('pack', b(on), 1);
    case 'controls/ice-protection/wing': return set('wingAntiIce', b(on));
    case 'controls/ice-protection/leng': return set('engAntiIce', b(on), 0);
    case 'controls/ice-protection/reng': return set('engAntiIce', b(on), S.eng.length - 1);
    case 'controls/ice-protection/windowprobeheat': return set('probeHeat', on ? 'ON' : 'AUTO');
    case 'controls/oxygen/cockpit-oxygen-supply-pb': return set('crewOxy', b(!on));
    case 'controls/oxygen/passenger-mask-deploy-man': if (on) set('paxMasks'); return;
    case 'controls/apu/master': return set('apuMaster', b(on));
    case 'controls/cockpit/apu-start-translate': if (pulse) set('apuStart'); return;
    case 'controls/apu/fire-btn': if (on) set('firePb', undefined, 'apu'); return;
    case 'controls/apu/agent-btn': if (on) set('agent', 0, 'apu'); return;
    case 'controls/ignition/start-sw': return set('engMode', ['CRANK', 'NORM', 'IGN'][Math.min(2, Math.max(0, Math.round(x)))]);
    case 'controls/cockpit/evac-translate': if (pulse) set('evac'); return;
    case 'controls/cockpit/gndcall-translate': if (pulse) set('callMech'); return;
    case 'controls/cockpit/allcall-translate': if (pulse) set('callAll'); return;
    case 'controls/atc/mode-knob': return set('xpdrMode', ['STBY', 'AUTO', 'ON'][Math.min(2, Math.max(0, Math.round(x)))]);
    case 'controls/atc/abv-blw': return set('traffic', x < -0.5 ? 'BLW' : x > 0.5 ? 'ABV' : 'ALL');
    case 'controls/cockpit/atc-ident-translate': if (pulse) set('ident'); return;
    case 'controls/cockpit/atc-clr-translate': if (pulse) set('xpdrCode', '0000'); return;
    case 'controls/navigation/switching/att-hdg': return set('attHdg', x < -0.5 ? 'CAPT 3' : x > 0.5 ? 'F/O 3' : 'NORM');
    case 'controls/navigation/switching/air-data': return set('airData', x < -0.5 ? 'CAPT 3' : x > 0.5 ? 'F/O 3' : 'NORM');
    case 'instrumentation/mk-viii/inputs/discretes/gpws-inhibit': return set('gpwsSys', b(!on));
    case 'instrumentation/mk-viii/inputs/discretes/ta-tcf-inhibit': return set('gpwsTerr', b(!on));
    case 'instrumentation/mk-viii/inputs/discretes/glideslope-inhibit': return set('gpwsGs', b(!on));
    case 'instrumentation/mk-viii/inputs/discretes/momentary-flap-all-override': return set('gpwsFlap', b(!on));
    case 'instrumentation/mk-viii/inputs/discretes/momentary-flap-3-override': return set('gpwsLdg3', b(on));
    default: {
      let m;
      // (the EFIS panels' option buttons, each side's own; LS)
      const eb = efisButton(name);
      if (eb) { if (pulse && FG.fmgc) FG.fmgc.press(`${eb[1] ? 'ND2' : 'ND'} ${eb[0]}`); return; }
      if (/^controls\/cockpit\/ls-[12]-translate$/.test(name)) { if (pulse && FG.fmgc) FG.fmgc.press('LS'); return; }
      if ((m = name.match(/^controls\/navigation\/adirscp\/switches\/ir-(\d)-mode$/))) set('irMode', ['OFF', 'NAV', 'ATT'][Math.min(2, Math.max(0, Math.round(x)))], m[1] - 1);
      else if ((m = name.match(/^controls\/navigation\/adirscp\/lights\/adr-(\d)-off$/))) set('adr', b(!on), m[1] - 1);
      else if ((m = name.match(/^controls\/cockpit\/adr(\d)-translate$/))) { if (pulse && m[1] >= 1 && m[1] <= 3) set('adr', undefined, m[1] - 1); }
      else if (name.endsWith('/cutoff-switch')) { for (const i of engsOf(eng, S.eng.length)) set('master', b(!on), i); }
      else if (name.endsWith('/fire-btn')) { if (on) for (const i of engsOf(eng, S.eng.length)) set('firePb', undefined, i); }
      else if (name.endsWith('/agent1-btn')) { if (on) for (const i of engsOf(eng, S.eng.length)) set('agent', 0, i); }
      else if (name.endsWith('/agent2-btn')) { if (on) for (const i of engsOf(eng, S.eng.length)) set('agent', 1, i); }
      else if ((m = name.match(/^controls\/cockpit\/atc-(\d)-translate$/))) { if (pulse && S.radio) set('xpdrCode', `${String(S.radio.xpdr.code).slice(1)}${m[1]}`); }
      else if ((m = name.match(/^controls\/cockpit\/(\w+)-btn-translate$/))) {
        const key = { eng: 'ENG', apu: 'APU', bleed: 'BLEED', cond: 'COND', press: 'PRESS', door: 'DOOR', elec: 'ELEC', wheel: 'WHEEL', hyd: 'HYD', fctl: 'F/CTL', fuel: 'FUEL', all: 'ALL', sts: 'STS', rcl: 'RCL', clrl: 'CLR', clrr: 'CLR' }[m[1]];
        if (pulse && key) set('ecp', key);
      }
    }
  }
}
// The EFIS panels, the captain's (instrumentation/efis) and the first officer's (efis[1]), each its own ND: MODE
// (FlightGear's numbers: 0 ROSE ILS, 1 ROSE VOR, 2 ROSE NAV, 3 ARC, 4 PLAN; the ND draws ROSE LS and ROSE VOR as ROSE
// NAV), RANGE (a click either way; left of 10 NM: ZOOM, the airport map) and the VOR/ADF switches (1 VOR, -1 ADF;
// the left one needle 1, the right one needle 2).
const ND_MODES = ['ROSE LS', 'ROSE VOR', 'ROSE', 'ARC', 'PLAN'];
const ndModeOf = (x) => ND_MODES[Math.max(0, Math.min(4, Math.round(x)))];
const efisSide = (name) => (name.startsWith('instrumentation/efis[1]') ? 1 : 0);
function efisProp(name, x, M, was) {
  const F = M && M.F, side = efisSide(name), nd = F && F.nds && F.nds[side];
  if (!nd) return;
  if (name.endsWith('/mfd/pnl_mode-num')) nd.mode = ndModeOf(x);
  else if (name.endsWith('/inputs/range-nm')) M.turnRange(side, x < (was ?? nd.range) ? -1 : 1);
  else if (name.endsWith('-vor-adf')) nd.needle[name.endsWith('rh-vor-adf') ? 1 : 0] = x > 0.5 ? 'VOR' : x < -0.5 ? 'ADF' : 'OFF';
}
// An EFIS option button by the property its push moves (controls/cockpit/arpt-1-translate): [option, side].
const EFIS_BTN = { cstr: 'CSTR', wpt: 'WPT', vor: 'VOR.D', ndb: 'NDB', arpt: 'ARPT' };
function efisButton(name) {
  const m = name.match(/^controls\/cockpit\/(cstr|wpt|vor|ndb|arpt)-([12])-translate$/);
  return m ? [EFIS_BTN[m[1]], m[2] === '2' ? 1 : 0] : null;
}
// (the A320 deck's two engine controls on a four-engined aircraft: the left one works engines 1 and 2, the right 3 and 4)
const engsOf = (side, n) => (n === 4 ? (side ? [2, 3] : [0, 1]) : [side ? n - 1 : 0]);
// the deck's clicks carried out, then its switches, levers and lights set as the aircraft has them
function fgSync(dt) {
  const f = pit.fg, d = f.deck, P = P_();
  if (!d || !P) return;
  const s = P.state, M = FG.fmgc, y = SYS();
  for (const e of d.events.splice(0)) {
    switch (e.e) {
      case 'gear': gearLever(); break;
      case 'flaps': {
        const C = (s.spec && s.spec.conf) || [];
        if (C.length < 2) break;
        const notch = (k) => ({ 0: 0, 1: 1, '1+F': 1, 2: 2, 3: 3, FULL: 4 }[C[k] && C[k].name] ?? k);
        const was = notch(s.conf), dir = e.up ? -1 : 1;
        s.conf = Math.max(0, Math.min(C.length - 1, s.conf + dir));
        if (notch(s.conf) === was) s.conf = Math.max(0, Math.min(C.length - 1, s.conf + dir)); // (1 and 1+F: one notch)
        break;
      }
      case 'fcu': if (M) M.turn(e.knob, e.steps, e.big); break;
      case 'fcuPush': if (M) M.push(e.knob); break;
      case 'fcuPull': if (M) M.pull(e.knob); break;
      case 'athr': if (M) M.press('ATHR'); break;
      case 'athrOff': if (M && s.athr) M.press('ATHR'); break;
      case 'ap':
        if (!M) break;
        if (e.n === 0) M.disconnect('button');
        else if (e.on !== !!M.F[`ap${e.n}`]) M.engage(e.n);
        break;
      case 'press': if (M && e.btn) M.press(e.btn); break;
      case 'thrust': s.lever = Math.max(0, Math.min(1, Math.max(0, s.lever || 0) + e.dx)); s.afloor = false; break;
      case 'reverse':
        if (!s.spec.rev || !s.onGround) break;
        if (e.on !== (s.lever < 0)) s.lever = e.on ? -1 : 0;
        break;
      case 'speedbrake': if (s.spec.speedBrake) s.sb = Math.max(0, Math.min(1, e.x)); break;
      case 'armed': if (s.spec.groundSpoilers) s.armed = e.on; break;
      case 'parking': s.parking = e.on; P.api.say(e.on ? 'Parking brake set' : 'Parking brake released', 'info', 1500); break;
      case 'prop':
        if (e.name === 'ecp') { if (y) y.set('ecp', e.key); }
        else if (e.name.startsWith('instrumentation/efis')) efisProp(e.name, e.x, M, e.was);
        else fgProp(e.name, e.x, e.was);
        break;
      default:
    }
  }
  // what the FCU's windows show (after its knobs' clicks)
  const fcuW = FG.fcu && FG.fcu.windows ? FG.fcu.windows() : null;
  // the switches as the systems have them (set on the overhead page, by the keys or by the systems)
  if (y && y.S && y.S.elec) {
    const S = y.S, b = (v) => (v ? 1 : 0), tri = (v, a, m) => (v === a ? 0 : v === m ? 0.5 : 1), n = S.eng.length;
    const L = S.lt, E = S.elec, H = S.hyd, F = S.fuel, R = S.air, X = S.misc || {}, A = S.adirs, G = S.gpws;
    const set = (k, v) => d.set(k, v);
    set('controls/switches/strobe', tri(L.strobe, 'OFF', 'AUTO'));
    set('controls/switches/beacon', b(L.beacon));
    if (X.terrNd) { set('controls/switches/terr_on_nd_l', b(X.terrNd[0])); set('controls/switches/terr_on_nd_r', b(X.terrNd[1])); }
    set('controls/switches/wing-lights', b(L.wing));
    set('controls/lighting/nav-lights-switch', b(L.nav));
    set('controls/lighting/turnoff-light-switch', b(L.rwy));
    set('controls/switches/landing-lights-l', tri(L.land, 'RETRACT', 'OFF'));
    set('controls/switches/landing-lights-r', tri(L.land, 'RETRACT', 'OFF'));
    set('controls/lighting/taxi-light-switch', tri(L.nose, 'OFF', 'TAXI'));
    set('controls/lighting/dome-norm', tri(L.dome, 'OFF', 'DIM'));
    set('controls/lighting/overhead-panel-knb', L.integ);
    set('controls/lighting/main-flood-knb', L.flood);
    set('controls/switches/seatbelt-sign', b(S.signs.belts));
    set('controls/switches/no-smoking-sign', b(S.signs.smoke));
    if (X.emerExit) set('controls/switches/emer-lights', tri(X.emerExit, 'OFF', 'ARM'));
    set('controls/electrical/switches/bat-1', b(E.bat[0]));
    set('controls/electrical/switches/bat-2', b(E.bat[1]));
    set('controls/electrical/switches/gen-1', b(E.gen[0]));
    set('controls/electrical/switches/gen-2', b(E.gen[n - 1]));
    set('controls/electrical/switches/apu', b(E.apuGen));
    set('controls/electrical/switches/bus-tie', b(E.busTie));
    set('controls/electrical/switches/galley', b(E.galley));
    if (H.plan) {
      const any = (k) => b(Object.keys(H.edp).some((key) => key[0] === k && H.edp[key]));
      set('controls/hydraulic/switches/green-edp', any('G'));
      set('controls/hydraulic/switches/yellow-edp', any('Y'));
      set('controls/hydraulic/switches/ptu', any('B'));
      set('controls/hydraulic/switches/yellow-elec', b(H.elecP.Y));
      set('controls/hydraulic/switches/blue-elec', b(H.elecP.B));
    } else {
      set('controls/hydraulic/switches/green-edp', b(H.engPump[0]));
      set('controls/hydraulic/switches/yellow-edp', b(H.engPump[n - 1]));
      set('controls/hydraulic/switches/ptu', b(H.ptu));
      set('controls/hydraulic/switches/yellow-elec', b(H.yElec));
      set('controls/hydraulic/switches/blue-elec', b(H.bElec));
    }
    for (const [k, p] of [['L1', 'left-1'], ['L2', 'left-2'], ['CL', 'center-1'], ['CR', 'center-2'], ['R1', 'right-1'], ['R2', 'right-2']]) set(`controls/fuel/switches/pump-${p}`, b(F.pump[k]));
    set('controls/fuel/switches/crossfeed', b(F.xfeed));
    set('controls/fuel/switches/center-mode', b(F.modeSel === 'AUTO'));
    set('controls/pneumatics/switches/bleed-1', b(R.engBleed[0]));
    set('controls/pneumatics/switches/bleed-2', b(R.engBleed[n - 1]));
    set('controls/pneumatics/switches/apu', b(S.apu.bleed));
    set('controls/pneumatics/switches/pack-1', b(R.pack[0]));
    set('controls/pneumatics/switches/pack-2', b(R.pack[1]));
    set('controls/ice-protection/wing', b(S.wingAntiIce));
    set('controls/ice-protection/leng', b(S.eng[0] && S.eng[0].antiIce));
    set('controls/ice-protection/reng', b(S.eng[n - 1] && S.eng[n - 1].antiIce));
    if (S.ice) set('controls/ice-protection/windowprobeheat', b(S.ice.probe === 'ON'));
    set('controls/apu/master', b(S.apu.master));
    set('controls/apu/fire-btn', b(S.apu.firePb));
    set('controls/ignition/start-sw', S.engMode === 'CRANK' ? 0 : S.engMode === 'IGN' ? 2 : 1);
    const sides = n === 4 ? [[0, 1], [2, 3]] : [[0], [n - 1]];
    sides.forEach((es, k) => {
      const p = k ? 'controls/engines/engine[1]' : 'controls/engines/engine';
      set(`${p}/cutoff-switch`, b(!es.every((i) => S.eng[i] && S.eng[i].master)));
      set(`${p}/fire-btn`, b(es.some((i) => S.eng[i] && S.eng[i].firePb)));
    });
    if (X.crewOxy != null) set('controls/oxygen/cockpit-oxygen-supply-pb', b(!X.crewOxy));
    if (A) for (let k = 0; k < 3; k++) {
      if (A.ir && A.ir[k]) set(`controls/navigation/adirscp/switches/ir-${k + 1}-mode`, A.ir[k].mode === 'OFF' ? 0 : A.ir[k].mode === 'ATT' ? 2 : 1);
      if (A.adr) set(`controls/navigation/adirscp/lights/adr-${k + 1}-off`, b(!A.adr[k]));
    }
    if (G) {
      set('instrumentation/mk-viii/inputs/discretes/gpws-inhibit', b(!G.sys));
      set('instrumentation/mk-viii/inputs/discretes/ta-tcf-inhibit', b(!G.terr));
      set('instrumentation/mk-viii/inputs/discretes/glideslope-inhibit', b(!G.gs));
      set('instrumentation/mk-viii/inputs/discretes/momentary-flap-all-override', b(!G.flap));
      set('instrumentation/mk-viii/inputs/discretes/momentary-flap-3-override', b(G.ldg3));
    }
  }
  // the flight's own: gear, flaps, the thrust levers, speed brakes, brakes, the side-sticks, the FCU's lights
  d.set('controls/gear/lever-cockpit', s.gearDown ? 3 : 0);
  const gr = s.gear ?? 1, status = gr > 0.99 ? 2 : gr < 0.01 ? 0 : 1;
  for (const k of ['systems/gear/unit/status', 'systems/gear/unit[1]/status', 'systems/gear/unit[2]/status']) d.set(k, status);
  for (const k of ['gear/gear/wow', 'gear/gear[1]/wow', 'gear/gear[2]/wow']) d.set(k, s.onGround ? 1 : 0);
  const C = (s.spec && s.spec.conf) || [];
  d.set('controls/flight/flaps-input', ({ 0: 0, 1: 1, '1+F': 1, 2: 2, 3: 3, FULL: 4 }[C[s.conf] && C[s.conf].name] ?? Math.min(4, s.conf || 0)));
  // (the thrust levers: idle 0°, CL 25°, FLX/MCT 35°, TOGA 45°; the reversers' latches)
  const l = Math.max(0, s.lever || 0), AT = [0, 0.86, 0.93, 1], DEGS = [0, 25, 35, 45];
  let k = 1; while (k < 3 && l > AT[k]) k++;
  const ang = DEGS[k - 1] + (DEGS[k] - DEGS[k - 1]) * Math.max(0, Math.min(1, (l - AT[k - 1]) / (AT[k] - AT[k - 1])));
  const rev = s.lever < 0 ? 0.1 + 0.9 * Math.min(1, -s.lever) : 0;
  for (const [a, r, t] of [['systems/fadec/control-1/lever/angle', 'systems/fadec/reverse-1/throttle-lever', 'controls/engines/engine/throttle'], ['systems/fadec/control-2/lever/angle', 'systems/fadec/reverse-2/throttle-lever', 'controls/engines/engine[1]/throttle']]) {
    d.set(a, ang); d.set(r, rev); d.set(t, l);
  }
  d.set('spoilers/lever-cmd', s.sb || 0);
  d.set('controls/flight/speedbrake', s.sb || 0);
  d.set('controls/flight/speedbrake-arm', s.armed ? 1 : 0);
  d.set('controls/gear/brake-parking', s.parking ? 1 : 0);
  d.set('controls/gear/brake-left', s.brake || 0);
  d.set('controls/gear/brake-right', s.brake || 0);
  d.set('controls/flight/aileron', s.roll || 0);
  d.set('controls/flight/elevator', -(s.stick || 0));
  d.set('systems/fbw/sidestick/yaw-input-cmd', s.rud || 0);
  d.set('it-autoflight/output/athr', s.athr && s.spec.athr ? 1 : 0);
  d.set('it-autoflight/input/spd-managed', s.spdSel == null ? 1 : 0);
  if (M && M.F) {
    d.set('it-autoflight/output/ap1', M.F.ap1 ? 1 : 0); d.set('it-autoflight/output/ap2', M.F.ap2 ? 1 : 0);
    d.set('it-autoflight/output/fd1', M.F.fd ? 1 : 0); d.set('it-autoflight/output/fd2', M.F.fd ? 1 : 0);
    d.set('it-autoflight/output/loc-arm', M.F.locBtn || M.F.appr ? 1 : 0); d.set('it-autoflight/output/gs-arm', M.F.appr ? 1 : 0);
    d.set('controls/autobrake/mode', { LO: 1, MED: 2, MAX: 3 }[M.F.abrk] || 0);
    // (each EFIS panel's knobs, switches and option lights as its ND has them: the captain's efis, the first
    // officer's efis[1]; the RANGE knob stays at its 10 NM mark while at ZOOM, which this deck's knob has no mark for)
    if (M.F.nds) {
      M.F.nds.forEach((nd, k) => {
        const e = k ? 'instrumentation/efis[1]' : 'instrumentation/efis', sw = (n) => ({ VOR: 1, ADF: -1 }[nd.needle[n]] || 0);
        d.set(`${e}/inputs/range-nm`, Math.max(10, nd.range));
        d.set(`${e}/mfd/pnl_mode-num`, Math.max(0, ND_MODES.indexOf(nd.mode)));
        d.set(`${e}/input/lh-vor-adf`, sw(0));
        d.set(`${e}/input/rh-vor-adf`, sw(1));
        for (const [o, p] of [['CSTR', 'CSTR'], ['WPT', 'wpt'], ['VOR.D', 'VORD'], ['NDB', 'NDB'], ['ARPT', 'arpt']]) d.set(`${e}/inputs/${p}`, nd.opt === o ? 1 : 0);
      });
      d.set('modes/pfd/ILS1', M.F.ls ? 1 : 0); d.set('modes/pfd/ILS2', M.F.ls ? 1 : 0);
    }
    // (the FCU's labels, dashes and managed dots: FlightGear's rules light them from these: SPD or MACH, HDG V/S or
    // TRK FPA, dashes where a window shows none, the dots for managed speed, NAV and the managed altitude)
    if (fcuW) {
      d.set('it-autoflight/input/kts-mach', fcuW.mach ? 1 : 0);
      d.set('it-autoflight/custom/show-spd', fcuW.spd != null ? 1 : 0);
      d.set('it-autoflight/custom/show-hdg', fcuW.hdg != null ? 1 : 0);
      d.set('it-autoflight/custom/trk-fpa', fcuW.trkFpa ? 1 : 0);
      d.set('it-autoflight/internal/managed-mode-on', fcuW.altMgd ? 1 : 0);
    }
    // (FlightGear's mode numbers: lateral 0 HDG/TRK, 1 NAV, 2 LOC, 5 runway, 9 none; vertical 0 ALT, 1 V/S, 2 G/S,
    // 3 ALT*, 4 the climbs and descents, 5 FPA, 6 LAND, 9 none)
    const lat = M.F.lat, vert = M.F.vert, LANDING = ['LAND', 'FLARE', 'ROLL OUT'];
    d.set('it-autoflight/output/lat', lat === 'NAV' ? 1 : lat === 'LOC*' || lat === 'LOC' || LANDING.includes(lat) ? 2 : lat === 'HDG' || lat === 'TRK' ? 0 : lat ? 5 : 9);
    d.set('it-autoflight/output/lnav-arm', M.F.latArm === 'NAV' ? 1 : 0);
    d.set('it-autoflight/output/vert', vert === 'V/S' ? 1 : vert === 'FPA' ? 5 : vert === 'G/S*' || vert === 'G/S' ? 2 : LANDING.includes(vert) ? 6 : vert === 'ALT' ? 0 : vert === 'ALT*' ? 3 : vert ? 4 : 9);
  }
  // (the FCU's DISPLAY brightness knob dims its windows and labels)
  d.set('controls/lighting/fcu-digit-norm', d.get('controls/lighting/fcu-digit-knb'));
  if (y && y.S && y.S.misc) {
    const pg = y.S.misc.ecp;
    for (const [key, p] of [['APU', 'apu'], ['BLEED', 'bleed'], ['COND', 'cond'], ['DOOR', 'door'], ['ELEC', 'elec'], ['ENG', 'eng'], ['F/CTL', 'fctl'], ['FUEL', 'fuel'], ['HYD', 'hyd'], ['PRESS', 'press'], ['WHEEL', 'wheel'], ['STS', 'sts']]) d.set(`ECAM/Lower/light/${p}`, pg === key ? 1 : 0);
  }
  d.step(dt);
  if (f.fcuTxt) fcuPaint(f.fcuTxt, d, fcuW);
  // every node posed (only when a pose changed)
  if (d.gen !== f.gen) {
    f.gen = d.gen;
    for (const [n, g] of f.poses) {
      const p = d.poses[n];
      if (!p) continue;
      g.visible = p.vis;
      if (p.m) g.matrix.fromArray(p.m); else g.matrix.identity();
      g.matrixWorldNeedsUpdate = true;
    }
  }
}
// its lighting: a little of each texture's own colour (the panels lit from within at night, as INT LT has them),
// the model's lamps, and the lamps its animations light
function fgLight(day) {
  const f = pit.fg, d = f.deck, y = SYS();
  const L = y ? y.S.lt : null;
  const night = 1 - Math.max(0, Math.min(1, day));
  const k = 0.03 * (1 - night) + 0.10 * night * night * (L ? 0.2 + 0.8 * L.integ : 1);
  for (const x of f.mats) {
    const lamp = x.node && d ? d.poses[x.node] && d.poses[x.node].emit : null;
    const e = [0, 1, 2].map((c) => k * [1, 0.97, 0.92][c] + x.own[c] + (lamp ? lamp[c] * LAMP : 0));
    const key = e.map((v) => v.toFixed(3)).join();
    if (key !== x.last) { x.last = key; x.m.emissive.setRGB(e[0], e[1], e[2]); }
  }
}

// The side console: the tiller, the nose-wheel and a tray table's outline.
const consoleArts = {};
function consoleArt(left) {
  if (consoleArts[left]) return consoleArts[left];
  return (consoleArts[left] = panelArt(256, 512, (b, g, W) => {
    const T = tools(b, g);
    T.plate(20, 40, W - 40, 150, '#3d4249');
    T.label(W / 2, 60, left ? 'CAPT' : 'F/O', 12);
    T.pb(W * 0.35, 120, 40, '', 'PRIO');
    T.knob(W * 0.7, 120, 16);
    b.strokeStyle = 'rgba(0,0,0,0.5)'; b.lineWidth = 2; b.strokeRect(24, 250, W - 48, 220); // tray table
  }, '#575c64'));
}

// The gear lever, clicked: as G.
function gearLever() {
  const s = P_().state;
  if (!s.spec) return;
  if (s.spec.gear === 'fixed') return;
  if (s.onGround && s.gearDown) { P_().api.say('The gear cannot come up on the ground', 'amber'); return; }
  s.gearDown = !s.gearDown;
}

// ---------- each frame ----------
const pits = {};
let pit = null;
const camera = new THREE.PerspectiveCamera(55, 1, 0.02, 20);
camera.up.set(0, 0, 1);
let paintedAt = 0, panelsAt = 0, drawnAt = 0;

// The standby instrument (ISIS): attitude, speed and altitude in one small round-cornered picture.
function isis(c, W, H, st) {
  c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H);
  c.save(); c.translate(W / 2, H / 2); c.rotate(-(st.phi || 0) * Math.PI / 180);
  const hy = (st.theta || 0) * 4;
  c.fillStyle = '#2f7dd1'; c.fillRect(-W, -2 * H + hy, 2 * W, 2 * H);
  c.fillStyle = '#7a4b22'; c.fillRect(-W, hy, 2 * W, 2 * H);
  c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(-W, hy); c.lineTo(W, hy); c.stroke();
  c.restore();
  c.strokeStyle = '#ffd60a'; c.lineWidth = 6; c.beginPath(); c.moveTo(W * 0.3, H / 2); c.lineTo(W * 0.43, H / 2); c.moveTo(W * 0.57, H / 2); c.lineTo(W * 0.7, H / 2); c.stroke();
  c.fillStyle = 'rgba(0,0,0,0.6)'; c.fillRect(0, 0, W * 0.22, H); c.fillRect(W * 0.78, 0, W * 0.22, H);
  c.fillStyle = '#e8eef8'; c.font = '600 26px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(String(Math.round((st.V || 0) / 0.514444)), W * 0.11, H / 2);
  c.font = '600 20px system-ui, sans-serif';
  c.fillText(String(Math.round((st.h || 0) / 0.3048 / 10) * 10), W * 0.89, H / 2);
}
// The A350's second standby instrument, the standby navigation display: a compass rose, the heading at its top.
function isnd(c, W, H, st) {
  c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H);
  const h = (((st.psi || 0) % 360) + 360) % 360, r = W * 0.38, cy = H * 0.55;
  c.save(); c.translate(W / 2, cy); c.strokeStyle = c.fillStyle = '#e8eef8'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '600 20px system-ui, sans-serif';
  c.lineWidth = 2; c.beginPath(); c.arc(0, 0, r, 0, 7); c.stroke();
  for (let k = 0; k < 36; k++) { c.save(); c.rotate((k * 10 - h) * Math.PI / 180); c.beginPath(); c.moveTo(0, -r); c.lineTo(0, -r + (k % 3 ? 8 : 14)); c.stroke(); if (k % 3 === 0) c.fillText(String(k), 0, -r + 27); c.restore(); }
  c.restore();
  c.strokeStyle = '#ffd60a'; c.lineWidth = 5; c.beginPath(); c.moveTo(W / 2, cy - r - 12); c.lineTo(W / 2, cy - r + 10); c.moveTo(W / 2, cy - 22); c.lineTo(W / 2, cy + 26); c.moveTo(W / 2 - 24, cy); c.lineTo(W / 2 + 24, cy); c.moveTo(W / 2 - 10, cy + 20); c.lineTo(W / 2 + 10, cy + 20); c.stroke();
  c.fillStyle = '#30d158'; c.font = '600 18px system-ui, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(`${String(Math.round(h) % 360).padStart(3, '0')}°`, 8, 16);
}
// The A350's two standby instruments with what their keys set (src/a350sys.js): the horizon (0) or the compass (1), or the
// other way round (DISPLAY CYCLE), their bugs, landing scales, altimeter setting and brightness, ten seconds dark on RST.
function standby(c, W, H, st, k0) {
  const Q = X5(), k = Q && Q.X.swap ? 1 - k0 : k0;
  if (!Q) { (k ? isnd : isis)(c, W, H, st); return; }
  const f = Q.X.sfd[k], off = Q.X.t[`sfd${k0}`] || 0, f2 = Q.X.sfd[k0];
  if (off > 0) { c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H); c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '600 26px system-ui, sans-serif'; c.fillStyle = '#ffb000'; c.fillText(`${k ? 'HDG' : 'ATT'} ${Math.ceil(off)} S`, W / 2, H / 2); }
  else {
    const alt = st.h + (f.std ? 0 : f.set) * 8.23; // (a hectopascal: 27 ft)
    (k ? isnd : isis)(c, W, H, k ? { ...st, psi: Q.heading(st.psi || 0) } : { ...st, h: alt });
    c.textBaseline = 'middle'; c.textAlign = 'center'; const cyan = '#4fd6ff';
    if (!k) {
      c.font = '600 18px system-ui, sans-serif'; c.fillStyle = cyan; c.fillText(f.std ? 'STD' : `${1013 + f.set}`, W / 2, H - 14);
      if (f.bug) { const kt = (st.V || 0) / 0.514444, ft = alt / 0.3048, y1 = Math.max(12, Math.min(H - 12, H / 2 - (f.spd - kt) * 2)), y2 = Math.max(12, Math.min(H - 12, H / 2 - (f.alt - ft) * 0.05)); c.strokeStyle = cyan; c.lineWidth = f.pick ? 2 : 4; c.beginPath(); c.moveTo(0, y1); c.lineTo(W * 0.22, y1); c.stroke(); c.lineWidth = f.pick ? 4 : 2; c.beginPath(); c.moveTo(W * 0.78, y2); c.lineTo(W, y2); c.stroke(); c.font = '600 15px system-ui, sans-serif'; c.fillText(String(f.spd), W * 0.11, 14); c.fillText(String(f.alt), W * 0.89, 14); }
    } else if (f.bug) { const a = (f.hdg - Q.heading(st.psi || 0)) * Math.PI / 180, r = W * 0.38, cy = H * 0.55; c.save(); c.translate(W / 2, cy); c.rotate(a); c.fillStyle = cyan; c.beginPath(); c.moveTo(0, -r); c.lineTo(-8, -r - 14); c.lineTo(8, -r - 14); c.fill(); c.restore(); c.font = '600 18px system-ui, sans-serif'; c.fillText(String(f.hdg || 360).padStart(3, '0'), W - 26, 16); }
    if (f.ls) { const M = FM(), l = M && M.ils ? M.ils() : null, dots = (x, y, dx, dy) => { c.strokeStyle = '#e8eef8'; c.lineWidth = 1.5; for (const d of [-2, -1, 1, 2]) { c.beginPath(); c.arc(x + d * dx, y + d * dy, 3, 0, 7); c.stroke(); } }; dots(W / 2, H - 32, 20, 0); dots(W * 0.74, H / 2, 0, 20); c.fillStyle = '#ff6ef2'; const lim = (v) => Math.max(-2.3, Math.min(2.3, v)); if (l) { const x = W / 2 + lim(-l.loc / 0.8) * 20; c.fillRect(x - 5, H - 37, 10, 10); if (l.gs != null) c.fillRect(W * 0.74 - 5, H / 2 + lim(l.gs / 0.35) * 20 - 5, 10, 10); } }
  }
  if (f2.brt < 0.99) { c.fillStyle = `rgba(0,0,0,${(1 - f2.brt) * 0.9})`; c.fillRect(0, 0, W, H); }
}
// The A340-300's standby instruments: three round electromechanical ones, the horizon over the airspeed and the
// altimeter (the ISIS replaced them on the later A330s and A340s).
function stby3(c, W, H, st) {
  c.fillStyle = '#101214'; c.fillRect(0, 0, W, H);
  const dial = (x, y, r) => {
    c.fillStyle = '#2a2d31'; c.beginPath(); c.arc(x, y, r + 5, 0, 7); c.fill();
    c.fillStyle = '#060708'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
  };
  const ticks = (x, y, r, n, every, label) => {
    c.strokeStyle = '#e8eef8'; c.fillStyle = '#e8eef8'; c.font = `600 ${Math.round(r * 0.2)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 - Math.PI / 2, big = k % every === 0;
      c.lineWidth = big ? 2.5 : 1.2;
      c.beginPath(); c.moveTo(x + Math.cos(a) * r * (big ? 0.8 : 0.88), y + Math.sin(a) * r * (big ? 0.8 : 0.88)); c.lineTo(x + Math.cos(a) * r * 0.97, y + Math.sin(a) * r * 0.97); c.stroke();
      if (big && label) c.fillText(label(k / every), x + Math.cos(a) * r * 0.64, y + Math.sin(a) * r * 0.64);
    }
  };
  const needle = (x, y, r, a, w = 3, col = '#f4f6f8') => { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a - Math.PI / 2) * r, y + Math.sin(a - Math.PI / 2) * r); c.stroke(); };
  // the horizon
  const hx = W / 2, hy = H * 0.29, hr = W * 0.24;
  dial(hx, hy, hr);
  c.save(); c.beginPath(); c.arc(hx, hy, hr, 0, 7); c.clip();
  c.translate(hx, hy); c.rotate(-(st.phi || 0) * Math.PI / 180);
  const py = (st.theta || 0) * hr / 25;
  c.fillStyle = '#2b6fb6'; c.fillRect(-hr, -2 * hr + py, 2 * hr, 2 * hr);
  c.fillStyle = '#5a3a1e'; c.fillRect(-hr, py, 2 * hr, 2 * hr);
  c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(-hr, py); c.lineTo(hr, py); c.stroke();
  for (const d of [-10, 10, 20]) { const y = py - d * hr / 25; c.beginPath(); c.moveTo(-hr * 0.2, y); c.lineTo(hr * 0.2, y); c.stroke(); }
  c.restore();
  c.strokeStyle = '#ffb000'; c.lineWidth = 5; c.beginPath(); c.moveTo(hx - hr * 0.6, hy); c.lineTo(hx - hr * 0.18, hy); c.moveTo(hx + hr * 0.18, hy); c.lineTo(hx + hr * 0.6, hy); c.stroke();
  c.fillStyle = '#ffb000'; c.beginPath(); c.arc(hx, hy, 4, 0, 7); c.fill();
  // the airspeed (knots: 60 at the top … 400 round once)
  const kt = (st.V || 0) / 0.514444, ax = W * 0.26, ay = H * 0.76, ar = W * 0.2;
  dial(ax, ay, ar); ticks(ax, ay, ar, 34, 2, (k) => (k % 2 ? '' : String(60 + k * 20)));
  needle(ax, ay, ar * 0.85, (Math.max(60, Math.min(400, kt)) - 60) / 340 * Math.PI * 2);
  c.fillStyle = '#9aa1aa'; c.font = '600 11px system-ui, sans-serif'; c.fillText('KNOTS', ax, ay + ar * 0.42);
  // the altimeter (one turn a thousand feet, the thousands in a window)
  const ft = (st.h || 0) / 0.3048, lx = W * 0.74, ly = H * 0.76, lr = W * 0.2;
  dial(lx, ly, lr); ticks(lx, ly, lr, 50, 5, (k) => String(k));
  c.fillStyle = '#000'; c.fillRect(lx - lr * 0.42, ly + lr * 0.2, lr * 0.84, lr * 0.3);
  c.fillStyle = '#e8eef8'; c.font = `600 ${Math.round(lr * 0.24)}px ui-monospace, monospace`; c.fillText(String(Math.floor(Math.max(0, ft) / 1000)).padStart(2, '0'), lx, ly + lr * 0.36);
  needle(lx, ly, lr * 0.85, ((((ft % 1000) + 1000) % 1000) / 1000) * Math.PI * 2);
  c.fillStyle = '#9aa1aa'; c.font = '600 11px system-ui, sans-serif'; c.fillText('ALT', lx, ly - lr * 0.4);
}
// A CRT screen's look (the A340-300's): its scan lines, the corners darker, the glass's own glow.
function crtLook(c, W, H) {
  c.save();
  c.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 0; y < H; y += 3) c.fillRect(0, y, W, 1);
  const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.74);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.5)');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = 'rgba(16,26,34,0.5)'; c.fillRect(0, 0, W, H);
  c.restore();
}

// ---------- the airport round the aircraft: the taxi camera's picture and the airport map (OANS) ----------
// The nearest airport's real layout (the game's FG.layouts: aprons, taxiways, stands, buildings) and runways, in
// metres ahead (y) and right (x) of the aircraft.
let groundAt = 0, groundNow = null;
function groundOf(P) {
  const s = P.state, G = FG.game, now = performance.now();
  if (now - groundAt < 2000) return groundNow;
  groundAt = now; groundNow = null;
  if (!G || !G.airportByCode) return null;
  let best = null, bd = 1e9;
  for (const a of Object.values(G.airportByCode)) {
    if (Math.abs(a.lat - s.lat) > 0.12 || Math.abs(a.lon - s.lon) > 0.2) continue;
    const d = G.distanceKm({ lat: s.lat, lon: s.lon }, a);
    if (d < bd) { bd = d; best = a; }
  }
  if (!best || bd > 10) return null;
  groundNow = { code: best.code, lay: FG.layouts ? FG.layouts.get(best.code) : null, rws: G.airportRunways(best.code) || [] };
  return groundNow;
}
// (lat, lon) → [x right, y ahead] metres from the aircraft
function localXY(s) {
  const cosL = Math.cos(s.lat * Math.PI / 180), ps = (s.psi || 0) * Math.PI / 180, cp = Math.cos(ps), sp = Math.sin(ps);
  return (lat, lon) => { const e = (lon - s.lon) * 111320 * cosL, n = (lat - s.lat) * 111320; return [e * cp - n * sp, n * cp + e * sp]; };
}
// a polyline's pavement as quads either side of it (w metres wide)
function stripes(pts, w) {
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = (-(y1 - y0) / l) * w / 2, ny = ((x1 - x0) / l) * w / 2;
    out.push([[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny]]);
  }
  return out;
}
// The aircraft's own measures: length, span, fuselage diameter; the nose gear and the main gear (y ahead of its middle).
function bodyOf(P) {
  const s = P.state, look = (FG.data && FG.data.looks && FG.data.looks[s.type]) || {};
  const len = look.len || 60, span = look.span || 60, dia = look.dia || 5.6, wb = (s.spec && s.spec.wheelbase) || len * 0.45;
  const noseGear = len / 2 - 0.075 * len;
  return { len, span, dia, nose: len / 2, noseGear, main: noseGear - wb, track: Math.min(12, span * 0.17) };
}
// The ground (aprons, runways, taxiways with their centre lines) through a drawing function's project(x, y, z).
function drawGround(c, P, project, { plan = false, near = 0.3 } = {}) {
  const g = groundOf(P), s = P.state;
  if (!g) return null;
  const xy = localXY(s);
  // a polygon on the ground (z = 0) cut at the camera's near plane, then filled
  const poly = (pts, fill, stroke, lw = 1) => {
    const q = project.clip ? project.clip(pts.map(([x, y]) => [x, y, 0]), near) : pts.map(([x, y]) => [x, y, 0]);
    if (q.length < 2) return;
    c.beginPath();
    q.forEach((p, i) => { const [u, v] = project(p); if (i) c.lineTo(u, v); else c.moveTo(u, v); });
    if (fill) { c.closePath(); c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
  };
  const line = (pts, col, lw, dash) => {
    c.setLineDash(dash || []);
    for (let i = 1; i < pts.length; i++) {
      const q = project.clip ? project.clip([[...pts[i - 1], 0], [...pts[i], 0]], near, true) : [[...pts[i - 1], 0], [...pts[i], 0]];
      if (q.length < 2) continue;
      const [a, b] = [project(q[0]), project(q[1])];
      c.strokeStyle = col; c.lineWidth = lw; c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
    }
    c.setLineDash([]);
  };
  // (in reach: a side of it passes within `far` of the aircraft; a runway's ends can both be kilometres away)
  const far = plan ? 12000 : 900;
  const segNear = ([x0, y0], [x1, y1]) => {
    const dx = x1 - x0, dy = y1 - y0, t = Math.max(0, Math.min(1, -(x0 * dx + y0 * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x0 + dx * t, y0 + dy * t) < far;
  };
  const inReach = (pts) => pts.some((p, i) => (i ? segNear(pts[i - 1], p) : pts.length === 1 && Math.hypot(p[0], p[1]) < far));
  const L = g.lay;
  if (L) {
    for (const r of L.aprons || []) { const p = r.map(([la, lo]) => xy(la, lo)); if (inReach(p)) poly(p, '#3b4047'); }
    for (const w of L.taxiways || []) { const p = w.map(([la, lo]) => xy(la, lo)); if (inReach(p)) for (const q of stripes(p, 23)) poly(q, '#454a52'); }
  }
  for (const r of g.rws) {
    const a = xy(r[0], r[1]), b = xy(r[2], r[3]);
    if (!inReach([a, b])) continue;
    for (const q of stripes([a, b], r[4] || 45)) poly(q, '#55595f', '#d8dde3', plan ? 1 : 1.5);
    line([a, b], '#f2f4f6', plan ? 1.5 : 2, plan ? [8, 8] : [14, 10]);
  }
  if (L) {
    for (const w of L.taxiways || []) { const p = w.map(([la, lo]) => xy(la, lo)); if (inReach(p)) line(p, '#e8c547', plan ? 1.5 : 2.5); }
    if (plan) {
      for (const r of L.terminals || []) { const p = r.map(([la, lo]) => xy(la, lo)); if (inReach(p)) poly(p, '#3e6f8f', '#7fb0cf', 1); }
      for (const r of L.hangars || []) { const p = r.map(([la, lo]) => xy(la, lo)); if (inReach(p)) poly(p, '#3a5566', '#6d8fa3', 1); }
    }
  }
  return g;
}
// The A340-600's TAXI CAMERA on the SD: the fin camera looking ahead over the fuselage (the nose and the main gear's
// wheels marked over the ground), and the camera under the fuselage looking down at the nose wheel.
function taxiCamScreen(c, W, H, P) {
  const B = bodyOf(P);
  c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H);
  const pane = (x0, y0, w, h, cam, pitchDeg, fovDeg, parts, title) => {
    c.save(); c.beginPath(); c.rect(x0, y0, w, h); c.clip();
    c.fillStyle = '#26302a'; c.fillRect(x0, y0, w, h); // (grass)
    const a = pitchDeg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), f = (h / 2) / Math.tan(fovDeg * Math.PI / 360);
    const depth = (p) => (p[1] - cam[1]) * ca - (p[2] - cam[2]) * sa;
    const project = (p) => {
      const dx = p[0] - cam[0], dy = p[1] - cam[1], dz = p[2] - cam[2];
      const zc = Math.max(0.05, dy * ca - dz * sa), up = dy * sa + dz * ca;
      return [x0 + w / 2 + (dx / zc) * f, y0 + h / 2 - (up / zc) * f];
    };
    // (Sutherland–Hodgman against the near plane; `open`: a line, not a polygon)
    project.clip = (pts, near, open) => {
      const out = [], n = pts.length;
      for (let i = 0; i < (open ? n - 1 : n); i++) {
        const p = pts[i], q = pts[(i + 1) % n], dp = depth(p) - near, dq = depth(q) - near;
        if (dp >= 0 && (open ? i === 0 : true)) out.push(p);
        if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]); }
        if (open && dq >= 0) out.push(q);
      }
      return out;
    };
    drawGround(c, P, project, { near: 0.5 });
    const shape = (pts, fill, stroke) => {
      const q = project.clip(pts, 0.5);
      if (q.length < 3) return;
      c.beginPath(); q.forEach((p, i) => { const [u, v] = project(p); if (i) c.lineTo(u, v); else c.moveTo(u, v); }); c.closePath();
      if (fill) { c.fillStyle = fill; c.fill(); }
      if (stroke) { c.strokeStyle = stroke; c.lineWidth = 2; c.stroke(); }
    };
    parts(shape, project);
    c.restore();
    c.fillStyle = '#e8eef8'; c.font = `600 ${Math.round(H * 0.035)}px system-ui, sans-serif`; c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillText(title, x0 + 8, y0 + 6);
    c.strokeStyle = '#6d7480'; c.lineWidth = 2; c.strokeRect(x0 + 1, y0 + 1, w - 2, h - 2);
  };
  const r = B.dia / 2, zc = 0.9 + r; // (the fuselage's centre: its belly about 0.9 m up)
  // the fin camera: ahead and down over the fuselage
  pane(0, 0, W, H * 0.6, [0, -B.len * 0.36, zc + r + 7.5], 19, 54, (shape, project) => {
    const y0 = -B.len * 0.36 + 4;
    shape([[-r * 0.8, y0, zc + r], [r * 0.8, y0, zc + r], [r * 0.7, B.nose - 6, zc + r * 0.8], [0, B.nose, zc], [-r * 0.7, B.nose - 6, zc + r * 0.8]], '#d9dde2', '#9aa1aa');
    for (const sd of [-1, 1]) {
      const wy = B.main + 8;
      shape([[sd * r, wy, zc - 0.6], [sd * B.span / 2, wy - B.span * 0.33, zc + 0.8], [sd * B.span / 2, wy - B.span * 0.33 - 3, zc + 0.8], [sd * r, wy - 13, zc - 0.6]], '#c4c9cf', '#8d949c');
    }
    // the guides: the nose wheel and the main gear's outer wheels, projected to the ground (cyan) and where the nose is
    c.strokeStyle = '#4fd6ff'; c.lineWidth = 2;
    for (const x of [-B.track / 2 - 0.7, B.track / 2 + 0.7]) {
      const a = project([x, B.main, 0]), b = project([x, B.main + 60, 0]);
      c.setLineDash([6, 6]); c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); c.setLineDash([]);
    }
    const n = project([0, B.noseGear, 0]);
    c.fillStyle = '#4fd6ff'; c.beginPath(); c.arc(n[0], n[1], 5, 0, 7); c.fill();
  }, 'FIN CAMERA');
  // under the fuselage, behind the nose gear, looking down at it
  pane(0, H * 0.6, W, H * 0.4, [0, B.noseGear - 4.5, 1.9], 40, 62, (shape) => {
    for (const x of [-0.45, 0.45]) shape([[x - 0.2, B.noseGear - 0.6, 0.02], [x + 0.2, B.noseGear - 0.6, 0.02], [x + 0.2, B.noseGear + 0.6, 0.02], [x - 0.2, B.noseGear + 0.6, 0.02]], '#111315', '#555b62');
    shape([[-0.08, B.noseGear - 0.5, 1.3], [0.08, B.noseGear - 0.5, 1.3], [0.08, B.noseGear + 0.2, 0.4], [-0.08, B.noseGear + 0.2, 0.4]], '#9aa1aa');
  }, 'NOSE GEAR');
  if (!groundOf(P)) { c.fillStyle = '#ffb000'; c.textAlign = 'center'; c.fillText('NO AIRPORT DATA', W / 2, H * 0.3); }
}
// The A350's VIDEO: the camera on the fin: the taxi cameras' picture on the ground, in the air the horizon, the sky's
// colour and the fuselage under it (LANDSCAPE CAMERA on the overhead switches it).
function videoScreen(c, W, H, P) {
  const st = P.state, Q = X5(), brt = Q.val('ped.eng-ecam.video-brt');
  if (!Q.val('ovh.cabin.commercial')) { c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H); c.font = `600 ${Math.round(H * 0.045)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#ffb000'; c.fillText('CAMERA OFF', W / 2, H * 0.45); c.fillStyle = '#8d96a0'; c.fillText('OVHD: LANDSCAPE CAMERA', W / 2, H * 0.53); return; }
  if (st.onGround) taxiCamScreen(c, W, H, P);
  else {
    const B = bodyOf(P), G = FG.game, d = G && G.daylight ? G.daylight(st.lat, st.lon, G.state.time) : 1, w = SYS() && SYS().wx ? SYS().wx() : null, dull = w ? w.cover * 0.6 : 0.2, mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k)), rgb = (v) => `rgb(${v.join()})`;
    const sky = mix(mix([8, 12, 26], [84, 142, 206], d), [120, 128, 138], dull * d), low = mix(mix([14, 18, 30], [196, 214, 230], d), [150, 155, 160], dull * d), land = mix([8, 10, 9], [84, 100, 66], d);
    c.save(); c.beginPath(); c.rect(0, 0, W, H); c.clip(); c.translate(W / 2, H * 0.42); c.rotate(-(st.phi || 0) * Math.PI / 180);
    const hy = (st.theta || 0) * H / 55 - H * 0.10, g = c.createLinearGradient(0, hy - H * 0.8, 0, hy); g.addColorStop(0, rgb(sky)); g.addColorStop(1, rgb(low)); c.fillStyle = g; c.fillRect(-W * 2, -H * 2, W * 4, H * 2 + hy); const q = c.createLinearGradient(0, hy, 0, hy + H * 0.9); q.addColorStop(0, rgb(mix(land, low, 0.55))); q.addColorStop(1, rgb(land)); c.fillStyle = q; c.fillRect(-W * 2, hy, W * 4, H * 3); c.restore();
    // (the aircraft from its fin: the fuselage ahead, the wings)
    const lit = (k) => rgb(mix([18, 20, 24], [214, 219, 224], Math.max(0.08, d) * k)); const f = Math.max(-0.3, Math.min(0.3, ((st.load || 1) - 1) * 0.2));
    c.fillStyle = lit(0.86); for (const q2 of [-1, 1]) { c.beginPath(); c.moveTo(W / 2 + q2 * W * 0.07, H * 0.66); c.lineTo(W / 2 + q2 * W * 0.52, H * (0.80 - 0.05 * f)); c.lineTo(W / 2 + q2 * W * 0.52, H * (0.835 - 0.05 * f)); c.lineTo(W / 2 + q2 * W * 0.09, H * 0.80); c.fill(); }
    c.fillStyle = lit(1); c.beginPath(); c.moveTo(W / 2 - W * 0.028, H * 0.52); c.quadraticCurveTo(W / 2, H * 0.485, W / 2 + W * 0.028, H * 0.52); c.lineTo(W / 2 + W * 0.13, H); c.lineTo(W / 2 - W * 0.13, H); c.fill();
    c.fillStyle = 'rgba(0,0,0,.18)'; c.beginPath(); c.moveTo(W / 2 + W * 0.008, H * 0.50); c.lineTo(W / 2 + W * 0.028, H * 0.52); c.lineTo(W / 2 + W * 0.13, H); c.lineTo(W / 2 + W * 0.05, H); c.fill(); void B;
    c.font = `600 ${Math.round(H * 0.035)}px system-ui, sans-serif`; c.fillStyle = '#e8eef8'; c.textAlign = 'left'; c.textBaseline = 'top'; c.fillText('FIN CAMERA', 8, 6);
  }
  if (brt < 0.98) { c.fillStyle = `rgba(0,0,0,${(1 - brt) * 0.85})`; c.fillRect(0, 0, W, H); }
}
// The A330neo's OANS button: the airport map (src/oans.js) on both NDs at its trackball's range, whatever their
// RANGE knobs say; each ND heading up or north up as its MODE knob says.
function oansScreen(c, W, H, P, side) {
  const sys = SYS(), X = sys && sys.S.misc, M = FM();
  const nd = (M && M.F.nds && M.F.nds[side]) || { mode: 'ARC' };
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  const k = Math.min(W, H) / 324;
  c.save(); c.translate((W - 324 * k) / 2, (H - 324 * k) / 2); c.scale(k, k);
  FG.oans.draw(c, { mode: nd.mode, range: (X && X.oansRange) || 1 }, side);
  c.restore();
}

// The information systems (OIS) beside each pilot, the A350's outer screens: a row of tabs at the bottom (a click
// picks one; the top of these screens is under the glareshield's lip from the seats) and
//   - MAP: the A320's navigation map (src/fmgc.js drawNd, the airport map under 10 NM: src/oans.js) with its own
//     settings beside it, apart from the pilot's ND: RANGE − / +, ARC · ROSE · PLAN, the airport map (AIRPORT), one
//     of CSTR WPT VOR.D NDB ARPT, TERR (the terrain; not on the north-up PLAN), and = ND (the pilot's ND as this);
//   - T.O PERF, LDG PERF: the flight's papers; CHECKLIST: the checklists.
const OIS_TABS = ['MAP', 'T.O PERF', 'LDG PERF', 'CHECKLIST'];
const OIS_RANGES = [0.2, 0.5, 1, 2, 5, 10, 20, 40, 80, 160, 320];
const OIS_TOP = 0.21; // (the part of the screen kept clear at its top)
if (FG.a350) FG.a350.oisNext = (side) => { const o = oisSt[side]; o.tab = OIS_TABS[(OIS_TABS.indexOf(o.tab) + 1) % OIS_TABS.length]; }; // (the keyboards' OIS key)
if (FG.a350) FG.a350.checklist = (side) => { oisSt[side].tab = 'CHECKLIST'; }; // (the keyboards' C/L MENU key)
const oisSt = (FG.a350 || {}).ois = [0, 1].map(() => ({ tab: 'MAP', terr: false, nd: { mode: 'PLAN', range: 10, zoom: 1, arpt: true, opt: 'ARPT', needle: ['OFF', 'OFF'] } }));
function oisRange(o, d) {
  const k = OIS_RANGES.findIndex((r) => r >= o.nd.range - 1e-6);
  const to = OIS_RANGES[Math.max(0, Math.min(OIS_RANGES.length - 1, (k < 0 ? 7 : k) + d))];
  o.nd.range = to;
  if (to < 10) o.nd.zoom = to;
}
// the buttons of one OIS (canvas pixels): its tabs, and on MAP the settings
function oisButtons(W, H, side) {
  const o = oisSt[side], nd = o.nd, b = [];
  const th = H * 0.1, tw = W / OIS_TABS.length, top = H * OIS_TOP;
  OIS_TABS.forEach((t, i) => b.push({ x: i * tw + 4, y: H - th + 4, w: tw - 8, h: th - 8, label: t, on: o.tab === t, tab: true,
    click: () => { o.tab = t; }, tip: t === 'MAP' ? 'OIS: the map, with its own settings' : `OIS: ${t}` }));
  if (o.tab !== 'MAP') return b;
  const x0 = W * 0.715, cw = W - x0 - 8, rh = (H - th - top - 4) / 7, y = (r) => top + r * rh;
  const add = (r, x, w, label, on, click, tip) => b.push({ x, y: y(r) + 3, w, h: rh - 6, label, on, click, tip });
  const third = (cw - 8) / 3;
  add(0, x0, third, '−', false, () => oisRange(o, -1), 'Map range: closer (under 10 NM: the airport map)');
  b.push({ x: x0 + third + 4, y: y(0) + 3, w: third, h: rh - 6, label: nd.range < 10 ? `${nd.range}` : `${nd.range}`, on: false, readout: true });
  add(0, x0 + 2 * (third + 4), third, '+', false, () => oisRange(o, 1), 'Map range: further');
  ['ARC', 'ROSE', 'PLAN'].forEach((m, i) => add(1, x0 + i * (third + 4), third, m, nd.mode === m, () => { nd.mode = m; }, `Map: ${m === 'PLAN' ? 'north up round the aircraft' : m === 'ARC' ? 'heading up, ahead' : 'heading up, all round'}`));
  add(2, x0, cw, 'AIRPORT', nd.range < 10, () => { if (nd.range < 10) nd.range = 10; else nd.range = nd.zoom || 1; }, 'The airport map (OANS): aprons, taxiways, stands; again: back to the map');
  ['CSTR', 'WPT', 'VOR.D', 'NDB', 'ARPT'].forEach((k, i) => add(3 + Math.floor(i / 2), x0 + (i % 2) * (cw / 2 + 2), cw / 2 - 2, k, nd.opt === k,
    () => { nd.opt = nd.opt === k ? null : k; nd.arpt = nd.opt === 'ARPT'; }, { CSTR: 'The flight plan\'s altitude constraints', WPT: 'Waypoints round about', 'VOR.D': 'VORs and DMEs', NDB: 'NDBs', ARPT: 'Airports' }[k]));
  add(5, x0 + cw / 2 + 2, cw / 2 - 2, 'TERR', o.terr, () => { o.terr = !o.terr; }, 'The terrain on the map (in ARC and ROSE)');
  add(6, x0, cw, '= ND', false, () => { const M = FM(), src = M && M.F.nds && M.F.nds[side]; if (src) { Object.assign(nd, JSON.parse(JSON.stringify(src))); const y2 = SYS(); o.terr = !!(y2 && y2.S.misc && y2.S.misc.terrNd[side]); } }, 'Take the settings of this pilot\'s ND');
  return b;
}
function ois(c, W, H, st, side) {
  const Q = X5(), v = Q ? Q.view.ois(side) : null;
  if (v && v.efb) { oisTablet(c, W, H, side); return; } // (OIS at EFB: what the tablet shows)
  if (v) side = v.from; // (VIEW OFFSIDE: the other pilot's)
  const o = oisSt[side];
  c.fillStyle = '#0b1016'; c.fillRect(0, 0, W, H);
  c.textBaseline = 'middle'; c.textAlign = 'center';
  const fs = Math.round(H * 0.042);
  for (const k of oisButtons(W, H, side)) {
    c.fillStyle = k.readout ? '#05080c' : k.on ? '#2b5f8f' : k.tab ? '#16202b' : '#1b2633';
    c.fillRect(k.x, k.y, k.w, k.h);
    if (!k.tab && !k.readout) { c.strokeStyle = k.on ? '#6fc8ff' : '#33465a'; c.lineWidth = 2; c.strokeRect(k.x + 1, k.y + 1, k.w - 2, k.h - 2); }
    c.font = `600 ${k.readout ? Math.round(fs * 1.1) : fs}px system-ui, sans-serif`;
    c.fillStyle = k.readout ? '#3ccfff' : k.on ? '#ffffff' : '#9fb4c8';
    c.fillText(k.readout ? `${k.label} NM` : k.label, k.x + k.w / 2, k.y + k.h / 2 + 1);
  }
  const th = H * 0.1, top = H * OIS_TOP;
  c.font = `600 ${Math.round(fs * 0.9)}px system-ui, sans-serif`; c.fillStyle = '#5f7a94'; c.textAlign = 'left';
  c.fillText(side ? 'OIS · F/O' : 'OIS · CAPT', W * 0.03, top * 0.55); c.textAlign = 'center';
  if (o.tab === 'MAP') {
    // the map: the A320's ND drawing in its 324 × 324, scaled into the left part
    const S = Math.min(W * 0.70, H - th - top - 4), k = S / 324, x = (W * 0.705 - S) / 2, y = top + (H - th - top - 4 - S) / 2;
    const M = FM();
    c.save(); c.translate(x, y); c.scale(k, k);
    c.beginPath(); c.rect(0, 0, 324, 324); c.clip();
    c.fillStyle = '#000'; c.fillRect(0, 0, 324, 324);
    if (M && M.drawNd) M.drawNd(c, side, { nd: o.nd, terr: o.terr, slot: 2 + side });
    else { c.fillStyle = '#ffb000'; c.font = '600 16px system-ui, sans-serif'; c.fillText('MAP NOT AVAIL', 162, 162); }
    c.restore();
    return;
  }
  c.textAlign = 'left';
  const rows = o.tab === 'CHECKLIST'
    ? [['BEFORE START', '✓'], ['BEFORE TAKEOFF', st.onGround ? '…' : '✓'], ['AFTER TAKEOFF', st.onGround ? '' : '✓'], ['APPROACH', ''], ['LANDING', ''], ['PARKING', '']]
    : o.tab === 'LDG PERF'
      ? [['AIRCRAFT', st.name || 'A350'], ['LANDING WEIGHT', `${Math.round((st.mass || 0) / 1000)} t`], ['FLAPS', 'FULL'], ['VAPP', st.vr ? `${Math.round(st.vr * 0.93)} kt` : '—'], ['AUTOBRAKE', 'MED'], ['ALT', `${Math.round((st.h || 0) / 0.3048)} ft`]]
      : [['AIRCRAFT', st.name || 'A350'], ['WEIGHT', `${Math.round((st.mass || 0) / 1000)} t`], ['FLAPS', st.flaps || '1+F'], ['V1 / VR / V2', st.vr ? `${st.vr - 4} / ${st.vr} / ${st.vr + 8}` : '—'], ['THR', st.thr || 'TOGA'], ['ALT', `${Math.round((st.h || 0) / 0.3048)} ft`]];
  c.font = `${Math.round(H * 0.05)}px system-ui, sans-serif`;
  rows.forEach(([k, val], i) => {
    const yy = H * (0.2 + i * 0.115);
    c.fillStyle = '#16202b'; c.fillRect(W * 0.03, yy - H * 0.045, W * 0.94, H * 0.09);
    c.fillStyle = '#c9d6e2'; c.fillText(k, W * 0.06, yy);
    c.fillStyle = val === '✓' ? '#30d158' : '#4fd6ff'; c.textAlign = 'right'; c.fillText(val, W * 0.94, yy); c.textAlign = 'left';
  });
}
function oisTablet(c, W, H, side) {
  c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H);
  const t = tablet.canvas, y0 = H * OIS_TOP * 0.55, k = Math.min(W / 1200, (H - y0) / 836);
  if (t && X5().view.efb(side)) c.drawImage(t, (W - 1200 * k) / 2, y0, 1200 * k, 836 * k);
  else { c.font = `600 ${Math.round(H * 0.05)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#ffb000'; c.fillText('EFB NOT CONNECTED', W / 2, H / 2); }
}
// A click on an OIS: its button under the place clicked (the face's uv: u across, v up)
function oisPanel(side0, cv) {
  return {
    hit(uv) {
      const x = uv.x * cv.width, y = (1 - uv.y) * cv.height, v = X5() ? X5().view.ois(side0) : null, side = v ? v.from : side0;
      if (v && v.efb) { const y0 = cv.height * OIS_TOP * 0.55, q = Math.min(cv.width / 1200, (cv.height - y0) / 836), a = (x - (cv.width - 1200 * q) / 2) / (1200 * q), b = (y - y0) / (836 * q); return a > 0 && a < 1 && b > 0 && b < 1 && X5().view.efb(side0) ? { c: { tip: () => tipAt(a, b) || 'Tablet', click: () => tapTablet(a, b) }, fx: 0, fy: 0 } : null; }
      const k = oisButtons(cv.width, cv.height, side).find((q) => q.click && x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h);
      return k ? { c: { tip: k.tip, click: k.click }, fx: 0, fy: 0 } : null;
    },
    paint() { paintedAt = 0; },
  };
}
// The A350's lower screen: a multifunction display (MFD) for each pilot; CAPT or F/O OIS ON CENTER puts that information
// screen there instead. MAIL: the messages; NOTE: the pilot's own notes. FMS: the flight management pages (src/mcdu.js:
// the keyboards on the pedestal type into them, a click on a line's left or right half is its line select key). SURV:
// the transponder, TCAS and terrain warnings, their buttons to click. The keyboards' keys choose (src/a350panels.js).
const MFD_TOP = 0.115, MFD_TABS = [['FMS', 'FMS'], ['SURV', 'SURV'], ['MAIL', 'MAIL'], ['NOTE', 'NOTE']];
const MFD_TIPS = { FMS: 'the flight management pages', SURV: 'transponder, TCAS and terrain', MAIL: 'the messages from air traffic control and the airline', NOTE: 'your own notes, typed on the keyboard' };
const rad = () => { const x = SYS(); return x && x.S && x.S.radio ? x.S.radio.xpdr : null; };
const surv = () => { // [group, x, y, w, label, on, click, tip] (0 … 1 of a half)
  const X = rad(), y = SYS(), b = [];
  if (!X) return b;
  const put = (v, k) => () => y.set(k, v), row = (yy, list, on, k, tip) => list.forEach(([v, l], i) => b.push({ x: 0.36 + i * 0.205, y: yy, w: 0.195, label: l, on: on === v, click: put(v, k), tip: `${tip}: ${l}` }));
  row(0.17, [['AUTO', 'AUTO'], ['ON', 'ON'], ['STBY', 'STBY']], X.mode, 'xpdrMode', 'Transponder');
  row(0.25, [[1, 'ON'], [0, 'OFF']], X.alt ? 1 : 0, 'xpdrAlt', 'Altitude reporting');
  row(0.36, [['TA/RA', 'TA/RA'], ['TA', 'TA ONLY'], ['STBY', 'STBY']], X.tcas, 'tcas', 'TCAS');
  row(0.44, [['ALL', 'NORM'], ['ABV', 'ABV'], ['BLW', 'BLW']], X.traffic, 'traffic', 'Traffic shown');
  const G = gpwsCtl();
  [['TERR SYS', 'GPWS TERR'], ['GPWS', 'GPWS SYS'], ['G/S MODE', 'G/S MODE'], ['FLAP MODE', 'FLAP MODE']].forEach(([l, t], i) => { const q = G[t]; if (!q) return; const off = !!(q.bot && q.bot() && q.bot().on); b.push({ x: 0.36, y: 0.55 + i * 0.075, w: 0.195, label: off ? 'OFF' : 'ON', on: !off, click: () => q.click({ button: 0 }), tip: `${l}: on or off`, name: l }); });
  return b;
};
let gpwsAt = null;
const gpwsCtl = () => { if (!gpwsAt) { gpwsAt = {}; if (FG.panels && FG.panels.MODULES && FG.panels.MODULES.gpws) for (const q of FG.panels.MODULES.gpws({ kind: 'a350', nEng: 2 }).controls) for (const t of ['GPWS TERR', 'GPWS SYS', 'G/S MODE', 'FLAP MODE']) if (String(typeof q.tip === 'function' ? q.tip() : q.tip || '').startsWith(t)) gpwsAt[t] = q; } return gpwsAt; };
function mfd(c, W, H) {
  const A = FG.a350 || { mfd: ['FMS', 'SURV'] }, w = W / 2, Q = X5();
  if (Q && Q.X.oisCtr) { const s = P_().state; ois(c, W, H, { mass: s.mass, h: s.h, onGround: s.onGround, name: s.spec && s.spec.name, vr: s.spec && s.spec.vr }, Q.X.oisCtr - 1); return; }
  for (const side of [0, 1]) {
    c.save(); c.translate(side * w, 0); c.beginPath(); c.rect(0, 0, w, H); c.clip();
    c.fillStyle = '#0a0d11'; c.fillRect(0, 0, w, H);
    const fs = Math.round(H * 0.034), page = A.mfd[side], f = (k, b = 600) => { c.font = `${b} ${Math.round(k)}px system-ui, sans-serif`; };
    c.textBaseline = 'middle'; c.textAlign = 'center';
    // the bar with its menus
    c.fillStyle = '#59626d'; c.fillRect(0, 0, w, H * 0.05);
    f(fs); c.fillStyle = '#f2f5f8'; const fms = Q ? Q.view.fms(side) : { n: side + 1, ok: true };
    c.fillText(page === 'FMS' ? `FMS ${fms.n}` : page === 'MAIL' ? 'MAILBOX' : page === 'NOTE' ? 'NOTES' : 'SURV', w * 0.5, H * 0.026);
    MFD_TABS.forEach(([id, l], i) => { const x = w * (0.02 + i * 0.24), on = page === id; c.fillStyle = on ? '#0a0d11' : '#39414b'; c.fillRect(x, H * 0.056, w * 0.225, H * 0.048); c.strokeStyle = '#8d96a0'; c.lineWidth = 1.5; c.strokeRect(x, H * 0.056, w * 0.225, H * 0.048); c.fillStyle = on ? '#ffffff' : '#c3ccd5'; c.fillText(l, x + w * 0.1125, H * 0.081); });
    c.fillStyle = '#8d96a0'; c.fillRect(0, H * 0.106, w, 2);
    if (page === 'FMS' && !fms.ok) {
      f(fs * 1.4); c.fillStyle = '#ffb000'; c.fillText(`FMS ${fms.n} FAULT`, w / 2, H * 0.42); f(fs); c.fillStyle = '#4fd6ff'; c.fillText(`FMS SWITCH: BOTH ON ${fms.n === 1 ? 2 : 1}`, w / 2, H * 0.5);
    } else if (page === 'MAIL' || page === 'NOTE') {
      const X = Q ? Q.X : null, mono = (k, b = 600) => { c.font = `${b} ${Math.round(k)}px ui-monospace, Consolas, monospace`; }, x0 = w * 0.05, n = Math.floor((w * 0.9) / (fs * 0.9 * 0.602));
      c.textAlign = 'left'; let y = H * 0.155; const put = (t, col) => { mono(fs * 0.9); c.fillStyle = col; c.fillText(t, x0, y); y += fs * 1.25; };
      const fold = (t) => { const o = []; for (const row of String(t).split('\n')) { let l = ''; for (const q of row.split(' ')) { const z = l ? `${l} ${q}` : q; if (z.length > n && l) { o.push(l); l = q; } else l = z; while (l.length > n) { o.push(l.slice(0, n)); l = l.slice(n); } } o.push(l); } return o; };
      if (page === 'NOTE') { const l = fold(`${X ? X.note[side] : ''}${Math.floor(performance.now() / 500) % 2 ? '_' : ' '}`); if (X && !X.note[side]) { put('TYPE ON THE KEYBOARD', '#8d96a0'); put('NOTE PAD: BACK   ESC: CLEAR', '#8d96a0'); y += fs * 0.6; } l.slice(-18).forEach((t) => put(t, '#e8eef8')); }
      else if (!X || !X.mail.length) put('NO MESSAGE', '#30d158');
      else for (const m of X.mail) { if (y > H * 0.93) break; const hm = `${String(Math.floor((m.at % 1440) / 60)).padStart(2, '0')}${String(Math.floor(m.at % 60)).padStart(2, '0')}Z`; put(`${hm} ${m.from}`, m.from === 'ATC' ? '#4fd6ff' : '#30d158'); fold(m.text).forEach((t) => { if (y < H * 0.97) put(t, '#e8eef8'); }); y += fs * 0.5; }
    } else if (page === 'FMS') {
      if (FG.mcdu && FG.mcdu.draw) { c.save(); c.translate(0, H * MFD_TOP); FG.mcdu.draw(c, w, H * (1 - MFD_TOP)); c.restore(); }
      // (the box where the keyboard's words stand)
      const row = H * (1 - MFD_TOP) / 14.2, y = H * MFD_TOP + row * 13.05; c.strokeStyle = '#4fd6ff'; c.lineWidth = 1.5; c.strokeRect(w * 0.015, y, w * 0.97, row * 1.08);
    } else {
      f(fs * 0.95); c.textAlign = 'left'; c.fillStyle = '#e8eef8';
      for (const [t, y] of [['XPDR', 0.193], ['ALT RPTG', 0.273], ['TCAS', 0.383], ['TRAFFIC', 0.463], ['TAWS', 0.531]]) c.fillText(t, w * 0.04, H * y);
      const X = rad(); if (X) { c.textAlign = 'right'; c.fillStyle = '#30d158'; f(fs * 0.95); c.fillText(`SQWK ${X.code}`, w * 0.97, H * 0.135); }
      c.strokeStyle = '#59626d'; c.lineWidth = 1.5; for (const y of [0.315, 0.507]) { c.beginPath(); c.moveTo(w * 0.03, H * y); c.lineTo(w * 0.97, H * y); c.stroke(); }
      for (const k of surv()) {
        const x = k.x * w, y = k.y * H, bw = k.w * w, bh = H * 0.052;
        c.fillStyle = k.on ? '#123a24' : '#1d242c'; c.fillRect(x, y, bw, bh); c.strokeStyle = k.on ? '#30d158' : '#59626d'; c.lineWidth = 2; c.strokeRect(x, y, bw, bh);
        c.textAlign = 'center'; f(fs * 0.86); c.fillStyle = k.on ? '#5fe388' : '#c3ccd5'; c.fillText(k.label, x + bw / 2, y + bh / 2 + 1);
        if (k.name) { c.textAlign = 'left'; f(fs * 0.86); c.fillStyle = '#c3ccd5'; c.fillText(k.name, w * 0.08, y + bh / 2 + 1); }
      }
    }
    c.restore();
  }
  c.fillStyle = '#1a1d21'; c.fillRect(W / 2 - 2, 0, 4, H);
}
function mfdPanel(cv) {
  return {
    hit(uv) {
      const A = FG.a350, W = cv.width, H = cv.height, side = uv.x < 0.5 ? 0 : 1, x = (uv.x * 2) % 1, y = 1 - uv.y;
      if (!A) return null;
      const say = (tip, click) => ({ c: { tip, click: () => { click(); paintedAt = 0; } }, fx: 0, fy: 0 });
      void W; void H;
      if (X5() && X5().X.oisCtr) return oisPanel(X5().X.oisCtr - 1, cv).hit(uv);
      if (y > 0.05 && y < 0.106) { const i = Math.floor((x - 0.02) / 0.24); return MFD_TABS[i] ? say(`MFD: ${MFD_TIPS[MFD_TABS[i][0]]}`, () => { A.mfd[side] = MFD_TABS[i][0]; if (MFD_TABS[i][0] === 'MAIL' && X5()) for (const m of X5().X.mail) m.ack = 1; }) : null; }
      if (A.mfd[side] === 'SURV') { const k = surv().find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + 0.052); return k ? say(k.tip, k.click) : null; }
      if (A.mfd[side] !== 'FMS') return null;
      // (the page's six pairs of lines: src/mcdu.js draw)
      const row = (y - MFD_TOP) / (1 - MFD_TOP) * 14.2, n = Math.floor((row - 1.25) / 2) + 1;
      return n >= 1 && n <= 6 ? say(`Flight management: line ${n}, ${x < 0.5 ? 'left' : 'right'}`, () => { if (FG.mcdu) FG.mcdu.press('lsk', `${x < 0.5 ? 'L' : 'R'}${n}`); }) : null;
    },
    paint() { paintedAt = 0; },
  };
}
// The PFD with the FMA above it (the FMGC's), in W × H.
function pfdScreen(c, W, H, P, side = 0) {
  const Q = X5();
  P.state.pfdOf = Q ? { vv: Q.view.vv(side), metric: Q.view.metric(), ls: Q.view.ils() } : null; // (what this side's EFIS panel shows on it: src/pilot.js pfd)
  c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H);
  const M = FM();
  const h = M ? 48 + 270 : 270, k = Math.min(W / 400, H / h);
  c.save(); c.translate((W - 400 * k) / 2, (H - h * k) / 2); c.scale(k, k);
  if (M) { M.drawFma(c); c.translate(0, 48); }
  c.restore();
  // (the PFD itself through FG.pilot.panel, into the part under the FMA)
  c.save(); c.translate(0, M ? (H - h * k) / 2 + 48 * k : 0); P.panel(c, 'pfd', W, M ? 270 * k : H); c.restore();
  P.state.pfdOf = null;
}
// The A350's own switches (src/a350sys.js), when its deck is the one flown.
const X5 = () => (FG.a350sys && FG.a350sys.on ? FG.a350sys : null);
// The ND: the FMGC's (flight plan, modes, ranges) when it is on, else the plain one.
function ndScreen(c, W, H, P, side = 0) {
  const Q = X5();
  if (Q && Q.view.taxi(side)) { taxiCamScreen(c, W, H, P); return; } // (the EFIS panel's TAXI)
  { const x = SYS(); if (D.oans && FG.oans && x && x.S.misc && x.S.misc.oans) { oansScreen(c, W, H, P, side); return; } }
  const M = FM();
  if (!M) { P.panel(c, 'nd', W, H); return; }
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  const k = Math.min(W, H) / 324, vd = Q && H - 324 * k > 60; // (the A350's tall ND: the vertical display under the map)
  c.save(); c.translate((W - 324 * k) / 2, vd ? 0 : (H - 324 * k) / 2); c.scale(k, k); M.drawNd(c, side); c.restore();
  if (vd) { c.save(); c.translate(0, 324 * k); verticalDisplay(c, W, H - 324 * k, P, side, M); c.restore(); }
}
// The vertical display: the ground along the way ahead (VD AZIM turns it aside) and how the aircraft goes over it.
const vdAt = [0, 1].map(() => ({ at: 0, busy: false, h: null, range: 0, key: '' }));
function verticalDisplay(c, W, H, P, side, M) {
  const st = P.state, Q = X5(), A = P.api, nd = (M.F.nds && M.F.nds[side]) || {}, range = Math.max(10, nd.range || 40), az = Q.view.azim(side), V = vdAt[side], N = 36, now = performance.now();
  const key = `${range}|${az}`;
  if (FG.flat && FG.flat.heightsAt && !V.busy && (now - V.at > 4000 || key !== V.key)) {
    V.busy = true; V.at = now; V.key = key;
    const a = ((st.track ?? st.psi) + az) * Math.PI / 180, pts = Array.from({ length: N + 1 }, (_, i) => { const d = (range * 1852 * i) / N; return [st.lat + (d * Math.cos(a)) / 111320, st.lon + (d * Math.sin(a)) / (111320 * Math.cos(st.lat * Math.PI / 180))]; });
    FG.flat.heightsAt(pts, range > 80 ? 8 : 10).then((h) => { V.h = h; V.range = range; }, () => {}).finally(() => { V.busy = false; });
  }
  const x0 = W * 0.13, x1 = W * 0.97, y0 = H * 0.90, y1 = H * 0.10, alt = st.h / A.FT, top = Math.max(4000, Math.ceil((alt * 1.35 + 1500) / 2000) * 2000), Y = (ft) => y0 - ((y0 - y1) * Math.max(-200, ft)) / top, X = (nm) => x0 + ((x1 - x0) * nm) / range;
  c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H); c.strokeStyle = '#59626d'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(0, 1); c.lineTo(W, 1); c.moveTo(x0, y1); c.lineTo(x0, y0); c.lineTo(x1, y0); c.stroke();
  c.save(); c.beginPath(); c.rect(x0, 2, x1 - x0, y0 - 2); c.clip();
  if (V.h && V.range === range) {
    c.beginPath(); c.moveTo(x0, y0); let worst = 0; V.h.forEach((h, i) => { const ft = (h ?? 0) / A.FT; if (h != null && ft > alt - 500) worst = Math.max(worst, ft > alt ? 2 : 1); c.lineTo(X((range * i) / N), Y(ft)); }); c.lineTo(x1, y0); c.closePath();
    c.fillStyle = worst === 2 ? '#8f2a22' : worst ? '#8a6a1c' : '#5b4227'; c.fill(); c.strokeStyle = '#b98a52'; c.lineWidth = 1.5; c.stroke();
  }
  // where it goes: the flight path angle; the altitude picked
  c.strokeStyle = '#30d158'; c.lineWidth = 2; c.beginPath(); c.moveTo(x0, Y(alt)); c.lineTo(x1, Y(alt + (Math.tan(st.onGround ? 0 : st.gamma || 0) * range * 1852) / A.FT)); c.stroke();
  if (M.F.fcu) { c.strokeStyle = '#4fd6ff'; c.lineWidth = 1.5; c.setLineDash([5, 5]); c.beginPath(); c.moveTo(x0, Y(M.F.fcu.alt)); c.lineTo(x1, Y(M.F.fcu.alt)); c.stroke(); c.setLineDash([]); }
  c.restore();
  c.fillStyle = '#ffd60a'; c.beginPath(); c.moveTo(x0 + 12, Y(alt)); c.lineTo(x0 - 4, Y(alt) - 6); c.lineTo(x0 - 4, Y(alt) + 6); c.fill();
  c.font = `600 ${Math.round(H * 0.105)}px ui-monospace, monospace`; c.textBaseline = 'middle'; c.textAlign = 'right'; c.fillStyle = '#c9d2da'; for (const f of [0, 0.5, 1]) c.fillText(String(Math.round((top * f) / 100)), x0 - 8, Y(top * f));
  c.textAlign = 'left'; c.fillStyle = az ? '#ffb000' : '#8d96a0'; c.fillText(az ? `VD ${Math.abs(az)}° ${az < 0 ? 'L' : 'R'}` : 'VD', x0 + 8, H * 0.09 + 4); c.textAlign = 'right'; c.fillStyle = '#4fd6ff'; c.fillText(`${range} NM`, x1, H * 0.09 + 4);
}
// The E/WD: N1 for each engine, the flaps, and the warnings, cautions and memo (src/systems.js) below.
const ECOL = { red: '#ff3b30', amber: '#ffb000', cyan: '#4fd6ff', green: '#30d158', white: '#e8eef8' };
function ewdScreen(c, W, H, P) {
  const s = P.state, sys = SYS();
  c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H);
  c.textBaseline = 'middle'; c.textAlign = 'center';
  const n = s.n1.length, idle = P.api.idle();
  const r = W * (n > 2 ? 0.085 : 0.13);
  for (let i = 0; i < n; i++) {
    const cx = n > 2 ? W * (0.14 + i * 0.205) : W * (0.25 + i * 0.3), cy = H * 0.19;
    const e = sys && sys.S.eng[i];
    const off = e && !e.run && !e.start;
    c.lineWidth = Math.max(2, W * 0.006); c.strokeStyle = '#6d7480';
    c.beginPath(); c.arc(cx, cy, r, Math.PI * 0.8, Math.PI * 2.05); c.stroke();
    c.strokeStyle = '#ff3b30'; c.beginPath(); c.arc(cx, cy, r, Math.PI * 1.95, Math.PI * 2.05); c.stroke();
    const f = Math.max(0, Math.min(1, s.n1[i] / 110));
    const a = Math.PI * (0.8 + 1.25 * f);
    c.strokeStyle = off ? '#ffb000' : '#30d158'; c.lineWidth = Math.max(2, W * 0.008);
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); c.stroke();
    const tl = s.lever < 0 ? idle : idle + (100 - idle) * s.lever, ta = Math.PI * (0.8 + 1.25 * tl / 110);
    c.fillStyle = '#4fd6ff'; c.beginPath(); c.arc(cx + Math.cos(ta) * (r + W * 0.012), cy + Math.sin(ta) * (r + W * 0.012), W * 0.008, 0, 7); c.fill();
    c.font = `600 ${Math.round(W * (n > 2 ? 0.04 : 0.05))}px ui-monospace, monospace`;
    c.fillStyle = off ? '#ffb000' : '#30d158';
    const alive = X5() && X5().view.fadec(i); // (FADEC GND PWR: its numbers there with the engine off)
    if (alive && off) c.fillStyle = '#30d158';
    c.fillText(off && s.n1[i] < 2 && !alive ? 'XX' : s.n1[i].toFixed(1), cx + r * 0.15, cy + r * 0.55);
    if (e && e.fire) { c.fillStyle = '#ff3b30'; c.font = `700 ${Math.round(W * 0.035)}px system-ui, sans-serif`; c.fillText('FIRE', cx, cy - r * 0.35); }
    if (e && e.start) { c.fillStyle = '#e8eef8'; c.font = `600 ${Math.round(W * 0.03)}px system-ui, sans-serif`; c.fillText('AVAIL', cx, cy - r * 0.35); }
    c.fillStyle = '#e8eef8'; c.font = `${Math.round(W * 0.032)}px system-ui, sans-serif`; c.fillText(String(i + 1), cx, cy + r * 1.15);
  }
  c.fillStyle = '#4fd6ff'; c.font = `600 ${Math.round(W * 0.034)}px system-ui, sans-serif`;
  c.fillText(s.spec.gauge || 'N1 %', n === 2 ? W * 0.4 : W / 2, H * 0.19 + r * 1.15);
  // thrust limit and the flaps
  c.textAlign = 'right'; c.font = `600 ${Math.round(W * 0.04)}px system-ui, sans-serif`;
  c.fillStyle = '#4fd6ff'; c.fillText(P.api.detentName(s.lever), W * 0.97, H * 0.05);
  const conf = P.api.conf();
  c.fillStyle = '#e8eef8'; c.textAlign = 'center'; c.font = `${Math.round(W * 0.032)}px system-ui, sans-serif`;
  c.fillText('FLAP', W * 0.75, H * 0.42);
  c.fillStyle = '#30d158'; c.font = `600 ${Math.round(W * 0.042)}px system-ui, sans-serif`;
  c.fillText(conf.length > 1 ? String(conf[s.conf].name) : '—', W * 0.75, H * 0.48);
  c.fillStyle = '#e8eef8'; c.font = `${Math.round(W * 0.032)}px system-ui, sans-serif`; c.textAlign = 'left';
  c.fillText(`GW ${Math.round(s.mass / 1000)} t`, W * 0.05, H * 0.45);
  // the lower half: warnings and memo
  c.strokeStyle = '#e8eef8'; c.lineWidth = 2; c.beginPath(); c.moveTo(W * 0.03, H * 0.54); c.lineTo(W * 0.97, H * 0.54); c.stroke();
  const lines = sys ? sys.ecamLines() : [];
  const Q5 = X5(), left = Q5 ? Q5.ecamView(lines, 8) : lines.slice(0, 8);
  // (as large as the longest line leaves room for: half a screen is narrow)
  const fs = Math.round(Math.min(H * 0.048, (W * 0.93) / (0.602 * Math.max(24, ...left.map((l) => l[0].length)))));
  c.font = `600 ${fs}px ui-monospace, Consolas, monospace`; c.textAlign = 'left';
  left.forEach(([t, col, marked], i) => {
    const y = H * 0.59 + i * H * 0.0535;
    if (marked) { c.strokeStyle = ECOL.cyan; c.lineWidth = 2; c.strokeRect(W * 0.02, y - fs * 0.56, W * 0.96, fs * 1.1); } // (the ECAM's marker)
    if (!col) return;
    c.fillStyle = ECOL[col] || ECOL.white;
    c.fillText(t, W * 0.04, y);
    if (col === 'red' && /FIRE/.test(t)) { c.strokeStyle = ECOL.red; c.lineWidth = 1.5; c.beginPath(); c.moveTo(W * 0.04, y + fs * 0.55); c.lineTo(W * 0.04 + c.measureText(t).width, y + fs * 0.55); c.stroke(); }
  });
}
// The SD: the ENG page when an engine is shut down, on fire or starting; the APU page while the APU runs on the
// ground; else the WHEEL page.
function sdScreen(c, W, H, P) {
  const s = P.state, sys = SYS();
  if (D.taxiCam && sys && sys.S.misc && sys.S.misc.taxiCam && s.onGround) { taxiCamScreen(c, W, H, P); return; }
  if (X5() && X5().view.video()) { videoScreen(c, W, H, P); return; }
  // the page: the ECAM control panel's, or the one the systems call up (src/aircraft.js sdPage)
  const pg = sys && sys.sdPage ? sys.sdPage() : sys && sys.S.eng.some((e) => e.fire || e.start || !e.run) ? 'ENG' : sys && (sys.S.apu.n > 1 || sys.S.apu.fire) ? 'APU' : 'WHEEL';
  const engPage = pg === 'ENG', apuPage = pg === 'APU';
  if (!engPage && !apuPage) { if (!(sys && sys.sd(c, W, H, pg))) P.panel(c, 'sd', W, H); return; }
  c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H);
  c.textBaseline = 'middle'; c.textAlign = 'center';
  const f = Math.round(H * 0.05);
  c.font = `600 ${f}px system-ui, sans-serif`; c.fillStyle = '#e8eef8';
  c.fillText(engPage ? 'ENG' : 'APU', W / 2, H * 0.07);
  c.strokeStyle = '#e8eef8'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(W * 0.43, H * 0.1); c.lineTo(W * 0.57, H * 0.1); c.stroke();
  if (engPage) {
    const n = s.n1.length;
    const rows = [['N1 %', (i) => s.n1[i].toFixed(1)], ['N2 %', (i) => (s.n1[i] < 2 ? '0' : Math.min(102, 55 + s.n1[i] * 0.45).toFixed(1))],
      ['FF KG/H', (i) => (sys.S.eng[i].run ? String(Math.round(250 + s.n1[i] * 28)) : '0')], ['OIL PSI', (i) => String(Math.round(Math.min(60, s.n1[i] * 0.7)))]];
    rows.forEach(([name, val], r) => {
      const y = H * (0.24 + r * 0.13);
      c.fillStyle = '#4fd6ff'; c.font = `${Math.round(H * 0.04)}px system-ui, sans-serif`; c.fillText(name, W / 2, y);
      for (let i = 0; i < n; i++) {
        const e = sys.S.eng[i], x = n > 2 ? W * (0.1 + i * 0.27 - (i > 1 ? -0.0 : 0)) : W * (0.2 + i * 0.6);
        c.fillStyle = e.fire ? '#ff3b30' : !e.run && !e.start ? '#ffb000' : '#30d158';
        c.font = `600 ${Math.round(H * 0.05)}px ui-monospace, monospace`; c.fillText(val(i), n > 2 ? (i < 2 ? W * (0.1 + i * 0.16) : W * (0.74 + (i - 2) * 0.16)) : x, y);
      }
    });
    for (let i = 0; i < n; i++) {
      const e = sys.S.eng[i], x = n > 2 ? (i < 2 ? W * (0.1 + i * 0.16) : W * (0.74 + (i - 2) * 0.16)) : W * (0.2 + i * 0.6);
      c.font = `600 ${Math.round(H * 0.04)}px system-ui, sans-serif`;
      c.fillStyle = e.fire ? '#ff3b30' : e.failed ? '#ffb000' : e.start ? '#e8eef8' : !e.run ? '#ffb000' : '#e8eef8';
      c.fillText(`${i + 1} ${e.fire ? 'FIRE' : e.failed ? 'FAIL' : e.start ? 'START' : !e.run ? 'SHUT' : ''}`, x, H * 0.82);
    }
    c.fillStyle = '#e8eef8'; c.font = `${Math.round(H * 0.04)}px system-ui, sans-serif`;
    c.fillText(`ENG MODE ${sys.S.engMode === 'IGN' ? 'IGN START' : sys.S.engMode}`, W / 2, H * 0.92);
  } else {
    const a = sys.S.apu;
    c.font = `${Math.round(H * 0.045)}px system-ui, sans-serif`;
    c.fillStyle = a.avail ? '#30d158' : '#e8eef8'; c.fillText(a.avail ? 'AVAIL' : a.start ? 'STARTING' : '', W / 2, H * 0.2);
    c.fillStyle = '#4fd6ff'; c.fillText('N %', W * 0.3, H * 0.4); c.fillText('EGT °C', W * 0.7, H * 0.4);
    c.fillStyle = '#30d158'; c.font = `600 ${Math.round(H * 0.07)}px ui-monospace, monospace`;
    c.fillText(String(Math.round(a.n)), W * 0.3, H * 0.52); c.fillText(String(Math.round(a.n > 1 ? 300 + a.n * 3.5 : 20)), W * 0.7, H * 0.52);
    c.font = `${Math.round(H * 0.045)}px system-ui, sans-serif`;
    c.fillStyle = a.bleed ? '#30d158' : '#e8eef8'; c.fillText(`APU BLEED ${a.bleed ? 'OPEN' : 'CLOSED'}`, W / 2, H * 0.72);
    if (a.fire) { c.fillStyle = '#ff3b30'; c.fillText('FIRE', W / 2, H * 0.85); }
  }
}

// After a screen is drawn: dark without power, the failure flags of a pilot's IR (src/aircraft.js), its brightness.
const SCREEN_IDS = { ewdsd: ['ewd', 'sd'], mfd: ['mcdu1', 'mcdu2'], stby3: ['isis'], pfd: ['pfd'], nd: ['nd'], 'pfdnd-c': ['pfd', 'nd'], 'pfdnd-f': ['pfd', 'nd'], ewd: ['ewd'], sd: ['sd'], isis: ['isis'], isnd: ['isis'], ois: ['sd'], 'ois-c': ['ois1'], 'ois-f': ['ois2'] };
function finish(c, W, H, sc) {
  const sys = SYS();
  if (!sys || !sys.screenOn) return;
  const ids = (SCREEN_IDS[sc.kind] || ['sd']).map((k) => (k === 'pfd' || k === 'nd' ? `${k}${sc.side + 1}` : k));
  if (sc.kind === 'ewdsd' || sc.kind === 'mfd') ids.forEach((id, i) => { if (!sys.screenOn(id)) { c.fillStyle = '#020203'; c.fillRect(i * W / 2, 0, W / 2, H); } });
  if (!ids.some((id) => sys.screenOn(id))) { c.fillStyle = '#020203'; c.fillRect(0, 0, W, H); return; }
  const side = sys.side ? sys.side(sc.side) : { att: true, nav: true, air: true };
  const flag = (t, x, y, k = 0.07) => { c.font = `700 ${Math.round(H * k)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#ff3b30'; c.fillText(t, x, y); };
  const two = ids.length === 2, pfdLeft = sc.kind === 'pfdnd-c', left = (id) => (sc.kind.startsWith('pfdnd') ? id.startsWith('pfd') === pfdLeft : id === ids[0]);
  for (const id of ids) {
    const x0 = two ? (left(id) ? 0 : W / 2) : 0, w = two ? W / 2 : W;
    if (id.startsWith('pfd') && !side.att) { c.fillStyle = '#05070a'; c.fillRect(x0, H * 0.18, w, H * 0.64); flag('ATT', x0 + w / 2, H / 2, 0.09); }
    if (id.startsWith('pfd') && !side.air) { flag('SPD', x0 + w * 0.12, H / 2); flag('ALT', x0 + w * 0.86, H / 2); }
    if (id.startsWith('nd') && !side.nav) { c.fillStyle = '#05070a'; c.fillRect(x0, H * 0.1, w, H * 0.8); flag(side.att ? 'MAP NOT AVAIL' : 'HDG', x0 + w / 2, H / 2, 0.06); }
  }
  const B = sys.S.misc && sys.S.misc.bright;
  if (B) for (const id of ids) {
    const b = B[id] ?? 1;
    if (b >= 0.99) continue;
    const x0 = two ? (left(id) ? 0 : W / 2) : 0, w = two ? W / 2 : W;
    c.fillStyle = `rgba(0,0,0,${Math.min(1, 1 - b)})`; c.fillRect(x0, 0, w, H);
  }
}

function paintScreens(now, P) {
  if (now - paintedAt < 80) return; // (about 12 times a second)
  paintedAt = now;
  const st = P.state;
  const info = { V: st.V, h: st.h, theta: st.theta, phi: st.phi, psi: st.psi, onGround: st.onGround, mass: st.mass,
    name: st.spec && st.spec.name, vr: st.spec && st.spec.vr, flaps: '', thr: '' };
  for (const sc of pit.screens) {
    const { ctx: c, cv } = sc;
    const W = cv.width, H = cv.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (sc.kind === 'pfdnd-c' || sc.kind === 'pfdnd-f') {
      // PFD outboard, ND inboard
      const pfdLeft = sc.kind === 'pfdnd-c';
      c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H);
      c.save(); c.translate(pfdLeft ? 0 : W / 2, 0); pfdScreen(c, W / 2, H, P, sc.side); c.restore();
      c.save(); c.translate(pfdLeft ? W / 2 : 0, 0); ndScreen(c, W / 2, H, P, sc.side); c.restore();
      c.fillStyle = '#1a1d21'; c.fillRect(W / 2 - 2, 0, 4, H);
    } else if (sc.kind === 'pfd') pfdScreen(c, W, H, P);
    else if (sc.kind === 'nd') ndScreen(c, W, H, P, sc.side);
    else if (sc.kind === 'ewdsd') { // (the A350's upper middle screen: the engines and warnings, the systems beside them)
      ewdScreen(c, W / 2, H, P); c.save(); c.translate(W / 2, 0); c.beginPath(); c.rect(0, 0, W / 2, H); c.clip(); sdScreen(c, W / 2, H, P); c.restore();
      c.fillStyle = '#1a1d21'; c.fillRect(W / 2 - 2, 0, 4, H);
    } else if (sc.kind === 'mfd') mfd(c, W, H);
    else if (sc.kind === 'ewd') ewdScreen(c, W, H, P);
    else if (sc.kind === 'sd') sdScreen(c, W, H, P);
    else if (sc.kind === 'isis' || sc.kind === 'isnd') standby(c, W, H, info, sc.kind === 'isnd' ? 1 : 0);
    else if (sc.kind === 'stby3') stby3(c, W, H, info);
    else ois(c, W, H, info, sc.kind === 'ois-f' ? 1 : 0);
    finish(c, W, H, sc);
    if (D.crt && sc.kind !== 'stby3') crtLook(c, W, H);
    sc.tex.needsUpdate = true;
  }
}

const ease = (a, b, k) => a + (b - a) * k;
function poseLevers(L, st) {
  const lev = st.lever ?? 0;
  const ang = lev < 0 ? 0.55 + 0.25 * Math.min(1, -lev) : 0.55 - 1.0 * lev; // (back = idle, forward = TOGA; reverse pulls it back further)
  for (const a of L.thrust) a.rotation.x = ease(a.rotation.x, ang - 0.25, 0.3);
  L.sb.rotation.x = ease(L.sb.rotation.x, -0.5 + 0.9 * Math.max(st.sb || 0, st.gs || 0), 0.3);
  const confs = Math.max(1, (st.spec && st.spec.conf ? st.spec.conf.length - 1 : 4));
  L.flaps.rotation.x = ease(L.flaps.rotation.x, -0.5 + 1.0 * Math.min(1, (st.conf || 0) / confs), 0.3);
}
// Levers, sticks, the gear lever and the wipers where they are.
function poseControls(st) {
  const L = pit.levers;
  if (L.thrust) poseLevers(L, st); // (the A350's are its plates')
  for (const s of pit.sticks) {
    const pitch = st.stick || 0, roll = st.roll || 0;
    s.grip.rotation.x = ease(s.grip.rotation.x, 0.25 * pitch, 0.4); // (pulled back: nose up)
    s.grip.rotation.y = ease(s.grip.rotation.y, 0.25 * roll, 0.4);
  }
  const gr = st.gear ?? 1;
  if (!pit.gear) { /* (the A350's: its plate's) */ } else {
  const gArm = pit.gear.userData.arm;
  gArm.position.y = ease(gArm.position.y, st.gearDown ? -0.06 : 0.06, 0.25);
  for (const t of pit.gear.userData.tris) t.material.color.set(gr > 0.99 ? 0x1fd15a : gr > 0.01 ? 0xff3b30 : 0x1a1c1f);
  }
  // the wipers sweep in from their foot (about 75°) and back
  const sys = SYS();
  pit.wipers.forEach((w, i) => {
    const ph = sys ? sys.S.wiperPhase[w.userData.side < 0 ? 0 : 1] : 0;
    const on = sys && sys.S.wipers[w.userData.side < 0 ? 0 : 1];
    const a = on ? (1 - Math.cos(ph * Math.PI * 2)) / 2 * 1.3 : ease(w.userData.a || 0, 0, 0.2);
    w.userData.a = a;
    w.quaternion.setFromAxisAngle(w.userData.axis, w.userData.side * a); // (up the glass)
    void i;
  });
}

// ---------- clicking the controls ----------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let tipEl = null, hooked = false, downAt = null;
const clicks = []; // (the last clicks on controls: FG.cockpit3d.clicks, for the tests)
let clickCount = 0;
const shown = () => !!pit && performance.now() - drawnAt < 5000 && !!FG.pilot && FG.pilot.active && FG.pilot.cam === 'cockpit' && has(FG.pilot.type); // (slow machines draw few frames)
function pick(ev) {
  if (!shown() || !FG.view3d || !FG.view3d.map || (FG.photo && FG.photo.active) || FG.pilot.replaying) return null; // (photo mode, a replay: nothing to click)
  const r = FG.view3d.map.getCanvas().getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(pit.clickables, false), hit = hits[0];
  if (!hit) return null;
  const u = hit.object.userData;
  if (u.click) return { c: u.click, fx: 0, fy: 0 };
  if (u.plate) return u.plate.hit(hit);
  if (u.tablet != null) { // (from the seat a click leans towards it; close by it works what is under the finger)
    const [a, b] = [hit.uv.x, hit.uv.y], near = leaning === u.tablet;
    return { c: { tip: () => (near ? tipAt(a, b) : 'Tablet: lean closer (8)'), click: (o = {}) => { if (o.wheel) return; if (near) tapTablet(a, b); else lean(u.tablet); } }, fx: 0, fy: 0 };
  }
  if (u.fgNode && MCDU_KEYS.has(u.fgNode)) return { c: mcduKey(u.fgNode), fx: 0, fy: 0 };
  if (u.fgNode && pit.fg && pit.fg.deck) {
    // (FlightGear's deck: the node's controls; left click, right click (its middle button), the wheel. A click that
    // does nothing there goes on to the control behind it: a guard's pushbutton is in front of the guard's hinge)
    const dk = pit.fg.deck, nodes = [...new Set(hits.map((h) => h.object.userData.fgNode).filter(Boolean))].slice(0, 5);
    const picks = dk.def.nodes[u.fgNode].picks;
    return { c: { tip: dk.label(picks) || '', click: (o = {}) => {
      const b = o.wheel ? (o.wheel > 0 ? 3 : 4) : o.button === 2 || o.shift ? 2 : 0;
      for (const n of nodes) if (dk.press(dk.def.nodes[n].picks, b)) break;
    } }, fx: 0, fy: 0 };
  }
  if (u.panel && hit.uv) { const h = u.panel.hit(hit.uv); if (h) h.panel = u.panel; return h; }
  return null;
}
function act(h, opts) {
  if (!h || !h.c.click) return false;
  clicks.push({ tip: typeof h.c.tip === 'function' ? h.c.tip() : h.c.tip, fx: h.fx, fy: h.fy, ...opts });
  clickCount++;
  if (clicks.length > 20) clicks.shift();
  h.c.click({ fx: h.fx, fy: h.fy, ...opts });
  if (h.panel) h.panel.paint();
  if (FG.view3d && FG.view3d.map) FG.view3d.map.triggerRepaint();
  return true;
}
function tip(ev, h) {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.style.cssText = 'position:fixed;z-index:70;pointer-events:none;background:rgba(10,12,16,.85);color:#e8eef8;font:600 11px system-ui,sans-serif;padding:3px 7px;border-radius:4px;border:1px solid #3b4250;max-width:280px';
    document.body.appendChild(tipEl);
  }
  const t = h && h.c && (typeof h.c.tip === 'function' ? h.c.tip() : h.c.tip);
  tipEl.hidden = !t;
  if (t) { tipEl.textContent = t; tipEl.style.left = `${ev.clientX + 14}px`; tipEl.style.top = `${ev.clientY + 16}px`; }
}
function hook() {
  if (hooked || !FG.view3d || !FG.view3d.map) return;
  hooked = true;
  const box = FG.view3d.map.getCanvasContainer();
  box.addEventListener('pointerdown', (ev) => { downAt = [ev.clientX, ev.clientY]; }, true);
  box.addEventListener('click', (ev) => {
    if (!downAt || Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) > 4) return;
    const h = pick(ev);
    if (act(h, { button: 0, shift: ev.shiftKey })) ev.stopPropagation();
    else if (!h && leaning != null && shown()) { ev.stopPropagation(); lean(null); } // (beside the tablet: back in the seat)
    // (beside the controls: nothing happens; the map would take it as a click on the ground and leave the cockpit)
    else if (shown() && !(FG.photo && FG.photo.active) && !(FG.ui && FG.ui.buildMode)) ev.stopPropagation();
  }, true);
  box.addEventListener('contextmenu', (ev) => {
    const h = pick(ev);
    if (h && h.c.click) { ev.preventDefault(); ev.stopPropagation(); act(h, { button: 2, shift: ev.shiftKey }); }
  }, true);
  box.addEventListener('dblclick', (ev) => { if (pick(ev)) ev.stopPropagation(); }, true); // (no "look ahead" from a double click on a control)
  box.addEventListener('wheel', (ev) => {
    const h = pick(ev);
    if (!h || !h.c.click) return;
    ev.preventDefault(); ev.stopPropagation();
    act(h, { wheel: ev.deltaY < 0 ? 1 : -1, shift: ev.shiftKey });
  }, { capture: true, passive: false });
  let moveAt = 0;
  box.addEventListener('pointermove', (ev) => {
    const now = performance.now();
    if (now - moveAt < 40) return;
    moveAt = now;
    const h = shown() ? pick(ev) : null;
    box.style.cursor = h && h.c.click ? 'pointer' : '';
    tip(ev, h);
  });
  box.addEventListener('pointerleave', () => { if (tipEl) tipEl.hidden = true; });
}
// Leaving the cockpit camera: the tooltip goes, the FCU window comes back (it is hidden while the 3D FCU is there).
let fcuHidden = false;
setInterval(() => {
  if (shown()) return;
  if (tipEl) tipEl.hidden = true;
  if (fcuHidden) { fcuHidden = false; if (FG.fmgc && FG.fmgc.panels) FG.fmgc.panels(FG.fmgc.on); }
}, 300);

// Draw the cockpit over the world (view3d.js planeLayer, after its own pass). `sunB`: the sun in cockpit space
// (x right, y ahead, z up; null under the horizon), `day` 0 … 1, `fov` the map's vertical field of view (°),
// `look` the head's turn { yaw, pitch } (°).
function makeWindowCharm() {
  const mount = new THREE.Group();
  const x = -EYE_X * 0.66, z = 0.275;
  if (D.charm) mount.position.set(...D.charm); else mount.position.set(x, frontY(x, z) - 0.045, z);
  const dark = new THREE.MeshBasicMaterial({ color: 0x2b221c });
  const brass = new THREE.MeshStandardMaterial({ color: 0xe1ad61, roughness: 0.5, metalness: 0.25 });
  const enamel = new THREE.MeshStandardMaterial({ color: 0x335b64, roughness: 0.4 });
  mount.add(new THREE.Mesh(new THREE.SphereGeometry(0.005, 8, 6), dark));

  const swing = new THREE.Group();
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 1, 6), dark);
  cord.rotation.x = Math.PI / 2;
  const pendant = new THREE.Group();
  pendant.add(new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.003, 16), brass));
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.005, 16), enamel);
  face.rotation.x = Math.PI / 2;
  face.position.y = -0.0017;
  pendant.add(face);
  swing.add(cord, pendant);
  mount.add(swing);
  return { mount, swing, cord, pendant, direction: new THREE.Vector3() };
}

const charmDown = new THREE.Vector3(0, 0, -1);
function poseWindowCharm(pit, pilot) {
  if (!pit.windowCharm) {
    pit.windowCharm = makeWindowCharm();
    pit.scene.add(pit.windowCharm.mount);
  }
  const { swing, cord, pendant, direction } = pit.windowCharm;
  const [side, fore, bounce] = pilot.windowCharm();
  const length = 0.25 * (1 - bounce * 0.6);
  direction.set(side, fore, -1).normalize();
  swing.quaternion.setFromUnitVectors(charmDown, direction);
  cord.scale.y = length;
  cord.position.z = -length / 2;
  pendant.position.z = -length;
}

export function draw(renderer, gl, { sunB, day, fov, look, lookDown }) {
  const P = FG.pilot;
  if (!P || !P.active) return;
  const kind = kindOf(P.type) || 'a350', nEng = (P.state.spec && P.state.spec.engines) || 2;
  // (the A320s, A330s and A340s: FlightGear's real deck once its pack has come, the deck built here until then)
  const real = fgKind(kind), grafted = graftKind(kind), shelled = shellKind(kind);
  if ((real || (grafted && !shelled)) && !fg.pack) fgLoad();
  if (shelled && !cabin.data) shellLoad();
  // (the A350's real deck needs its cabin; without it the simple one, with the A320's modules)
  const shell = shelled && sysLoaded ? cabin.data : null;
  const key = `${real && fg.pack ? 'fg-' : shell ? 's-' : grafted && fg.pack ? 'g-' : ''}${kind}${nEng}`;
  if (!pits[key]) pits[key] = real && fg.pack ? buildFg(kind, nEng) : shell ? buildA350(nEng, shell) : grafted && fg.pack ? graft(build(kind, nEng, true)) : build(kind, nEng);
  const was = pit;
  pit = pits[key];
  useDeck(kind);
  if (pit.D) { D = pit.D; EYE_X = D.EYE_X; }
  // (another deck: the eye where the station picked is on this one)
  if (was && was !== pit && seat.x != null) { seat.x = stationX(at.rear ? 'R' : VIEWS[at.r][at.c][0]); if (seatTo.x != null) seatTo.x = seat.x; }
  hook();
  const now = performance.now();
  const dt = Math.min(0.1, (now - (drawnAt || now)) / 1000);
  glide(dt);
  drawnAt = now;
  // (the 3D FCU is the one to use here: the FCU window over the view goes while the deck is shown)
  const fcuEl = document.getElementById('fcu');
  if (fcuEl && !fcuEl.hidden && FG.fcu) { fcuHidden = true; FG.fcu.show(false); }
  paintScreens(now, P);
  if (now - panelsAt > 100) { panelsAt = now; for (const p of pit.panels) p.paint(); }
  paintMcdus(now);
  if (pit.fg) fgSync(dt);
  if (pit.levers) poseControls(P.state);
  if (pit.cabin) {
    const moving = pit.cabin.pose(P.state, dt), onIt = paintTablet(now, leaning != null);
    if (moving || onIt) shadowsAt = 0;
    if ((moving || onIt || leaning != null) && FG.view3d.map) FG.view3d.map.triggerRepaint();
  }
  // (the A350's buttons: down and up again; frames go on until they are still)
  if (pit.plates) { let busy = false; for (const q of pit.plates) busy = q.tick(dt || 0.016) || busy; if (busy && FG.view3d.map) FG.view3d.map.triggerRepaint(); }
  poseWindowCharm(pit, P);
  // light: the sky, the sun, and the cockpit's own (dome, flood, the panels' integral lighting: INT LT)
  const sys = SYS();
  const L = sys ? sys.S.lt : null;
  const d = Math.max(0, Math.min(1, day));
  const open = pit.cabin ? 1.5 : 1; // (its shade is painted on: the open places get what the simple decks have everywhere)
  pit.hemi.intensity = (0.3 + 0.75 * d) * open;
  pit.amb.intensity = (0.12 + 0.28 * d) * open;
  const ex = seat.x == null ? pit.eyeX : seat.x; // (the eye's side: the captain's, the middle, the first officer's)
  if (sunB && d > 0.05) { pit.sun.intensity = 1.8 * d; pit.sun.position.set(sunB[0] * 10 - ex, sunB[1] * 10, sunB[2] * 10); pit.sun.target.position.set(-ex, 0, 0); }
  else pit.sun.intensity = 0;
  pit.dome.intensity = L ? { OFF: 0, DIM: 1.2, BRT: 3.2 }[L.dome] : 2.5 * (1 - d);
  pit.flood.intensity = L ? 2.2 * L.flood : 0;
  if (pit.lamps) { // (the A350's own lamps: src/a350sys.js)
    const V5 = X5(), q = V5 ? V5.view.lamps() : { storm: 0, dome: 0, side: [[0, 0, 0], [0, 0, 0]] };
    if (q.dome > 0.04 && L && L.dome !== 'OFF') pit.dome.intensity = 3.2 * q.dome;
    if (q.storm) { pit.dome.intensity = 4.2; pit.flood.intensity = 2.6; }
    pit.lamps.forEach((l, i) => { // (one lamp a side, where the brightest of its three switches has it: the lap, the console, the footwell)
      const v = q.side[i], k = v[0] >= v[1] && v[0] >= v[2] ? 0 : v[1] >= v[2] ? 1 : 2, x = i ? 1 : -1;
      l.intensity = [1.6, 1.4, 1.5][k] * Math.max(...v); l.visible = l.intensity > 0; l.position.set(x * [0.62, 0.98, 0.53][k], [0.10, 0.05, 0.62][k], [0.34, 0.10, -0.62][k]);
    });
    const fog = V5 ? V5.view.fog() : [0, 0, 0], m = 0.2 + 0.75 * d; pit.mist.forEach((b, i) => { b.material.opacity = Math.min(0.92, fog[i]); b.visible = fog[i] > 0.01; b.material.color.setRGB(m * 0.9, m * 0.95, m); });
    const sm = V5 ? V5.view.smoke() : 0; pit.haze.visible = sm > 0.01; pit.haze.material.opacity = 0.75 * sm; pit.haze.material.color.setScalar(0.12 + 0.45 * d + 0.15 * pit.dome.intensity / 4);
  }
  const glow = (0.15 + 0.85 * (1 - d)) * (L ? 0.15 + 0.85 * L.integ : 1);
  // (the A350's plates: by day too their windows and lights shine, their lettering is white)
  for (const m of pit.lit) m.emissive.setScalar(pit.cabin ? Math.max(glow * 0.9, 0.42) : glow * 0.9);
  if (pit.fg) fgLight(d);
  // camera: the captain's eye, looking a little down the nose, turned with the head
  const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
  camera.fov = fov; camera.aspect = W / H; camera.updateProjectionMatrix();
  const [ey, ez] = D.eye || [0, 0], hy = ey - seat.back, hz = ez + seat.up;
  camera.position.set(-ex, hy, hz);
  const yaw = (look.yaw || 0) * Math.PI / 180, pitch = (-(lookDown || 0) + (look.pitch || 0)) * Math.PI / 180;
  // (the head's own up: looking up past the vertical never turns the picture over)
  camera.up.set(-Math.sin(yaw) * Math.sin(pitch), -Math.cos(yaw) * Math.sin(pitch), Math.cos(pitch));
  camera.lookAt(-ex + Math.sin(yaw) * Math.cos(pitch), hy + Math.cos(yaw) * Math.cos(pitch), hz + Math.sin(pitch));
  camera.updateMatrixWorld();
  if (pit.haze) pit.haze.position.copy(camera.position);
  // (drawing the shadows, three.js goes back to the size the window had at the start: the deck was far too big after a resize)
  const pr = renderer.getPixelRatio();
  renderer.setViewport(0, 0, W / pr, H / pr);
  if (pit.cabin) shadows(renderer, now, d);
  renderer.clearDepth();
  renderer.render(pit.scene, camera);
  renderer.shadowMap.enabled = false;
}
// The sun through the windows: its shadows on the A350's cabin, worked out again only when it has moved against the
// aircraft (or something in the cockpit has); and what the shiny things mirror, a plain sky over a dark floor.
let shadowsAt = 0;
const sunWas = new THREE.Vector3(), sunNow = new THREE.Vector3();
function shadows(renderer, now, day) {
  const C = pit.cabin, L = pit.sun, soft = matchMedia('(pointer: coarse)').matches;
  if (!C.env) {
    const sky = new THREE.Scene(), g = new THREE.SphereGeometry(5, 24, 16), col = [], p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const z = p.getY(i) / 5, k = z > 0 ? 0.55 + 0.45 * z : 0.10 + 0.10 * (1 + z); col.push(k * 0.92, k * 0.97, k * 1.05); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); sky.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, toneMapped: false })));
    const gen = new THREE.PMREMGenerator(renderer); C.env = gen.fromScene(sky, 0.02).texture; gen.dispose(); g.dispose();
    for (const [m, k] of C.glossy) { m.envMap = C.env; m.envMapRotation.x = Math.PI / 2; m.userData.k = k; m.needsUpdate = true; }
    L.castShadow = true; const n = soft ? 1024 : 2048; L.shadow.mapSize.set(n, n); L.shadow.bias = -0.0007; L.shadow.normalBias = 0.006; L.shadow.radius = 2.5;
    Object.assign(L.shadow.camera, { left: -2.3, right: 2.3, top: 2.3, bottom: -2.3, near: 5, far: 15 }); L.shadow.camera.up.set(0, 0, 1);
    L.shadow.autoUpdate = false;
  }
  for (const [m] of C.glossy) m.envMapIntensity = m.userData.k * (0.05 + 0.75 * day);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  if (!L.shadow.map) L.shadow.needsUpdate = true; // (a flight begun at night: without a first map the cabin isn't drawn at all)
  if (L.intensity > 0) {
    sunNow.copy(L.position).sub(L.target.position).normalize();
    if (sunNow.distanceToSquared(sunWas) > 9e-6 || now - shadowsAt > 1500 || !shadowsAt) { if (now - (C.shAt || 0) > (soft ? 200 : 60)) { C.shAt = shadowsAt = now; sunWas.copy(sunNow); L.shadow.needsUpdate = true; } }
  }
}
// Where the eye sits in the aircraft (the game's view3d.js cockpit camera): metres behind the nose and above the
// wheels, scaled from the A350's by the fuselage's diameter; moved back and up for the view from behind the seats.
export function eye(type) {
  const look = FG.data && FG.data.looks && FG.data.looks[type];
  const k = /^A38/i.test(type || '') ? 1.05 : look && look.dia ? look.dia / 6.1 : 1;
  return { back: 4.6 * k + seat.back, up: 7.6 * k + seat.up };
}

// ---------- the cockpit's views: Ctrl + arrows (src/pilot.js) ----------
// A grid of places to look from and at, moved round with Ctrl + ← → ↑ ↓: across, the left window, the captain, the
// middle, the first officer, the right window; up, the overhead; down, the screens, the pedestal and the consoles.
// Ctrl + Home: the captain looking ahead; Ctrl + End: from behind the seats. Each move glides there (about 0.3 s).
// Station: C the captain's seat, M the middle, F the first officer's, R behind the seats. Yaw and pitch (°) are the
// head's turn (the pitch from the usual look a little down the nose).
const VIEWS = [
  [['C', -70, 30, 'Left window, up'], ['C', 10, 65, 'Overhead (captain)'], ['M', 0, 78, 'Overhead'], ['F', -10, 65, 'Overhead (first officer)'], ['F', 70, 30, 'Right window, up']],
  [['C', -90, 0, 'Left window'], ['C', 0, 0, 'Captain'], ['M', 0, -6, 'Middle: FCU and E/WD'], ['F', 0, 0, 'First officer'], ['F', 90, 0, 'Right window']],
  [['C', -60, -38, 'Left console'], ['C', 0, -20, "Captain's PFD and ND"], ['M', 0, -48, 'Pedestal'], ['F', 0, -20, "First officer's PFD and ND"], ['F', 60, -38, 'Right console']],
];
const BEHIND = ['R', 0, -8, 'Behind the seats'];
const at = { r: 1, c: 1, rear: false };
// where the eye is now (metres: its x as EYE_X counts it, + the captain's side; back and up from the captain's eye),
// and where it is going
const seat = { x: null, back: 0, up: 0 };
const seatTo = { x: null, back: 0, up: 0, yaw: 0, pitch: 0, t: 0 };
const stationX = (st) => (st === 'C' ? D.EYE_X : st === 'F' ? -D.EYE_X : 0);
// Leaning over to a tablet (0 the captain's, 1 the first officer's; null: back in the seat): so close that it fills the view.
let leaning = null;
const TABLET = { at: [1.120, 0.045, -0.575], w: 0.262, h: 0.186 };
function lean(side) {
  if (side == null) { if (leaning != null) { leaning = null; at.rear = false; goTo(VIEWS[at.r][at.c]); } return; }
  if (!pit || !pit.cabin) return;
  leaning = side;
  const s = side ? 1 : -1, [x, y, z] = TABLET.at, [ey, ez] = D.eye || [0, 0], n = new THREE.Vector3(D.EYE_X - x, ey - y, ez - z).normalize(), t = Math.tan((camera.fov * Math.PI) / 360);
  const d = Math.min(0.60, Math.max(TABLET.h * 0.56 / t, (TABLET.w * 0.53) / (t * Math.max(0.3, camera.aspect))));
  seatTo.x = -s * (x + n.x * d); seatTo.back = ey - (y + n.y * d); seatTo.up = z + n.z * d - ez;
  seatTo.yaw = (Math.atan2(-n.x * s, -n.y) * 180) / Math.PI; seatTo.pitch = (Math.asin(-n.z) * 180) / Math.PI + (FG.pilot.LOOK_DOWN || 0); seatTo.t = 1;
  if (FG.view3d && FG.view3d.map) FG.view3d.map.triggerRepaint();
}
// a view for the tablet's Cameras: 'home', 'rear' or a place in VIEWS
function view(v) {
  leaning = null;
  if (typeof v === 'string') { if (v === 'rear') at.rear = false; move(v); } else { at.rear = false; [at.r, at.c] = v; goTo(VIEWS[at.r][at.c]); }
}
function goTo(v) {
  const [st, yaw, pitch, name] = v;
  seatTo.x = stationX(st); seatTo.back = st === 'R' ? 0.9 : 0; seatTo.up = st === 'R' ? 0.12 : 0;
  seatTo.yaw = yaw; seatTo.pitch = pitch; seatTo.t = 1;
  if (FG.pilot && FG.pilot.api) FG.pilot.api.say(`View: ${name}`, 'info', 1500);
}
// move round the views (dr, dc: rows down, columns right); 'home' and 'rear'
export function move(dr, dc) {
  leaning = null;
  if (dr === 'home') { at.r = 1; at.c = 1; at.rear = false; goTo(VIEWS[1][1]); return; }
  if (dr === 'rear') { at.rear = !at.rear; goTo(at.rear ? BEHIND : VIEWS[at.r][at.c]); return; }
  at.rear = false;
  at.r = Math.max(0, Math.min(2, at.r + dr));
  at.c = Math.max(0, Math.min(4, at.c + dc));
  goTo(VIEWS[at.r][at.c]);
}
// each frame: the head and the seat glide to the view picked (a drag of the mouse still turns the head from there)
function glide(dt) {
  if (seat.x == null) seat.x = D.EYE_X;
  if (seatTo.x == null) return;
  const k = 1 - Math.exp(-dt / 0.09);
  seat.x += (seatTo.x - seat.x) * k; seat.back += (seatTo.back - seat.back) * k; seat.up += (seatTo.up - seat.up) * k;
  const L = FG.view3d && FG.view3d.look;
  if (L && seatTo.t > 0) {
    L.yaw += (seatTo.yaw - L.yaw) * k; L.pitch += (seatTo.pitch - L.pitch) * k;
    if (Math.abs(seatTo.yaw - L.yaw) < 0.3 && Math.abs(seatTo.pitch - L.pitch) < 0.3) seatTo.t = 0;
    if (FG.view3d.map) FG.view3d.map.triggerRepaint();
  }
}
// (for debugging and test/systems.mjs: FG.cockpit3d.pit is the deck drawn last, project() a cockpit point → NDC)
// (where the FlightGear deck's control with that label is, as it stands: its corners' mean, or with `near` the mean
// of the corners nearest the eye (a hollow guard's middle is in its opening); cockpit space; for the tests)
function fgSpot(label, near) {
  if (!pit || !pit.fg || !pit.fg.deck) return null;
  const dk = pit.fg.deck, pts = [];
  for (const m of pit.clickables) {
    if (!m.userData.fgNode || dk.label(dk.def.nodes[m.userData.fgNode].picks) !== label) continue;
    m.updateWorldMatrix(true, false);
    const pos = m.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  }
  if (!pts.length) return null;
  let use = pts;
  if (near) {
    const eyeP = new THREE.Vector3(-pit.eyeX, 0, 0), d0 = Math.min(...pts.map((p) => p.distanceTo(eyeP)));
    use = pts.filter((p) => p.distanceTo(eyeP) < d0 + 0.006);
  }
  return use.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(use.length).toArray();
}
FG.cockpit3d = { lean, view, get leaning() { return leaning; }, get side() { return seat.x != null && seat.x < 0 ? 1 : 0; }, // (whose seat: 0 the captain's, 1 the first officer's)
  tabletKey: () => lean(leaning == null ? (seat.x < 0 ? 1 : 0) : null), get windowOpen() { return windowOpen(); },
  windows: () => (pit && pit.cabin ? pit.cabin.win : null), crank: (i) => { if (pit && pit.cabin) windowCrank(pit.cabin.win[i], i); },
  get pit() { return pit; }, get clickCount() { return clickCount; }, fgSpot, get drawnAt() { return drawnAt; }, clicks, has, draw, eye, project: (p) => new THREE.Vector3(...p).project(camera).toArray(),
  hitAt(x, y) { const h = pick({ clientX: x, clientY: y }); return h ? { tip: typeof h.c.tip === 'function' ? h.c.tip() : h.c.tip || '', shown: shown() } : { tip: null, shown: shown() }; }, get EYE_X() { const k = FG.pilot && kindOf(FG.pilot.type); return seat.x != null && k ? seat.x : pit && pit.kind === k && pit.shell ? pit.D.EYE_X : (k ? DECKS[k] : DECKS.a350).EYE_X; }, move }; // (move: the views, Ctrl + arrows) // (the game's view3d.js draws through this)

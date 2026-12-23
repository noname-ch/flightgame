// What a mission draws into the 3D world (src/missions.js FG.missions.run): the gates to fly through, a beam of light
// over the runway to land on, and round the strips in the woods a forest: trees where the satellite picture shows wood,
// standing on the real ground, none on the runway or in its approach. In poor visibility (wx.vis under 8 km) haze that
// thickens with the distance: thin shells round the eye, each hiding a little of what is behind it; fog lies on the
// ground, so from above it is a white sea with the hills sticking out. A layer of its own under the aircraft, drawn with
// the 3D view's renderer (js/view3d.js planeLayer); the terrain hides what is behind it.
import * as THREE from 'three';

const DEG = Math.PI / 180;
const EARTH = 2 * Math.PI * 6371008.8;
const merc = (lat, lon) => [(lon + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2)) / Math.PI) / 2];
const unitAt = (lat) => 1 / (EARTH * Math.cos(lat * DEG)); // (mercator units a metre, as MapLibre's)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// always the same trees: a number 0…1 from a place in the grid
const rnd = (i, j, k = 0) => { const n = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return n - Math.floor(n); };

// ---------- trees ----------
// A cone (or a crown) of flat faces with the light painted on: brighter towards the top and the south.
function painted(g, y0, y1, dark, light) {
  g = g.index ? g.toNonIndexed() : g;
  g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal, c = new Float32Array(p.count * 3), a = new THREE.Color(dark), b = new THREE.Color(light), t = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const up = clamp((p.getZ(i) - y0) / (y1 - y0), 0, 1), sun = 0.5 + 0.5 * clamp(0.35 * n.getX(i) - 0.6 * n.getY(i) + 0.6 * n.getZ(i), -1, 1);
    t.copy(a).lerp(b, 0.45 * up + 0.55 * sun);
    c.set([t.r, t.g, t.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  return g;
}
function join(parts) {
  const n = parts.reduce((s, g) => s + g.attributes.position.count, 0), out = new THREE.BufferGeometry();
  for (const k of ['position', 'color']) {
    const a = new Float32Array(n * 3);
    let o = 0;
    for (const g of parts) { a.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
    out.setAttribute(k, new THREE.BufferAttribute(a, 3));
  }
  return out;
}
// 1 m tall, its foot at 0, z up
const cone = (r, h, z, seg) => new THREE.ConeGeometry(r, h, seg, 1, true).rotateX(Math.PI / 2).translate(0, 0, z + h / 2);
const TREES = {
  conifer: () => join([painted(cone(0.2, 0.55, 0.1, 6), 0, 1, '#142318', '#365030'), painted(cone(0.145, 0.45, 0.36, 6), 0, 1, '#16271a', '#3f5a36'), painted(cone(0.085, 0.34, 0.66, 5), 0, 1, '#1a2d1d', '#48643b')]),
  jungle: () => join([painted(new THREE.CylinderGeometry(0.018, 0.03, 0.62, 4, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.31), 0, 0.6, '#3a3427', '#6d6250'),
    painted(new THREE.IcosahedronGeometry(0.3, 0).scale(1, 1, 0.62).translate(0, 0, 0.76), 0.5, 1, '#16301a', '#456f32'), painted(new THREE.IcosahedronGeometry(0.2, 0).scale(1, 1, 0.7).translate(0.17, 0.1, 0.66), 0.5, 1, '#142c18', '#3d652d')]),
};
const TALL = { conifer: [13, 27], jungle: [20, 38] };

// Where the trees round an airport stand: { lat0, lon0, xyz: [x east, y north, z, height, turn, shade …] in metres }.
async function forest(code, kind) {
  const G = FG.game, a = G.airportByCode[code], rws = G.airportRunways(code) || [];
  if (!a || !rws.length) return null;
  const small = matchMedia('(pointer: coarse)').matches || FG.lite;
  const kx = 111320 * Math.cos(a.lat * DEG), ky = 111320;
  const xy = (lat, lon) => [(lon - a.lon) * kx, (lat - a.lat) * ky];
  // metres from a runway: along it (0…1, past its ends too) and off its centre line
  const strips = rws.map((r) => { const p = xy(r[0], r[1]), q = xy(r[2], r[3]), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return { p, u: [(q[0] - p[0]) / l, (q[1] - p[1]) / l], l, w: (r[4] || 30) / 2 }; });
  const clear = (x, y) => {
    let near = Infinity;
    for (const s of strips) {
      const dx = x - s.p[0], dy = y - s.p[1], along = dx * s.u[0] + dy * s.u[1], off = Math.abs(dx * s.u[1] - dy * s.u[0]);
      const past = Math.max(0, -along, along - s.l);
      if (past === 0 && off < s.w + 38) return -1;
      if (past > 0 && past < 420 && off < s.w + 30 + past * 0.12) return -1; // (the way in, opening out)
      near = Math.min(near, Math.hypot(past, Math.max(0, off - s.w)));
    }
    return near;
  };
  const R = small ? 1700 : 2700, z = 14;
  let photo = null;
  try { photo = await FG.taxiFit.photo([[a.lat, a.lon]], R + 200, z); } catch (e) { /* no picture: wood everywhere, with clearings */ }
  const wood = (lat, lon, i, j) => {
    const c = photo && photo.at(lat, lon);
    if (!c) return rnd(Math.floor(i / 9), Math.floor(j / 9), 5) > 0.35;
    const l = (c[0] + c[1] + c[2]) / 3;
    if (kind === 'jungle') return l > 10 && l < 98 && c[1] >= c[0] - 1 && c[1] >= c[2] - 1; // (dark green; water is bluer)
    // (over 25 m: a meadow is lighter, a purer green and smooth, a wood is dull or speckled with shadows)
    let r = 0, g = 0, b = 0, q = 0, k = 0;
    for (let v = -10; v <= 10; v += 5) for (let u = -10; u <= 10; u += 5) {
      const e = photo.at(lat + v / ky, lon + u / kx); if (!e) continue;
      const t = (e[0] + e[1] + e[2]) / 3; r += e[0]; g += e[1]; b += e[2]; q += t * t; k++;
    }
    r /= k; g /= k; b /= k;
    const m = (r + g + b) / 3, pure = (g - b) / m;
    return m > 10 && m < 92 && g >= r - 1 && g >= b - 1 && (pure < 0.34 || (m < 68 && pure < 0.42) || (m < 78 && q / k - m * m > 170));
  };
  const step = small ? 26 : 19, n = Math.ceil(R / step), at = [], most = small ? 3800 : 13000;
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const x = (i + rnd(i, j) - 0.5) * step, y = (j + rnd(i, j, 1) - 0.5) * step, d = Math.hypot(x, y);
      if (d > R) continue;
      const near = clear(x, y);
      if (near < 0 || rnd(i, j, 2) > (near < 500 ? 1 : 0.42)) continue; // (thinner further off)
      const lat = a.lat + y / ky, lon = a.lon + x / kx;
      if (wood(lat, lon, i, j)) at.push({ x, y, lat, lon, near, r: rnd(i, j, 3), q: rnd(i, j, 4) });
    }
  }
  at.sort((p, q) => p.near - q.near);
  at.length = Math.min(at.length, most);
  const h = FG.flat ? await FG.flat.heightsAt(at.map((t) => [t.lat, t.lon]), 12) : at.map(() => 0);
  const [lo, hi] = TALL[kind];
  return { a, list: at.map((t, i) => ({ ...t, z: h[i], tall: lo + (hi - lo) * (0.65 * t.r + 0.35 * t.q) })).filter((t) => t.z != null) };
}

// ---------- haze and fog ----------
const FOG_TOP = 110; // m over the airport
function makeHaze(vis) {
  const n = matchMedia('(pointer: coarse)').matches || FG.lite ? 10 : 22, L = (vis * 1000) / 3; // (at `vis` 95 % is gone)
  const far = Math.max(600, L * 4.2), near = Math.min(30, L * 0.2);
  const g = new THREE.Group();
  let before = 0;
  g.userData.shells = [];
  for (let i = 0; i < n; i++) {
    const r = near * Math.pow(far / near, i / (n - 1)), a = i === n - 1 ? 0.985 : 1 - Math.exp(-(r - before) / L);
    before = r;
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20), new THREE.MeshBasicMaterial({ color: '#cdd3d9', transparent: true, opacity: a, depthWrite: false, side: THREE.DoubleSide }));
    m.renderOrder = 100 - i; m.frustumCulled = false; m.userData.a = a;
    g.userData.shells.push(m); g.add(m);
  }
  return g;
}

// ---------- the layer ----------
const layer = {
  id: 'fg-mission', type: 'custom', renderingMode: '3d',
  onAdd(map) {
    this.map = map;
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.shift = new THREE.Matrix4(); this.inv = new THREE.Matrix4(); this.v4 = new THREE.Vector4();
    this.gates = []; this.woods = new Map(); this.beam = null; this.for = null;
  },
  // a thing at a place: its own frame, metres east, north and up
  put(o, lat, lon, h) { o.userData.at = { m: merc(lat, lon), u: unitAt(lat), h }; o.matrixAutoUpdate = false; this.world.add(o); return o; },
  drop(o) { this.world.remove(o); o.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); }); },
  build(run) {
    for (const g of this.gates) this.drop(g);
    this.gates = [];
    if (this.beam) { this.drop(this.beam); this.beam = null; }
    for (const k of ['haze', 'sea']) if (this[k]) { this.drop(this[k]); this[k] = null; }
    this.for = run;
    if (!run) return;
    for (const g of run.gates) {
      const o = new THREE.Group();
      const tube = Math.max(4, g.r * 0.026);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(g.r, tube, 8, 56), new THREE.MeshBasicMaterial({ color: '#ffb000', transparent: true, opacity: 0.95 }));
      const glow = new THREE.Mesh(new THREE.RingGeometry(g.r * 0.86, g.r, 56), new THREE.MeshBasicMaterial({ color: '#ffb000', transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
      o.add(ring, glow);
      o.userData.gate = g; o.userData.parts = [ring, glow];
      this.gates.push(this.put(o, g.lat, g.lon, g.h));
    }
    const e = run.end;
    if (e) {
      const geo = new THREE.CylinderGeometry(16, 9, 1100, 16, 1, true).rotateX(Math.PI / 2).translate(0, 0, 550);
      const mat = new THREE.ShaderMaterial({
        uniforms: { uA: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        vertexShader: 'varying float vZ; void main() { vZ = position.z / 1100.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float uA; varying float vZ; void main() { float a = uA * (1.0 - vZ) * (1.0 - vZ); gl_FragColor = vec4(vec3(1.0, 0.72, 0.18) * a, a); }',
      });
      this.beam = this.put(new THREE.Mesh(geo, mat), e.lat, e.lon, null);
      if (FG.flat) FG.flat.heightsAt([[e.lat, e.lon]], 12).then(([h]) => { if (this.beam) this.beam.userData.at.h = h || 0; }, () => {});
    }
    const w = run.m.wx;
    if (e && w.vis && w.vis < 8) {
      this.haze = this.put(makeHaze(w.vis), e.lat, e.lon, 0);
      if (w.fog) {
        const sea = new THREE.Mesh(new THREE.CircleGeometry(32000, 48), new THREE.MeshBasicMaterial({ color: '#dfe4e9', transparent: true, opacity: 0.97, depthWrite: false, side: THREE.DoubleSide }));
        sea.renderOrder = 50;
        this.sea = this.put(sea, e.lat, e.lon, null);
      }
    }
    const want = new Set();
    if (run.m.trees) { want.add(`${run.m.at}|${run.m.trees}`); if (run.m.trees2) want.add(`${run.m.trees2}|${run.m.trees}`); }
    for (const [k, o] of this.woods) if (!want.has(k)) { if (o.obj) this.drop(o.obj); this.woods.delete(k); }
    for (const k of want) if (!this.woods.has(k)) this.grow(k);
  },
  async grow(key) {
    const [code, kind] = key.split('|'), entry = {};
    this.woods.set(key, entry);
    let f = null;
    try { f = await forest(code, kind); } catch (e) { console.warn('the forest at', code, e); }
    if (!f || !f.list.length || this.woods.get(key) !== entry) return;
    const mesh = new THREE.InstancedMesh(TREES[kind](), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), f.list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 0, 1), col = new THREE.Color();
    // (heights from a middle one, so the numbers stay small)
    const z0 = f.list[f.list.length >> 1].z;
    f.list.forEach((t, i) => {
      const wide = t.tall * (0.8 + 0.5 * t.q);
      m.compose(new THREE.Vector3(t.x, t.y, t.z - z0 - 0.8), q.setFromAxisAngle(up, t.r * 6.283), new THREE.Vector3(wide, wide, t.tall));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, col.setRGB(0.8 + 0.4 * t.q, 0.85 + 0.3 * t.r, 0.8 + 0.3 * t.q));
    });
    mesh.frustumCulled = false;
    entry.n = f.list.length;
    entry.obj = this.put(mesh, f.a.lat, f.a.lon, z0);
    this.map.triggerRepaint();
  },
  render(gl, args) {
    const M = FG.missions, run = M && M.run, map = this.map;
    const P = FG.pilot;
    if ((run || null) !== this.for) this.build(run || null);
    if (!run || !P.active) return;
    const pd = args.defaultProjectionData;
    if (map.getProjection().type === 'globe' && pd.projectionTransition >= 0.5) return; // (only close to the ground)
    const planes = map.getLayer('fg-planes'), renderer = planes && planes.implementation && planes.implementation.renderer;
    if (!renderer) return;
    const c = map.getCenter(), [cx, cy] = merc(c.lat, c.lng);
    this.camera.projectionMatrix.fromArray(pd.fallbackMatrix).multiply(this.shift.makeTranslation(cx, cy, 0));
    const place = (o, turn = 0) => {
      const { m, u, h } = o.userData.at, s = Math.sin(turn), k = Math.cos(turn);
      let x = m[0] - cx;
      x -= Math.round(x); // (the copy of the world the view is in)
      // columns: the thing's x (right of its course), y (along it), z up; mercator's y runs south
      o.matrix.set(u * k, u * s, 0, x, u * s, -u * k, 0, m[1] - cy, 0, 0, u, (h || 0) * u, 0, 0, 0, 1);
      o.matrixWorldNeedsUpdate = true;
    };
    const s = P.state, light = FG.game.daylight ? FG.game.daylight(s.lat, s.lon, FG.game.state.time) : 1;
    const t = performance.now() / 1000;
    for (const o of this.gates) {
      const g = o.userData.gate, i = run.gates.indexOf(g) - run.next, [ring, glow] = o.userData.parts;
      o.visible = !g.gone && i < 4 && !run.over;
      if (!o.visible) continue;
      place(o, g.course * DEG);
      if (!o.userData.up) { o.userData.up = true; for (const p of o.children) p.rotation.x = Math.PI / 2; } // (upright, across the way)
      const next = i === 0;
      ring.material.color.set(next ? '#ffb000' : '#ffffff');
      ring.material.opacity = next ? 0.95 : 0.5 - 0.12 * i;
      glow.material.opacity = next ? 0.14 + 0.08 * Math.sin(t * 4) : 0;
    }
    if (this.beam) {
      const b = this.beam, e = run.end, d = FG.game.distanceKm({ lat: s.lat, lon: s.lon }, e) * 1000;
      const a = clamp((d - 900) / 1500, 0, 1) * (0.32 + 0.25 * (1 - light));
      b.visible = a > 0.01 && b.userData.at.h != null && !run.over && !(run.gates.length && run.next < run.gates.length - 2);
      if (b.visible) { b.material.uniforms.uA.value = a; place(b); }
    }
    const dim = 0.12 + 0.88 * light;
    for (const w of this.woods.values()) if (w.obj) { place(w.obj); w.obj.material.color.setScalar(dim); }
    if (this.haze) this.air(run, s, light, c, cx, cy, pd);
    renderer.resetState();
    renderer.render(this.scene, this.camera);
    renderer.resetState();
    if (map.painter && map.painter.context && map.painter.context.setDirty) map.painter.context.setDirty();
  },
  // the haze round the eye (where the projection has its w = 0), and the top of the fog
  air(run, s, light, c, cx, cy, pd) {
    const e = run.end, u = unitAt(c.lat);
    this.v4.set(0, 0, 1, 0).applyMatrix4(this.inv.copy(this.camera.projectionMatrix).invert());
    const eye = [this.v4.x / this.v4.w, this.v4.y / this.v4.w, this.v4.z / this.v4.w];
    const base = this.sea ? (e.h != null ? e.h : s.groundH) + FOG_TOP : Infinity, over = eye[2] / u - base; // (m the eye is over the fog)
    const inside = clamp(0.5 - over / 50, 0, 1);
    this.haze.matrix.set(u, 0, 0, eye[0], 0, -u, 0, eye[1], 0, 0, u, eye[2], 0, 0, 0, 1);
    this.haze.matrixWorldNeedsUpdate = true;
    this.haze.visible = inside > 0.01;
    const k = 0.1 + 0.9 * light, dull = run.m.wx.fog || run.m.wx.snow ? 1 : 0.82;
    for (const m of this.haze.userData.shells) { m.material.opacity = m.userData.a * inside; m.material.color.setRGB(0.61 * k * dull, 0.65 * k * dull, 0.69 * k * dull); }
    if (!this.sea) return;
    this.sea.visible = inside < 0.99;
    const { m, u: us } = this.sea.userData.at;
    this.sea.matrix.set(us, 0, 0, m[0] - cx, 0, -us, 0, m[1] - cy, 0, 0, us, base * us, 0, 0, 0, 1);
    this.sea.matrixWorldNeedsUpdate = true;
    this.sea.material.opacity = 0.97 * (1 - inside);
    this.sea.material.color.setRGB(0.78 * k, 0.81 * k, 0.84 * k);
  },
};

// into the 3D view's map as soon as it is there (and again if it is made anew)
setInterval(() => {
  const v = FG.view3d, map = v && v.ready && v.map;
  if (!map || !FG.missions || !map.getLayer || !map.getLayer('fg-planes') || map.getLayer('fg-mission')) return;
  map.addLayer(layer, 'fg-planes');
}, 400);
FG.mission3d = { layer, forest }; // (for debugging and the tests)

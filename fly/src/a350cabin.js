// The A350's cabin: its walls, windows, floor, consoles and bare dashboard with their light baked in, the seats, the
// pedals, side-sticks and tillers that move, the side windows that open with their cranks, and the tablets on their arms
// (cockpits/A350-cabin.bin, made by tools/build_a350_cabin.py, which says what is in the file). src/cockpit3d.js puts it
// round the A350s' and the A380's dashboard; src/tablet.js draws what the tablets show.
import * as THREE from 'three';

const URL_ = new URL('../cockpits/A350-cabin.bin', import.meta.url).href;
export const cabin = { data: null, loading: null, failed: false };
export function load() {
  return (cabin.loading ||= fetch(URL_).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); }).then(read)
    .then((d) => (cabin.data = d)).catch((e) => { cabin.failed = true; console.warn('the A350\'s cabin (cockpits/A350-cabin.bin) did not load:', e); return null; }));
}
const half = (h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023; return s * (e ? 2 ** (e - 15) * (1 + f / 1024) : 2 ** -14 * (f / 1024)); };
async function read(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x43353341) throw new Error('not an A350 cabin');
  const np = dv.getUint32(8, true), len = dv.getUint32(12, true); let o = 16 + np * 4;
  const body = await new Response(new Blob([new Uint8Array(buf, o, len)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  o += len;
  const pics = await Promise.all(Array.from({ length: np }, (_, i) => { const n = dv.getUint32(16 + i * 4, true), b = new Blob([new Uint8Array(buf, o, n)], { type: 'image/webp' }); o += n; return createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }));
  const b = new DataView(body), jl = b.getUint32(0, true), info = JSON.parse(new TextDecoder().decode(new Uint8Array(body, 4, jl)));
  const n = info.nv, pos = new Float32Array(n * 3), nor = new Int8Array(n * 3), uv = new Float32Array(n * 2), col = new Uint16Array(n * 3);
  const lin = Uint16Array.from({ length: 256 }, (_, i) => { const x = i / 255; return Math.round((x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) * 65535); }); // (as light: what the shader works with)
  const p = new Int16Array(body, 4 + jl, n * 10), c = new Uint8Array(body, 4 + jl, n * 20), s = new Int8Array(body, 4 + jl, n * 20), h = new Uint16Array(body, 4 + jl, n * 10);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = p[i * 10 + k] / 10000; nor[i * 3 + k] = s[i * 20 + 8 + k]; col[i * 3 + k] = lin[c[i * 20 + 16 + k]]; }
    uv[i * 2] = half(h[i * 10 + 6]); uv[i * 2 + 1] = half(h[i * 10 + 7]);
  }
  return { info, pics, pos, nor, uv, col, idx: new Uint32Array(body.slice(4 + jl + n * 20)) };
}

const EYE = 0.53;
// a part's shapes in one material, as the file has them and (mirror) their mirror image on the captain's side
function geometry(D, [first, count], sides) {
  const map = new Map(), src = [], out = [], F = D.idx;
  for (let i = first * 3; i < (first + count) * 3; i++) { let k = map.get(F[i]); if (k === undefined) { map.set(F[i], (k = src.length)); src.push(F[i]); } out.push(k); }
  const n = src.length, m = sides.length, pos = new Float32Array(n * 3 * m), nor = new Int8Array(n * 3 * m), uv = new Float32Array(n * 2 * m), col = new Uint16Array(n * 3 * m), idx = new Uint32Array(out.length * m);
  sides.forEach((s, q) => {
    for (let i = 0; i < n; i++) {
      const a = src[i], b = q * n + i;
      for (let k = 0; k < 3; k++) { const f = k ? 1 : s; pos[b * 3 + k] = D.pos[a * 3 + k] * f; nor[b * 3 + k] = D.nor[a * 3 + k] * f; col[b * 3 + k] = D.col[a * 3 + k]; }
      uv[b * 2] = D.uv[a * 2]; uv[b * 2 + 1] = D.uv[a * 2 + 1];
    }
    for (let i = 0; i < out.length; i += 3) { const o = q * out.length + i; idx[o] = q * n + out[i]; idx[o + 1] = q * n + out[i + (s < 0 ? 2 : 1)]; idx[o + 2] = q * n + out[i + (s < 0 ? 1 : 2)]; }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
  g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere();
  return g;
}

// The cabin's meshes; what moves on it (pose) and what is clicked (clickables). `screen`: the tablets' picture.
export function makeCabin(D, screen) {
  const root = new THREE.Group(), clickables = [], glossy = [];
  const tex = D.pics.map((b, i) => {
    const t = new THREE.Texture(b); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    if (D.info.mats.some((m) => m.tex === i)) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true; return t;
  });
  const mats = D.info.mats.map((m) => {
    if (m.name === 'screen') return new THREE.MeshBasicMaterial({ map: screen, toneMapped: false });
    if (m.name === 'glass') { const g = new THREE.MeshStandardMaterial({ color: 0xc9dbe4, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.10, depthWrite: false, side: THREE.DoubleSide }); glossy.push([g, 1]); return g; }
    const x = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: m.rough, metalness: m.metal });
    if (m.tex >= 0) x.map = tex[m.tex];
    if (m.nor >= 0) { x.normalMap = tex[m.nor]; x.normalScale.set(m.name === 'seat' ? 0.9 : 0.7, m.name === 'seat' ? 0.9 : 0.7); }
    if (m.alpha) { x.transparent = true; x.depthWrite = false; x.polygonOffset = true; x.polygonOffsetFactor = -1; x.polygonOffsetUnits = -1; }
    if (m.metal || m.name === 'black') glossy.push([x, m.metal ? 1 : 0.35]);
    return x;
  });
  const sticks = [], boots = [], pedals = [], tillers = [], panes = [], cranks = [], screens = [];
  for (const p of D.info.parts) {
    const moves = !['static', 'fixed'].includes(p.name);
    for (const sides of p.mirror ? (moves ? [[1], [-1]] : [[1, -1]]) : [[1]]) {
      const s = sides[0], g = new THREE.Group(), piv = new THREE.Vector3(p.piv[0] * (moves ? s : 0), moves ? p.piv[1] : 0, moves ? p.piv[2] : 0), meshes = [];
      g.position.copy(piv); root.add(g);
      for (const [m, at] of Object.entries(p.at)) {
        const geo = geometry(D, at, sides); if (moves) geo.translate(-piv.x, -piv.y, -piv.z);
        const mesh = new THREE.Mesh(geo, mats[m]), n = D.info.mats[m].name;
        mesh.castShadow = !['glass', 'decal', 'screen'].includes(n); mesh.receiveShadow = !['glass', 'screen'].includes(n); if (n === 'glass') mesh.renderOrder = 5;
        g.add(mesh); meshes.push(mesh);
      }
      const it = { g, s, at: piv, meshes, a: 0, b: 0 };
      if (p.name === 'stick') sticks.push(it);
      else if (p.name.startsWith('boot')) { it.k = (Number(p.name.slice(4)) + 0.6) / 5; boots.push(it); }
      else if (p.name.startsWith('pedal')) { it.right = p.piv[0] * s > EYE * s; pedals.push(it); }
      else if (p.name === 'tiller') tillers.push(it);
      else if (p.name === 'pane') panes.push(it);
      else if (p.name === 'crank') cranks.push(it);
      else if (p.name.startsWith('screen')) { it.side = p.name.endsWith('R') ? 1 : 0; screens.push(it); }
    }
  }
  // the windows: open (0 … 1) and where they are going, one a side (0 the captain's)
  const win = [0, 1].map(() => ({ open: 0, to: 0 }));
  const W = D.info.pane, V = (a, s) => new THREE.Vector3(a[0] * s, a[1], a[2]);
  for (const it of [...panes, ...cranks]) { it.w = win[it.s > 0 ? 1 : 0]; it.side = it.s > 0 ? 1 : 0; }
  for (const it of panes) { it.n = V(W.n, it.s); it.aft = V(W.aft, it.s); }
  for (const it of cranks) it.axis = V(W.axis, it.s);
  const near = (a, b, k) => a + (b - a) * k, smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  const X = new THREE.Vector3(1, 0, 0);
  let steerWas = 0;
  function pose(st, dt) {
    const k = 1 - Math.exp(-dt / 0.06), pitch = st.stick || 0, roll = st.roll || 0, rud = st.rud || 0, brake = st.parking ? 0 : st.brake || 0;
    for (const it of [...sticks, ...boots]) {
      it.a = near(it.a, 0.26 * pitch, k); it.b = near(it.b, 0.26 * roll, k); // (back: nose up; right: right)
      it.g.rotation.set(it.a * (it.k || 1), it.b * (it.k || 1), 0);
    }
    for (const it of pedals) { // (right rudder: the right one ahead, the left one back; both tip ahead for the brakes)
      it.a = near(it.a, rud * (it.right ? 1 : -1), k); it.b = near(it.b, brake, k);
      it.g.position.set(it.at.x, it.at.y + it.a * 0.050, it.at.z + it.a * 0.004); it.g.rotation.x = -0.30 * it.b;
    }
    steerWas = near(steerWas, st.onGround && (st.V || 0) < 40 ? (Math.abs(rud) > Math.abs(roll) ? rud : roll) : 0, k);
    for (const it of tillers) it.g.rotation.z = -steerWas * 1.1;
    let busy = false;
    for (const w of win) { const d = w.to - w.open; if (d) { w.open += Math.sign(d) * Math.min(Math.abs(d), dt / 2.6); busy = true; } }
    for (const it of cranks) it.g.quaternion.setFromAxisAngle(it.axis, -it.s * it.w.open * Math.PI * 6);
    for (const it of panes) {
      const a = smooth(it.w.open / 0.3), b = smooth((it.w.open - 0.25) / 0.75);
      it.g.position.copy(it.at).addScaledVector(it.n, W.out * a).addScaledVector(it.aft, W.slide * b);
      it.g.rotation.z = W.turn * b * it.s;
    }
    return busy;
  }
  return { root, clickables, glossy, mats, pose, win, cranks, panes, screens, sticks, light: D.info.plates, X };
}

// Landing gear with working doors, for the aircraft in FG.data.gearRigs (the A320 family and the A350s; the others keep
// the simpler gear of js/gear3d.js, whose addGear, setGear, setOleo and setBogies come here for these).
// - The doors are cut out of the model's own skin, so shut they are the belly itself, in the livery, with a thin seam
//   round them. Behind them is a wheel bay with walls and a roof; what the model has inside there is taken out.
// - Each leg turns about its pintle, its stays fold at their knees, the hydraulic cylinders push and pull their rods,
//   the hinges turn. Everything is posed from where its two ends are, so nothing comes apart on the way.
// - The order is the real one: the big doors open, the legs move, the big doors shut again. The small doors (the
//   fairings on the main legs, the hinged ones at their tops, the nose leg's rear ones) go with their leg and stay
//   open while it is down.
// Sizes: Airbus, "Aircraft characteristics, airport and maintenance planning", A320 (2-7-0 doors clearances, 2-9-0
// landing gear) and A350 (2-7-0, 2-9-0, 2-9-1), and photographs from below with the doors shut and moving.
//
// All in metres: x right, y ahead of the middle, z up. The gear's group holds one node, 'rig', that brings metres to
// the model's units; every part hangs in it. What moves is told in the nodes' userData (plain numbers, so the Rust
// app's export carries them: src/browser_pose.rs there does the same sums):
//   hinge [x, y, z] + keys [in, angle, in, angle, …]: turns about that axis; `in` is how far the gear is down (0 … 1),
//     or with `by` how far that leg is down
//   act { a: [node, x, y, z], b: [node, x, y, z] }: a cylinder from a, its rod from b (children 0 and 1)
//   bar { a, b, l: [l1, l2], bend: [x, y, z] }: two links from a and b meeting at a knee, bent that way (as a's node
//     turns); `a` may be another bar's knee: ['knee:<its name>']
//   skin: a door's outside (always drawn), inner: its inside (drawn while it is open), fine: left out far away
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PAINT, paint, rod, box, ball, lathe, tyreAt, wheelAt, gearMaterial, lightMaterial } from './gear3d.js';

const DEG = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const Yup = V(0, 1, 0);

// ---------- the sizes ----------
// `at`: metres behind the nose; offsets of the main gear's are from its pintle (+ behind it). Doors are outlines seen
// from below: [out from the middle, behind the pintle]. `top`: up the belly fairing's side to the wing.
const FAMILY = {
  a320: {
    gap: 0.013, thick: 0.055,
    nose: {
      pivot: 5.33, rake: 9, leg: 1.957, ext: 0.24, ret: 92, r: 0.385, w: 0.225, gap: 0.5, loaded: 0.36, thick: 0.075,
      halves: [[2.91, 0.46], [5.07, 0.46], [5.56, 0.46]], split: 5.07, plate: [4.64, 0.125], corner: 0.11,
      open: [86, 88], depth: 1.05, arms: 3,
      stay: { a: [1.12, 0.12], b: [0.31, 0.73], l: 0.5 }, pull: { a: [0.36, 0.78], b: [0.24, -0.1] }, push: [0.36, 4.42, 0.6, 0.29],
    },
    main: {
      y: 3.795, up: 0.22, rake: 7.4, ret: 81.5, yaw: 0, ext: 0.38, r: 0.584, w: 0.43, gap: 0.927, rows: 1, pitch: 0, loaded: 0.55, thick: 0.125,
      from: -0.87, to: 0.97, inner: 0.222, hinge: [0.43, 0.09], open: 84,
      door: [[0.222, -0.87], [1.35, -0.87], ['arc', 1.35, -0.27, -1], ['arc', 1.15, 0.32, 1], [0.222, 0.97]],
      fairing: [['root', -0.15], [2.34, -0.23], [2.5, -0.62], [2.62, -0.8], [2.885, -0.8], [3.53, -0.61], [3.53, 0.32], ['root', 0.24]],
      flap: [[3.53, -0.59], [3.53, 0.32], [4.04, 0.32], [4.04, -0.47]], flapOpen: 108,
      push: { a: [0.49, 0.315], b: 1.167, at: 0.42 }, roof: 1.95, shoulder: 0.34,
      stays: [{ a: [1.155, 0, -0.115], b: [0.15, 0.03, 1.5], l: 0.4, bend: [0, 1, 0], lock: true }],
      pull: { a: [0.95, 0.1, -0.03], b: [0.17, 0.1, 0.16] }, brace: 0.5,
    },
  },
  a350: {
    gap: 0.016, thick: 0.07,
    nose: {
      pivot: 4.91, rake: 6, leg: 2.6, ext: 0.26, ret: 98, r: 0.525, w: 0.39, gap: 0.765, loaded: 0.5, thick: 0.1,
      halves: [[1.42, 0.78], [3.75, 1.05], [3.75, 0.74], [5.12, 0.72]], split: 3.75, plate: null, corner: 0.12,
      open: [72, 82], depth: 1.75, arms: 3,
      stay: { a: [1.5, 0.12], b: [0.36, 1.02], l: 0.52 }, pull: { a: [0.45, 1.0], b: [0.32, -0.12] }, push: [0.72, 3.45, 0.62, 0.62],
    },
    main: {
      y: 5.3, up: 0.42, rake: 0, ret: 77.5, yaw: 6.4, ext: 0.46, r: 0.7, w: 0.53, gap: 1.73, rows: 2, pitch: 2.04, loaded: 0.665, thick: 0.2, tilt: 9,
      from: -2.35, to: 1.55, inner: 0.36, hinge: [0.757, 0.28], open: 81.3,
      door: [[0.36, -2.35], [1.92, -2.35], [2.1, -2.31], [2.27, -2.2], [2.37, -2.04], [2.42, -1.85], [2.42, -1.2], [2.46, -1.02], [2.56, -0.86], [2.72, -0.72],
        ['top', -0.56], ['top', 0.78], [2.72, 0.86], [2.5, 0.93], [2.42, 1.0], [2.4, 1.12], [2.35, 1.3], [2.22, 1.44], [2.05, 1.52], [1.85, 1.55], [0.36, 1.55]],
      fairing: [['root', -0.4], [3.3, -0.5], [3.52, -0.85], [3.66, -1.32], [3.78, -1.45], [4.1, -1.45], [5.0, -0.92], [5.0, 1.36], ['root', 1.36]],
      flap: [[5.0, -0.52], [5.0, 0.46], [5.74, 0.46], [5.74, -0.4]], flapOpen: 106,
      push: { a: [0.86, 0.95], b: 1.75, at: 0.35 }, roof: 2.9, shoulder: 0.62,
      stays: [{ a: [2.05, 1.2, -0.4], b: [0.2, 0.2, 2.0], l: 0.42, bend: [1, 0, 0], lock: true }, { a: [2.05, -1.1, -0.4], b: [0.2, -0.2, 2.0], l: 0.42, bend: [1, 0, 0], lock: true }],
      pull: { a: [1.45, 0, -0.1], b: [0.26, 0, 0.3] }, brace: 0.42,
    },
  },
};
// (six wheels on each main leg: longer bogies and bays)
FAMILY.a350k = { ...FAMILY.a350, main: { ...FAMILY.a350.main, rows: 3, pitch: 1.4, from: -2.75, to: 1.95,
  door: FAMILY.a350.main.door.map(([x, a]) => [x, a < -1.1 ? a - 0.4 : a > 0.95 ? a + 0.4 : a]) } };

// Colours of the bays and the doors' insides (photographs: light grey-green structure, dark where no light gets).
const TINT = { inside: 0x8b9396, rib: 0x9aa2a5, edge: 0x6d7376, seal: 0x121315, bay: 0x7d857f, deep: 0x15181a, frame: 0x59605c, cylinder: 0x7f8a94, hose: 0x26282c, steel: 0xb3b8bd, tag: 0xb23a30, spring: 0x8c8f73 };

export const rigSpec = (gear) => (FG.data.gearRigs || {})[gear] || null;

// ---------- the model's skin ----------
// The triangles of the painted meshes near the gear, in metres, with a grid to look them up by where they are.
// Directions all round (`Skin.seen`).
const VIEWS = Array.from({ length: 60 }, (_, i) => { const z = 1 - (i + 0.5) / 30, r = Math.sqrt(1 - z * z), a = i * 2.39996323; return [r * Math.cos(a), r * Math.sin(a), z]; });

class Skin {
  constructor(scene, size, reach) {
    this.size = size;
    this.meshes = [];
    this.tris = [];
    this.extra = [];   // (faces added: only for `seen`)
    this.last = [];
    scene.traverse((o) => { if (o.isMesh && o.material.userData && o.material.userData.livFlex && !o.material.transparent && o.geometry.groups.length < 2) this.meshes.push(o); });
    const v = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
    this.meshes.forEach((o, mi) => {
      const pos = o.geometry.attributes.position, idx = o.geometry.index;
      const n = idx ? idx.count : pos.count;
      for (let t = 0; t < n; t += 3) {
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let k = 0; k < 3; k++) {
          v[k].fromBufferAttribute(pos, idx ? idx.getX(t + k) : t + k);
          v[k].x *= size.wide; v[k].y *= size.len; v[k].z *= size.wide;
          x0 = Math.min(x0, v[k].x); x1 = Math.max(x1, v[k].x); y0 = Math.min(y0, v[k].y); y1 = Math.max(y1, v[k].y);
        }
        if (!reach.some((r) => x1 > r[0] && x0 < r[1] && y1 > r[2] && y0 < r[3])) continue;
        this.tris.push({ mesh: mi, t: t / 3, at: this.tris.length, p: v.map((q) => q.clone()) });
      }
    });
    this.down = this.grid('x', 'y');
    this.side = this.grid('y', 'z');
  }
  grid(a, b) {
    const cells = new Map(), s = 0.3;
    this.tris.forEach((t, i) => {
      const A = t.p.map((q) => q[a]), B = t.p.map((q) => q[b]);
      for (let m = Math.floor(Math.min(...A) / s); m <= Math.floor(Math.max(...A) / s); m++) {
        for (let n = Math.floor(Math.min(...B) / s); n <= Math.floor(Math.max(...B) / s); n++) {
          const k = m * 4096 + n;
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k).push(i);
        }
      }
    });
    const c = a === 'x' ? 'z' : 'x';
    // every surface the line at (u, v) goes through: its third coordinate
    return (u, v) => {
      const out = [];
      for (const i of cells.get(Math.floor(u / s) * 4096 + Math.floor(v / s)) || []) {
        const p = this.tris[i].p, w = bary(p[0][a], p[0][b], p[1][a], p[1][b], p[2][a], p[2][b], u, v, 1e-6);
        if (w) out.push(w[0] * p[0][c] + w[1] * p[1][c] + w[2] * p[2][c]);
      }
      return out;
    };
  }
  below(x, y) { const h = this.down(x + 1.3e-5, y + 1.7e-5); return h.length ? Math.min(...h) : null; }
  above(x, y) { const h = this.down(x + 1.3e-5, y + 1.7e-5); return h.length ? Math.max(...h) : null; }
  // can this spot be seen from anywhere outside: a line from it that gets out through nothing (with the doors shut)
  seen(c, own) {
    this.flat = this.flat || new Float64Array([...this.tris, ...this.extra].flatMap(({ p: [a, b, d] }) => [a.x, a.y, a.z, b.x - a.x, b.y - a.y, b.z - a.z, d.x - a.x, d.y - a.y, d.z - a.z]));
    const T = this.flat, me = own.at * 9, low = this.below(c.x, c.y);
    if (low == null || low > c.z - 0.004) return true;
    for (const [i, d] of VIEWS.entries()) {
      const [dx, dy, dz] = d;
      let hit = false;
      // (what stopped the last spot's line in this direction usually stops this one's too)
      const last = this.last[i] || 0;
      for (let q = -9; q < T.length && !hit; q += 9) {
        const o = q < 0 ? last : q;
        if (o === me) continue;
        const e1 = T[o + 3], e2 = T[o + 4], e3 = T[o + 5], f1 = T[o + 6], f2 = T[o + 7], f3 = T[o + 8];
        const h1 = dy * f3 - dz * f2, h2 = dz * f1 - dx * f3, h3 = dx * f2 - dy * f1, det = e1 * h1 + e2 * h2 + e3 * h3;
        if (det > -1e-12 && det < 1e-12) continue;
        const s1 = c.x - T[o], s2 = c.y - T[o + 1], s3 = c.z - T[o + 2], u = (s1 * h1 + s2 * h2 + s3 * h3) / det;
        if (u < -1e-6 || u > 1.000001) continue;
        const q1 = s2 * e3 - s3 * e2, q2 = s3 * e1 - s1 * e3, q3 = s1 * e2 - s2 * e1, w = (dx * q1 + dy * q2 + dz * q3) / det;
        if (w < -1e-6 || u + w > 1.000001) continue;
        if ((f1 * q1 + f2 * q2 + f3 * q3) / det > 0.004) { hit = true; this.last[i] = o; }
      }
      if (!hit) return true;
    }
    return false;
  }
  // is this spot of a face on the outside: nothing under it, or, on the belly fairing's upright side (inside `root`),
  // nothing beside it within a metre and a half
  outside(c, tri, upright) {
    const low = this.below(c.x, c.y);
    if (low == null || low > c.z - 0.02) return true;
    if (!upright) return false;
    const s = Math.sign(c.x) || 1;
    if (Math.abs(c.x) < this.root - 0.35 || Math.abs(c.x) > this.root) return false;
    const n = tri.p[1].clone().sub(tri.p[0]).cross(tri.p[2].clone().sub(tri.p[0]));
    return Math.abs(n.x) > 0.5 * n.length() && !this.side(c.y + 1.3e-5, c.z + 1.7e-5).some((x) => s * x > s * c.x + 0.02 && s * x < s * c.x + 1.5);
  }
}
function bary(ax, ay, bx, by, cx, cy, x, y, eps) {
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(d) < 1e-12) return null;
  const a = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, b = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d, c = 1 - a - b;
  return a >= -eps && b >= -eps && c >= -eps ? [a, b, c] : null;
}

// ---------- cutting ----------
// An outline ([u, v] points) made of convex pieces (its triangles, joined again where that stays convex).
const area = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
function convex(outline) {
  const p = area(outline) < 0 ? outline.slice().reverse() : outline;
  const tris = THREE.ShapeUtils.triangulateShape(p.map(([x, y]) => new THREE.Vector2(x, y)), []);
  const list = tris.map((t) => (turn(p[t[0]], p[t[1]], p[t[2]]) > 0 ? t.slice() : t.slice().reverse()));
  const ok = (q) => q.every((_, i) => turn(p[q[i]], p[q[(i + 1) % q.length]], p[q[(i + 2) % q.length]]) > -1e-9);
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < list.length && !again; i++) for (let j = i + 1; j < list.length && !again; j++) {
      const a = list[i], b = list[j];
      for (let k = 0; k < a.length && !again; k++) {
        const m = b.findIndex((q, n) => q === a[(k + 1) % a.length] && b[(n + 1) % b.length] === a[k]);
        if (m < 0) continue;
        const joined = [...a.slice(0, k + 1)];
        for (let n = 2; n < b.length; n++) joined.push(b[(m + n) % b.length]);
        joined.push(...a.slice(k + 1));
        if (ok(joined)) { list[i] = joined; list.splice(j, 1); again = true; }
      }
    }
  }
  return list.map((q) => q.map((i) => p[i]));
}
// An outline moved in by g all round.
function inset(outline, g) {
  const p = area(outline) < 0 ? outline.slice().reverse() : outline;
  const n = p.length;
  return p.map((b, i) => {
    const a = p[(i + n - 1) % n], c = p[(i + 1) % n];
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, l2 = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1;
    const n1 = [-(b[1] - a[1]) / l1, (b[0] - a[0]) / l1], n2 = [-(c[1] - b[1]) / l2, (c[0] - b[0]) / l2];
    const k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    const s = g / Math.max(0.3, k);
    return [b[0] + (n1[0] + n2[0]) * s, b[1] + (n1[1] + n2[1]) * s];
  });
}
// A flat face cut by a convex piece: the part in it, and the parts left outside. A corner is { w: its share of the
// triangle's three corners, m: where it is on the outline's plane }.
function slice(poly, piece) {
  const out = [];
  let rest = poly;
  for (let i = 0; i < piece.length && rest; i++) {
    const a = piece[i], b = piece[(i + 1) % piece.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-9) continue;
    const d = rest.map((q) => ((b[0] - a[0]) * (q.m[1] - a[1]) - (b[1] - a[1]) * (q.m[0] - a[0])) / l);
    if (d.every((x) => x > -1e-7)) continue;
    if (d.every((x) => x < 1e-7)) { out.push(rest); rest = null; break; }
    const inn = [], off = [];
    for (let k = 0; k < rest.length; k++) {
      const q = rest[k], r = rest[(k + 1) % rest.length], dq = d[k], dr = d[(k + 1) % rest.length];
      if (dq > -1e-7) inn.push(q);
      if (dq < 1e-7) off.push(q);
      if ((dq > 1e-7 && dr < -1e-7) || (dq < -1e-7 && dr > 1e-7)) {
        const t = dq / (dq - dr);
        const x = { w: q.w.map((e, n) => e + (r.w[n] - e) * t), m: [q.m[0] + (r.m[0] - q.m[0]) * t, q.m[1] + (r.m[1] - q.m[1]) * t] };
        inn.push(x); off.push(x);
      }
    }
    if (off.length > 2) out.push(off);
    rest = inn.length > 2 ? inn : null;
  }
  return { rest, out };
}
const steep = (tri) => { const n = tri.p[1].clone().sub(tri.p[0]).cross(tri.p[2].clone().sub(tri.p[0])); return Math.abs(n.z) < 0.6 * n.length(); };
// A face split where `d` (a number at each corner) changes sign: the parts below and above, or null.
function split(poly, d) {
  const a = [], b = [];
  poly.forEach((q, k) => {
    const n = (k + 1) % poly.length, r = poly[n];
    if (d[k] <= 1e-7) a.push(q);
    if (d[k] >= -1e-7) b.push(q);
    if ((d[k] < -1e-7 && d[n] > 1e-7) || (d[k] > 1e-7 && d[n] < -1e-7)) {
      const t = d[k] / (d[k] - d[n]), x = { w: q.w.map((e, i) => e + (r.w[i] - e) * t), m: q.m };
      a.push(x); b.push(x);
    }
  });
  return [d.some((x) => x < -1e-7) && a.length > 2 ? a : null, d.some((x) => x > 1e-7) && b.length > 2 ? b : null];
}
function carve(poly, pieces) {
  const inside = [];
  let left = [poly];
  for (const c of pieces) {
    const next = [];
    for (const q of left) {
      const { rest, out } = slice(q, c);
      if (rest) inside.push(rest);
      next.push(...(rest ? out : [q]));
    }
    left = next;
  }
  return { inside, left };
}

const CORNERS = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const mixV = (tri, w) => V(0, 0, 0).addScaledVector(tri.p[0], w[0]).addScaledVector(tri.p[1], w[1]).addScaledVector(tri.p[2], w[2]);
// The work on a model's skin: what is left of each triangle that was cut (the others are untouched).
class Cutter {
  constructor(skin) { this.skin = skin; this.left = new Map(); this.plates = []; }
  parts(i) { return this.left.get(i) || [CORNERS.map((w) => ({ w }))]; }
  // Cuts the hole `outline` out of the skin where `map(p)` lays it on the outline's plane (`skip`: not these faces), and
  // returns the door: the faces inside the outline moved in by `gap`, and the skin round there to read edges off.
  door(outline, gap, map, skip) {
    const hole = convex(outline), leaf = convex(inset(outline, gap));
    const us = outline.map((q) => q[0]), vs = outline.map((q) => q[1]);
    const bb = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    const faces = [], patch = [];
    this.skin.tris.forEach((tri, i) => {
      if (skip && skip(tri)) return;
      const m = tri.p.map(map);
      if (Math.max(m[0][0], m[1][0], m[2][0]) < bb[0] || Math.min(m[0][0], m[1][0], m[2][0]) > bb[1] || Math.max(m[0][1], m[1][1], m[2][1]) < bb[2] || Math.min(m[0][1], m[1][1], m[2][1]) > bb[3]) return;
      const at = (w) => [w[0] * m[0][0] + w[1] * m[1][0] + w[2] * m[2][0], w[0] * m[0][1] + w[1] * m[1][1] + w[2] * m[2][1]];
      const whole = this.parts(i).map((q) => q.map((c) => ({ w: c.w, m: at(c.w) })));
      const kept = [], cut = [];
      for (const q of whole) { const r = carve(q, hole); cut.push(...r.inside); kept.push(...r.left); }
      if (!cut.length) return;
      const w = [0, 1, 2].map((k) => cut[0].reduce((s, c) => s + c.w[k], 0) / cut[0].length);
      if (!this.skin.outside(mixV(tri, w), tri, !!skip)) return;
      patch.push({ tri, m });
      this.left.set(i, kept);
      for (const q of whole) for (const f of carve(q, leaf).inside) faces.push({ tri, f });
    });
    return { faces, patch };
  }
  // Takes out what the model has inside a bay: `pieces` seen from below, under `roof(x, y)`.
  clear(outline, roof) {
    const pieces = convex(outline);
    const us = outline.map((q) => q[0]), vs = outline.map((q) => q[1]);
    const bb = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    this.skin.tris.forEach((tri, i) => {
      const p = tri.p;
      if (Math.max(p[0].x, p[1].x, p[2].x) < bb[0] || Math.min(p[0].x, p[1].x, p[2].x) > bb[1] || Math.max(p[0].y, p[1].y, p[2].y) < bb[2] || Math.min(p[0].y, p[1].y, p[2].y) > bb[3]) return;
      const at = (w) => [w[0] * p[0].x + w[1] * p[1].x + w[2] * p[2].x, w[0] * p[0].y + w[1] * p[1].y + w[2] * p[2].y];
      const kept = [];
      let any = false;
      for (const part of this.parts(i)) {
        const r = carve(part.map((c) => ({ w: c.w, m: at(c.w) })), pieces);
        kept.push(...r.left);
        for (const q of r.inside) {
          const mid = (f) => mixV(tri, [0, 1, 2].map((k) => f.reduce((s, e) => s + e.w[k], 0) / f.length));
          const m = mid(q), h = roof(m.x, m.y);
          // (an upright one that reaches up past the roof is cut there)
          const [low, high] = steep(tri) ? split(q, q.map((e) => mixV(tri, e.w).z - h)) : m.z < h ? [q, null] : [null, q];
          if (low && !this.skin.seen(mid(low), tri)) { any = true; if (high) kept.push(high); } else kept.push(q);
        }
      }
      if (any) this.left.set(i, kept);
    });
  }
  // Takes out what is between `floor(x, y)` and `top` over `outline`, but the uppermost skin.
  open(outline, floor, top) {
    const pieces = convex(outline);
    this.skin.tris.forEach((tri, i) => {
      const at = (w) => { const p = mixV(tri, w); return [p.x, p.y]; }, kept = [];
      let any = false;
      for (const part of this.parts(i)) {
        const r = carve(part.map((c) => ({ w: c.w, m: at(c.w) })), pieces);
        kept.push(...r.left);
        for (const q of r.inside) {
          // (an upright face is cut at the floor: its lower part stays)
          const mid = (f) => mixV(tri, [0, 1, 2].map((k) => f.reduce((s, e) => s + e.w[k], 0) / f.length));
          const m = mid(q), h = floor(m.x, m.y) ?? m.z;
          for (const f of steep(tri) ? split(q, q.map((e) => { const p = mixV(tri, e.w); return p.z - (floor(p.x, p.y) ?? h); })) : [q]) {
            if (!f) continue;
            const p = mid(f);
            if (p.z < top && p.z > (floor(p.x, p.y) ?? p.z) - 0.03 && p.z < this.skin.above(p.x, p.y) - 0.02) any = true; else kept.push(f);
          }
        }
      }
      if (any) this.left.set(i, kept);
    });
  }
  // The skin in the box [x0, x1, y0, y1] seen from below gets its picture from elsewhere: `from(p)` says how far.
  wipe([x0, x1, y0, y1], from) {
    from.no = this.wiped = (this.wiped || 0) + 1;
    const pieces = [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]];
    this.skin.tris.forEach((tri, i) => {
      if (Math.max(...tri.p.map((p) => p.x)) < x0 || Math.min(...tri.p.map((p) => p.x)) > x1 || Math.max(...tri.p.map((p) => p.y)) < y0 || Math.min(...tri.p.map((p) => p.y)) > y1) return;
      const at = (w) => { const p = mixV(tri, w); return [p.x, p.y]; }, kept = [];
      let any = false;
      for (const part of this.parts(i)) {
        if (part.beside) { kept.push(part); continue; }
        const r = carve(part.map((c) => ({ w: c.w, m: at(c.w) })), pieces);
        kept.push(...r.left);
        for (const q of r.inside) {
          const p = mixV(tri, [0, 1, 2].map((k) => q.reduce((s, e) => s + e.w[k], 0) / q.length));
          if (this.skin.below(p.x, p.y) > p.z - 0.02) { q.beside = from; any = true; }
          kept.push(q);
        }
      }
      if (any) this.left.set(i, kept);
    });
  }
  // Skin of its own (corners in metres), painted like the skin under (x, y): closes the model round a bay.
  plate(x, y, quads) {
    let of = null, low = Infinity;
    for (const tri of this.skin.tris) {
      const p = tri.p, w = bary(p[0].x, p[0].y, p[1].x, p[1].y, p[2].x, p[2].y, x + 1.3e-5, y + 1.7e-5, 1e-6);
      if (w && mixV(tri, w).z < low) { low = mixV(tri, w).z; of = tri; }
    }
    if (!of) return;
    this.plates.push({ of, quads });
    for (const q of quads) for (let k = 2; k < q.length; k++) this.skin.extra.push({ p: [q[0], q[k - 1], q[k]] });
    this.skin.flat = null;
  }
  // Writes what is left back into the meshes' geometries.
  finish() {
    this.skin.meshes.forEach((o, mi) => {
      const gone = new Set(), faces = [];
      for (const [i, parts] of this.left) {
        const tri = this.skin.tris[i];
        if (tri.mesh !== mi) continue;
        gone.add(tri.t);
        for (const f of parts) faces.push({ tri, f });
      }
      if (!gone.size && !this.plates.some((q) => q.of.mesh === mi)) return;
      const src = o.geometry, n = src.attributes.position.count, g = new THREE.BufferGeometry();
      for (const k of Object.keys(src.attributes)) g.setAttribute(k, src.attributes[k]);
      g.userData = src.userData;
      const idx = src.index ? Array.from(src.index.array) : Array.from({ length: n }, (_, k) => k);
      const keep = [];
      for (let t = 0; t < idx.length; t += 3) if (!gone.has(t / 3)) keep.push(idx[t], idx[t + 1], idx[t + 2]);
      const add = facesOf(src, faces);
      for (const k of Object.keys(g.attributes)) {
        const a = g.attributes[k], b = add.attributes[k];
        const arr = new Float32Array((n + (b ? b.count : 0)) * a.itemSize);
        for (let i = 0; i < n; i++) for (let c = 0; c < a.itemSize; c++) arr[i * a.itemSize + c] = a.getComponent(i, c);
        if (b) arr.set(b.array, n * a.itemSize);
        g.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
      }
      for (let k = 0; k < add.index.count; k++) keep.push(add.index.getX(k) + n);
      this.plates.filter((q) => q.of.mesh === mi).forEach((q) => join(g, q, keep, idx, this.skin.size));
      g.setIndex(g.attributes.position.count > 65535 ? new THREE.Uint32BufferAttribute(keep, 1) : new THREE.Uint16BufferAttribute(keep, 1));
      o.geometry = g;   // (a new one: the model's own is shared with the types that are drawn with it too)
    });
  }
}
// Cut faces as a geometry with all of the source's vertex attributes, mixed from their triangles' corners.
// Some models come with their wheel wells open for good, or with doors painted on: `mend` in FG.data.gearRigs closes
// the wells with skin and wipes the painted lines before the real doors are cut. In metres at the model's own length
// (`len`), y from its middle:
//   close: patches by their corners [x, y, z or as high as the skin beside it] (inner aft, outer aft, outer front, inner front), painted as the skin is at
//          `like`, everything there below `top` taken out first; `both`: on the other side too
//   wipe: [x0, x1, y0, y1, dx, dy], both sides: the picture there comes from so far beside it; 'x' or 'y' for dx: it is
//         the mirror image of what is either side of the strip, across x or y
function mend(scene, size, m) {
  const k = size.len / m.len, all = [], box = [];
  for (const c of m.close || []) for (const side of c.both ? [1, -1] : [1]) all.push({ c: c.quad.map(([x, y, z]) => [side * x, y * k, z]), like: [side * c.like[0], c.like[1] * k], side, top: c.top });
  const wipes = (m.wipe || []).flatMap((w) => [1, -1].map((side) => [Math.min(side * w[0], side * w[1]), Math.max(side * w[0], side * w[1]), w[2] * k, w[3] * k, side * w[4], w[5] * k])
    .map((q) => Object.assign(q, { across: typeof w[4] === 'string' ? w[4] : null })));
  for (const c of [...all.map((q) => [...q.c, q.like]), ...wipes.map((w) => [[w[0], w[2]], [w[1], w[3]]])]) {
    const x = c.map((q) => q[0]), y = c.map((q) => q[1]);
    box.push([Math.min(...x) - 0.4, Math.max(...x) + 0.4, Math.min(...y) - 0.4, Math.max(...y) + 0.4]);
  }
  const skin = new Skin(scene, size, box), cut = new Cutter(skin);
  for (const { c, like, side, top } of all) {
    const N = c[0][2] != null ? 6 : 16;
    const mid = c.reduce((s, q) => [s[0] + q[0] / 4, s[1] + q[1] / 4], [0, 0]);
    // how high the skin is round the patch: read just outside it (where something else is there: a straight line), or
    // straight between its corners where they say how high they are
    const rim = (a, b) => {
      if (a[2] != null) return Array.from({ length: N + 1 }, (_, i) => a[2] + (b[2] - a[2]) * i / N);
      const z = Array.from({ length: N + 1 }, (_, i) => {
        const x = a[0] + (b[0] - a[0]) * i / N, y = a[1] + (b[1] - a[1]) * i / N, d = Math.hypot(x - mid[0], y - mid[1]);
        return skin.below(x + (x - mid[0]) / d * 0.015, y + (y - mid[1]) / d * 0.015);
      });
      return z.map((v, i) => { const l = z[0] + (z[N] - z[0]) * i / N; return v != null && Math.abs(v - l) < 0.6 ? v : l; });
    };
    const [aft, out, front, inn] = [rim(c[0], c[1]), rim(c[1], c[2]), rim(c[3], c[2]), rim(c[0], c[3])];
    const at = (z, t) => { const i = Math.min(N - 1, Math.floor(t * N)); return z[i] + (z[i + 1] - z[i]) * (t * N - i); };
    const mix = (a, b, t) => a + (b - a) * t;
    const spot = (u, v) => V(mix(mix(c[0][0], c[1][0], u), mix(c[3][0], c[2][0], u), v), mix(mix(c[0][1], c[1][1], u), mix(c[3][1], c[2][1], u), v),
      mix(at(aft, u), at(front, u), v) + mix(at(inn, v), at(out, v), u) - mix(mix(aft[0], aft[N], u), mix(front[0], front[N], u), v));
    const grid = [], w = N + 1;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) grid.push(spot(i / N, j / N));
    const get = (i, j) => grid[Math.min(N, Math.max(0, j)) * w + Math.min(N, Math.max(0, i))];
    grid.forEach((p, n) => {
      const i = n % w, j = (n - i) / w;
      p.normal = get(i + 1, j).clone().sub(get(i - 1, j)).cross(get(i, j + 1).clone().sub(get(i, j - 1))).normalize();
      if (p.normal.z > 0) p.normal.negate();
    });
    const quads = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const q = [get(i, j), get(i, j + 1), get(i + 1, j + 1), get(i + 1, j)]; quads.push(side < 0 ? q.reverse() : q); }
    const high = (x, y) => {
      for (const q of quads) for (const [a, b, d] of [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]) { const e = bary(a.x, a.y, b.x, b.y, d.x, d.y, x, y, 1e-6); if (e) return a.z * e[0] + b.z * e[1] + d.z * e[2]; }
      return null;
    };
    cut.open(c, high, top);
    cut.plate(like[0], like[1], quads);
  }
  for (const w of wipes) {
    if (!w.across) { cut.wipe(w, () => [w[4], w[5]]); continue; }
    // (each half of the strip a mirror image of what is beside it)
    const a = w.across === 'x' ? 0 : 2, m = (w[a] + w[a + 1]) / 2;
    for (const e of [0, 1]) { const half = w.slice(0, 4); half[a + 1 - e] = m; const edge = w[a + e]; cut.wipe(half, (p) => (a ? [0, 2 * (edge - p.y)] : [2 * (edge - p.x), 0])); }
  }
  cut.finish();
}

// The shares of a triangle's corners (`w`) at a spot moved by `d` ([x, y] metres) along the triangle's plane.
function moved(tri, w, d) {
  const [a, b, c] = tri.p, e = b.clone().sub(a), f = c.clone().sub(a), n = e.clone().cross(f).normalize();
  const t = V(0, 0, 0);
  for (const [k, axis] of [[0, V(1, 0, 0)], [1, V(0, 1, 0)]]) if (d[k]) { const u = axis.addScaledVector(n, -n.getComponent(k)); t.addScaledVector(u, d[k] / Math.max(0.05, u.getComponent(k))); }
  const ee = e.dot(e), ef = e.dot(f), ff = f.dot(f), te = t.dot(e), tf = t.dot(f), det = ee * ff - ef * ef;
  if (det < 1e-12) return w;
  const p = (te * ff - tf * ef) / det, q = (tf * ee - te * ef) / det;
  return [w[0] - p - q, w[1] + p, w[2] + q];
}
// Adds a plate's faces to a geometry: all they carry but place and direction from the face they are painted like.
function join(g, plate, keep, idx, size) {
  const n = g.attributes.position.count, ref = idx[plate.of.t * 3], v = [], normals = [];
  for (const q of plate.quads) {
    const nn = V(0, 0, 0), o = n + v.length;
    for (let k = 2; k < q.length; k++) nn.add(q[k - 1].clone().sub(q[0]).cross(q[k].clone().sub(q[0])));
    if (nn.length() < 1e-6) continue;
    nn.normalize();
    q.forEach((p) => { v.push(p); normals.push(p.normal || nn); });
    for (let k = 2; k < q.length; k++) keep.push(o, o + k - 1, o + k);
  }
  for (const k of Object.keys(g.attributes)) {
    const a = g.attributes[k], arr = new Float32Array((n + v.length) * a.itemSize);
    arr.set(a.array.subarray(0, n * a.itemSize));
    v.forEach((p, i) => {
      const put = k === 'position' ? [p.x / size.wide, p.y / size.len, p.z / size.wide] : k === 'normal' ? normals[i].toArray() : Array.from({ length: a.itemSize }, (_, c) => a.getComponent(ref, c));
      arr.set(put, (n + i) * a.itemSize);
    });
    g.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
  }
}
function facesOf(src, faces) {
  const names = Object.keys(src.attributes), vals = names.map(() => []), index = [];
  const ids = new Map();
  let count = 0;
  for (const { tri, f } of faces) {
    const c = [0, 1, 2].map((k) => (src.index ? src.index.getX(tri.t * 3 + k) : tri.t * 3 + k));
    const at = f.map((q) => {
      const key = `${tri.t}|${q.w.map((x) => x.toFixed(6))}|${f.beside ? f.beside.no : ''}`;
      if (!ids.has(key)) {
        ids.set(key, count++);
        names.forEach((name, n) => {
          const a = src.attributes[name], w = f.beside && name === 'uv' ? moved(tri, q.w, f.beside(mixV(tri, q.w))) : q.w;
          for (let e = 0; e < a.itemSize; e++) vals[n].push(w[0] * a.getComponent(c[0], e) + w[1] * a.getComponent(c[1], e) + w[2] * a.getComponent(c[2], e));
        });
      }
      return ids.get(key);
    });
    for (let k = 2; k < at.length; k++) if (at[0] !== at[k - 1] && at[k - 1] !== at[k] && at[0] !== at[k]) index.push(at[0], at[k - 1], at[k]);
  }
  const g = new THREE.BufferGeometry();
  names.forEach((name, n) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(vals[n]), src.attributes[name].itemSize)));
  g.setIndex(count > 65535 ? new THREE.Uint32BufferAttribute(index, 1) : new THREE.Uint16BufferAttribute(index, 1));
  return g;
}

// ---------- parts ----------
const dark = new THREE.Color(), lit = new THREE.Color();
// A mesh of points and quads or triangles, flat shaded, each point coloured by `col(p)`.
function sheet(quads, col) {
  const pos = [], nor = [], color = [];
  const a = V(0, 0, 0), b = V(0, 0, 0);
  for (const q of quads) {
    a.copy(q[1]).sub(q[0]); b.copy(q[2]).sub(q[0]);
    if (q[3] && a.lengthSq() < 1e-10) a.copy(q[2]).sub(q[1]), b.copy(q[3]).sub(q[1]);
    const n = a.cross(b).normalize().clone();
    for (const k of q.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) {
      pos.push(q[k].x, q[k].y, q[k].z); nor.push(n.x, n.y, n.z);
      const c = col(q[k]);
      color.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return g;
}
const flat = (hex) => { const c = new THREE.Color(hex); return () => c; };
// Any geometry made ready to be merged with the others: position, normal and colour, no index.
function plain(g) {
  const q = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'color'].includes(k)) q.deleteAttribute(k);
  return q;
}
// A turned part along a line: [along (m), radius] pairs from `a` towards `dir`.
function turned(prof, a, dir, seg = 16) {
  const g = new THREE.LatheGeometry(prof.map(([l, r]) => new THREE.Vector2(Math.max(r, 1e-4), l)), seg);
  return g.applyMatrix4(new THREE.Matrix4().compose(a, new THREE.Quaternion().setFromUnitVectors(Yup, dir.clone().normalize()), V(1, 1, 1)));
}
const tube = (pts, r, seg = 5) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(6, pts.length * 4), r, seg);
// A strip along points with their outward normals: a rib `w` wide standing from h0 to h1 inside the skin.
function rib(line, w, h0, h1, hex) {
  const quads = [];
  const at = line.map(({ p, n }, i) => {
    const d = line[Math.min(i + 1, line.length - 1)].p.clone().sub(line[Math.max(i - 1, 0)].p).normalize();
    const s = d.cross(n).normalize().multiplyScalar(w / 2);
    const lo = p.clone().addScaledVector(n, -h0), hi = p.clone().addScaledVector(n, -h1);
    return [lo.clone().sub(s), hi.clone().sub(s), hi.clone().add(s), lo.clone().add(s)];
  });
  for (let i = 0; i + 1 < at.length; i++) for (let k = 0; k < 3; k++) quads.push([at[i][k], at[i][k + 1], at[i + 1][k + 1], at[i + 1][k]]);
  quads.push(at[0], at[at.length - 1].slice().reverse());
  return sheet(quads, flat(hex));
}
// A flat bracket: the plate through these points, `t` thick across it.
function plate(pts, t, hex) {
  const n = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0])).normalize().multiplyScalar(t / 2);
  const a = pts.map((p) => p.clone().add(n)), b = pts.map((p) => p.clone().sub(n));
  const quads = [];
  for (let k = 2; k < pts.length; k++) quads.push([a[0], a[k - 1], a[k]], [b[0], b[k], b[k - 1]]);
  pts.forEach((_, i) => { const j = (i + 1) % pts.length; quads.push([a[i], b[i], b[j], a[j]]); });
  return sheet(quads, flat(hex));
}

// A part of the gear that moves (or stands still): its node, where its own zero is, and the parts in it, given where
// they are in the plane at rest.
class Body {
  constructor(name, parent, origin, quat = null) {
    this.node = new THREE.Group();
    this.node.name = name;
    this.origin = origin.clone();
    this.parent = parent;
    this.quat = quat;
    this.parts = []; this.fine = []; this.lamps = [];
    this.node.position.copy(origin).sub(parent ? parent.origin : V(0, 0, 0));
    if (quat) this.node.quaternion.copy(quat);
    if (parent) parent.node.add(this.node);
  }
  add(hex, ...gs) { for (const g of gs) this.parts.push(plain(paint(g, hex))); return this; }
  put(...gs) { for (const g of gs) this.parts.push(plain(g)); return this; }
  small(hex, ...gs) { for (const g of gs) this.fine.push(plain(hex == null ? g : paint(g, hex))); return this; }
  // a point (where it is in the plane at rest) as [node, x, y, z]
  at(p) { return [this.node.name, p.x - this.origin.x, p.y - this.origin.y, p.z - this.origin.z]; }
  mesh(mats) {
    const mk = (list, mat, ud) => {
      if (!list.length) return;
      const m = new THREE.Mesh(mergeGeometries(list).translate(-this.origin.x, -this.origin.y, -this.origin.z), mat);
      Object.assign(m.userData, ud);
      this.node.add(m);
    };
    mk(this.parts, mats.body, this.keep ? { keep: 1 } : this.inner ? { inner: 1 } : {});
    mk(this.fine, mats.body, this.inner ? { inner: 1, fine: 1 } : { fine: 1 });
    mk(this.lamps.map(plain), mats.light, {});
  }
}

// ---------- building ----------
class Builder {
  constructor(scene, spec, size, mats) {
    const fam = FAMILY[spec.kind];
    this.fam = spec.fit ? { ...fam, main: { ...fam.main, ...spec.fit } } : fam;   // (`fit`: the main gear made to fit this model's wing)
    this.spec = spec;
    this.size = size;
    this.mats = mats;
    this.rig = new THREE.Group();
    this.rig.name = 'rig';
    this.rig.scale.set(1 / size.wide, 1 / size.len, 1 / size.wide);
    this.base = new Body('frame', null, V(0, 0, 0));
    this.rig.add(this.base.node);
    this.bodies = [this.base];
    this.rims = this.body('rims', this.base, V(0, 0, 0));
    this.rims.keep = true;
    this.links = [];
    this.skins = [];
    const L = size.len;
    this.y = (at) => L / 2 - at;
    const n = this.fam.nose, m = this.fam.main;
    const nose = { ...n, at: spec.nose || 0 };
    const Yp = this.y(spec.main);
    this.Yp = Yp;
    const wide = m.y + 1.2;
    const y0 = this.y(n.halves[n.halves.length - 1][0] + nose.at) - 0.6, y1 = this.y(n.halves[0][0] + nose.at) + 0.6;
    this.skin = new Skin(scene, size, [[-1.6, 1.6, y0, y1], [-wide, wide, Yp - m.to - 0.7, Yp - m.from + 0.7]]);
    this.skin.root = spec.root + 0.01;   // (each main leg's side looks for its own: main)
    // the ground: so far below the model's lowest point
    let low = Infinity;
    const q = V(0, 0, 0);
    for (const o of this.skin.meshes) { const p = o.geometry.attributes.position; for (let i = 0; i < p.count; i++) low = Math.min(low, q.fromBufferAttribute(p, i).z); }
    this.ground = low * size.wide - (spec.clear ?? Math.max(0.45, 0.012 * L));
    this.cut = new Cutter(this.skin);
  }
  body(name, parent, origin, quat) { const b = new Body(name, parent, origin, quat); this.bodies.push(b); return b; }
  hinge(b, axis, keys, by) {
    b.node.userData.hinge = axis.toArray();
    b.node.userData.keys = keys;
    if (by) b.node.userData.by = by;
    return b;
  }
  // a hydraulic cylinder between two points: `r` its radius; how long it is follows from how near its ends come
  act(name, a, b, r, opts = {}) { this.links.push({ type: 'act', name, a, b, r, ...opts }); }
  bar(name, a, b, l, bend, arms) { this.links.push({ type: 'bar', name, a, b, l, bend: bend.toArray(), arms }); }

  // ----- a door cut out of the skin -----
  // outline [out, y] on the plane `map` gives; `ref`: roughly outwards; the hinge from `h0` to `h1`.
  leaf(name, outline, map, ref, thick, parent, make, skip) {
    const cut = this.cut.door(outline, this.fam.gap, map, skip);
    const nors = new Map();
    const normal = (tri, w) => {
      if (!nors.has(tri)) {
        const g = this.skin.meshes[tri.mesh].geometry, a = g.attributes.normal;
        nors.set(tri, [0, 1, 2].map((k) => V(0, 0, 0).fromBufferAttribute(a, g.index ? g.index.getX(tri.t * 3 + k) : tri.t * 3 + k)));
      }
      const q = nors.get(tri);
      const n = V(0, 0, 0).addScaledVector(q[0], w[0]).addScaledVector(q[1], w[1]).addScaledVector(q[2], w[2]);
      n.x /= this.size.wide; n.y /= this.size.len; n.z /= this.size.wide;
      n.normalize();
      return n.dot(ref) < 0 ? n.negate() : n;
    };
    // the skin at a point of the outline's plane: where it is and which way it faces
    const at = (u, v, tol = 0.02) => {
      let best = null, near = Infinity;
      for (const { tri, m } of cut.patch) {
        const w = bary(m[0][0], m[0][1], m[1][0], m[1][1], m[2][0], m[2][1], u, v, tol);
        if (!w) continue;
        const out = Math.max(0, -Math.min(...w));
        if (out < near) { near = out; best = { p: mixV(tri, w), n: normal(tri, w) }; if (!out) break; }
      }
      return best;
    };
    const edge = (g) => {
      const o = inset(outline, g), pts = [];
      const base = inset(outline, 0);   // (the same way round)
      o.forEach((a, i) => {
        const b = o[(i + 1) % o.length], c = base[i], d = base[(i + 1) % o.length], k = Math.max(1, Math.round(Math.hypot(d[0] - c[0], d[1] - c[1]) / 0.12));
        for (let n = 0; n < k; n++) { const u = a[0] + (b[0] - a[0]) * n / k, v = a[1] + (b[1] - a[1]) * n / k; pts.push(at(u, v) || (g < 0 ? at(u, v, 0.5) : null)); }
      });
      return pts;
    };
    const door = { cut, at, edge, outline };
    const b = make(door);   // (its body: where it hinges)
    door.body = b;
    b.inner = parent !== 'leg';
    // the inside: the same faces moved in, the edge round it, a rubber seal in the seam
    const quads = [], inside = flat(TINT.inside);
    for (const { tri, f } of cut.faces) {
      const p = f.map((q) => mixV(tri, q.w).addScaledVector(normal(tri, q.w), -thick));
      for (let k = 2; k < p.length; k++) quads.push([p[0], p[k], p[k - 1]]);
    }
    if (quads.length) b.put(sheet(quads, inside));
    const rim = edge(this.fam.gap), lip = edge(this.fam.gap * -0.9);
    const ring = [], seal = [];
    rim.forEach((q, i) => {
      const r = rim[(i + 1) % rim.length];
      if (!q || !r || q.p.distanceTo(r.p) > 0.6) return;
      const [a0, a1] = [q, r].map((e) => e.p.clone().addScaledVector(e.n, -0.004)), [b0, b1] = [q, r].map((e) => e.p.clone().addScaledVector(e.n, -thick));
      ring.push([a0, a1, b1, b0]);
    });
    lip.forEach((q, i) => {
      const j = (i + 1) % lip.length;
      if (!q || !lip[j] || !rim[i] || !rim[j] || q.p.distanceTo(lip[j].p) > 0.6) return;
      const d = 0.014;
      const s = [rim[i], rim[j], lip[j], q].map((e) => e.p.clone().addScaledVector(e.n, -d));
      seal.push(s);
    });
    if (ring.length) b.put(sheet(ring, flat(TINT.edge)));
    const near = [], hole = edge(0), wall = [];
    rim.forEach((q, i) => {
      const j = (i + 1) % rim.length, r = rim[j], u = hole[i], v = hole[j];
      if (q && r && q.p.distanceTo(r.p) < 0.6) near.push([0.001, 0.001, 0.03, 0.03].map((d, k) => (k === 0 || k === 3 ? q : r).p.clone().addScaledVector(k === 0 || k === 3 ? q.n : r.n, -d)));
      if (u && v && u.p.distanceTo(v.p) < 0.6) wall.push([0.001, 0.001, 0.045, 0.045].map((d, k) => (k === 0 || k === 3 ? u : v).p.clone().addScaledVector(k === 0 || k === 3 ? u.n : v.n, -d)));
    });
    const sealed = this.body(`${name}-seal`, b, b.origin);
    sealed.keep = true;
    if (seal.length) sealed.put(sheet(seal, flat(TINT.seal)), sheet(near, flat(TINT.seal)));
    // (and the skin's own edge round the hole: it stays)
    if (wall.length) this.rims.put(sheet(wall, flat(TINT.seal)));
    door.sealed = sealed;
    // its outside: the skin itself, a mesh for each of the model's it was cut from
    const by = new Map();
    for (const f of cut.faces) { if (!by.has(f.tri.mesh)) by.set(f.tri.mesh, []); by.get(f.tri.mesh).push(f); }
    for (const [mi, faces] of by) this.skins.push({ body: b, mesh: mi, geometry: facesOf(this.skin.meshes[mi].geometry, faces) });
    return door;
  }

  // ----- the nose gear -----
  nose() {
    const s = this.fam.nose, off = this.spec.nose || 0, y = (at) => this.y(at + off), B = this.base;
    const X0 = s.halves[0][0], X1 = s.halves[s.halves.length - 1][0];
    const half = (at, after) => {
      const h = s.halves;
      for (let i = 0; i + 1 < h.length; i++) if (at >= h[i][0] && (at < h[i + 1][0] || (at === h[i + 1][0] && !after))) return h[i + 1][0] === h[i][0] ? h[i][1] : h[i][1] + (h[i + 1][1] - h[i][1]) * (at - h[i][0]) / (h[i + 1][0] - h[i][0]);
      return h[h.length - 1][1];
    };
    const rake = s.rake * DEG, dir = V(0, Math.sin(rake), -Math.cos(rake));   // (down the leg: the wheels ahead of its top)
    const Y = y(s.pivot);
    const floor = this.skin.below(0, Y) ?? -2;
    // its top as high as the leg is long, but well inside the fuselage
    const stat = s.leg - s.ext;
    const top = Math.max(this.ground + s.loaded + stat * Math.cos(rake), floor + 0.24 * (s.leg / 1.957));
    const P = V(0, Y, top), ls = (top - this.ground - s.loaded) / Math.cos(rake);
    const F = P.clone().addScaledVector(dir, ls);
    const roof = Math.max(top + s.depth * 0.8, floor + s.depth);
    this.noseY = F.y;
    // the doors: a pair in front, shut again once the gear is down, and a pair behind that go with the leg
    const map = (side) => (p) => [side * p.x, p.y];
    const ref = V(0, 0, -1), c = s.corner;
    const arc = (cx, cy, r, a0, a1) => Array.from({ length: 6 }, (_, k) => { const a = (a0 + (a1 - a0) * k / 5) * DEG; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
    const pw = s.plate ? s.plate[1] : 0, px = s.plate ? s.plate[0] : 0;
    this.noseDoors = [];
    for (const side of [-1, 1]) {
      const S = side < 0 ? 'l' : 'r';
      const h0 = half(X0, true), hs = half(s.split, false), ha = half(s.split, true), h1 = half(X1, false);
      const fore = [[0, y(X0)], ...arc(h0 - c, y(X0) - c, c, 90, 0), [hs, y(s.split)], ...(s.plate ? [[pw, y(s.split)], [pw, y(px)], [0, y(px)]] : [[0, y(s.split)]])];
      const aft = [[pw && s.split < px ? pw : 0, y(s.split)], [ha, y(s.split)], ...arc(h1 - c, y(X1) + c, c, 0, -90), [0, y(X1)]];
      for (const [k, outline, from, to, w0, w1] of [['nf', fore, X0, s.split, h0, hs], ['na', aft, s.split, X1, ha, h1]]) {
        const open = side * -s.open[k === 'nf' ? 0 : 1] * DEG;
        const door = this.leaf(`${k}${S}`, outline, map(side), ref, this.fam.thick * 0.8, null, (d) => {
          const g = this.fam.gap;
          const a = d.at(w0 - g, y(from) - c), b = d.at(w1 - g, y(to) + (k === 'na' ? c : g));
          const pin = [a, b].map((q) => q.p.clone().add(V(side * 0.012, 0, 0.045)));
          d.pin = pin;
          const axis = pin[0].clone().sub(pin[1]).normalize();
          const body = this.body(`${k}${S}`, this.base, pin[1]);
          return this.hinge(body, axis, k === 'nf' ? [0, 0, 0.17, open, 0.83, open, 1, 0] : [0, 0, 0.62, open, 1, open], k === 'nf' ? null : 'nl');
        });
        // its ribs, its hinges
        const [ya, yb] = [y(from) - 0.12, y(to) + 0.1];
        const inn = k === 'nf' ? 0.05 : pw && s.split < px ? pw + 0.04 : 0.05;
        const count = Math.max(3, Math.round((to - from) / 0.42));
        for (let i = 0; i <= count; i++) {
          const yy = ya + (yb - ya) * i / count, f = i / count, w = w0 + (w1 - w0) * f;
          const start = s.plate && k === 'nf' && yy < y(px) + 0.03 ? pw + 0.05 : inn;
          const line = [];
          for (let n = 0; n <= 5; n++) { const q = door.at(start + (w - 0.05 - start) * n / 5, yy); if (q) line.push(q); }
          if (line.length > 2) door.body.put(rib(line, 0.035, this.fam.thick * 0.8, this.fam.thick * 0.8 + 0.045, TINT.rib));
        }
        const long = [];
        for (let n = 0; n <= 10; n++) { const yy = ya + (yb - ya) * n / 10, q = door.at((w0 + (w1 - w0) * n / 10) * 0.55, yy); if (q) long.push(q); }
        if (long.length > 2) door.body.put(rib(long, 0.03, this.fam.thick * 0.8, this.fam.thick * 0.8 + 0.05, TINT.rib));
        for (let i = 0; i < s.arms; i++) {
          const f = (i + 0.5) / s.arms, pin = door.pin[0].clone().lerp(door.pin[1], f), yy = pin.y, w = side * pin.x;
          const q1 = door.at(w - 0.07, yy), q2 = door.at(w - 0.3, yy);
          if (!q1 || !q2) continue;
          const t = this.fam.thick * 0.8;
          door.body.small(null, plate([pin, q1.p.clone().addScaledVector(q1.n, -t), q2.p.clone().addScaledVector(q2.n, -t), q2.p.clone().addScaledVector(q2.n, -t - 0.03), pin.clone().add(V(-side * 0.05, 0, 0.05))], 0.03, TINT.steel));
          door.body.small(PAINT.chrome, rod(pin.clone().add(V(0, 0.05, 0)), pin.clone().add(V(0, -0.05, 0)), 0.014, 8));
          for (const e of [-0.04, 0.04]) B.small(TINT.frame, box(pin.clone().add(V(side * 0.01, e, 0.045)), 0.05, 0.02, 0.12));
        }
        this.noseDoors.push(door);
        // the front doors' cylinders; the rods that pull the rear ones open with the leg
        if (k === 'nf') {
          const [ax, ay, up, bx] = s.push;
          const yy = y(ay), q = door.at(bx, yy);
          const b = q.p.clone().addScaledVector(q.n, -this.fam.thick * 0.8 - 0.05), a = V(side * ax, yy, q.p.z + up);
          door.body.small(null, plate([b.clone().add(V(0, 0, 0.03)), b.clone().add(V(-0.07, 0, -0.05)), b.clone().add(V(0.07, 0, -0.05))], 0.05, TINT.steel));
          B.small(TINT.frame, box(a.clone().add(V(0, 0, 0.04)), 0.09, 0.12, 0.1));
          this.act(`${k}${S}-act`, B.at(a), door.body.at(b), 0.034, { fine: 1 });
        } else {
          const yy = y(X1) + 0.16, q = door.at(w1 * 0.62, yy) || door.at(w1 * 0.5, yy);
          door.rodAt = q.p.clone().addScaledVector(q.n, -this.fam.thick * 0.8 - 0.03);
          door.side = side;
        }
      }
    }
    // the leg: a frame from its two trunnions down to the cylinder, the steering, the piston, the wheels
    const T = s.thick, leg = this.hinge(this.body('nl', B, P), V(1, 0, 0), [0.17, s.ret * DEG, 0.76, 0, 1, 0]);
    leg.node.userData.leg = s.ret * DEG;
    const on = (d, fwd = 0, x = 0) => P.clone().addScaledVector(dir, d).add(V(x, fwd * Math.cos(rake), fwd * Math.sin(rake)));
    const arm = half(s.pivot, true) - 0.07;
    leg.add(PAINT.leg, turned([[0, 0], [0, T * 1.15], [0.1, T * 1.25], [ls * 0.3, T * 1.1], [ls * 0.42, T * 1.05], [ls * 0.44, T * 1.45], [ls * 0.56, T * 1.45], [ls * 0.58, T], [ls * 0.68, T], [ls * 0.7, T * 1.15], [ls * 0.74, T * 1.15], [ls * 0.74, 0]], P, dir, 20));
    for (const side of [-1, 1]) {
      leg.add(PAINT.leg, rod(on(0, 0, side * arm), on(0.02, 0, 0), T * 0.42, 10), rod(on(0.02, 0, side * arm * 0.92), on(ls * 0.4, 0, side * T * 0.7), T * 0.34, 8));
      leg.add(PAINT.chrome, rod(on(0, 0, side * (arm - 0.03)), on(0, 0, side * (arm + 0.05)), T * 0.5, 12));
      B.add(TINT.frame, box(on(0, 0, side * (arm + 0.05)).add(V(0, 0, 0.02)), 0.09, 0.22, 0.24));
      // the taxi and turn-off lights
      const p = on(ls * 0.36, T * 1.5, side * T * 1.75);
      leg.small(PAINT.leg, turned([[0, 0.02], [0.05, 0.075], [0.1, 0.08]], p.clone().add(V(0, -0.06, 0)), V(0, 1, 0), 14), rod(on(ls * 0.36), p, 0.018, 6));
      leg.lamps.push(turned([[0, 0], [0, 0.07], [0.006, 0.07], [0.006, 0]], p.clone().add(V(0, 0.032, 0)), V(0, 1, 0), 14));
      // the steering cylinders
      leg.small(TINT.cylinder, turned([[0, 0], [0, 0.042], [0.2, 0.042], [0.2, 0]], on(ls * 0.5, T * 0.9, side * T * 1.3), V(side, 0.25, 0), 12));
      leg.small(PAINT.chrome, rod(on(ls * 0.5, T * 0.9, side * T * 1.3), on(ls * 0.5, T * 1.25, 0), 0.02, 8));
    }
    leg.small(TINT.hose, tube([on(0.03, -T, T * 0.7), on(ls * 0.2, -T * 1.5, T * 0.8), on(ls * 0.45, -T * 1.7, T * 0.6), on(ls * 0.7, -T * 1.3, T * 0.4)], 0.011), tube([on(0.03, -T, -T * 0.7), on(ls * 0.25, -T * 1.5, -T * 0.8), on(ls * 0.55, -T * 1.7, -T * 0.5)], 0.011));
    const slide = this.body('nl-slider', leg, P);
    slide.node.userData = { dir: dir.toArray(), ext: s.ext, main: false };
    slide.add(PAINT.chrome, rod(F, on(ls * 0.4), T * 0.72, 16));
    slide.add(PAINT.leg, turned([[-T * 0.9, 0], [-T * 0.9, T * 0.8], [T * 0.9, T * 0.95], [T * 1.4, T * 0.72], [T * 1.4, 0]], F, dir.clone().negate(), 14), rod(F.clone().add(V(-s.gap / 2, 0, 0)), F.clone().add(V(s.gap / 2, 0, 0)), T * 0.55, 12));
    slide.small(PAINT.leg, box(F.clone().add(V(0, T * 1.6, 0.01)), T * 0.7, T * 2, T * 0.6), rod(F.clone().add(V(-T * 0.6, T * 2.5, 0.01)), F.clone().add(V(T * 0.6, T * 2.5, 0.01)), T * 0.3, 8));
    for (const side of [-1, 1]) this.wheel(slide, F.clone().add(V(side * s.gap / 2, 0, 0)), s.r, s.w, side, false);
    // (behind the leg: the torque link)
    { const a = on(ls * 0.71, -T * 1.1), b = on(ls - T * 0.5, -T), l = (a.distanceTo(b) + s.ext) * 0.515; this.bar('nl-torque', leg.at(a), slide.at(b), [l, l], V(0, -1, 0), 'link'); }
    // the folding drag stay forwards, its lock links, the retraction cylinder
    const A = P.clone().add(V(0, s.stay.a[0], s.stay.a[1])), Q = P.clone().add(V(0, s.stay.b[0], -s.stay.b[1]));
    const full = A.distanceTo(Q) + 0.004;
    leg.add(PAINT.leg, rod(on(Math.hypot(...s.stay.b) * 0.96), Q, T * 0.4, 8));
    leg.small(PAINT.chrome, rod(Q.clone().add(V(-T * 0.9, 0, 0)), Q.clone().add(V(T * 0.9, 0, 0)), T * 0.3, 10));
    this.bar('nl-stay', B.at(A), leg.at(Q), [full * s.stay.l, full * (1 - s.stay.l)], V(0, 0, 1), 'drag');
    B.add(TINT.frame, rod(A.clone().add(V(-arm, 0, 0)), A.clone().add(V(arm, 0, 0)), 0.035, 8));
    const R = P.clone().add(V(0, s.pull.a[0], s.pull.a[1])), G = P.clone().add(V(0, s.pull.b[0], s.pull.b[1]));
    leg.add(PAINT.leg, rod(on(0.08), G, T * 0.36, 8));
    this.act('nl-act', B.at(R), leg.at(G), T * 0.62);
    B.add(TINT.frame, box(R.clone().add(V(0, 0, 0.05)), 0.14, 0.14, 0.12));
    for (const d of this.noseDoors) if (d.rodAt) this.act(`na${d.side < 0 ? 'l' : 'r'}-rod`, leg.at(on(0.2, -T * 0.4, d.side * T)), d.body.at(d.rodAt), 0.016, { fine: 1, rod: 1 });
    // the small door on the leg itself, behind it when it is down
    if (s.plate) {
      const stow = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), s.ret * DEG);
      const outline = [[-pw, y(px)], [pw, y(px)], [pw, y(s.split)], [-pw, y(s.split)]];
      const d = this.leaf('nplate', outline, (p) => [p.x, p.y], ref, 0.02, 'leg', () => this.body('nplate', leg, P, stow.clone().invert()));
      const back = (v) => v.clone().sub(P).applyQuaternion(stow.clone().invert()).add(P);
      for (const e of [0.15, 0.85]) {
        const q = d.at(0, y(px) + (y(s.split) - y(px)) * e);
        if (q) { const w = back(q.p.clone().add(V(0, 0, 0.02))); leg.small(TINT.steel, rod(w, on(Math.max(0.1, w.clone().sub(P).dot(dir)), -T * 0.5), 0.016, 6)); }
      }
    }
    // the bay
    const ring = [];
    const go = (from, to, x0, x1) => { for (let i = 0; i <= 8; i++) ring.push([x0 + (x1 - x0) * i / 8, from + (to - from) * i / 8]); };
    for (let i = 0; i + 1 < s.halves.length; i++) go(y(s.halves[i][0]), y(s.halves[i + 1][0]), s.halves[i][1], s.halves[i + 1][1]);
    const wall = [...ring.map(([x, v]) => [x, v]), ...ring.slice().reverse().map(([x, v]) => [-x, v])];
    const foot = ([x, v]) => V(x, v, (this.skin.below(x, v) ?? floor) + 0.012);
    const tone = this.depth(floor, roof);
    const quads = [], lid = [];
    wall.forEach((a, i) => {
      const b = wall[(i + 1) % wall.length], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25));
      for (let k = 0; k < n; k++) {
        const p = foot([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]), q = foot([a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n]);
        for (let e = 0; e < 4; e++) { const z = (r, f) => V(r.x, r.y, r.z + (roof - r.z) * f); quads.push([z(p, e / 4), z(q, e / 4), z(q, (e + 1) / 4), z(p, (e + 1) / 4)]); }
      }
    });
    for (let i = 0; i + 1 < ring.length; i++) lid.push([V(-ring[i][0], ring[i][1], roof), V(ring[i][0], ring[i][1], roof), V(ring[i + 1][0], ring[i + 1][1], roof), V(-ring[i + 1][0], ring[i + 1][1], roof)]);
    B.put(sheet(quads, tone), sheet(lid, tone));
    for (let at = X0 + 0.3; at < X1 - 0.2; at += 0.42) for (const side of [-1, 1]) {
      const x = side * (half(at, true) - 0.025), z0 = (this.skin.below(x, y(at)) ?? floor) + 0.16;
      B.put(sheet(this.block(V(x, y(at), (z0 + roof) / 2), 0.05, 0.03, roof - z0), tone));
    }
    B.small(TINT.hose, ...[-1, 1].map((side) => tube([V(side * (half(X0 + 0.4) - 0.09), y(X0 + 0.25), roof - 0.2), V(side * (half(3, true) - 0.1), y((X0 + X1) / 2), roof - 0.26), V(side * (half(X1) - 0.1), y(X1 - 0.2), roof - 0.18)], 0.014)));
    this.cut.clear(wall.map(([x, v]) => [x, v]), () => roof);
    this.noseLeg = { P, F, ls };
  }
  // the colour of a bay's wall: light at the opening, dark up inside
  depth(z0, z1) {
    const c = new THREE.Color();
    return (p) => {
      const f = Math.max(0, Math.min(1, (p.z - z0) / (z1 - z0)));
      dark.setHex(TINT.deep); lit.setHex(TINT.bay);
      return c.copy(lit).lerp(dark, Math.pow(f, 0.42)).clone();
    };
  }
  block(p, sx, sy, sz) {
    const c = (a, b, d) => V(p.x + a * sx / 2, p.y + b * sy / 2, p.z + d * sz / 2);
    return [[c(-1, -1, -1), c(1, -1, -1), c(1, -1, 1), c(-1, -1, 1)], [c(1, -1, -1), c(1, 1, -1), c(1, 1, 1), c(1, -1, 1)], [c(1, 1, -1), c(-1, 1, -1), c(-1, 1, 1), c(1, 1, 1)], [c(-1, 1, -1), c(-1, -1, -1), c(-1, -1, 1), c(-1, 1, 1)], [c(-1, -1, -1), c(-1, 1, -1), c(1, 1, -1), c(1, -1, -1)], [c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)]];
  }
  wheel(b, p, r, w, out, brake) {
    const parts = [];
    parts.push(paint(tyreAt(p, r, w, this.ground), PAINT.tyre));
    wheelAt(p, r, w, out, brake, parts);
    b.put(...parts);
  }

  // ----- a main gear -----
  main(side) {
    const s = this.fam.main, S = side < 0 ? 'l' : 'r', B = this.base, Yp = this.Yp, G = this.fam.gap;
    const X = (x) => side * x, yy = (a) => Yp - a;
    const skin = (x, a) => this.skin.below(X(x), yy(a));
    // How far out the belly fairing's upright side meets the wing's underside: near `root` in js/data/models.js, looked
    // for on this side (the A350 model's fairing sits 9 cm off its middle).
    const rootAt = (a) => { for (let x = this.spec.root + 0.35; x > this.spec.root - 0.35; x -= 0.01) { const [z, w] = [skin(x, a), skin(x - 0.02, a)]; if (z != null && w != null && w < z - 0.03) return x; } return null; };
    const roots = [-0.5, -0.25, 0, 0.25, 0.5].map(rootAt).filter((x) => x != null);
    const root = (roots.length ? roots.slice().sort((p, q) => p - q)[roots.length >> 1] : this.spec.root) + 0.03;
    this.skin.root = root + 0.01;
    this.roots = { ...this.roots, [S]: roots };
    const under = skin(s.y, 0);
    const P = V(X(s.y), Yp, under + s.up);
    const rake = s.rake * DEG, dir = V(0, -Math.sin(rake), -Math.cos(rake));
    const ls = (P.z - this.ground - s.loaded) / Math.cos(rake), F = P.clone().addScaledVector(dir, ls);
    const yaw = s.yaw * DEG;
    const axis = V(side * Math.sin(yaw), Math.cos(yaw) * Math.cos(rake), -Math.sin(rake)).normalize();
    const ret = side * s.ret * DEG;
    // The big belly door, hinged near the middle. Its outline is laid out along the skin: straight across under the
    // belly, then up the fairing's side (out + up).
    const z0 = skin(0.4, 0.1);
    const lay = (p) => [side * p.x + (p.z - z0), p.y];
    // (not the wing's underside, whose faces reach in under the fairing's edge)
    const wingFace = (tri) => {
      const out = Math.max(...tri.p.map((p) => side * p.x));
      if (out < 0.1 || Math.min(...tri.p.map((p) => p.z)) > z0 + 1.5) return true;   // (nor the other side's skin, or higher up)
      if (out < root + 0.12) return false;
      const n = tri.p[1].clone().sub(tri.p[0]).cross(tri.p[2].clone().sub(tri.p[0]));
      return Math.abs(n.z) > 0.7 * n.length() && Math.min(...tri.p.map((p) => p.z)) > z0 + 0.45;
    };
    const prof = [];
    for (let x = 0.2; x <= root - 0.008; x += 0.01) { const z = skin(x, 0.1); if (z != null) prof.push([x, x + z - z0]); }
    const along = (x) => { let i = 0; while (i + 2 < prof.length && prof[i + 1][0] < x) i++; const [a, b] = [prof[i], prof[i + 1]]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); };
    const brim = (a) => root + (skin(root + 0.03, a) - z0) - 0.03;
    const door = [];
    for (const q of s.door) {
      if (q[0] === 'top') door.push([brim(q[1]), yy(q[1])]);
      else if (q[0] === 'arc') {
        // (a corner rounded from the end of the door, at `x` out, up to the wing at `a`)
        const [, x, a, end] = q, e = end < 0 ? s.from : s.to, k0 = end < 0 ? 0 : 8, u0 = along(x);
        for (let k = end < 0 ? 1 : 0; k < 9; k++) { const f = Math.abs(k0 - k) / 8 * Math.PI / 2; door.push([u0 + (brim(a) - u0) * Math.sin(f), yy(e + (a - e) * (1 - Math.cos(f)))]); }
      } else door.push([along(q[0]), yy(q[1])]);
    }
    const ref = V(side * 0.6, 0, -1);
    const hx = s.hinge[0], hz = skin(hx, 0) + s.hinge[1], T = this.fam.thick;
    const open = side * s.open * DEG;
    const lag = side < 0 ? 0 : 0.012;   // (the two sides are never quite together)
    const big = this.leaf(`md${S}`, door, lay, ref, T, null, () => this.hinge(this.body(`md${S}`, B, V(X(hx), Yp, hz)), V(0, 1, 0), [lag, 0, 0.18 + lag, open, 0.81 + lag, open, 0.988 + lag, 0]), wingFace);
    const edgeAt = (a, x0, x1, n) => { const out = []; for (let i = 0; i <= n; i++) { const q = big.at(x0 + (x1 - x0) * i / n, yy(a)); if (q) out.push(q); } return out; };
    // how far out the door goes at `a` behind the pintle
    const reach = (a) => { let m = 0; for (let i = 0; i < door.length; i++) { const p = door[i], q = door[(i + 1) % door.length], v = yy(a); if ((p[1] - v) * (q[1] - v) <= 0 && p[1] !== q[1]) m = Math.max(m, p[0] + (q[0] - p[0]) * (v - p[1]) / (q[1] - p[1])); } return m; };
    const ribs = Math.round((s.to - s.from) / 0.3);
    for (let i = 0; i <= ribs; i++) { const a = s.from + 0.1 + (s.to - s.from - 0.2) * i / ribs, r = reach(a) - 0.07; const l = edgeAt(a, s.inner + 0.05, r, 14); if (l.length > 3) big.body.put(rib(l, 0.045, T, T + 0.06 + 0.03 * (i % 2), TINT.rib)); }
    for (const x of [0.36, 0.62, 0.86]) { const u = s.inner + (along(root - 0.35) - s.inner) * x, l = []; for (let i = 0; i <= 16; i++) { const a = s.from + 0.12 + (s.to - s.from - 0.24) * i / 16; if (u < reach(a) - 0.06) { const q = big.at(u, yy(a)); if (q) l.push(q); } } if (l.length > 3) big.body.put(rib(l, 0.04, T, T + 0.05, TINT.rib)); }
    // its hinges: arms from the door up to the pins, in lugs on the keel beam
    const pins = s.to - s.from > 3 ? [s.from + 0.35, s.push.at + 0.12, s.to - 0.35] : [s.from + 0.22, s.to - 0.22];
    for (const a of pins) {
      const pin = V(X(hx), yy(a), hz), q1 = big.at(s.inner + 0.06, yy(a)), q2 = big.at(along(hx + 0.55), yy(a));
      const i1 = q1.p.clone().addScaledVector(q1.n, -T), i2 = q2.p.clone().addScaledVector(q2.n, -T);
      big.body.put(plate([i1, i2, i2.clone().add(V(0, 0, 0.05)), pin.clone().add(V(X(0.06), 0, 0.05)), pin.clone().add(V(X(-0.05), 0, 0.04))], 0.045, TINT.steel));
      big.body.add(PAINT.chrome, rod(pin.clone().add(V(0, 0.075, 0)), pin.clone().add(V(0, -0.075, 0)), 0.022, 10));
      for (const e of [-0.055, 0.055]) B.add(TINT.frame, plateY(V(X(s.inner - 0.03), yy(a) + e, hz + 0.22), V(pin.x, yy(a) + e, hz), 0.05, 0.022));
    }
    // the door's cylinder
    {
      const q = big.at(along(s.push.b), yy(s.push.at)), b = q.p.clone().addScaledVector(q.n, -T - 0.07), a = V(X(s.push.a[0]), yy(s.push.at), skin(hx, 0) + s.push.a[1]);
      big.body.put(plate([b.clone().add(V(0, 0, 0.035)), b.clone().add(V(-0.09, 0, -0.08)), b.clone().add(V(0.09, 0, -0.08))], 0.06, TINT.steel));
      B.add(TINT.frame, box(a.clone().add(V(X(-0.05), 0, 0.03)), 0.14, 0.13, 0.1));
      this.act(`md${S}-act`, B.at(a), big.body.at(b), s.y > 5 ? 0.06 : 0.042);
    }
    // the bulge over the tyre (the A320's doors have one each)
    // The leg: the main fitting on its pintle, braced forwards, and what hangs on it.
    const TH = s.thick;
    const leg = this.hinge(this.body(`ml${S}`, B, P), axis, [0.18 + lag, ret, 0.8 + lag, 0, 1, 0]);
    leg.node.userData.leg = ret;
    const on = (d, inn = 0, fwd = 0) => P.clone().addScaledVector(dir, d).add(V(X(-inn), fwd * Math.cos(rake), -fwd * Math.sin(rake)));
    leg.add(PAINT.leg, turned([[-TH * 1.1, 0], [-TH * 1.1, TH * 0.9], [-TH * 0.5, TH * 1.12], [TH * 0.8, TH * 1.12], [ls * 0.2, TH], [ls * 0.52, TH], [ls * 0.54, TH * 1.18], [ls * 0.6, TH * 1.18], [ls * 0.62, TH * 1.02], [ls * 0.66, TH * 1.02], [ls * 0.665, TH * 1.12], [ls * 0.69, TH * 1.12], [ls * 0.69, 0]], P, dir, 22));
    // (the cross tube on the pintle's axis, its pins, the diagonal brace: ahead only on the A320, either way on the A350)
    const fwd = s.brace, aft = s.yaw ? s.brace : s.brace * 0.45, ax = axis;
    leg.add(PAINT.leg, rod(P.clone().addScaledVector(ax, -aft), P.clone().addScaledVector(ax, fwd), TH * 0.62, 14));
    leg.add(PAINT.chrome, rod(P.clone().addScaledVector(ax, fwd - 0.02), P.clone().addScaledVector(ax, fwd + 0.09), TH * 0.48, 12), rod(P.clone().addScaledVector(ax, 0.02 - aft), P.clone().addScaledVector(ax, -aft - 0.09), TH * 0.48, 12));
    leg.add(PAINT.leg, rod(P.clone().addScaledVector(ax, fwd * 0.88), on(ls * 0.44, 0, TH * 0.6), TH * 0.42, 10));
    if (s.yaw) leg.add(PAINT.leg, rod(P.clone().addScaledVector(ax, -aft * 0.88), on(ls * 0.36, 0, -TH * 0.6), TH * 0.4, 10));
    for (const e of [fwd + 0.06, -aft - 0.06]) B.add(TINT.frame, box(P.clone().addScaledVector(ax, e).add(V(0, 0, 0.03)), 0.2, 0.07, 0.2));
    // hoses down the leg, their clamps
    for (const [i, e] of [[0, -0.55], [1, -0.15], [2, 0.3]]) leg.small(i === 1 ? TINT.steel : TINT.hose, tube([on(0.06, TH * e, -TH), on(ls * 0.2, TH * e, -TH * 1.2), on(ls * 0.45, TH * e, -TH * 1.24), on(ls * 0.66, TH * e * 0.8, -TH * 1.3)], 0.013));
    for (const f of [0.16, 0.3, 0.44]) leg.small(TINT.steel, turned([[0, TH * 1.03], [0, TH * 1.08], [0.03, TH * 1.08], [0.03, TH * 1.03]], on(ls * f), dir, 20));
    // The piston with the wheels; four or six of them on a bogie that hangs tilted in the air.
    const slide = this.body(`ml${S}-slider`, leg, P);
    slide.node.userData = { dir: dir.toArray(), ext: s.ext, main: true };
    slide.add(PAINT.chrome, rod(F, on(ls * 0.42), TH * 0.74, 18));
    const hub = (b, c) => {
      b.add(PAINT.leg, rod(c.clone().add(V(-s.gap / 2, 0, 0)), c.clone().add(V(s.gap / 2, 0, 0)), TH * (s.rows > 1 ? 0.42 : 0.6), 12));
      for (const e of [-1, 1]) {
        const w = c.clone().add(V(e * s.gap / 2, 0, 0));
        this.wheel(b, w, s.r, s.w, e, true);
        // the brake pack inside the wheel, with its pistons and lines
        b.add(PAINT.dark, turned([[0, 0], [0, s.r * 0.43], [s.w * 0.32, s.r * 0.43], [s.w * 0.36, s.r * 0.36], [s.w * 0.36, 0]], w.clone().add(V(-e * s.w * 0.3, 0, 0)), V(-e, 0, 0), 20));
        for (let k = 0; k < 7; k++) { const t = k / 7 * Math.PI * 2; b.small(TINT.steel, turned([[0, 0], [0, s.r * 0.05], [s.w * 0.1, s.r * 0.05], [s.w * 0.1, 0]], w.clone().add(V(-e * s.w * 0.64, Math.cos(t) * s.r * 0.3, Math.sin(t) * s.r * 0.3)), V(-e, 0, 0), 8)); }
      }
    };
    let bogie = null;
    if (s.rows > 1) {
      slide.add(PAINT.leg, turned([[-TH * 0.8, 0], [-TH * 0.8, TH * 0.9], [TH * 0.8, TH * 1.05], [TH * 1.5, TH * 0.76], [TH * 1.5, 0]], F, dir.clone().negate(), 16));
      slide.add(PAINT.chrome, rod(F.clone().add(V(-TH * 1.5, 0, 0)), F.clone().add(V(TH * 1.5, 0, 0)), TH * 0.5, 14));
      bogie = this.body(`ml${S}-bogie`, slide, F);
      const half = (s.rows - 1) / 2 * s.pitch;
      bogie.node.userData = { tilt: s.tilt, half };
      bogie.add(PAINT.leg, turned([[-half - 0.12, 0], [-half - 0.12, TH * 0.6], [-half * 0.5, TH * 0.72], [-0.25, TH * 0.95], [0.25, TH * 0.95], [half * 0.5, TH * 0.72], [half + 0.12, TH * 0.6], [half + 0.12, 0]], F, V(0, 1, 0), 16));
      for (let i = 0; i < s.rows; i++) hub(bogie, F.clone().add(V(0, half - i * s.pitch, 0)));
      // (the rods under the beam that hold the brakes)
      for (const e of [-1, 1]) for (let i = 0; i < s.rows; i++) { const c = half - i * s.pitch; if (Math.abs(c) > 0.1) bogie.small(TINT.steel, rod(F.clone().add(V(e * s.gap * 0.24, c, -s.r * 0.36)), F.clone().add(V(e * s.gap * 0.24, c * 0.12, -s.r * 0.3)), 0.022, 8)); }
      // the pitch trimmer, which holds the bogie at its angle
      this.act(`ml${S}-trim`, slide.at(on(ls * 0.78, 0, TH * 1.15)), bogie.at(F.clone().add(V(0, half * 0.62, TH * 0.75))), 0.042);
      slide.add(PAINT.leg, turned([[0, TH * 0.74], [0, TH * 1.05], [0.1, TH * 1.05], [0.1, TH * 0.74]], on(ls * 0.76), dir, 18));
    } else {
      slide.add(PAINT.leg, turned([[-TH * 0.95, 0], [-TH * 0.95, TH * 0.85], [TH * 0.9, TH * 1.05], [TH * 1.5, TH * 0.76], [TH * 1.5, 0]], F, dir.clone().negate(), 16));
      hub(slide, F);
      for (const e of [-1, 1]) slide.small(TINT.hose, tube([on(ls * 0.82, e * TH, -TH * 0.9), on(ls * 0.9, e * TH * 1.6, -TH * 1.6), F.clone().add(V(e * s.gap * 0.26, -s.r * 0.34, s.r * 0.12))], 0.014));
    }
    // the torque link: in front of the A320's leg, behind the A350's
    const f = s.yaw ? -1 : 1;
    { const a = on(ls * 0.64, 0, f * TH * 1.1), b = on(ls - TH * (s.rows > 1 ? 1.2 : 0.5), 0, f * TH * 1.02), l = (a.distanceTo(b) + s.ext) * 0.515; this.bar(`ml${S}-torque`, leg.at(a), slide.at(b), [l, l], V(0, f, 0), 'link'); }
    // the side stays, folding at their knees, each held straight by its lock links; the retraction cylinder
    s.stays.forEach((t, i) => {
      const a = P.clone().add(V(X(-t.a[0]), t.a[1], t.a[2])), b = on(t.b[2], t.b[0], t.b[1]);
      const full = a.distanceTo(b) + 0.004, bend = V(X(t.bend[0]), t.bend[1], t.bend[2]);
      const l = [full * t.l, full * (1 - t.l)];
      leg.add(PAINT.leg, rod(on(t.b[2] - 0.05), b, TH * 0.5, 10));
      leg.add(PAINT.chrome, ball(b, TH * 0.4));
      B.add(TINT.frame, box(a.clone().add(V(X(-0.03), 0, 0.05)), 0.12, 0.16, 0.14));
      this.bar(`ml${S}-stay${i}`, B.at(a), leg.at(b), l, bend, s.yaw ? 'stayB' : 'stay');
      // (where on the leg the lock links end: so that they are straight when it is down and never too short)
      this.lock(`ml${S}-lock${i}`, `ml${S}-stay${i}`, a, b, l, bend, leg, (d) => on(d, TH * 0.9, t.b[1] * 0.7), ret, axis, P, ls);
    });
    {
      const a = P.clone().add(V(X(-s.pull.a[0]), s.pull.a[1], s.pull.a[2])), b = on(s.pull.b[2], s.pull.b[0], s.pull.b[1]);
      leg.add(PAINT.leg, rod(on(s.pull.b[2] * 0.9, 0, s.pull.b[1]), b, TH * 0.42, 8));
      B.add(TINT.frame, box(a.clone().add(V(X(-0.05), 0, 0)), 0.14, 0.14, 0.12));
      this.act(`ml${S}-act`, B.at(a), leg.at(b), TH * 0.52);
    }
    // The fairing on the leg: the wing's skin under it, going down with it to hang beside it; the small door over the
    // leg's top, hinged on the wing, folding out past it.
    const plan = (p) => [side * p.x, p.y];
    const out = (list) => list.map(([x, a]) => [x === 'root' ? root : x, yy(a)]);
    const stow = new THREE.Quaternion().setFromAxisAngle(axis, ret), un = stow.clone().invert();
    const down = V(0, 0, -1);
    const fair = this.leaf(`mf${S}`, out(s.fairing), plan, down, T * 0.6, 'leg', () => this.body(`mf${S}`, leg, P, un));
    const back = (v) => v.clone().sub(P).applyQuaternion(un).add(P);
    const ends = s.fairing.map((q) => (q[0] === 'root' ? root : q[0])), lo = Math.min(...ends), hi = Math.max(...ends);
    const width = (x) => { const o = fair.outline, v = []; for (let i = 0; i < o.length; i++) { const p = o[i], q = o[(i + 1) % o.length]; if ((p[0] - x) * (q[0] - x) <= 0 && p[0] !== q[0]) v.push(p[1] + (q[1] - p[1]) * (x - p[0]) / (q[0] - p[0])); } return [Math.min(...v), Math.max(...v)]; };
    for (let i = 0; i <= 5; i++) {
      const x = lo + 0.12 + (hi - lo - 0.2) * i / 5, [v0, v1] = width(x), l = [];
      for (let k = 0; k <= 8; k++) { const q = fair.at(x, v0 + 0.05 + (v1 - v0 - 0.1) * k / 8); if (q) l.push(q); }
      if (l.length > 3) fair.body.put(rib(l, 0.035, T * 0.6, T * 0.6 + 0.035, TINT.rib));
    }
    for (const x of [lo + (hi - lo) * 0.25, lo + (hi - lo) * 0.62]) {
      const q = fair.at(x, Yp), r = fair.at(x, Yp + (s.yaw ? 0.45 : 0.3));
      for (const e of [q, r]) if (e) { const w = back(e.p.clone().addScaledVector(e.n, -T * 0.6)); leg.small(TINT.steel, rod(w, on(Math.max(0.2, w.clone().sub(P).dot(dir)), -TH * 0.6, 0), 0.02, 6)); }
    }
    const fo = out(s.flap), hingeX = Math.max(...fo.map((q) => q[0])) - G;
    const flapV = fo.filter((q) => q[0] > hingeX - 0.01).map((q) => q[1]);
    const flap = this.leaf(`mh${S}`, fo, plan, down, T * 0.45, null, (d) => {
      const a = d.at(hingeX, Math.max(...flapV) - 0.05), b = d.at(hingeX, Math.min(...flapV) + 0.05);
      const pin = [a, b].map((q) => q.p.clone().add(V(X(0.014), 0, 0.03)));
      d.pin = pin;
      const w = side * s.flapOpen * DEG;
      // (driven by the leg: well out of its way before the leg's top comes by)
      return this.hinge(this.body(`mh${S}`, B, pin[1]), pin[0].clone().sub(pin[1]).normalize(), [0, 0, 0.7, -w, 1, -w], `ml${S}`);
    });
    for (const e of [0.2, 0.8]) {
      const pin = flap.pin[0].clone().lerp(flap.pin[1], e), q = flap.at(hingeX - 0.16, pin.y);
      if (!q) continue;
      flap.body.small(null, plate([pin, q.p.clone().addScaledVector(q.n, -T * 0.45), q.p.clone().addScaledVector(q.n, -T * 0.45 - 0.03), pin.clone().add(V(X(-0.04), 0, 0.035))], 0.03, TINT.steel));
      B.small(TINT.frame, box(pin.clone().add(V(X(0.01), 0.03, 0.035)), 0.05, 0.02, 0.08));
    }
    {
      const q = flap.at((3 * Math.min(...fo.map((e) => e[0])) + hingeX) / 4 + 0.08, Yp + 0.02);
      if (q) this.act(`mh${S}-rod`, leg.at(on(TH * 2.6, -TH * 0.9, 0.04)), flap.body.at(q.p.clone().addScaledVector(q.n, -T * 0.45 - 0.02)), 0.017, { fine: 1, rod: 1 });
    }
    // The bay: the belly between the keel beam and the wing root, and the trough in the wing that the leg lies in.
    const yF = yy(s.from) + 0.015, yA = yy(s.to) - 0.015, inner = s.inner - 0.012;
    const roof = Math.min(z0 + s.roof, P.z + (s.yaw ? 0.75 : 0.5) + 1);
    const lid = (x, v) => { const h = this.skin.above(X(Math.max(x, root + 0.1)), v); return Math.min(roof, (h ?? P.z + 0.3) - 0.025); };
    const tone = this.depth(z0, z0 + (roof - z0) * 0.9);
    const quads = [];
    const wallAt = (pts, topOf, n = 5) => {
      for (let i = 0; i + 1 < pts.length; i++) {
        const [a, b] = [pts[i], pts[i + 1]], ta = topOf(a), tb = topOf(b);
        for (let k = 0; k < n; k++) quads.push([V(a.x, a.y, a.z + (ta - a.z) * k / n), V(b.x, b.y, b.z + (tb - b.z) * k / n), V(b.x, b.y, b.z + (tb - b.z) * (k + 1) / n), V(a.x, a.y, a.z + (ta - a.z) * (k + 1) / n)]);
      }
    };
    const bottom = (x, v) => (this.skin.below(X(x), v) ?? z0) + 0.012;
    // (how far out the bay may go beside the trough: to the inside of the fairing's upright side)
    const wing = (v) => (this.skin.below(X(root + 0.03), v) ?? z0) - 0.01;
    const rim = (v) => { const xs = this.skin.side(v + 1.3e-5, wing(v) - 0.03).map((x) => side * x).filter((x) => x > root - 0.4 && x < root + 0.06); return Math.min(root, xs.length ? Math.max(...xs) : root) - 0.03; };
    const across = (v) => { const o = rim(v); return Array.from({ length: 17 }, (_, i) => { const x = inner + (o - inner) * i / 16; return V(X(x), v, bottom(x, v)); }); };
    // (the trough's outline: the fairing's and the small door's together)
    const tr = trough(out(s.fairing), fo);
    const [t0, t1] = [Math.min(...tr.filter((q) => q[0] < root + 0.02).map((q) => q[1])), Math.max(...tr.filter((q) => q[0] < root + 0.02).map((q) => q[1]))];
    // How high the bay goes: to its roof inside the fuselage; beside the wing root only as high as the wing's top over
    // the trough, else no higher than its underside (what is above that shows from outside).
    const sh = root - s.shoulder;
    const over = (x, v) => (x <= sh + 1e-6 ? roof : v > t0 - 1e-6 && v < t1 + 1e-6 ? lid(root, v) : wing(v));
    wallAt(across(yF), (q) => Math.max(q.z, over(side * q.x, yF)));
    wallAt(across(yA), (q) => Math.max(q.z, over(side * q.x, yA)));
    wallAt(Array.from({ length: 9 }, (_, i) => { const v = yF + (yA - yF) * i / 8; return V(X(inner), v, bottom(inner, v)); }), () => roof);
    for (let i = 0; i < 8; i++) { const v0 = yF + (yA - yF) * i / 8, v1 = yF + (yA - yF) * (i + 1) / 8; quads.push([V(X(inner), v0, roof), V(X(sh), v0, roof), V(X(sh), v1, roof), V(X(inner), v1, roof)]); }
    const vs = [yA, ...(t0 > yA ? [t0] : []), ...(t1 < yF ? [t1] : []), yF];
    for (let i = 0; i + 1 < vs.length; i++) for (let k = 0; k < 4; k++) {
      const v0 = vs[i] + (vs[i + 1] - vs[i]) * k / 4, v1 = vs[i] + (vs[i + 1] - vs[i]) * (k + 1) / 4, e = (v1 - v0) * 0.01;
      const [h0, h1] = [over(root, v0 + e), over(root, v1 - e)];
      const trough = v0 > t0 - 1e-6 && v1 < t1 + 1e-6;
      quads.push([V(X(sh), v0, h0), V(X(trough ? root : rim(v0 + e)), v0, h0), V(X(trough ? root : rim(v1 - e)), v1, h1), V(X(sh), v1, h1)]);
      wallAt([V(X(sh), v0, h0), V(X(sh), v1, h1)], () => roof, 3);
    }
    for (const v of [t0, t1]) if (v > yA + 0.01 && v < yF - 0.01) { const h = lid(root, v), w = wing(v), o = rim(v); quads.push([V(X(sh), v, w), V(X(o), v, w), V(X(o), v, h), V(X(sh), v, h)]); }
    tr.forEach((a, i) => {
      const b = tr[(i + 1) % tr.length];
      if (a[0] < root + 0.02 && b[0] < root + 0.02) return;
      const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.2));
      wallAt(Array.from({ length: n + 1 }, (_, k) => { const x = a[0] + (b[0] - a[0]) * k / n, v = a[1] + (b[1] - a[1]) * k / n; return V(X(x), v, bottom(x, v)); }), (p) => lid(side * p.x, p.y), 3);
    });
    for (const piece of convex(tr)) for (const cell of cells(piece, 0.35)) { const p = cell.map(([x, v]) => V(X(x), v, lid(x, v))); for (let k = 2; k < p.length; k++) quads.push([p[0], p[k - 1], p[k]]); }
    B.put(sheet(quads, tone));
    // frames across the bay, lines along it
    const frames = Math.round((s.to - s.from) / 0.45);
    for (let i = 1; i < frames; i++) { const v = yF + (yA - yF) * i / frames; B.put(sheet(this.block(V(X((inner + sh) / 2), v, roof - 0.05), sh - inner, 0.05, 0.1), tone), sheet(this.block(V(X(inner + 0.03), v, (z0 + 0.35 + roof) / 2), 0.06, 0.05, roof - z0 - 0.35), tone)); }
    for (const [k, c] of [[0.62, TINT.hose], [0.7, TINT.steel], [0.8, TINT.hose]]) B.small(c, tube([V(X(inner + 0.06), yF - 0.05, z0 + (roof - z0) * k), V(X(inner + 0.08), (yF + yA) / 2, z0 + (roof - z0) * (k + 0.03)), V(X(inner + 0.06), yA + 0.05, z0 + (roof - z0) * k)], 0.016));
    // (the model may be open there, at the wing root's end: then one looks in at the bay from behind. Closed with skin)
    const close = [];
    for (const [v, e] of [[yA, -0.008], [yF, 0.008]]) { const l = across(v); for (let i = 0; i + 1 < l.length; i++) { const [a, b] = [l[i], l[i + 1]], h = [a, b].map((q) => Math.max(q.z, over(side * q.x, v))); const q = [V(a.x, v + e, a.z), V(b.x, v + e, b.z), V(b.x, v + e, h[1]), V(a.x, v + e, h[0])]; close.push(side * e > 0 ? q.reverse() : q); } }
    for (const [v0, v1] of [[yA, t0], [t1, yF]]) if (v1 > v0) for (let k = 0; k < 4; k++) {
      const a = v0 + (v1 - v0) * k / 4, b = v0 + (v1 - v0) * (k + 1) / 4, e = (b - a) * 0.01, [h0, h1] = [wing(a + e) + 0.008, wing(b - e) + 0.008];
      const q = [V(X(sh), a, h0), V(X(rim(a + e)), a, h0), V(X(rim(b - e)), b, h1), V(X(sh), b, h1)], w = [V(X(sh + 0.008), a, h0), V(X(sh + 0.008), b, h1), V(X(sh + 0.008), b, roof), V(X(sh + 0.008), a, roof)];
      close.push(side < 0 ? q.reverse() : q, side < 0 ? w.reverse() : w);
    }
    this.cut.plate(X(0.6), yA - 0.05, close);
    const rect = [[X(inner), yA], [X(root), yA], [X(root), yF], [X(inner), yF]];
    this.cut.clear(rect, (x, v) => over(side * x, v));
    this.cut.clear(tr.map(([x, v]) => [X(x), v]), (x, v) => lid(side * x, v));
    this.mains = this.mains || [];
    this.mains.push({ x: P.x, y: F.y });
    this.mainY = F.y;
  }
  // The lock links of a stay: from its knee to the leg. Where they end on the leg is looked for so that they are
  // stretched out straight when the leg is down and are never pulled further on the way.
  lock(name, stay, a, b, l, bend, leg, spot, ret, axis, P, ls) {
    let best = null;
    for (let d = ls * 0.06; d < ls * 0.5; d += ls * 0.01) {
      const c = spot(d);
      let far = 0, near = Infinity, end = 0;
      for (let k = 0; k <= 20; k++) {
        const q = new THREE.Quaternion().setFromAxisAngle(axis, ret * k / 20);
        const turnP = (p) => p.clone().sub(P).applyQuaternion(q).add(P);
        const knee = kneeOf(a, turnP(b), l[0], l[1], bend).knee, dist = knee.distanceTo(turnP(c));
        if (!k) end = dist;
        far = Math.max(far, dist); near = Math.min(near, dist);
      }
      const bad = (far - end) * 3 + Math.max(0, 0.25 - end / ls) + (near < 0.12 * end ? 0.05 : 0);
      if (!best || bad < best.bad) best = { bad, c, far, end };
    }
    const full = best.far + 0.004;
    leg.small(PAINT.leg, rod(best.c.clone().lerp(P, 0.02).add(V(Math.sign(P.x) * 0.06, 0, 0)), best.c, 0.03, 8));
    this.bar(name, [`knee:${stay}`], leg.at(best.c), [full * 0.5, full * 0.5], bend.clone().multiplyScalar(-1).add(V(0, 0, this.fam.main.lockUp ?? 1)), 'lock');
  }

  // ----- the links and cylinders, once everything they join is there -----
  finish(patchFacing) {
    for (const b of this.bodies) b.mesh(this.mats);
    // a door's outside: in the model's own units, in its own material (put on in dress())
    this.skins.forEach((s, i) => {
      const m = new THREE.Mesh(s.geometry, this.mats.body);
      m.name = 'skin';
      m.userData = { skin: 1, from: s.mesh };
      m.scale.set(this.size.wide, this.size.len, this.size.wide);
      m.position.copy(s.body.origin).negate();
      s.body.node.add(m);
    });
    const mk = (g, mat) => new THREE.Mesh(g, mat);
    for (const k of this.links) {
      const g = new THREE.Group();
      g.name = k.name;
      g.userData = k.type === 'act' ? { act: { a: k.a, b: k.b } } : { bar: { a: k.a, b: k.b, l: k.l, bend: k.bend } };
      if (k.fine) g.userData.fine = 1;
      k.node = g;
      this.rig.add(g);
      if (k.type === 'bar') g.add(new THREE.Group(), new THREE.Group());
      else g.add(new THREE.Group(), new THREE.Group());
    }
    const gear = new THREE.Group();
    gear.name = 'gear';
    gear.add(this.rig);
    // how near and how far the ends of each cylinder come: that is how long its body and its rod are
    const reach = this.links.map(() => [Infinity, 0]);
    for (let i = 0; i <= 60; i++) {
      setRig(gear, i / 60);
      this.links.forEach((k, n) => { if (k.type !== 'act') return; const d = k.node.children[0].position.distanceTo(k.node.children[1].position); reach[n][0] = Math.min(reach[n][0], d); reach[n][1] = Math.max(reach[n][1], d); });
    }
    this.links.forEach((k, n) => {
      const [one, two] = k.node.children;
      if (k.type === 'act') {
        const [near, far] = reach[n], r = k.r;
        const lc = k.rod ? near * 0.9 : Math.min(near * 0.8, Math.max(near * 0.55, (far - near) + near * 0.25)), lr = k.rod ? near * 0.95 : Math.min(near * 0.97, far - lc * 0.85);
        const parts = [];
        if (k.rod) parts.push(paint(rod(V(0, 0, 0), V(0, lc, 0), r, 8), TINT.steel));
        else {
          parts.push(paint(turned([[r * 0.6, 0], [r * 0.6, r], [r * 1.2, r * 1.14], [r * 2.2, r * 1.14], [r * 2.4, r], [lc - r * 1.6, r], [lc - r * 1.5, r * 1.16], [lc, r * 1.16], [lc, r * 0.5]], V(0, 0, 0), Yup, 18), TINT.cylinder));
          parts.push(paint(ball(V(0, 0, 0), r * 0.85), TINT.steel));
          parts.push(paint(tube([V(r * 1.05, r * 1.7, 0), V(r * 1.6, lc * 0.4, 0), V(r * 1.05, lc - r, 0)], r * 0.17), TINT.hose));
        }
        one.add(mk(mergeGeometries(parts.map(plain)), this.mats.body));
        two.add(mk(mergeGeometries([paint(rod(V(0, 0, 0), V(0, -lr, 0), r * (k.rod ? 0.62 : 0.52), 12), PAINT.chrome), paint(ball(V(0, 0, 0), r * (k.rod ? 1.1 : 0.8)), TINT.steel)].map(plain)), this.mats.body));
      } else {
        const [a, b] = arms(k.arms, k.l, this.fam);
        one.add(mk(a, this.mats.body));
        two.add(mk(b, this.mats.body));
      }
    });
    setRig(gear, 1);
    return gear;
  }
}
// The outline of two that share an edge at the first one's outer end, joined.
function trough(fair, flap) {
  const hi = Math.max(...fair.map((q) => q[0]));
  const outer = fair.filter((q) => q[0] > hi - 1e-6).map((q) => q[1]);   // (the fairing's outer end)
  const [f0, f1] = [Math.max(...outer), Math.min(...outer)];
  const far = Math.max(...flap.map((q) => q[0]));
  const inn = flap.filter((q) => q[0] < far - 1e-6).map((q) => q[1]), ext = flap.filter((q) => q[0] >= far - 1e-6).map((q) => q[1]);
  const list = [];
  for (const q of fair) {
    list.push(q);
    if (q[0] > hi - 1e-6 && q[1] === f0) list.push([hi, Math.max(...inn)], [far, Math.max(...ext)], [far, Math.min(...ext)], [hi, Math.min(...inn)]);
  }
  return list.filter((q, i) => { const p = list[(i + 1) % list.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-4; });
}
// A convex piece in cells of about `s`, so that a sheet through it can bend.
function cells(piece, s) {
  let list = [piece.map((m) => ({ w: [0, 0, 0], m }))];
  for (const c of [0, 1]) {
    const lo = Math.min(...piece.map((q) => q[c])), hi = Math.max(...piece.map((q) => q[c]));
    for (let v = lo + s; v < hi - 0.05; v += s) {
      const next = [];
      for (const q of list) {
        const inn = [], off = [];
        q.forEach((a, k) => {
          const b = q[(k + 1) % q.length], da = a.m[c] - v, db = b.m[c] - v;
          if (da >= 0) inn.push(a);
          if (da <= 0) off.push(a);
          if (da * db < 0) { const t = da / (da - db), x = { w: a.w, m: [a.m[0] + (b.m[0] - a.m[0]) * t, a.m[1] + (b.m[1] - a.m[1]) * t] }; inn.push(x); off.push(x); }
        });
        for (const e of [inn, off]) if (e.length > 2) next.push(e);
      }
      list = next;
    }
  }
  return list.map((q) => q.map((e) => e.m));
}
// A flat lug from a point on the bay's wall to a pin, its flat side along the plane.
function plateY(a, b, r, t) {
  const d = b.clone().sub(a), n = V(-d.z, 0, d.x).normalize().multiplyScalar(r);
  return paint(plate([a.clone().add(n), a.clone().sub(n).add(V(0, 0, -0.06)), b.clone().sub(n.clone().multiplyScalar(0.8)), b.clone().add(n.clone().multiplyScalar(0.8))], t, TINT.frame), TINT.frame);
}
// The two links of a bar, along +y from their own ends, flat across x (the pins' axis).
function arms(kind, [l1, l2], fam) {
  const big = fam === FAMILY.a320 ? 1 : 1.55, parts = [[], []];
  const pin = (p, r, w, k) => { parts[k].push(paint(rod(p.clone().add(V(-w, 0, 0)), p.clone().add(V(w, 0, 0)), r, 12), PAINT.chrome)); };
  const beam = (k, l, h0, h1, t, flange, hex = PAINT.leg) => {
    // (an I beam, tapered: a web between two flanges)
    const c = (x, y, z) => V(x, y, z);
    const web = [[c(-t / 2, 0, -h0), c(-t / 2, l, -h1), c(-t / 2, l, h1), c(-t / 2, 0, h0)], [c(t / 2, 0, -h0), c(t / 2, 0, h0), c(t / 2, l, h1), c(t / 2, l, -h1)]];
    for (const s of [-1, 1]) {
      const z0 = s * h0, z1 = s * h1, f = flange, e = s * t * 0.8;
      web.push([c(-f, 0, z0), c(f, 0, z0), c(f, l, z1), c(-f, l, z1)], [c(-f, 0, z0 - e), c(-f, l, z1 - e), c(f, l, z1 - e), c(f, 0, z0 - e)], [c(-f, 0, z0 - e), c(-f, 0, z0), c(-f, l, z1), c(-f, l, z1 - e)], [c(f, 0, z0), c(f, 0, z0 - e), c(f, l, z1 - e), c(f, l, z1)]);
    }
    parts[k].push(sheet(web, flat(hex)));
  };
  if (kind === 'link') {
    // the torque link: two legs from a wide foot to a narrow knee
    const w = 0.085 * big, r = 0.018 * big;
    for (const s of [-1, 1]) {
      parts[0].push(paint(rod(V(s * w, 0, 0), V(s * w * 0.28, l1, 0), r, 8), PAINT.leg));
      parts[1].push(paint(rod(V(s * w * 0.28, 0, 0), V(s * w, l2, 0), r, 8), PAINT.leg));
    }
    parts[0].push(paint(rod(V(-w * 0.62, l1 * 0.5, 0), V(w * 0.62, l1 * 0.5, 0), r * 0.8, 6), PAINT.leg));
    parts[1].push(paint(rod(V(-w * 0.62, l2 * 0.5, 0), V(w * 0.62, l2 * 0.5, 0), r * 0.8, 6), PAINT.leg));
    pin(V(0, 0, 0), r * 1.1, w * 1.25, 0); pin(V(0, l1, 0), r * 1.25, w * 0.62, 0); pin(V(0, l2, 0), r * 1.1, w * 1.25, 1);
  } else if (kind === 'drag') {
    // the nose gear's: a wide frame above, a single link below
    const w = 0.2 * big, r = 0.026 * big;
    for (const s of [-1, 1]) parts[0].push(paint(rod(V(s * w, 0, 0), V(s * w * 0.35, l1, 0), r, 10), PAINT.leg));
    parts[0].push(paint(rod(V(-w * 0.72, l1 * 0.45, 0), V(w * 0.72, l1 * 0.45, 0), r * 0.8, 8), PAINT.leg));
    beam(1, l2, 0.036 * big, 0.03 * big, 0.022 * big, 0.026 * big);
    pin(V(0, 0, 0), r * 1.15, w * 1.15, 0); pin(V(0, l1, 0), r * 1.2, w * 0.5, 0); pin(V(0, l2, 0), r * 1.1, 0.05 * big, 1);
  } else if (kind === 'lock') {
    beam(0, l1, 0.02 * big, 0.024 * big, 0.018 * big, 0.018 * big); beam(1, l2, 0.024 * big, 0.018 * big, 0.018 * big, 0.018 * big);
    pin(V(0, 0, 0), 0.02 * big, 0.04 * big, 0); pin(V(0, l1, 0), 0.024 * big, 0.042 * big, 0); pin(V(0, l2, 0), 0.02 * big, 0.04 * big, 1);
  } else {
    const h = 0.055 * big;
    beam(0, l1, h, h * 0.92, 0.026 * big, 0.036 * big); beam(1, l2, h * 0.92, h * 0.72, 0.026 * big, 0.034 * big);
    pin(V(0, 0, 0), h * 0.62, 0.075 * big, 0); pin(V(0, l1, 0), h * 0.72, 0.08 * big, 0); pin(V(0, l2, 0), h * 0.6, 0.07 * big, 1);
    // the springs that pull it over its lock, along the lower link
    const coil = [];
    for (let i = 0; i <= 72; i++) { const a = i / 72 * Math.PI * 18; coil.push(V(Math.cos(a) * 0.017 * big, l2 * 0.12 + l2 * 0.42 * i / 72, -h * 1.45 + Math.sin(a) * 0.017 * big)); }
    parts[1].push(paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 150, 0.0045 * big, 4), TINT.spring));
    parts[1].push(paint(rod(V(0, l2 * 0.05, -h * 1.45), V(0, l2 * 0.62, -h * 1.45), 0.006 * big, 5), TINT.steel));
  }
  return parts.map((p) => mergeGeometries(p.map(plain)));
}

export const built = {};   // gear|stretch|geometry -> its group with the door meshes (cloned for every livery)

// The gear with its doors on a painted model (`scene`): cuts the doors out of its meshes (whose geometries every livery
// of it shares) the first time, and puts the gear on.
export function addRig(scene, gear, size, patchFacing) {
  const spec = rigSpec(gear);
  if (spec.mend && spec.mend.drop) {
    const drop = [];
    scene.traverse((o) => { if (o.isMesh && spec.mend.drop.includes(o.material.name)) drop.push(o); });
    drop.forEach((o) => o.removeFromParent());
  }
  let first = null;
  scene.traverse((o) => { if (!first && o.isMesh) first = o.geometry; });
  const key = `${gear}|${size.stretch}|${first ? first.uuid : ''}`;
  // the painted meshes, in the same order for every livery
  const meshes = [];
  scene.traverse((o) => { if (o.isMesh && o.material.userData && o.material.userData.livFlex && !o.material.transparent && o.geometry.groups.length < 2) meshes.push(o); });
  if (!built[key]) {
    if (spec.mend) mend(scene, size, spec.mend);
    const b = new Builder(scene, spec, size, { body: gearMaterial(patchFacing), light: lightMaterial(patchFacing) });
    b.nose();
    b.main(-1);
    b.main(1);
    b.cut.finish();
    const group = b.finish(patchFacing);
    const m = b.fam.main, n = b.fam.nose;
    built[key] = { roots: b.roots, group, skin: meshes.map((o) => o.geometry), mainY: b.mainY / size.len,
      oleo: { main: m.ext, nose: n.ext, half: m.rows > 1 ? (m.rows - 1) / 2 * m.pitch : 0, tilt: m.tilt || 0, arm: b.noseY - b.mainY, mains: b.mains.map((q) => [q.x, q.y]) } };
  }
  const has = built[key];
  const copy = has.group.clone();
  // (the doors wear the paint of the mesh they were cut from: this livery's)
  meshes.forEach((o, i) => { o.geometry = has.skin[i]; });
  copy.traverse((o) => { if (o.userData.skin) o.material = meshes[o.userData.from].material; });
  scene.add(copy);
  scene.userData.sit = 0;
  scene.userData.mainY = has.mainY;
  scene.userData.oleo = { ...has.oleo };
  return scene;
}

// ---------- moving it ----------
const rigs = new WeakMap();   // the gear's group -> its moving nodes
function rigOf(gear) {
  let r = rigs.get(gear);
  if (r) return r;
  r = { hinges: [], links: [], nodes: new Map(), show: [], f: 1, down: {}, fine: 2, sliders: [], bogies: [] };
  gear.traverse((o) => {
    const u = o.userData;
    if (o.name) r.nodes.set(o.name, r.nodes.get(o.name) || o);
    if (u.hinge) r.hinges.push(o);
    if (u.act || u.bar) r.links.push(o);
    if (o.isMesh || u.act || u.bar) r.show.push(o);
    if (u.dir) r.sliders.push(o);
    if (u.tilt != null) r.bogies.push(o);
  });
  r.hinges.sort((a, b) => (a.userData.by ? 1 : 0) - (b.userData.by ? 1 : 0));   // (the legs first)
  r.sliders.forEach((o) => { o.userData.of = o.parent.name; });
  rigs.set(gear, r);
  return r;
}
export const isRig = (gear) => !!(gear.children[0] && gear.children[0].name === 'rig');

// The angle between keys [in, angle, …]: from one to the next it starts and ends softly, as the cylinders are damped.
function angleAt(keys, x) {
  if (x <= keys[0]) return keys[1];
  for (let i = 2; i < keys.length; i += 2) {
    if (x > keys[i]) continue;
    const t = (x - keys[i - 2]) / (keys[i] - keys[i - 2]);
    return keys[i - 1] + (keys[i + 1] - keys[i - 1]) * (0.3 * t + 0.7 * t * t * (3 - 2 * t));
  }
  return keys[keys.length - 1];
}
const axisV = V(0, 0, 0);
// Puts the gear `f` of the way down (1: down, its big doors shut; 0: up, all doors shut).
export function setRig(gear, f) {
  const r = rigOf(gear);
  r.f = f;
  for (const o of r.hinges) {
    const u = o.userData;
    const a = angleAt(u.keys, u.by ? r.down[u.by] : f);
    o.quaternion.setFromAxisAngle(axisV.fromArray(u.hinge), a);
    o.userData.a = a;
    if (u.leg) r.down[o.name] = 1 - a / u.leg;
  }
  showRig(r);
  poseLinks(gear, r);
}
function showRig(r) {
  const up = r.f < 0.002;
  for (const o of r.show) {
    const u = o.userData;
    if (u.skin || u.keep) continue;   // (the doors' outsides, the plane's own skin, and their seals)
    let on = !up && r.fine > 0 && !(u.fine && r.fine < 2);
    if (on && u.inner) { const h = o.parent.userData.hinge ? o.parent : o.parent.parent; if (h && h.userData.hinge && Math.abs(h.userData.a || 0) < 0.004) on = false; }
    o.visible = on;
  }
}
// Small parts are left out where the plane is small on the screen (its length in pixels).
export function detailRig(gear, px) {
  const r = rigOf(gear), fine = px > 260 ? 2 : px > 45 ? 1 : 0;
  if (fine === r.fine) return;
  r.fine = fine;
  showRig(r);
}
// The shock absorbers, metres out (+) or in (-); the bogies' tilt, `tilt(node)` radians about x.
export function slideRig(gear, main, nose) {
  const r = rigOf(gear);
  for (const o of r.sliders) {
    const u = o.userData, ext = u.ext;
    const s = Math.max((u.main ? -0.5 : -0.75) * ext, Math.min(ext, u.main ? main : nose));
    o.position.set(u.dir[0] * s, u.dir[1] * s, u.dir[2] * s);
  }
  poseLinks(gear, r);
}
export function tiltRig(gear, tilt) {
  const r = rigOf(gear);
  for (const o of r.bogies) {
    // (the trimmer lays the bogie level with the leg as it goes up)
    const k = Math.min(1, Math.max(0, ((r.down[o.parent.userData.of] ?? 1) - 0.55) / 0.4));
    o.rotation.set(tilt(o) * k * k * (3 - 2 * k), 0, 0);
  }
  if (r.bogies.length) poseLinks(gear, r);
}

// Where the knee of two links is: from a to b, l1 and l2 long, bent towards `bend`.
function kneeOf(a, b, l1, l2, bend) {
  const d = b.clone().sub(a);
  const full = Math.max(1e-6, d.length());
  d.divideScalar(full);
  const len = Math.max(Math.abs(l1 - l2) + 1e-5, Math.min(l1 + l2 - 1e-5, full));
  const out = bend.clone().addScaledVector(d, -bend.dot(d)).normalize();
  const x = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
  return { knee: a.clone().addScaledVector(d, x).addScaledVector(out, Math.sqrt(Math.max(0, l1 * l1 - x * x))), out, d };
}
const M = new THREE.Matrix4(), bx = V(0, 0, 0), by = V(0, 0, 0), bz = V(0, 0, 0);
function aim(o, from, to, side) {
  o.position.copy(from);
  by.copy(to).sub(from).normalize();
  if (!side) { o.quaternion.setFromUnitVectors(Yup, by); return; }
  bx.copy(side).addScaledVector(by, -side.dot(by)).normalize();
  bz.crossVectors(bx, by);
  o.quaternion.setFromRotationMatrix(M.makeBasis(bx, by, bz));
}
function poseLinks(gear, r) {
  const mats = new Map(), knees = new Map(), rig = gear.children[0];
  const matrix = (name) => {
    if (mats.has(name)) return mats.get(name);
    const m = new THREE.Matrix4();
    for (let o = r.nodes.get(name); o && o !== rig; o = o.parent) { o.updateMatrix(); m.premultiply(o.matrix); }
    mats.set(name, m);
    return m;
  };
  const point = (q) => (q.length === 1 ? knees.get(q[0].slice(5)).clone() : V(q[1], q[2], q[3]).applyMatrix4(matrix(q[0])));
  for (const o of r.links) {
    const u = o.userData;
    if (u.act) {
      const a = point(u.act.a), b = point(u.act.b);
      aim(o.children[0], a, b);
      o.children[1].position.copy(b);
      o.children[1].quaternion.copy(o.children[0].quaternion);
    } else {
      const k = u.bar, a = point(k.a), b = point(k.b);
      const bend = V(k.bend[0], k.bend[1], k.bend[2]);
      if (k.a.length > 1) bend.transformDirection(matrix(k.a[0]));
      const { knee, out, d } = kneeOf(a, b, k.l[0], k.l[1], bend);
      knees.set(o.name, knee);
      const pin = d.cross(out).normalize();
      aim(o.children[0], a, knee, pin);
      aim(o.children[1], knee, b, pin);
    }
  }
}

// What the career draws into the 3D world: a beam of light over each place not found yet (src/career.js; not over the hidden
// ones), and the day's balloon. A layer of its own under the aircraft, drawn with the 3D view's renderer, as src/mission3d.js.
import * as THREE from 'three';

const DEG = Math.PI / 180, EARTH = 2 * Math.PI * 6371008.8;
const merc = (lat, lon) => [(lon + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2)) / Math.PI) / 2];
const unitAt = (lat) => 1 / (EARTH * Math.cos(lat * DEG)); // (mercator units a metre)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const COLOR = { mountains: '#8fd0ff', sights: '#ffd257', volcanoes: '#ff7a4a', museum: '#d9b8ff' };
const TALL = 5000;

function beam(color) {
  const c = new THREE.Color(color);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uA: { value: 0 }, uC: { value: new THREE.Vector3(c.r, c.g, c.b) } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `varying float vZ; void main() { vZ = position.z / ${TALL}.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: 'uniform float uA; uniform vec3 uC; varying float vZ; void main() { float a = uA * (1.0 - vZ) * (1.0 - vZ); gl_FragColor = vec4(uC * a, a); }',
  });
  return new THREE.Mesh(new THREE.CylinderGeometry(110, 60, TALL, 16, 1, true).rotateX(Math.PI / 2).translate(0, 0, TALL / 2), mat);
}
// Bigger than a real one (90 m across), so it is seen in time. Red and white gores, light painted on.
function balloon() {
  const g = new THREE.SphereGeometry(45, 32, 20).rotateX(Math.PI / 2).toNonIndexed(), p = g.attributes.position, col = new Float32Array(p.count * 3), a = new THREE.Color('#e23b3b'), b = new THREE.Color('#fff4e0');
  for (let i = 0; i < p.count; i += 3) {
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3, z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
    const c = Math.floor(((Math.atan2(y, x) / Math.PI + 1) / 2) * 16) % 2 ? a : b, light = 0.68 + 0.32 * clamp((z / 45 - y / 90 + 0.4) / 1.4, 0, 1);
    for (let k = 0; k < 3; k++) col.set([c.r * light, c.g * light, c.b * light], (i + k) * 3);
  }
  for (let i = 0; i < p.count; i++) { const z = p.getZ(i); if (z < 0) { const k = 1 - 0.55 * (z / 45) ** 2; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, z * 1.25); } } // (the skirt runs together)
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const o = new THREE.Group();
  const basket = new THREE.Mesh(new THREE.BoxGeometry(11, 11, 9).translate(0, 0, -78), new THREE.MeshBasicMaterial({ color: '#7a5230' }));
  const ropes = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([[1, 1], [1, -1], [-1, 1], [-1, -1]].flatMap(([x, y]) => [x * 5, y * 5, -73, x * 12, y * 12, -50]), 3)), new THREE.LineBasicMaterial({ color: '#3a3026' }));
  o.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true })), basket, ropes);
  return o;
}

const layer = {
  id: 'fg-career', type: 'custom', renderingMode: '3d',
  onAdd(map) {
    this.map = map; this.camera = new THREE.Camera(); this.scene = new THREE.Scene(); this.shift = new THREE.Matrix4();
    this.beams = new Map(); this.balloon = null; this.at = 0;
  },
  put(o, lat, lon, h) { o.userData.at = { m: merc(lat, lon), u: unitAt(lat), h }; o.matrixAutoUpdate = false; o.frustumCulled = false; o.traverse((x) => { x.frustumCulled = false; }); this.scene.add(o); return o; },
  drop(o) { this.scene.remove(o); o.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); }); },
  // which beams stand round the aircraft (looked at once a second)
  choose(c, s) {
    const want = new Map();
    for (const f of FG.data.career.finds) if (f.set !== 'hidden' && !c.finds[f.id] && Math.abs(f.lat - s.lat) < 1.2 && FG.game.distanceKm(f, s) < 90) want.set(f.id, f);
    for (const [id, o] of this.beams) if (!want.has(id)) { this.drop(o); this.beams.delete(id); }
    for (const [id, f] of want) if (!this.beams.has(id)) {
      const o = this.put(beam(COLOR[f.set]), f.lat, f.lon, null);
      o.userData.f = f;
      this.beams.set(id, o);
      if (FG.flat) FG.flat.heightsAt([[f.lat, f.lon]], 11).then(([h]) => { o.userData.at.h = h || 0; }, () => { o.userData.at.h = 0; });
    }
  },
  render(gl, args) {
    const C = FG.career, P = FG.pilot, map = this.map, c = C && C.c;
    if (!c || !P.active) return;
    const pd = args.defaultProjectionData, s = P.state;
    if (map.getProjection().type === 'globe' && pd.projectionTransition >= 0.5) return; // (only close to the ground)
    const planes = map.getLayer('fg-planes'), renderer = planes && planes.implementation && planes.implementation.renderer;
    if (!renderer) return;
    const now = performance.now();
    if (now - this.at > 1000) { this.at = now; this.choose(c, s); }
    const mc = map.getCenter(), [cx, cy] = merc(mc.lat, mc.lng);
    this.camera.projectionMatrix.fromArray(pd.fallbackMatrix).multiply(this.shift.makeTranslation(cx, cy, 0));
    const place = (o) => {
      const { m, u, h } = o.userData.at;
      let x = m[0] - cx;
      x -= Math.round(x); // (the copy of the world the view is in)
      o.matrix.set(u, 0, 0, x, 0, -u, 0, m[1] - cy, 0, 0, u, (h || 0) * u, 0, 0, 0, 1);
      o.matrixWorldNeedsUpdate = true;
    };
    const light = FG.game.daylight ? FG.game.daylight(s.lat, s.lon, FG.game.state.time) : 1;
    for (const o of this.beams.values()) {
      const f = o.userData.f, d = FG.game.distanceKm(f, s);
      o.visible = o.userData.at.h != null && !c.finds[f.id];
      if (!o.visible) continue;
      o.material.uniforms.uA.value = clamp((90 - d) / 40, 0, 1) * clamp((d - 0.5) / 3, 0.25, 1) * (0.5 + 0.2 * (1 - light));
      place(o);
    }
    const b = c.balloon, there = b && !b.got && b.h != null && FG.game.distanceKm(b, s) < 60;
    if (there && !this.balloon) this.balloon = this.put(balloon(), b.lat, b.lon, b.h);
    if (this.balloon) {
      this.balloon.visible = !!there;
      if (there) {
        this.balloon.userData.at = { m: merc(b.lat, b.lon), u: unitAt(b.lat), h: b.h };
        this.balloon.children[0].material.color.setScalar(0.25 + 0.75 * light);
        place(this.balloon);
      }
    }
    if (!this.beams.size && !there) return;
    renderer.resetState();
    renderer.render(this.scene, this.camera);
    renderer.resetState();
    if (map.painter && map.painter.context && map.painter.context.setDirty) map.painter.context.setDirty();
  },
};
// into the 3D view's map as soon as it is there (and again if it is made anew)
setInterval(() => {
  const v = FG.view3d, map = v && v.ready && v.map;
  if (!map || !FG.career || !map.getLayer || !map.getLayer('fg-planes') || map.getLayer('fg-career')) return;
  map.addLayer(layer, 'fg-planes');
}, 400);
FG.career3d = { layer }; // (for the tests)

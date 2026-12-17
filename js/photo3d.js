// The renderer of the photo mode (js/photo.js): a MapLibre custom layer drawn last over the 3D map. It takes the
// picture and the depth MapLibre and the planes have just drawn and, in High and Ultra quality, lights it again:
// - clouds as real volumes (ray-marched through 3D noise, lit by the sun or the moon through their own depth),
// - their shadows on the ground, the planes and in the air (light rays), the mountains' shadows (a height map round
//   the view), the planes' own shadows (a shadow map) and short ones off buildings (marched in the depth picture),
// - the air: Rayleigh and Mie scattering with ozone (blue sky, red sunsets, the blue hour), haze and ground fog,
// - then depth of field, glow, rain or snow, tone and colours. In "Game" quality only these last ones.
// The game stands still in photo mode, so the picture is made from many samples: while the camera moves a quick one at
// half the resolution, once it rests one full picture after another (in tiles, so no frame takes too long) added to an
// average that gets cleaner and softer (st.progress 0 … 1). Nothing is drawn any more once it is done.
//
// Everything is worked out in metres round the view centre: x east, y north, z up from sea level ("local"). What is
// kept between frames (noise, weather, shadow and height maps) is placed in metres from an anchor, so it stays put
// when the view moves.
import * as THREE from 'three';

const DEG = Math.PI / 180;
const R_EARTH = 6371008.8;
const CURVE = 1 / (2 * R_EARTH);
const TAU = Math.PI * 2;
export const QUALITY = {
  // steps: through the clouds, towards the light, through the air; samples: pictures averaged; pre: the moving picture
  high: { steps: 56, light: 5, air: 18, samples: 40, pre: 0.5, preSteps: 26, preAir: 9 },
  ultra: { steps: 96, light: 7, air: 30, samples: 128, pre: 0.6, preSteps: 34, preAir: 10 },
};
export const VOLUME_ZOOM = 7; // (further out the game's own clouds and globe)
const NOISE_M = 7000;         // the cloud noise repeats after this many metres (its slow variation after 8 times that)
const SHADOW_N = 1024;
const WX_N = 80;
const CELLS = 10;             // the showers and thunderstorms drawn (the nearest)
const HEIGHT_N = 160;

// ---------- shaders ----------
const VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D; precision highp sampler2D;
in vec2 vUv;
const float PI = 3.14159265;
float sat(float x) { return clamp(x, 0.0, 1.0); }
float remap(float v, float a, float b, float c, float d) { return c + (v - a) * (d - c) / (b - a); }
`;

// Tileable noise for the clouds, one slice of a 3D texture at a time (after Schneider, "The Real-time Volumetric
// Cloudscapes of Horizon Zero Dawn"): r Perlin-Worley, g b a Worley at rising frequencies.
const NOISE_FS = `${HEAD}
uniform float uZ; uniform int uDetail; out vec4 o;
uvec3 h3(ivec3 p) {
  uvec3 v = uvec3(p) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 r3(ivec3 p, int f) { return vec3(h3((p + f) % f + f * 131) >> 8u) / 16777216.0; } // (% of a negative number is undefined: p >= -1)
float worley(vec3 p, int f) {
  p *= float(f); ivec3 c = ivec3(floor(p)); vec3 q = fract(p); float m = 1.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 d = vec3(x, y, z) + r3(c + ivec3(x, y, z), f) - q; m = min(m, dot(d, d));
  }
  return 1.0 - sqrt(m);
}
float grad(ivec3 c, vec3 q, ivec3 k, int f) { return dot(r3(c + k, f) * 2.0 - 1.0, q - vec3(k)); }
float perlin(vec3 p, int f) {
  p *= float(f); ivec3 c = ivec3(floor(p)); vec3 q = fract(p); vec3 u = q * q * q * (q * (q * 6.0 - 15.0) + 10.0);
  return mix(mix(mix(grad(c, q, ivec3(0,0,0), f), grad(c, q, ivec3(1,0,0), f), u.x), mix(grad(c, q, ivec3(0,1,0), f), grad(c, q, ivec3(1,1,0), f), u.x), u.y),
    mix(mix(grad(c, q, ivec3(0,0,1), f), grad(c, q, ivec3(1,0,1), f), u.x), mix(grad(c, q, ivec3(0,1,1), f), grad(c, q, ivec3(1,1,1), f), u.x), u.y), u.z);
}
void main() {
  vec3 p = vec3(vUv, uZ);
  if (uDetail == 1) { o = vec4(worley(p, 3) * 0.625 + worley(p, 6) * 0.25 + worley(p, 12) * 0.125, worley(p, 6) * 0.625 + worley(p, 12) * 0.25 + worley(p, 24) * 0.125, worley(p, 12), 1.0); return; }
  float pf = 0.0, a = 1.0; int f = 4;
  for (int i = 0; i < 5; i++) { pf += a * perlin(p, f); a *= 0.55; f *= 2; }
  pf = clamp(pf * 0.75 + 0.5, 0.0, 1.0);
  float w1 = worley(p, 5), w2 = worley(p, 10), w3 = worley(p, 20), w4 = worley(p, 40);
  float wf = w1 * 0.625 + w2 * 0.25 + w3 * 0.125;
  o = vec4(sat(remap(pf, 0.0, 1.0, wf * 0.9, 1.0)), wf, w2 * 0.625 + w3 * 0.25 + w4 * 0.125, w3 * 0.7 + w4 * 0.3);
}`;

// The clouds and the light through them, shared by every pass that needs them.
const CLOUDS = `
uniform sampler3D uShape; uniform sampler3D uFine; uniform sampler2D uWx; uniform sampler2D uCloudSh; uniform sampler2D uTLut;
uniform vec2 uOrg;            // the view centre in metres from the anchor, modulo the noise's period
uniform vec4 uWxAt;           // weather map: centre (local), half its size
uniform vec4 uShAt;           // cloud shadow map: the same, at the clouds' base height
uniform vec4 uCell[${CELLS}]; uniform vec4 uCellB[${CELLS}]; uniform int uCells; // showers and storms: where (local), radius, how grown; top, strength
uniform float uCloudFar;      // how far clouds are drawn
uniform float uFloor;         // where the clouds and the rain under the cells begin
uniform float uBase; uniform float uThick; uniform float uTop; uniform float uDens; uniform float uSoft; uniform float uCirrus;
uniform vec3 uL;              // towards the light (the sun, the moon at night)
uniform vec4 uGap;            // the clouds part round a camera in them: where, how far (m; 0: not)
uniform float uLz;            // its height, never quite flat (for the shadows)
const float K = ${CURVE.toExponential(8)};
const float CIRRUS_M = 9200.0;
float altOf(vec3 p) { return p.z + dot(p.xy, p.xy) * K; }
vec4 wxAt(vec2 xy) { return textureLod(uWx, (xy - uWxAt.xy) / uWxAt.z * 0.5 + 0.5, 0.0); } // cover, rain, storm, -
// Each cloud is a heap of its own: e says how far into one a place is, 0 at its edge … 1 in the middle of a big one,
// and need() how far in it has to be at a height to be cloud still. So every cloud ends in a dome of its own height
// (none is cut off by the layer's top), and cover is the part of the sky that really is covered.
float need(float h) { return mix(1.35 * pow(h, 1.6), 1.35 * pow(h, 5.0), uSoft); } // (heaps … a layer)
// The showers and thunderstorms: each one solid tower, a thunderstorm's spreading into an anvil, drawn out downwind
// (east), under the tropopause. How far into one a place is, as e; under it rain, the curtain falling from it.
float towers(vec3 p, float alt, out float rain) {
  float s = -9.0; rain = 0.0;
  for (int i = 0; i < uCells; i++) {
    vec4 c = uCell[i]; vec2 d = p.xy - c.xy;
    float far = c.z * 4.5;
    if (dot(d, d) > far * far) continue;
    float k = c.w, big = uCellB[i].y, top = uBase + (uCellB[i].x - uBase) * (0.25 + 0.75 * k);
    float h = (alt - uBase) / (top - uBase);
    if (h >= 1.0) continue;
    if (h <= 0.0) {
      rain = max(rain, k * big * (1.0 - smoothstep(0.35, 0.85, length(d) / c.z)));
      continue;
    }
    float anvil = smoothstep(0.5, 0.75, big) * smoothstep(0.5, 0.9, k) * pow(smoothstep(0.5, 0.93, h), 1.6);
    d.x -= c.z * 1.2 * anvil;
    float R = c.z * (0.55 + 0.45 * k) * (mix(1.0, 0.74, smoothstep(0.0, 0.5, h)) * mix(sqrt(max(0.0, 1.0 - pow(h, 4.0))), 1.0, anvil) + 1.5 * anvil);
    // (never quite round)
    R *= 1.0 + (textureLod(uShape, vec3((p.xy + uOrg) / 28000.0, 0.55 + 0.1 * h), 0.0).g - 0.47) * (0.9 + 1.5 * anvil);
    s = max(s, min(1.0, (R - length(d)) / (c.z * 0.42)) - 1.5 * smoothstep(0.9, 1.0, h) - 0.4 * (1.0 - smoothstep(0.0, 0.03, h)));
  }
  return s;
}
float cloudD(vec3 p, float alt, int fine) { // fine: 0 the shapes only (to look for them), -1 as seen from far, 1 and 2 with their edges worn away
  vec4 w = wxAt(p.xy);
  float h = (alt - uBase) / uThick, curtain, s = towers(p, alt, curtain);
  if (h <= 0.0) {
    if (curtain <= 0.0) return 0.0;
    vec2 f = (p.xy + uOrg) / 875.0; // (streaks, falling a little aslant)
    return curtain * 0.00045 * smoothstep(0.25, 0.75, textureLod(uFine, vec3(f.x * 0.5 + alt / 9000.0, f.y * 0.5, 0.4), 0.0).r);
  }
  if (h < 1.0 && w.r >= 0.02) {
    // where the heaps are: three sizes of noise, each turned (by whole numbers, so they still repeat with uOrg) so that
    // no rows show; then spread evenly over 0 … 1
    vec2 q = (p.xy + uOrg) / ${(NOISE_M * 8).toFixed(1)};
    float big = textureLod(uShape, vec3(q, 0.37), 0.0).g, mid = textureLod(uShape, vec3(4.0 * q.x + 3.0 * q.y, 4.0 * q.y - 3.0 * q.x, 0.13), 0.0).g;
    float small = textureLod(uShape, vec3(8.0 * q.x - 5.0 * q.y, 8.0 * q.y + 5.0 * q.x, 0.71), 0.0).g;
    float u = 1.0 / (1.0 + exp(-16.0 * (big * 0.35 + mid * 0.75 + small * 0.3 - 0.67)));
    float e = min(1.0, (u - 1.0 + w.r) / mix(0.42, 0.9, w.r));
    e = max(e, 0.75 * smoothstep(0.86, 0.98, w.r)); // (a closed sky has no holes)
    float hb = h - 0.09 * small; // (the bases not all at one height)
    if (hb > 0.0) s = max(s, e - need(hb) - 0.4 * (1.0 - smoothstep(0.0, 0.08, hb)));
  }
  if (uGap.w > 1.0) s -= 1.6 * (1.0 - smoothstep(0.3, 1.0, distance(p, uGap.xyz) / uGap.w));
  if (s < -0.35) return 0.0;
  vec3 v = vec3(p.xy + uOrg, alt) / ${NOISE_M.toFixed(1)};
  vec4 n = textureLod(uShape, v, 0.0);
  s += (n.g * 0.45 + n.b * 0.35 + n.a * 0.2 - 0.46) * mix(1.15, 0.6, uSoft * smoothstep(0.86, 0.98, w.r)); // (billows, bulging out)
  if (s <= 0.0) return 0.0;
  if (fine > 0) {
    vec3 t = textureLod(uFine, v * 8.0, 0.0).rgb;
    float f = t.r * 0.65 + t.g * 0.35;
    if (fine > 1) f = f * 0.7 + textureLod(uFine, v * 29.0 + 0.37, 0.0).g * 0.3;
    f = sat((f - 0.24) / 0.46);
    f = mix(f, 1.0 - f, sat(1.0 - h * 8.0)); // (billows, wisps under the base)
    s -= (1.0 - f) * 0.2;
  } else if (fine < 0) s -= 0.1; // (far away: what the detail takes off on average)
  return sat(s / 0.14) * uDens * mix(0.55, 1.4, min(1.0, h)) * (1.0 + 0.8 * w.g);
}
// High ice clouds: one thin sheet, drawn out by the wind up there.
float cirrusD(vec2 xy, float px) { // px: metres a pixel covers there
  if (uCirrus <= 0.001) return 0.0;
  vec2 q = (xy + uOrg) / 56000.0;
  float lod = log2(max(1.0, px / 437.0));
  vec2 warp = vec2(textureLod(uShape, vec3(q, 0.15), lod).g, textureLod(uShape, vec3(q.yx + 0.4, 0.55), lod).g) - 0.475;
  float big = textureLod(uShape, vec3(q + warp * 0.12, 0.62), lod).g;
  vec2 a = q * vec2(2.0, 9.0) + warp * vec2(0.6, 2.2), b = q * vec2(4.0, 23.0) + warp * vec2(1.1, 5.2);
  float fib = textureLod(uShape, vec3(a, 0.81), lod + 3.2).g * 0.62 + textureLod(uShape, vec3(b, 0.27), lod + 4.5).g * 0.38;
  float x = (big - 0.475) * 1.1 + (fib - 0.475) * 1.5;
  return smoothstep(0.34 - uCirrus * 0.5, 0.8 - uCirrus * 0.55, x) * uCirrus;
}
vec3 lightT(float alt, float mu) { return textureLod(uTLut, vec2(clamp((mu + 0.3) / 1.3, 0.0, 1.0), sqrt(clamp(alt / 80000.0, 0.0, 1.0))), 0.0).rgb; } // (the air's light scattered more than once is paler: in the table)
// How much of the light comes through the clouds to a point.
float cloudVis(vec3 p, float alt) {
  vec2 q = p.xy + uL.xy / uLz * (uBase - min(alt, uBase));
  vec2 uv = (q - uShAt.xy) / uShAt.z * 0.5 + 0.5;
  float t = textureLod(uCloudSh, uv, 0.0).r;
  vec2 e = abs(uv - 0.5);
  t = mix(t, textureLod(uCloudSh, vec2(0.5), 8.0).r, smoothstep(0.46, 0.5, max(e.x, e.y)));
  return mix(t, 1.0, smoothstep(uBase, uBase + uThick, alt));
}
`;

// The cloud shadow map: how much light comes through the clouds, from each spot at their base towards the light.
const SHADOW_FS = `${HEAD}${CLOUDS}
out vec4 o;
void main() {
  vec3 p0 = vec3(uShAt.xy + (vUv * 2.0 - 1.0) * uShAt.z, uBase);
  vec3 dir = vec3(uL.xy / uLz, 1.0);
  float len = length(dir), tau = 0.0;
  const int N = 36;
  float dz = (uTop - uBase) / float(N);
  for (int i = 0; i < N; i++) {
    float z = (float(i) + 0.5) * dz;
    tau += cloudD(p0 + dir * z, uBase + z, 1) * dz * min(len, 6.0);
  }
  float t = max(exp(-tau), 0.3 * exp(-tau * 0.12));
  t *= exp(-cirrusD(p0.xy + dir.xy * (CIRRUS_M - uBase), 100.0) * 0.5);
  o = vec4(t, 0.0, 0.0, 1.0);
}`;

const SCENE = `
uniform sampler2D uColor; uniform sampler2D uDepth;
uniform vec3 uCam; uniform vec3 uD0; uniform vec3 uDx; uniform vec3 uDy; uniform vec2 uAB; uniform float uZr;
uniform float uSeed; uniform vec2 uPx;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// (each use k with a step of its own from one picture to the next, so they don't move together)
float rnd(float k) { return fract(ign(gl_FragCoord.xy + k * 17.3) + uSeed * fract(0.61803399 * (2.0 * k + 1.0))); }
// How far forward the picture is there (the camera's view axis), or the sky.
float farAt(vec2 uv, out bool sky) {
  float d = textureLod(uDepth, uv, 0.0).r;
  sky = d >= uZr - 1e-7 || d >= 0.9999999;
  return uAB.y / (d / uZr * 2.0 - 1.0 - uAB.x);
}
vec3 dirAt(vec2 uv) { vec2 n = uv * 2.0 - 1.0; return uD0 + uDx * n.x + uDy * n.y; } // (1 m forward)
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
`;

const VOLUME = `
uniform vec3 uLCol; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uMoonDir; uniform vec3 uMoonCol;
uniform vec3 uAmbTop; uniform vec3 uAmbLow; uniform vec3 uNight; uniform float uSkyGain; uniform float uGain; uniform float uCloudGain;
uniform float uHaze; uniform float uFog; uniform float uFogZ; uniform float uFogH; uniform float uRays; uniform float uStars;
float fogT(float alt, float mu) { // how much light comes through the fog above (and on, scattered forward)
  float over = alt < uFogZ ? uFogZ - alt + uFogH : uFogH * exp(-(alt - uFogZ) / uFogH);
  return exp(-0.35 * uFog * over / max(0.06, mu));
}
uniform int uSteps; uniform int uLSteps; uniform int uASteps;
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6);
const vec3 BO = vec3(0.65e-6, 1.88e-6, 0.085e-6);
const float BM = 4.0e-6;
float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(max(1e-4, 1.0 + g2 - 2.0 * g * c), 1.5)); }
float phaseM(float c) { return mix(hg(c, 0.76), hg(c, 0.35), 0.35); }
// Where a ray (a t² + b t + c = its height) crosses a height: the nearer and the farther crossing (< 0: none).
vec2 cross2(float a, float b, float c) {
  float D = b * b - 4.0 * a * c;
  if (D < 0.0) return vec2(-1.0);
  float q = -0.5 * (b + (b < 0.0 ? -1.0 : 1.0) * sqrt(D));
  float r1 = abs(a) < 1e-14 ? -1.0 : q / a, r2 = abs(q) < 1e-9 ? -1.0 : c / q;
  return vec2(min(r1, r2), max(r1, r2));
}
float sunward(vec3 p, float alt) { // optical depth from inside a cloud towards the light
  float tau = 0.0, ds = 45.0, t = 0.0;
  for (int i = 0; i < uLSteps; i++) {
    vec3 q = p + uL * (t + ds * (0.3 + 0.5 * rnd(float(i) + 5.0)));
    float a = altOf(q);
    if (a > uTop) break;
    tau += cloudD(q, a, i < 2 ? 1 : 0) * ds;
    t += ds; ds *= 1.9;
  }
  return tau;
}
vec3 stars(vec3 d) {
  vec3 s = vec3(0.0);
  vec3 a = abs(d); vec2 uv; float f;
  if (a.z > a.x && a.z > a.y) { uv = d.xy / a.z; f = d.z > 0.0 ? 1.0 : 2.0; } else if (a.x > a.y) { uv = d.yz / a.x; f = d.x > 0.0 ? 3.0 : 4.0; } else { uv = d.xz / a.y; f = d.y > 0.0 ? 5.0 : 6.0; }
  for (int k = 0; k < 2; k++) {
    vec2 g = uv * (k == 0 ? 60.0 : 130.0), c = floor(g);
    vec3 h = fract(sin(vec3(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)), dot(c, vec2(419.2, 371.9))) + f * 17.0 + float(k) * 5.0) * 43758.5453);
    float r = length(g - c - 0.2 - 0.6 * h.xy) / (k == 0 ? 60.0 : 130.0);
    float m = pow(h.z, 9.0) * (k == 0 ? 2.2 : 0.8);
    s += m * exp(-pow(r / max(0.0007, 0.6 * length(uPx * vec2(length(uDx), length(uDy)) * 2.0)), 2.0)) * mix(vec3(1.0, 0.8, 0.62), vec3(0.75, 0.85, 1.0), fract(h.x * 7.0));
  }
  return s;
}
// The clouds and the air from the camera along rd to tmax (metres): light L added, T of what is behind left.
void volume(vec3 ro, vec3 rd, float tmax, bool sky, out vec3 L, out vec3 T) {
  float a = K * dot(rd.xy, rd.xy), b = rd.z + 2.0 * K * dot(ro.xy, rd.xy), c0 = altOf(ro);
  float cosL = dot(rd, uL);
  // ---- clouds ----
  float t0 = 0.0, t1 = -1.0;
  vec2 lo = cross2(a, b, c0 - uFloor), hi = cross2(a, b, c0 - uTop);
  if (c0 < uFloor) { t0 = lo.y; t1 = hi.y; }
  else if (c0 < uTop) { t1 = hi.y; if (b < 0.0 && lo.x > 0.0) t1 = min(t1 > 0.0 ? t1 : 1e9, lo.x); }
  else if (b < 0.0 && hi.x > 0.0) { t0 = hi.x; t1 = lo.x > 0.0 ? lo.x : hi.y; }
  t1 = min(t1, min(tmax, uCloudFar));
  vec3 C = vec3(0.0); float Tc = 1.0, tw = 0.0, w = 0.0;
  if (t0 >= 0.0 && t1 > t0) {
    // Steps growing with the distance. Through clear air they are long and only look for the clouds' shapes; where one
    // begins it goes back a step and on in short ones until it is out again.
    float o = 400.0, grow = pow((t1 + o) / (t0 + o), 1.0 / float(uSteps)) - 1.0;
    float jit = rnd(1.0), t = t0 + (t0 + o) * grow * jit;
    int inside = 0;
    float ph0 = mix(hg(cosL, 0.82), hg(cosL, -0.25), 0.28), ph1 = mix(hg(cosL, 0.45), hg(cosL, -0.12), 0.3), ph2 = 1.0 / (4.0 * PI);
    for (int i = 0; i < uSteps * 3 && t < t1; i++) {
      float big = (t + o) * grow, ds = big * 0.2;
      vec3 p = ro + rd * t;
      float alt = altOf(p);
      if (inside == 0) {
        if (cloudD(p, alt, 0) <= 0.0) { t += big; continue; }
        t = max(t0 + ds * jit, t - big * 0.8);
        inside = 7;
        continue;
      }
      float d = cloudD(p, alt, t < 14000.0 ? 2 : t * (0.8 + 0.4 * rnd(3.0)) < 70000.0 ? 1 : -1) * (1.0 - smoothstep(uCloudFar * 0.7, uCloudFar, t));
      float at = t;
      t += ds;
      if (d <= 1e-5) { inside--; continue; }
      inside = 7;
      float tau = sunward(p, alt);
      vec3 up = normalize(vec3(p.xy * 2.0 * K, 1.0));
      vec3 sun = uLCol * lightT(alt, dot(up, uL)) * (1.0 - 0.3 * cirrusD(p.xy, 2000.0));
      // light scattered many times over, as three ever softer copies (Wrenninge)
      float S = ph0 * exp(-tau) + 0.55 * ph1 * exp(-tau * 0.3) + 0.36 * ph2 * exp(-tau * 0.08);
      S *= mix(1.0, 1.0 - exp(-tau * 2.0 - d * 60.0), 0.6 * sat(0.75 - cosL)); // (dark creases seen with the light behind)
      float h = sat((alt - uBase) / uThick);
      vec3 amb = mix(uAmbLow * 0.75, uAmbTop, 0.25 + 0.75 * h) * mix(0.35, 1.0, exp(-d * 45.0)) * mix(0.55, 1.0, exp(-tau * 0.12));
      float dT = exp(-d * ds);
      vec3 s = sun * S * uCloudGain + amb;
      C += Tc * (1.0 - dT) * s;
      w += Tc * (1.0 - dT); tw += Tc * (1.0 - dT) * at;
      Tc *= dT;
      if (Tc < 0.008) { Tc = 0.0; break; }
    }
  }
  float tc = w > 0.0 ? tw / w : 1e9;
  // ---- the ice clouds' sheet ----
  vec2 ci = cross2(a, b, c0 - CIRRUS_M);
  float tci = c0 < CIRRUS_M ? ci.y : (b < 0.0 ? ci.x : -1.0);
  vec3 CI = vec3(0.0); float Ti = 1.0;
  if (uCirrus > 0.001 && tci > 0.0 && tci < min(tmax, 400000.0)) {
    vec3 p = ro + rd * tci;
    vec3 up = normalize(vec3(p.xy * 2.0 * K, 1.0));
    float slant = max(0.02, abs(dot(rd, up)));
    float d = cirrusD(p.xy, tci * uPx.y * 2.0 * length(uDy) / sqrt(slant)) * (1.0 - smoothstep(200000.0, 400000.0, tci));
    float ta = d * 0.55 / max(0.12, abs(dot(rd, up)));
    Ti = exp(-ta);
    vec3 sun = uLCol * lightT(CIRRUS_M, dot(up, uL));
    CI = (1.0 - Ti) * (sun * (mix(hg(cosL, 0.7), 1.0 / (4.0 * PI), 0.55) * uCloudGain) + uAmbTop * 0.8);
  }
  bool iceFirst = tci > 0.0 && tci < tc;
  // ---- the air ----
  vec2 top = cross2(a, b, c0 - 60000.0);
  float s0 = 0.0, s1 = min(tmax, 600000.0);
  if (c0 > 60000.0) { if (b < 0.0 && top.x > 0.0) { s0 = top.x; s1 = min(s1, top.y); } else s1 = -1.0; }
  else if (top.y > 0.0) s1 = min(s1, top.y);
  if (sky) { vec2 gr = cross2(a, b, c0); if (b < 0.0 && gr.x > 0.0) s1 = min(s1, gr.x); }
  vec3 A = vec3(0.0), Ta = vec3(1.0), TaC = vec3(1.0), TaI = vec3(1.0);
  if (s1 > s0) {
    float cs = dot(rd, uSunDir), cm = dot(rd, uMoonDir);
    float pr = 3.0 / (16.0 * PI) * (1.0 + cs * cs), prm = 3.0 / (16.0 * PI) * (1.0 + cm * cm);
    float pm = phaseM(cs), pmm = phaseM(cm);
    pm /= 1.0 + pm * 0.5 * max(0.0, uHaze - 1.0); // (thick haze spreads the sun's glare)
    float pf = mix(hg(cs, 0.45), 1.0 / (4.0 * PI), 0.8) / uGain; // (fog: light scattered so often it comes from everywhere)
    float jit = rnd(2.0), prev = s0;
    for (int i = 0; i < uASteps; i++) {
      float u = float(i + 1) / float(uASteps);
      float e1 = s0 + (s1 - s0) * u * u, ds = e1 - prev, t = prev + ds * jit;
      prev = e1;
      vec3 p = ro + rd * t;
      float alt = max(0.0, altOf(p));
      vec3 up = normalize(vec3(p.xy * 2.0 * K, 1.0));
      float dr = exp(-alt / 8000.0);
      float dm = exp(-alt / 1300.0) * uHaze;
      float df = uFog * exp(-max(0.0, alt - uFogZ) / uFogH);
      float oz = max(0.0, 1.0 - abs(alt - 25000.0) / 15000.0);
      float V = cloudVis(p, alt);
      float Vm = mix(1.0, V * mix(1.0, V, 0.5), uRays);
      vec3 sT = lightT(alt, dot(up, uSunDir)) * uSunCol, mT = uMoonCol * lightT(alt, dot(up, uMoonDir));
      vec3 sr = BR * dr, sh = vec3(BM * dm), sm = sh + df;
      sT *= fogT(alt, dot(up, uSunDir)); mT *= fogT(alt, dot(up, uMoonDir));
      vec3 in1 = sT * (sr * (pr * mix(1.0, V, 0.55 * uRays) + 0.022) + sh * (pm * Vm + 0.02 * V) + df * pf * Vm * 0.6)
        + mT * (sr * (prm + 0.022) + sm * (pmm * Vm + 0.02));
      vec3 src = in1 * uSkyGain + (uNight * dr * 2.0e-6 + (uAmbLow * 0.4 + uAmbTop * 0.9) * df * mix(0.6, 1.0, V));
      vec3 ext = sr + sm * 1.08 + BO * oz;
      vec3 dT = exp(-ext * ds);
      float behind = (t > tc ? Tc : 1.0) * (t > tci && tci > 0.0 ? Ti : 1.0);
      A += behind * Ta * src * (1.0 - dT) / max(ext, vec3(1e-12));
      Ta *= dT;
      if (t < tc) TaC = Ta;
      if (t < tci) TaI = Ta;
    }
  }
  L = (C * TaC * (iceFirst ? Ti : 1.0) + CI * TaI * (iceFirst ? 1.0 : Tc) + A) * uGain;
  T = Ta * Tc * Ti;
  if (sky) {
    vec3 dir = normalize(rd);
    vec3 S = vec3(0.0);
    float hor = b < 0.0 && cross2(a, b, c0).x > 0.0 ? 0.0 : 1.0; // (not below the horizon)
    float r = acos(clamp(dot(dir, uSunDir), -1.0, 1.0));
    S += uSunCol * (smoothstep(0.0062, 0.0046, r) * 45.0 + 0.5 * exp(-r * 60.0)) * uGain;
    float m = acos(clamp(dot(dir, uMoonDir), -1.0, 1.0));
    if (m < 0.012 && uStars > 0.0) {
      vec3 mx = normalize(cross(uMoonDir, vec3(0.0, 0.0, 1.0))), my = cross(mx, uMoonDir);
      vec2 q = vec2(dot(dir, mx), dot(dir, my)) / 0.0085;
      float sh = texture(uShape, vec3(q * 0.13 + 0.4, 0.5)).g;
      S += smoothstep(1.0, 0.94, length(q)) * mix(0.35, 1.0, smoothstep(0.35, 0.75, sh)) * vec3(1.0, 0.97, 0.9) * 1.1 * uStars;
    }
    S += stars(dir) * uStars;
    L += S * T * hor;
  }
}`;

const SURFACE = `
uniform sampler2D uHgt; uniform vec4 uHgtAt; uniform float uHgtOn; uniform float uHgtMax;
uniform sampler2D uPlaneSh; uniform mat4 uPlaneM; uniform float uPlaneOn; uniform float uPlaneBias;
uniform mat4 uVP; uniform vec3 uDirect; uniform vec3 uShade; uniform float uRelit; uniform float uMSteps;
float hgt(vec2 xy) { return textureLod(uHgt, (xy - uHgtAt.xy) / uHgtAt.z * 0.5 + 0.5, 0.0).r; }
float surfaceVis(vec3 p, float far, out float relief) {
  float V = cloudVis(p, p.z);
  relief = 1.0;
  if (uHgtOn > 0.5) {
    vec2 q = abs(p.xy - uHgtAt.xy) / uHgtAt.z;
    float in1 = 1.0 - smoothstep(0.85, 0.98, max(q.x, q.y));
    if (in1 > 0.0) {
      float e = uHgtAt.z * 2.0 / ${HEIGHT_N.toFixed(1)};
      float h = hgt(p.xy);
      vec3 N = normalize(vec3(hgt(p.xy - vec2(e, 0.0)) - hgt(p.xy + vec2(e, 0.0)), hgt(p.xy - vec2(0.0, e)) - hgt(p.xy + vec2(0.0, e)), 2.0 * e));
      float near = 1.0 - smoothstep(30.0, 120.0, p.z - h - e * 0.15);
      relief = mix(1.0, clamp(max(dot(N, uL), 0.0) / max(uL.z, 0.16), 0.0, 1.9), in1 * near * smoothstep(0.004, 0.04, length(N.xy)));
      // a mountain between here and the light
      float tE = min(uHgtAt.z * 1.2, (uHgtMax - p.z) / max(uL.z, 0.01));
      float s = 1.0, t = e * 1.2, k = pow(max(1.05, tE / t), 1.0 / uMSteps), z0 = max(p.z, h) + 2.0 + e * 0.06;
      t *= mix(1.0, k, rnd(9.0));
      for (float i = 0.0; i < uMSteps && t < tE; i += 1.0) {
        vec3 r = vec3(p.xy, z0) + uL * t;
        s = min(s, (r.z - hgt(r.xy)) / (t * 0.02 + 4.0) + 1.0);
        t *= k;
      }
      V *= mix(1.0, sat(s), in1);
    }
  }
  // the planes' shadows
  if (uPlaneOn > 0.5) {
    vec4 q = uPlaneM * vec4(p, 1.0);
    vec3 s = q.xyz * 0.5 + 0.5;
    if (all(greaterThan(s.xy, vec2(0.002))) && all(lessThan(s.xy, vec2(0.998)))) {
      float lit = 0.0;
      for (int i = 0; i < 4; i++) {
        float an = TAU2 * rnd(20.0 + float(i)), rr = sqrt(rnd(30.0 + float(i))) * 1.2 / 2048.0;
        lit += step(s.z - uPlaneBias, textureLod(uPlaneSh, s.xy + rr * vec2(cos(an), sin(an)), 0.0).r) * 0.25;
      }
      V *= lit;
    }
  }
  // short shadows off buildings and whatever else stands in the picture
  {
    float len = clamp(far * 0.09, 12.0, 260.0);
    float off = 0.25 + far * 0.0016;
    for (int i = 0; i < 14; i++) {
      float u = (float(i) + rnd(11.0)) / 14.0;
      vec3 r = p + uL * (off + len * u * u);
      vec4 q = uVP * vec4(r, 1.0);
      if (q.w <= 0.0) break;
      vec2 uv = q.xy / q.w * 0.5 + 0.5;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
      bool sky; float f = farAt(uv, sky);
      float gap = q.w - f;
      if (!sky && gap > off * 0.6 + 0.0012 * far && gap < 9.0 + far * 0.02) { V *= smoothstep(0.6, 1.0, u); break; }
    }
  }
  return V;
}
vec3 surface(vec2 uv, vec3 p, float far) {
  vec3 c = lin(textureLod(uColor, uv, 0.0).rgb);
  float relief, V = surfaceVis(p, far, relief);
  return c * mix(vec3(1.0), uDirect * V * relief + uShade, uRelit);
}`.replace('TAU2', TAU.toFixed(6));

const FULL_FS = `${HEAD}${CLOUDS}${SCENE}${VOLUME}${SURFACE}
out vec4 o;
void main() {
  vec3 d = dirAt(vUv); float len = length(d); bool sky; float far = farAt(vUv, sky);
  vec3 L, T; volume(uCam, d / len, sky ? 1e7 : far * len, sky, L, T);
  vec3 c = sky ? vec3(0.0) : surface(vUv, uCam + d * far, far);
  vec3 r = c * T + L;
  o = vec4(any(isnan(r)) ? vec3(0.0) : min(r, vec3(80.0)), 1.0);
}`;
const VOL_FS = `${HEAD}${CLOUDS}${SCENE}${VOLUME}
layout(location = 0) out vec4 oL; layout(location = 1) out vec4 oT;
void main() {
  vec3 d = dirAt(vUv); float len = length(d); bool sky; float far = farAt(vUv, sky);
  vec3 L, T; volume(uCam, d / len, sky ? 1e7 : far * len, sky, L, T);
  oL = vec4(any(isnan(L)) ? vec3(0.0) : min(L, vec3(80.0)), 1.0); oT = vec4(T, 1.0);
}`;
const COMP_FS = `${HEAD}${CLOUDS}${SCENE}${SURFACE}
uniform sampler2D uVolL; uniform sampler2D uVolT; out vec4 o;
void main() {
  vec3 d = dirAt(vUv); bool sky; float far = farAt(vUv, sky);
  vec3 c = sky ? vec3(0.0) : surface(vUv, uCam + d * far, far);
  o = vec4(c * texture(uVolT, vUv).rgb + texture(uVolL, vUv).rgb, 1.0);
}`;
const LIN_FS = `${HEAD}${SCENE}
out vec4 o; void main() { o = vec4(lin(textureLod(uColor, vUv, 0.0).rgb), 1.0); }`;
const COPY_FS = `${HEAD}
uniform sampler2D uTex; out vec4 o; void main() { o = vec4(texture(uTex, vUv).rgb, 1.0); }`;
// Glow: the picture halved again and again, then added up again from the smallest.
const DOWN_FS = `${HEAD}
uniform sampler2D uTex; uniform vec2 uStep; uniform float uKnee; out vec4 o;
vec3 f(vec2 p) { vec3 c = texture(uTex, vUv + p * uStep).rgb; return uKnee > 0.0 ? c / (1.0 + max(c.r, max(c.g, c.b)) * uKnee) : c; }
void main() { o = vec4(f(vec2(0.0)) * 0.25 + (f(vec2(-1.0)) + f(vec2(1.0)) + f(vec2(1.0, -1.0)) + f(vec2(-1.0, 1.0))) * 0.125
  + (f(vec2(-2.0, 0.0)) + f(vec2(2.0, 0.0)) + f(vec2(0.0, 2.0)) + f(vec2(0.0, -2.0))) * 0.0625, 1.0); }`;
const UP_FS = `${HEAD}
uniform sampler2D uTex; uniform vec2 uStep; out vec4 o;
vec3 f(vec2 p) { return texture(uTex, vUv + p * uStep).rgb; }
void main() { o = vec4(f(vec2(0.0)) * 0.25 + (f(vec2(-1.0, 0.0)) + f(vec2(1.0, 0.0)) + f(vec2(0.0, 1.0)) + f(vec2(0.0, -1.0))) * 0.125
  + (f(vec2(-1.0)) + f(vec2(1.0)) + f(vec2(1.0, -1.0)) + f(vec2(-1.0, 1.0))) * 0.0625, 1.0); }`;
// The last pass: depth of field, glow, rain or snow, exposure, tone, colours.
const FINAL_FS = `${HEAD}${SCENE}
uniform sampler2D uTex; uniform sampler2D uGlowTex; uniform float uGlow; uniform float uHdr;
uniform float uAperture; uniform float uFocus; uniform vec2 uSize;
uniform float uExp; uniform float uContrast; uniform float uSat; uniform float uWarm; uniform float uTint; uniform float uVig; uniform float uGrain;
uniform float uPit; uniform float uFade; uniform vec3 uLow; uniform vec3 uHigh; uniform float uMono; uniform float uRain; uniform float uSnow; uniform vec3 uDrop;
out vec4 o;
float coc(vec2 uv) { bool sky; float f = farAt(uv, sky); if (sky) f = 1e7; return clamp(uAperture * (1.0 - uFocus / max(f, 0.1)), -1.0, 1.0) * 0.028 * uSize.y; } // px, < 0 nearer than the focus
vec3 scene(vec2 uv) {
  if (uAperture <= 0.0) return textureLod(uTex, uv, 0.0).rgb;
  // a disc of samples; one counts where its own blur reaches this pixel (nothing sharp bleeds into the blur)
  float c0 = coc(uv), R = 0.028 * uSize.y * min(1.0, uAperture);
  vec3 s = textureLod(uTex, uv, 0.0).rgb; float w = 1.0;
  float an0 = 6.2831853 * ign(gl_FragCoord.xy);
  const int N = 72;
  for (int i = 1; i < N; i++) {
    float r = sqrt(float(i) / float(N)) * R, an = an0 + float(i) * 2.39996323;
    vec2 q = uv + vec2(cos(an), sin(an)) * r / uSize;
    float c = coc(q);
    float k = c > c0 ? min(c, abs(c0) * 1.5) : abs(c); // (what lies behind only blurs as far as this pixel does)
    float m = smoothstep(r - 1.0, r + 1.0, abs(k));
    vec3 x = textureLod(uTex, q, 0.0).rgb;
    s += min(x, vec3(12.0)) * m; w += m;
  }
  return s / w;
}
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float drops(vec2 uv) {
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    float z = 1.0 + float(i) * 0.9;
    vec2 q = uv * vec2(uSize.x / uSize.y, 1.0) * vec2(46.0, 3.4) * z; q.x += q.y * 0.35;
    q.y += hash(vec2(floor(q.x), float(i))) * 9.0;
    vec2 c = floor(q), f = fract(q); float h = hash(c + float(i) * 31.0);
    if (h < uRain * 0.75) s += smoothstep(0.16, 0.0, abs(f.x - 0.5)) * smoothstep(0.0, 0.35, f.y) * smoothstep(0.9, 0.55, f.y) * (0.34 / z);
  }
  return s;
}
float flakes(vec2 uv) {
  float s = 0.0;
  for (int i = 0; i < 6; i++) {
    float z = 5.0 + float(i) * 6.0;
    vec2 q = uv * vec2(uSize.x / uSize.y, 1.0) * z + float(i) * 7.7, c = floor(q), f = fract(q);
    vec2 h = vec2(hash(c), hash(c + 57.0));
    float r = 0.03 + 0.05 * hash(c + 13.0) + (i == 0 ? 0.04 : 0.0);
    if (hash(c + 99.0) < uSnow) s += smoothstep(r, r * (i < 2 ? 0.1 : 0.5), length(f - 0.15 - 0.7 * h)) * (i < 2 ? 0.45 : 0.8);
  }
  return s;
}
void main() {
  // (uPit: only the flight deck, drawn over the finished picture with its own depth)
  if (uPit > 0.5 && textureLod(uDepth, vUv, 0.0).r >= uZr * 0.9999999) discard;
  vec3 c = scene(vUv);
  if (uPit > 0.5) c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  if (uGlow > 0.0) { vec3 g = texture(uGlowTex, vUv).rgb; c = mix(c, g, uGlow * 0.16) + g * uGlow * 0.05; }
  if (uRain > 0.0) c += uDrop * drops(vUv) * 0.5;
  if (uSnow > 0.0) c = mix(c, uDrop * 1.15, min(1.0, flakes(vUv)));
  c *= uExp;
  c *= vec3(1.0 + 0.22 * uWarm, 1.0 + 0.02 * uWarm - 0.08 * uTint, 1.0 - 0.24 * uWarm);
  if (uHdr > 0.5) { // bright light rolls off instead of clipping
    vec3 x = max(c - 0.62, 0.0);
    c = min(c, vec3(0.62)) + 0.38 * (1.0 - exp(-x / 0.62));
    float m = max(c.r, max(c.g, c.b)); c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), 0.25 * smoothstep(0.85, 1.0, m));
  }
  c = clamp(c, 0.0, 1.0);
  c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSat * (1.0 - uMono));
  c = mix(c, mix(c, smoothstep(0.0, 1.0, c), 0.9), max(uContrast, 0.0)); c = mix(c, vec3(0.5) + (c - 0.5) * 0.5, max(-uContrast, 0.0));
  c += uLow * (1.0 - smoothstep(0.0, 0.55, l)) + uHigh * smoothstep(0.45, 1.0, l);
  c = mix(c, c * (1.0 - 0.14) + 0.085, uFade);
  vec2 q = (vUv - 0.5) * vec2(min(1.25, uSize.x / uSize.y * 0.75), 1.0);
  c *= 1.0 - uVig * smoothstep(0.22, 0.85, length(q)) * 0.85;
  float gs = max(1.0, uSize.y / 1100.0);
  c += (hash(floor(gl_FragCoord.xy / gs)) + hash(floor(gl_FragCoord.xy / gs) + 91.7) - 1.0) * uGrain * 0.13;
  c += (hash(gl_FragCoord.xy + 5.0) - 0.5) / 255.0; // (no bands in the sky)
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

// ---------- the air, worked out once on the CPU ----------
const BR = [5.8e-6, 13.5e-6, 33.1e-6], BO = [0.65e-6, 1.88e-6, 0.085e-6], BM = 4e-6;
const LUT_W = 256, LUT_H = 48;
// How much sunlight of each colour reaches a height (rows) with the light at a height above the horizon (columns).
function transmittance(haze) {
  const out = new Float32Array(LUT_W * LUT_H * 4);
  for (let j = 0; j < LUT_H; j++) {
    const alt = ((j / (LUT_H - 1)) ** 2) * 80000;
    for (let i = 0; i < LUT_W; i++) {
      const mu = -0.3 + 1.3 * i / (LUT_W - 1);
      const r = R_EARTH + alt;
      const low = mu < 0 ? r * Math.sqrt(1 - mu * mu) - R_EARTH : alt; // the ray's lowest height
      const open = mu >= 0 ? 1 : Math.max(0, Math.min(1, (low + 900) / 1800));
      let dr = 0, dm = 0, dz = 0;
      const rt = R_EARTH + 80000;
      const end = -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + rt * rt));
      const N = 40;
      let prev = 0;
      for (let k = 0; k < N && open > 0; k++) {
        const e = end * ((k + 1) / N) ** 1.6;
        const t = (prev + e) / 2, ds = e - prev;
        prev = e;
        const h = Math.max(0, Math.sqrt(r * r + t * t + 2 * r * t * mu) - R_EARTH);
        dr += Math.exp(-h / 8000) * ds; dm += Math.exp(-h / 1300) * ds; dz += Math.max(0, 1 - Math.abs(h - 25000) / 15000) * ds;
      }
      const q = (j * LUT_W + i) * 4;
      for (let c = 0; c < 3; c++) out[q + c] = open * Math.exp(-(BR[c] * dr + BM * haze * 1.08 * dm + BO[c] * dz));
      // (light scattered more than once is in none of this: it makes a low sun's colours paler than this one ray)
      const l = 0.35 * out[q] + 0.55 * out[q + 1] + 0.1 * out[q + 2];
      for (let c = 0; c < 3; c++) out[q + c] += (l - out[q + c]) * 0.2;
      out[q + 3] = 1;
    }
  }
  return out;
}
function lutAt(lut, alt, mu) {
  const x = Math.max(0, Math.min(1, (mu + 0.3) / 1.3)) * (LUT_W - 1), y = Math.sqrt(Math.max(0, Math.min(1, alt / 80000))) * (LUT_H - 1);
  const x0 = Math.min(LUT_W - 2, Math.floor(x)), y0 = Math.min(LUT_H - 2, Math.floor(y)), fx = x - x0, fy = y - y0;
  return [0, 1, 2].map((c) => {
    const g = (a, b) => lut[((y0 + b) * LUT_W + x0 + a) * 4 + c];
    return (g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fy) + (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fy;
  });
}
const hgJ = (c, g) => (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * c) ** 1.5);
// The clear sky's light from one direction (the shader's air loop without clouds).
function skyLight(lut, haze, sun, dir) {
  const L = [0, 0, 0], T = [1, 1, 1];
  const cs = dir[0] * sun[0] + dir[1] * sun[1] + dir[2] * sun[2];
  const pr = 3 / (16 * Math.PI) * (1 + cs * cs), pm = 0.65 * hgJ(cs, 0.76) + 0.35 * hgJ(cs, 0.35);
  const b = dir[2], D = Math.sqrt(b * b + 4 * CURVE * 60000), end = Math.min(600000, (-b + D) / (2 * CURVE * Math.max(1e-6, 1 - b * b)) || 60000, b > 0.05 ? 60000 / b : 1e9);
  let prev = 0;
  for (let i = 0; i < 20; i++) {
    const e = end * ((i + 1) / 20) ** 2, ds = e - prev, t = (prev + e) / 2;
    prev = e;
    const x = t * Math.sqrt(1 - b * b), alt = t * b + x * x * CURVE + 500;
    const n = 2 * CURVE * x, h = Math.hypot(dir[0], dir[1]) || 1;
    const mu = (sun[2] + n * (sun[0] * dir[0] / h + sun[1] * dir[1] / h)) / Math.hypot(1, n);
    const s = lutAt(lut, alt, mu), dr = Math.exp(-alt / 8000), dm = BM * haze * Math.exp(-alt / 1300), oz = Math.max(0, 1 - Math.abs(alt - 25000) / 15000);
    for (let c = 0; c < 3; c++) {
      const ext = BR[c] * dr + dm * 1.08 + BO[c] * oz, dT = Math.exp(-ext * ds);
      L[c] += T[c] * s[c] * (BR[c] * dr * (pr + 0.022) + dm * (pm + 0.02)) * (1 - dT) / Math.max(1e-12, ext);
      T[c] *= dT;
    }
  }
  return L;
}
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const mul = (c, k) => c.map((x) => x * k);
const smooth = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };

// ---------- the layer ----------
// deps: renderer(), isOn(), scene() the photo settings (FG.photo.scene()) or null, frameAt/tmp/setLonRef, restoreGl,
// planes: the planes' layer, light(lat, lon), weatherAt(lat, lon), heightsAt(pts, z), focusPlane()
export function photoLayer(id, o) {
  const st = {
    progress: 0, sample: 0, tile: 0, quality: 'game', error: null, ready: false, frames: 0, rest: 0, ref: null, dirty: true, hdr: false,
    anchor: null, tiles: 4, lastAt: 0, tex: null, // (tex: the textures, for debugging)
  };
  let gl = null;
  const tex = st.tex = {}, prog = {};
  const m4 = new THREE.Matrix4(), inv = new THREE.Matrix4(), loc = new THREE.Matrix4(), v4 = new THREE.Vector4();
  const planeCam = new THREE.Camera();
  let planeRt = null;

  // ---- WebGL helpers ----
  function program(name, fs) {
    if (prog[name]) return prog[name];
    const mk = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const p = gl.createProgram(), vs = mk(gl.VERTEX_SHADER, VS), f = mk(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, vs); gl.attachShader(p, f);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`photo shader ${name}: ${gl.getShaderInfoLog(f) || gl.getShaderInfoLog(vs) || gl.getProgramInfoLog(p)}`);
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = { at: gl.getUniformLocation(p, a.name), type: a.type }; }
    return (prog[name] = { p, u });
  }
  function use(pr, values) {
    gl.useProgram(pr.p);
    let unit = 0;
    for (const [name, u] of Object.entries(pr.u)) {
      let x = values[name];
      if (x === undefined) { if (!(name in values)) console.warn(`photo: uniform ${name} not set`); x = 0; }
      switch (u.type) {
        case gl.FLOAT: gl.uniform1f(u.at, x); break;
        case gl.INT: gl.uniform1i(u.at, x); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.at, x); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.at, x); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.at, x); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.at, false, x); break;
        default: // a sampler
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(u.type === gl.SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D, x || (u.type === gl.SAMPLER_3D ? null : tex.blank));
          gl.bindSampler(unit, null);
          gl.uniform1i(u.at, unit++);
      }
    }
  }
  function texture2d(w, h, fmt, filter, mips) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, mips || 1, fmt, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips > 1 ? gl.LINEAR_MIPMAP_LINEAR : filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function target(w, h, fmts, filter) { // { fbo, tex: [...], w, h }
    const t = { w, h, tex: fmts.map((f) => texture2d(w, h, f, filter || gl.LINEAR)), fbo: gl.createFramebuffer() };
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    t.tex.forEach((x, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, x, 0));
    gl.drawBuffers(t.tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return t;
  }
  function drop(t) {
    if (!t) return;
    for (const x of t.tex) gl.deleteTexture(x);
    gl.deleteFramebuffer(t.fbo);
  }
  function draw(t) { // a full-screen triangle into a target (null: the screen)
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null);
    gl.viewport(0, 0, t ? t.w : gl.drawingBufferWidth, t ? t.h : gl.drawingBufferHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---- made once ----
  function setup(g) {
    gl = g;
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('this graphics chip cannot draw into half-float pictures');
    tex.vao = gl.createVertexArray();
    tex.blank = texture2d(1, 1, gl.RGBA8, gl.NEAREST);
    st.ready = true;
  }
  function noise(n, detail, format) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texStorage3D(gl.TEXTURE_3D, Math.log2(n) + 1, format, n, n, n);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT], [gl.TEXTURE_WRAP_R, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_3D, k, x);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.viewport(0, 0, n, n);
    const pr = program('noise', NOISE_FS);
    for (let z = 0; z < n; z++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, z);
      use(pr, { uZ: (z + 0.5) / n, uDetail: detail ? 1 : 0 });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.deleteFramebuffer(f);
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.generateMipmap(gl.TEXTURE_3D);
    return t;
  }

  // ---- the canvas, colour and depth, copied ----
  function copyOf(w, h) {
    // (MapLibre's own depth: the format must be the canvas's, 24 bits with stencil nearly everywhere)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); // (asked of the canvas)
    const stencil = gl.getParameter(gl.STENCIL_BITS) > 0;
    const c = target(w, h, [gl.RGBA8], gl.NEAREST);
    c.depth = texture2d(w, h, stencil ? gl.DEPTH24_STENCIL8 : gl.DEPTH_COMPONENT24, gl.NEAREST);
    c.depthFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, c.depthFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, stencil ? gl.DEPTH_STENCIL_ATTACHMENT : gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, c.depth, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    return c;
  }
  function dropCopy(c) { if (c) { gl.deleteTexture(c.depth); gl.deleteFramebuffer(c.depthFbo); drop(c); } }
  // ---- the pictures at the canvas's size ----
  function sized(w, h, hq, pre) {
    const key = `${w}x${h}|${hq ? pre : 0}`;
    if (tex.key === key) return;
    tex.key = key;
    for (const k of ['accum', 'vol', 'post']) { drop(tex[k]); tex[k] = null; }
    dropCopy(tex.grab); dropCopy(tex.pit); tex.pit = null;
    for (const g of tex.glow || []) drop(g);
    tex.grab = copyOf(w, h);
    tex.accum = target(w, h, [gl.RGBA16F]);
    if (hq) tex.vol = target(Math.ceil(w * pre), Math.ceil(h * pre), [gl.RGBA16F, gl.RGBA16F]);
    tex.glow = [];
    for (let i = 1, gw = w >> 1, gh = h >> 1; i <= 7 && Math.min(gw, gh) > 6; i++, gw >>= 1, gh >>= 1) tex.glow.push(target(gw, gh, [gl.R11F_G11F_B10F]));
    st.dirty = true;
  }
  function grab(c) {
    const w = c.w, h = c.h;
    while (gl.getError()) { /* (not ours) */ }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, c.fbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, c.depthFbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    const e = gl.getError();
    if (e) throw new Error(`the 3D picture's depth could not be read (WebGL error ${e})`);
  }

  // ---- the camera in local metres ----
  function camera(map, args) {
    const pd = args.defaultProjectionData;
    const globe = map.getProjection().type === 'globe' && pd.projectionTransition >= 0.5;
    const c = map.getCenter();
    o.setLonRef(c.lng);
    const unit = o.frameAt(c.lat, c.lng, 0, globe);
    const { east, north, up, pos } = o.tmp;
    m4.fromArray(globe ? pd.mainMatrix : pd.fallbackMatrix);
    loc.makeBasis(east.clone().multiplyScalar(unit), north.clone().multiplyScalar(unit), up.clone().multiplyScalar(unit)).setPosition(pos);
    const VP = m4.clone().multiply(loc); // local metres -> clip
    inv.copy(VP).invert();
    v4.set(0, 0, 1, 0).applyMatrix4(inv);
    const cam = [v4.x / v4.w, v4.y / v4.w, v4.z / v4.w];
    const e = VP.elements;
    const row = (r, d) => e[r] * d[0] + e[4 + r] * d[1] + e[8 + r] * d[2];
    const dir = (x, y) => {
      v4.set(x, y, 0.9, 1).applyMatrix4(inv);
      const d = [v4.x / v4.w - cam[0], v4.y / v4.w - cam[1], v4.z / v4.w - cam[2]];
      return mul(d, 1 / row(3, d)); // (1 m along the view axis)
    };
    const d0 = dir(0, 0), dr = dir(1, 0), du = dir(0, 1);
    return { globe, unit, center: c, cam, d0, dx: dr.map((x, i) => x - d0[i]), dy: du.map((x, i) => x - d0[i]), ab: [row(2, d0), row(2, cam) + e[14]], vp: VP.elements.slice(), dist: Math.hypot(...cam), frame: loc.clone(), base: pos.clone() };
  }
  // Metres from the anchor (moved along when the view goes far away).
  function anchored(c) {
    const far = !st.anchor || Math.abs(c.lat - st.anchor.lat) > 6 || Math.abs(((c.lng - st.anchor.lon + 540) % 360) - 180) > 10;
    if (far) { st.anchor = { lat: c.lat, lon: c.lng, cos: Math.cos(c.lat * DEG) }; st.wxKey = st.shKey = st.hKey = null; }
    const a = st.anchor;
    return [((((c.lng - a.lon) + 540) % 360) - 180) * 111320 * a.cos, (c.lat - a.lat) * 111320];
  }
  const fromAnchor = (x, y) => [st.anchor.lat + y / 111320, st.anchor.lon + x / (111320 * st.anchor.cos)];

  // ---- the weather, shadow and height maps ----
  const regionOf = (size, at, min, max) => { // a square round the view, in steps, so it is seldom made again
    const R = Math.min(max, Math.max(min, 2 ** (Math.ceil(Math.log2(size) * 1.5) / 1.5)));
    const g = R / 6;
    return { R, x: Math.round(at[0] / g) * g, y: Math.round(at[1] / g) * g };
  };
  function weatherMap(C, at, s) {
    const r = regionOf(Math.max(60000, C.dist * 4 + C.cam[2] * 8), at, 60000, 400000);
    const key = `${r.R},${r.x},${r.y},${s.wxKey}`;
    if (key !== st.wxKey) {
      st.wxKey = key;
      const d = new Uint8Array(WX_N * WX_N * 4);
      for (let j = 0, i = 0; j < WX_N; j++) {
        for (let k = 0; k < WX_N; k++, i += 4) {
          const [la, lo] = fromAnchor(r.x + ((k + 0.5) / WX_N * 2 - 1) * r.R, r.y + ((j + 0.5) / WX_N * 2 - 1) * r.R);
          const w = o.weatherAt(Math.max(-85, Math.min(85, la)), ((lo + 540) % 360) - 180);
          d[i] = Math.round(255 * Math.min(1, w.cover)); d[i + 1] = Math.round(255 * Math.min(1, w.rain || 0)); d[i + 2] = w.storm ? 255 : 0; d[i + 3] = 255;
        }
      }
      // the showers and storms near by, the nearest ones
      const [la0, lo0] = fromAnchor(at[0], at[1]), dLa = 1.9, dLo = 1.9 / Math.max(0.3, Math.cos(la0 * DEG));
      st.cells = o.cells({ s: la0 - dLa, n: la0 + dLa, w: lo0 - dLo, e: lo0 + dLo }).map((c) => ({
        x: ((((c.lon - st.anchor.lon) + 540) % 360) - 180) * 111320 * st.anchor.cos, y: (c.lat - st.anchor.lat) * 111320, r: c.r * 1000, k: c.k, top: c.top, s: c.s,
      })).sort((a, b) => Math.hypot(a.x - at[0], a.y - at[1]) - Math.hypot(b.x - at[0], b.y - at[1])).slice(0, CELLS);
      if (!tex.wx) tex.wx = texture2d(WX_N, WX_N, gl.RGBA8, gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, tex.wx);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WX_N, WX_N, gl.RGBA, gl.UNSIGNED_BYTE, d);
    }
    return [r.x - at[0], r.y - at[1], r.R, 0];
  }
  function heightMap(C, at, resting) {
    const r = regionOf(Math.max(9000, C.dist * 1.6 + C.cam[2] * 1.5), at, 9000, 120000);
    const key = `${r.R},${r.x},${r.y}`;
    if (key !== st.hKey && resting && st.hBusy !== key) {
      st.hBusy = key;
      const pts = [];
      for (let j = 0; j < HEIGHT_N; j++) {
        for (let i = 0; i < HEIGHT_N; i++) {
          const [la, lo] = fromAnchor(r.x + ((i + 0.5) / HEIGHT_N * 2 - 1) * r.R, r.y + ((j + 0.5) / HEIGHT_N * 2 - 1) * r.R);
          pts.push([Math.max(-85, Math.min(85, la)), ((lo + 540) % 360) - 180]);
        }
      }
      const z = Math.max(5, Math.min(12, Math.round(Math.log2(40075016 * st.anchor.cos / (2 * r.R / HEIGHT_N * 512)))));
      o.heightsAt(pts, z).then((h) => {
        if (st.hBusy !== key || !o.isOn()) return;
        st.hNew = { key, r, h: Float32Array.from(h, (x) => (Number.isFinite(x) ? Math.max(-100, x) : 0)) };
        st.hBusy = null;
        st.dirty = true;
        st.map.triggerRepaint();
      }, () => { if (st.hBusy === key) { st.hBusy = null; st.hKey = key; } }); // (no heights: no mountain shadows)
    }
    if (st.hNew) {
      const { key: k, r: q, h } = st.hNew;
      st.hNew = null;
      st.hKey = k;
      st.hAt = q;
      st.hMax = h.reduce((a, b) => Math.max(a, b), -100);
      if (!tex.hgt) tex.hgt = texture2d(HEIGHT_N, HEIGHT_N, gl.R16F, gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, tex.hgt);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, HEIGHT_N, HEIGHT_N, gl.RED, gl.FLOAT, h);
    }
    return st.hAt ? [st.hAt.x - at[0], st.hAt.y - at[1], st.hAt.R, 0] : null;
  }
  function shadowRegion(C, at) {
    const r = regionOf(Math.max(7000, C.dist * 2.2 + C.cam[2] * 2), at, 7000, 160000);
    return r;
  }

  // ---- the sun, the moon and the sky's light ----
  function lights(s, C) {
    const L = o.light(C.center.lat, C.center.lng);
    const haze = s.haze;
    const hk = haze.toFixed(2);
    if (st.lutKey !== hk) {
      st.lutKey = hk;
      st.lut = transmittance(haze);
      if (!tex.lut) tex.lut = texture2d(LUT_W, LUT_H, gl.RGBA16F, gl.LINEAR);
      gl.bindTexture(gl.TEXTURE_2D, tex.lut);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LUT_W, LUT_H, gl.RGBA, gl.FLOAT, st.lut);
      st.litKey = null;
    }
    const key = `${hk}|${L.elev.toFixed(3)}|${L.az.toFixed(3)}|${s.cover.toFixed(2)}|${s.shade}`;
    if (st.litKey === key) return st.lit;
    st.litKey = key;
    const vec = (el, az) => [Math.sin(az * DEG) * Math.cos(el * DEG), Math.cos(az * DEG) * Math.cos(el * DEG), Math.sin(el * DEG)];
    const sun = vec(L.elev, L.az);
    const moonUp = smooth(-3, -10, L.elev); // (the moon takes over as it gets dark)
    const moon = vec(Math.max(22, Math.min(52, -L.elev + 14)), L.az + 150);
    const sky = (el, az) => skyLight(st.lut, haze, sun, vec(el, az));
    const avg = (list) => [0, 1, 2].map((c) => list.reduce((a, x) => a + x[c], 0) / list.length);
    const mixc = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k);
    const SUN = Math.PI; // (so that a white sheet in full sunlight is 1)
    const top = mul(avg([sky(85, 0), ...[0, 90, 180, 270].map((a) => sky(40, L.az + a + 45))]), SUN);
    const low = mul(avg([0, 60, 120, 180, 240, 300].map((a) => sky(8, L.az + a))), SUN);
    const sunG = lutAt(st.lut, 300, sun[2]);
    // the camera's own eye: the darker it gets the longer it looks
    const skyGain = 2.1;
    const bright = lum(top) * 0.6 + lum(low) * 0.4 + 0.1 * lum(sunG) * Math.max(0, sun[2]);
    // (with the sun down what little comes is light scattered many times, which is blue)
    const hue = mixc([1, 1, 1], [0.3, 0.6, 1.6], smooth(0.5, -5, L.elev));
    const gain = Math.min(9, Math.max(1, (0.085 / Math.max(1e-5, bright)) ** 0.72));
    // the blue hour: the sky still lit from far above, by light scattered many times (about none of it in one ray)
    const twi = mul([0.24, 0.46, 1.0], 4.6 * smooth(5, -4, L.elev) * smooth(-15, -5, L.elev) / gain);
    const night = mul([0.55, 0.75, 1.25], 0.0045 * moonUp / gain);
    const moonCol = mul([0.62, 0.76, 1.0], 0.115 * moonUp * SUN / gain);
    const useMoon = L.elev < -5;
    const dir = useMoon ? moon : sun;
    // The ground comes lit as at noon (darker at night): what direct light and sky light each give it here.
    const day = smooth(-2, 9, L.elev);
    const direct = useMoon ? 0.45 * moonUp : 0.8 * day;
    const n = (c) => mul(c, 1 / Math.max(1e-5, lum(c)));
    const warm = useMoon ? [0.86, 0.97, 1.3] : mixc([1, 1, 1], n(sunG), 0.75);
    const cool = mixc([1, 1, 1], n(top.map((x, i) => (x + low[i] * 0.5 * smooth(12, 2, L.elev)) * hue[i])), L.elev > -9 ? 0.36 : 0.15);
    const dusk = 0.5 + 0.5 * Math.max(smooth(-2, 12, L.elev), smooth(-6, -12, L.elev)); // (the sun nearly gone: the ground a silhouette)
    const under = 1 + 0.75 * smooth(0.55, 1, s.cover) * direct; // (an overcast sky's even light; the exposure follows)
    st.lit = {
      elev: L.elev, sun, moon, dir, useMoon, gain,
      sunCol: mul(hue, SUN), moonCol, lCol: useMoon ? moonCol : [SUN, SUN, SUN],
      ambTop: mul(top, skyGain).map((x, i) => x * hue[i] + night[i] * 3.5 + twi[i] * 0.016), ambLow: mul(low, skyGain * 0.8).map((x, i) => x * hue[i] + night[i] * 3 + twi[i] * 0.02),
      night: night.map((x, i) => x * 0.35 + twi[i]), skyGain,
      direct: mul(warm, dusk * direct * (1 + 0.15 * s.shade)), shade: mul(cool, dusk * (1 - direct) * under * (1.1 - 0.35 * s.shade)), relit: useMoon ? 0.8 : 1,
      stars: smooth(-5, -11, L.elev),
    };
    return st.lit;
  }

  // ---- the planes' shadows: the planes drawn again, seen from the light ----
  function planeShadow(C, lit, jitter) {
    const P = o.planes;
    const f = o.focusPlane(C);
    if (!f || lit.dir[2] < 0.01) { st.plane = null; return; }
    const r = o.renderer();
    if (!planeRt) {
      planeRt = new THREE.WebGLRenderTarget(2048, 2048, { depthBuffer: true, stencilBuffer: false });
      planeRt.depthTexture = new THREE.DepthTexture(2048, 2048, THREE.UnsignedIntType);
      planeRt.depthTexture.minFilter = planeRt.depthTexture.magFilter = THREE.NearestFilter;
    }
    // the light a little elsewhere each time, as wide as the sun is: soft edges further off
    const L = new THREE.Vector3(...lit.dir);
    const X = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), L).normalize();
    const Y = new THREE.Vector3().crossVectors(L, X);
    if (jitter) {
      const a = TAU * Math.random(), q = 0.006 * Math.sqrt(Math.random());
      L.addScaledVector(X, Math.cos(a) * q).addScaledVector(Y, Math.sin(a) * q).normalize();
      X.crossVectors(new THREE.Vector3(0, 0, 1), L).normalize();
      Y.crossVectors(L, X);
    }
    const R = f.radius, Z = Math.max(400, Math.min(20000, (f.above + R) / Math.max(0.06, L.z) + R));
    const c = new THREE.Vector3(...f.at);
    const M = new THREE.Matrix4().set(
      X.x / R, X.y / R, X.z / R, -X.dot(c) / R,
      Y.x / R, Y.y / R, Y.z / R, -Y.dot(c) / R,
      -L.x / Z, -L.y / Z, -L.z / Z, L.dot(c) / Z,
      0, 0, 0, 1,
    );
    // (the planes' scene is placed relative to the view centre, in the map's units)
    const toLocal = C.frame.clone().setPosition(0, 0, 0).invert();
    planeCam.projectionMatrix.copy(M).multiply(toLocal);
    const off = [];
    const hide = (x) => { if (x && x.visible) { x.visible = false; off.push(x); } };
    hide(P.clouds); hide(P.blastPts); hide(P.track);
    P.world.traverse((x) => { if (x !== P.world && (x.isPoints || x.isLine || x.isSprite) && x.visible) hide(x); });
    r.resetState();
    r.setRenderTarget(planeRt);
    r.clear(true, true, false);
    r.render(P.scene, planeCam);
    r.setRenderTarget(null);
    for (const x of off) x.visible = true;
    r.resetState();
    tex.plane = r.properties.get(planeRt.depthTexture).__webglTexture;
    st.plane = { m: M.elements.slice(), bias: (0.1 + R * 0.0012) / Z / 2 };
  }

  // ---- one frame ----
  function uniforms(s, C, at, lit, W, H) {
    const wx = weatherMap(C, at, s);
    const hg = heightMap(C, at, st.rest > 2);
    const per = NOISE_M * 8;
    const mod = (x) => ((x % per) + per) % per;
    const q = QUALITY[s.quality] || QUALITY.high;
    const cl = st.cells || [];
    const top = cl.reduce((a, c) => Math.max(a, c.top), s.base + s.thick);
    const cA = new Float32Array(CELLS * 4), cB = new Float32Array(CELLS * 4);
    cl.forEach((c, i) => { cA.set([c.x - at[0], c.y - at[1], c.r, c.k], i * 4); cB.set([c.top, c.s, 0, 0], i * 4); });
    const gap = 1500 * (1 - Math.min(1, Math.max(s.base - st.camH, st.camH - top, 0) / 300));
    return {
      uShape: tex.shape, uFine: tex.fine, uWx: tex.wx, uTLut: tex.lut, uCloudSh: tex.cloudSh && tex.cloudSh.tex[0], uColor: tex.grab.tex[0], uDepth: tex.grab.depth,
      uHgt: tex.hgt, uPlaneSh: tex.plane, uVolL: tex.vol && tex.vol.tex[0], uVolT: tex.vol && tex.vol.tex[1],
      uOrg: [mod(at[0]), mod(at[1])], uWxAt: wx, uShAt: [0, 0, 1, 0],
      'uCell[0]': cA, 'uCellB[0]': cB, uCells: cl.length, uCloudFar: Math.max(170000, st.camH * 2.8), uFloor: cl.length ? Math.min(s.base, -50) : s.base,
      uBase: s.base, uThick: s.thick, uTop: top, uDens: s.density * 0.03, uSoft: s.soft, uCirrus: s.cirrus, uGap: [...C.cam, gap],
      uL: lit.dir, uLz: Math.max(0.07, lit.dir[2]),
      uCam: C.cam, uD0: C.d0, uDx: C.dx, uDy: C.dy, uAB: C.ab, uZr: C.zr, uVP: C.vp, uPx: [1 / W, 1 / H], uSeed: 0,
      uLCol: lit.lCol, uSunDir: lit.sun, uSunCol: lit.sunCol, uMoonDir: lit.moon, uMoonCol: lit.moonCol,
      uAmbTop: lit.ambTop, uAmbLow: lit.ambLow, uNight: lit.night, uSkyGain: lit.skyGain, uGain: lit.gain, uCloudGain: 3.7,
      uHaze: s.haze, uFog: s.fog * s.fog * 0.009, uFogZ: s.fogZ, uFogH: 90 + 160 * s.fog, uRays: s.rays, uStars: lit.stars,
      uSteps: q.steps, uLSteps: q.light, uASteps: q.air, uMSteps: 22,
      uHgtAt: hg || [0, 0, 1, 0], uHgtOn: hg && lit.dir[2] > 0 ? 1 : 0, uHgtMax: st.hMax || 0,
      uPlaneM: st.plane ? st.plane.m : new Float32Array(16), uPlaneOn: st.plane ? 1 : 0, uPlaneBias: st.plane ? st.plane.bias : 0,
      uDirect: lit.direct, uShade: lit.shade, uRelit: lit.relit,
    };
  }
  function cloudShadow(u, C, at, s) {
    const r = shadowRegion(C, at);
    const key = `${r.R},${r.x},${r.y}|${st.wxKey}|${s.cloudKey}|${u.uL.map((x) => x.toFixed(4))}`;
    u.uShAt = [r.x - at[0], r.y - at[1], r.R, 0];
    if (key !== st.shKey) {
      st.shKey = key;
      if (!tex.cloudSh) {
        const t = texture2d(SHADOW_N, SHADOW_N, gl.R8, gl.LINEAR, 11);
        tex.cloudSh = { w: SHADOW_N, h: SHADOW_N, tex: [t], fbo: gl.createFramebuffer() };
        gl.bindFramebuffer(gl.FRAMEBUFFER, tex.cloudSh.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      }
      use(program('shadow', SHADOW_FS), { ...u, uGap: [0, 0, 0, 0] });
      draw(tex.cloudSh);
      gl.bindTexture(gl.TEXTURE_2D, tex.cloudSh.tex[0]);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    u.uCloudSh = tex.cloudSh.tex[0];
  }
  function glow(src) {
    let from = src.tex[0], w = src.w, h = src.h;
    const pr = program('down', DOWN_FS);
    tex.glow.forEach((g, i) => { use(pr, { uTex: from, uStep: [1 / w, 1 / h], uKnee: i === 0 ? 0.04 : 0 }); draw(g); from = g.tex[0]; w = g.w; h = g.h; });
    const up = program('up', UP_FS);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendColor(0, 0, 0, 0.62);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    for (let i = tex.glow.length - 1; i > 0; i--) {
      const a = tex.glow[i];
      use(up, { uTex: a.tex[0], uStep: [1 / a.w, 1 / a.h] });
      draw(tex.glow[i - 1]);
    }
    gl.disable(gl.BLEND);
  }
  function blendOver(k) { // the next picture counts k of the average
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendColor(0, 0, 0, k);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
  }

  function bare() { // (the shared context as these passes want it)
    gl.bindVertexArray(tex.vao);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
    gl.depthMask(false); gl.colorMask(true, true, true, true); gl.depthRange(0, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
  }
  const looks = (s) => ({
    uExp: 2 ** s.exposure, uContrast: s.contrast, uSat: s.saturation, uWarm: s.warmth, uTint: s.tint || 0,
    uVig: s.vignette, uGrain: s.grain, uFade: s.fade, uLow: s.low, uHigh: s.high, uMono: s.mono,
  });
  // The flight deck drawn over the finished picture (view3d.js cockpitLayer) gets the same look.
  function grade(s) {
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const zr = gl.getParameter(gl.DEPTH_RANGE)[1] || 1;
    bare();
    if (tex.pit && (tex.pit.w !== W || tex.pit.h !== H)) { dropCopy(tex.pit); tex.pit = null; }
    if (!tex.pit) tex.pit = copyOf(W, H);
    grab(tex.pit);
    use(program('final', FINAL_FS), { ...looks(s), uPit: 1, uZr: zr, uTex: tex.pit.tex[0], uGlowTex: tex.pit.tex[0], uColor: tex.pit.tex[0], uDepth: tex.pit.depth,
      uGlow: 0, uHdr: 0, uAperture: 0, uFocus: 1, uRain: 0, uSnow: 0, uDrop: [0, 0, 0], uSeed: 0, uPx: [1 / W, 1 / H], uSize: [W, H],
      uAB: [1, 1], uCam: [0, 0, 0], uD0: [0, 0, 1], uDx: [1, 0, 0], uDy: [0, 1, 0] });
    draw(null);
  }

  function frame(map, args, s) {
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const zr = gl.getParameter(gl.DEPTH_RANGE)[1] || 1;
    const C = camera(map, args);
    C.zr = zr;
    st.camH = C.cam[2] + (C.cam[0] ** 2 + C.cam[1] ** 2) * CURVE;
    const hq = s.quality !== 'game' && C.cam[2] > -400 && map.getZoom() >= VOLUME_ZOOM;
    const q = QUALITY[s.quality] || QUALITY.high;
    st.hdr = hq;
    // has anything changed since the last picture?
    const ref = `${W}x${H}|${hq ? s.quality : 'game'}|${s.sceneKey}|${o.planesKey()}|${Array.from(C.vp, (x) => Math.fround(x)).join()}|${C.center.lat},${C.center.lng}`;
    const moved = ref !== st.ref;
    if (moved) { st.ref = ref; st.rest = 0; } else st.rest++;
    if (moved || st.dirty) { st.sample = 0; st.tile = 0; st.progress = 0; }

    bare();
    sized(W, H, hq, q.pre);
    const fresh = st.sample === 0 && st.tile === 0;
    if (fresh) grab(tex.grab);
    st.dirty = false;
    let done = true;
    let lit = null;
    if (!hq) {
      if (fresh) { use(program('lin', LIN_FS), { uColor: tex.grab.tex[0] }); draw(tex.accum); st.sample = 1; }
      st.progress = 1;
    } else {
      if (!tex.shape) { tex.shape = noise(128, false, gl.RGBA8); tex.fine = noise(32, true, gl.RGBA8); }
      const at = anchored(C.center);
      lit = lights(s, C);
      const u = uniforms(s, C, at, lit, W, H);
      cloudShadow(u, C, at, s);
      const planes = (jit) => {
        planeShadow(C, lit, jit);
        gl.bindVertexArray(tex.vao);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.STENCIL_TEST); gl.depthMask(false);
        u.uPlaneSh = tex.plane; u.uPlaneOn = st.plane ? 1 : 0;
        if (st.plane) { u.uPlaneM = st.plane.m; u.uPlaneBias = st.plane.bias; }
      };
      if (fresh) {
        // the quick picture: the air and clouds at half the resolution
        planes(false);
        u.uSeed = moved ? st.frames % 64 : 0;
        use(program('vol', VOL_FS), { ...u, uSteps: q.preSteps, uLSteps: 3, uASteps: q.preAir });
        draw(tex.vol);
        use(program('comp', COMP_FS), { ...u, uMSteps: 14 });
        draw(tex.accum);
        st.quick = true;
      }
      const resting = st.rest >= 3;
      if (resting) {
        // full pictures, a few tiles a frame: as many as keep a frame at about 30 ms
        const now = performance.now(), took = now - st.lastAt;
        if (took < 400) st.tiles = Math.max(1, Math.min(64, st.tiles * (took > 45 ? 0.7 : took < 26 ? 1.25 : 1)));
        const TW = 512, nx = Math.ceil(W / TW), ny = Math.ceil(H / TW), all = nx * ny;
        const pr = program('full', FULL_FS);
        let left = Math.max(1, Math.round(st.tiles)), bound = -1;
        while (left-- > 0 && st.sample < q.samples) {
          if (st.tile === 0) { planes(true); bound = -1; }
          if (bound !== st.sample) { u.uSeed = st.sample + 1; use(pr, u); bound = st.sample; }
          blendOver(1 / (st.sample + 1));
          gl.enable(gl.SCISSOR_TEST);
          // (from the middle row outwards would be nicer still; rows from the top are fine)
          gl.scissor((st.tile % nx) * TW, H - (Math.floor(st.tile / nx) + 1) * TW, TW, TW);
          draw(tex.accum);
          gl.disable(gl.SCISSOR_TEST);
          gl.disable(gl.BLEND);
          if (++st.tile >= all) { st.tile = 0; st.sample++; }
        }
        st.lastAt = now;
        st.progress = Math.min(1, (st.sample + st.tile / all) / q.samples);
      } else st.lastAt = performance.now();
      done = st.sample >= q.samples;
    }
    // ---- on the screen ----
    const wet = st.camH > s.base + s.thick * 0.6 ? 0 : 1; // (over the clouds it doesn't rain)
    if (s.glow > 0) glow(tex.accum);
    const focus = s.aperture > 0 ? focusOf(s, C) : 1;
    use(program('final', FINAL_FS), {
      uTex: tex.accum.tex[0], uGlowTex: tex.glow[0] && tex.glow[0].tex[0], uGlow: s.glow, uHdr: hq ? 1 : 0, uDepth: tex.grab.depth, uColor: tex.grab.tex[0],
      uCam: C.cam, uD0: C.d0, uDx: C.dx, uDy: C.dy, uAB: C.ab, uZr: zr, uSeed: 0, uPx: [1 / W, 1 / H], uSize: [W, H],
      uAperture: s.aperture * s.aperture * 1.6, uFocus: focus, uPit: 0, ...looks(s), uRain: s.rain * wet, uSnow: s.snow * wet,
      uDrop: lit ? mul(lit.ambTop.map((x, i) => 0.5 * x + 0.5 * lit.ambLow[i]), lit.gain * 1.5) : mul([0.75, 0.8, 0.88], 0.15 + 0.6 * o.light(C.center.lat, C.center.lng).light),
    });
    draw(null);
    st.frames++;
    st.focus = focus;
    if (!done || (moved && hq)) map.triggerRepaint();
    st.done = done && !st.hBusy;
  }
  // What is in focus: the plane, or whatever is at a spot of the picture (read from the depth).
  function focusOf(s, C) {
    if (s.focusAt == null) {
      const p = o.focusPlane(C);
      if (p && p.selected) return Math.max(1, (p.at[0] - C.cam[0]) * (C.vp[3]) + (p.at[1] - C.cam[1]) * C.vp[7] + (p.at[2] - C.cam[2]) * C.vp[11]);
    }
    const [x, y] = s.focusAt || [0.5, 0.5];
    const key = `${st.ref}|${x},${y}`;
    if (st.focusKey !== key) {
      st.focusKey = key;
      // (depth can't be read back directly: one pixel of it drawn as a number)
      if (!tex.spot) tex.spot = target(1, 1, [gl.RGBA32F], gl.NEAREST);
      use(program('spot', `${HEAD}${SCENE}uniform vec2 uAt; out vec4 o; void main() { bool sky; float f = 1e9; for (int i = 0; i < 9; i++) f = min(f, (farAt(uAt + vec2(i % 3 - 1, i / 3 - 1) * uPx * 3.0, sky))); farAt(uAt, sky); o = vec4(sky ? 1e6 : f); }`),
        { uDepth: tex.grab.depth, uAt: [x, 1 - y], uPx: [1 / tex.grab.w, 1 / tex.grab.h], uAB: C.ab, uZr: C.zr, uColor: null, uCam: C.cam, uD0: C.d0, uDx: C.dx, uDy: C.dy, uSeed: 0 });
      draw(tex.spot);
      const b = new Float32Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, b);
      st.spot = b[0] > 0 ? b[0] : 1e6;
    }
    return st.spot;
  }

  return {
    id,
    type: 'custom',
    renderingMode: '3d',
    st, // (FG.view3d.photo.st: js/photo.js reads progress, done and error; the smoke test too)
    onAdd(map) { st.map = map; },
    render(g, args) {
      const s = o.isOn() && o.scene();
      if (!s || st.error) return;
      try {
        if (!st.ready) setup(g);
        frame(st.map, args, s);
      } catch (e) {
        st.error = e.message || String(e);
        console.warn(`photo mode: ${st.error}`);
      }
      o.restoreGl(o.renderer(), st.map);
    },
    grade() {
      const s = o.isOn() && o.scene();
      if (!s || st.error || !st.ready) return;
      try { grade(s); } catch (e) { console.warn(`photo mode: the flight deck's look: ${e.message || e}`); }
      o.restoreGl(o.renderer(), st.map);
    },
    // the scene changed under the picture (tiles came in, a plane's model loaded): start the picture again
    touch() { st.dirty = true; if (st.map && o.isOn()) st.map.triggerRepaint(); },
    // leaving the photo mode: the big pictures go (the noise stays for the next time)
    release() {
      if (!gl) return;
      for (const k of ['accum', 'vol']) { drop(tex[k]); tex[k] = null; }
      dropCopy(tex.grab); dropCopy(tex.pit); tex.grab = tex.pit = null;
      for (const g of tex.glow || []) drop(g);
      if (planeRt) { planeRt.depthTexture.dispose(); planeRt.dispose(); planeRt = null; tex.plane = null; }
      tex.glow = [];
      tex.key = st.ref = st.focusKey = null;
      st.plane = null; st.sample = st.tile = st.progress = 0; st.error = null; st.done = false;
      o.restoreGl(o.renderer(), st.map);
    },
  };
}

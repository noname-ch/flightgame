#!/usr/bin/env node
// Takes the menu's and the missions' pictures in the game itself, in photo mode, and saves them as img/*.webp:
//
//   node tools/pictures.mjs                    all of them
//   node tools/pictures.mjs title,gale         only these
//   node tools/pictures.mjs --try title,gale   small and quick, into img/try/ (to find a good view)
//
// Needs Node 22+ and Chrome (CHROME=/path/to/chrome if it isn't found). It draws on the graphics card where there is one;
// without one (SOFT=1) a picture takes some minutes. Each shot below: the aircraft and where it flies, the photo mode's
// weather, light and look, and the camera: yaw round the plane from behind it (180 = from ahead), pitch (90 = level,
// more = up at it from below), lens in mm, len = how much of the picture's width the plane's length takes.
// img/tycoon.webp is a screenshot of the 2D map: tools/pictures.html?preset=busy&t=140&z=5.35, cut to the part round Zurich.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, end, open, run, setUp, until } from './booth.mjs';

const APPROACH = { gear: 1, conf: 9 }; // (9: as far as its flaps go)
const SEA = { lat: 46.8, lon: 8.2 }; // (over the Alps: only the clouds are seen)
const SHOTS = [
  // the web main menu's background, in high resolution (js/modes.js; the Rust app keeps its own pictures and films)
  { name: 'menu', w: 3840, h: 2160, q: 0.9, type: 'A350-900', livery: 'classic-red', ...SEA, alt: 8200, hdg: 60, bank: 7, wx: 'sea', wxo: { cover: 1 }, light: 'Sunset', yaw: 152, pitch: 89, lens: 34, len: 0.55, pad: { bottom: 0.2, left: 0.2 } },
  // the title and the two cards with the 3D view
  { name: 'title', w: 1920, h: 1080, type: 'A350-900', livery: 'classic-red', ...SEA, alt: 8200, hdg: 60, bank: 7, wx: 'sea', wxo: { cover: 1 }, light: 'Sunset', yaw: 152, pitch: 89, lens: 34, len: 0.42, pad: { bottom: 0.34, left: 0.24 } },
  { name: 'fly', w: 1080, h: 540, type: 'A350-900', ...SEA, alt: 8600, hdg: 236, wx: 'sea', light: 'Golden hour', cam: 'cockpit', lens: 22 },
  { name: 'missions', w: 1080, h: 540, type: 'B777-300ER', livery: 'classic-red', ...SEA, alt: 5200, hdg: 90, bank: -7, ...APPROACH, wx: 'storm', light: 'Golden hour', yaw: 158, pitch: 102, lens: 60, len: 0.62 },
  { name: 'career', w: 1080, h: 540, type: 'DC-3', livery: 'polished', ...SEA, alt: 6800, hdg: 236, bank: 9, gear: 0, conf: 0, wx: 'sea', light: 'Golden hour', yaw: 150, pitch: 87, lens: 60, len: 0.46, pad: { left: 0.12 } },
  // the missions, each with its own aircraft, light and weather
  { name: 'm-woods', type: 'DC-3', livery: 'polished', ...SEA, alt: 4000, hdg: 71, bank: -4, ...APPROACH, wx: 'fair', light: 'Morning', yaw: 150, pitch: 99, lens: 80, len: 0.55 },
  { name: 'm-jungle', type: 'ATR72-600', livery: 'green', ...SEA, alt: 4600, hdg: 42, bank: 5, ...APPROACH, wx: 'rain', light: 'Morning', yaw: 212, pitch: 99, lens: 80, len: 0.55 },
  { name: 'm-supplies', type: 'DC-3', livery: 'polished', ...SEA, alt: 7200, hdg: 251, bank: 10, gear: 0, conf: 0, wx: 'sea', light: 'Sunrise', yaw: 28, pitch: 84, lens: 45, len: 0.42 },
  { name: 'm-school', type: 'A320', livery: 'classic-red', ...SEA, alt: 4200, hdg: 137, bank: 3, ...APPROACH, wx: 'fair', light: 'Morning', yaw: 200, pitch: 99, lens: 80, len: 0.62 },
  { name: 'm-windy', type: 'ATR72-600', livery: 'classic-blue', ...SEA, alt: 4400, hdg: 3, bank: -13, ...APPROACH, wx: 'broken', light: 'Sunset', yaw: 142, pitch: 101, lens: 70, len: 0.55 },
  { name: 'm-madeira', type: 'A320', livery: 'sunset', ...SEA, alt: 4600, hdg: 44, bank: 9, ...APPROACH, wx: 'storm', light: 'Sunset', yaw: 215, pitch: 101, lens: 70, len: 0.55 },
  { name: 'm-gale', type: 'B777-300ER', livery: 'classic-red', ...SEA, alt: 4300, hdg: 107, bank: -9, ...APPROACH, wx: 'storm', wxo: { rain: 0.75, cover: 0.8 }, light: 'Morning', yaw: 200, pitch: 101, lens: 80, len: 0.72, exposure: 0.5 },
  { name: 'm-foehn', type: 'A320', livery: 'classic-blue', ...SEA, alt: 5200, hdg: 261, bank: -14, ...APPROACH, wx: 'high', light: 'Morning', yaw: 140, pitch: 99, lens: 70, len: 0.55 },
  { name: 'm-engadin', type: 'GLOBAL7500', livery: 'classic-red', ...SEA, alt: 4700, hdg: 209, bank: 6, ...APPROACH, wx: 'snow', light: 'Morning', yaw: 212, pitch: 100, lens: 80, len: 0.66, exposure: 0.7 },
  { name: 'm-altiport', type: 'JU52', livery: 'polished', ...SEA, alt: 6800, hdg: 222, bank: 6, ...APPROACH, wx: 'high', light: 'Golden hour', yaw: 148, pitch: 99, lens: 80, len: 0.55 },
  { name: 'm-glider', type: 'A330-200', livery: 'classic-blue', ...SEA, alt: 7600, hdg: 300, bank: -9, gear: 0, conf: 0, wx: 'sea', light: 'Sunrise', yaw: 118, pitch: 85, lens: 45, len: 0.6 },
  { name: 'm-fire', type: 'B737-800', livery: 'classic-red', ...SEA, alt: 4800, hdg: 44, gamma: 9, bank: 12, gear: 0, conf: 1, wx: 'fair', light: 'Golden hour', yaw: 40, pitch: 100, lens: 70, len: 0.55 },
  { name: 'm-fog', type: 'A350-900', livery: 'classic-blue', ...SEA, alt: 5000, hdg: 137, ...APPROACH, wx: 'sea', wxo: { cover: 1, haze: 3 }, light: 'Sunrise', yaw: 205, pitch: 86, lens: 60, len: 0.55, exposure: 0.4 },
  { name: 'm-canyon', type: 'F-15C', ...SEA, alt: 7000, hdg: 200, bank: 62, gear: 0, conf: 0, wx: 'high', light: 'Sunset', yaw: 34, pitch: 102, lens: 60, len: 0.55 },
  { name: 'm-beach', type: 'JU52', livery: 'sunset', ...SEA, alt: 4200, hdg: 88, bank: -3, ...APPROACH, wx: 'fair', light: 'Noon', yaw: 208, pitch: 99, lens: 80, len: 0.55 },
  { name: 'm-barra', type: 'DC-3', livery: 'classic-blue', ...SEA, alt: 3900, hdg: 150, bank: 5, ...APPROACH, wx: 'broken', light: 'Morning', yaw: 206, pitch: 99, lens: 75, len: 0.55 },
  { name: 'm-polar', type: 'B737-800', livery: 'night', ...SEA, alt: 4600, hdg: 105, bank: -5, ...APPROACH, wx: 'snow', light: 'Sunset', yaw: 156, pitch: 100, lens: 75, len: 0.6, exposure: 0.6 },
  { name: 'm-lukla', type: 'JU52', livery: 'classic-red', ...SEA, alt: 9200, hdg: 60, bank: -9, ...APPROACH, wx: 'high', light: 'Morning', yaw: 214, pitch: 98, lens: 75, len: 0.52 },
  { name: 'm-rock', type: 'A320', livery: 'classic-blue', ...SEA, alt: 4300, hdg: 267, bank: -10, ...APPROACH, wx: 'fair', light: 'Golden hour', yaw: 148, pitch: 100, lens: 75, len: 0.58 },
  { name: 'm-typhoon', type: 'B787-9', livery: 'classic-red', ...SEA, alt: 4400, hdg: 83, bank: 10, ...APPROACH, wx: 'storm', wxo: { rain: 1, cover: 1 }, light: 'Sunset', yaw: 158, pitch: 102, lens: 70, len: 0.66, exposure: 0.6 },
  { name: 'm-queens', type: 'A320', livery: 'green', ...SEA, alt: 5400, hdg: 257, bank: 8, ...APPROACH, wx: 'high', light: 'Sunset', yaw: 30, pitch: 96, lens: 60, len: 0.5 },
  { name: 'm-paro', type: 'A320', livery: 'sunset', ...SEA, alt: 9000, hdg: 331, bank: 24, ...APPROACH, wx: 'high', light: 'Morning', yaw: 38, pitch: 88, lens: 55, len: 0.5 },
  { name: 'm-giant', type: 'A380-800', livery: 'classic-blue', ...SEA, alt: 6000, hdg: 23, bank: 7, ...APPROACH, wx: 'broken', light: 'Sunset', yaw: 152, pitch: 98, lens: 60, len: 0.72 },
  { name: 'm-maho', type: 'B747-400', livery: 'classic-red', ...SEA, alt: 3600, hdg: 81, bank: 2, ...APPROACH, wx: 'fair', light: 'Noon', yaw: 168, pitch: 104, lens: 60, len: 0.72 },
  { name: 'm-city', type: 'Q400', livery: 'classic-blue', ...SEA, alt: 4200, hdg: 273, bank: -5, ...APPROACH, wx: 'broken', light: 'Sunset', yaw: 210, pitch: 99, lens: 75, len: 0.58 },
  { name: 'm-jfk', type: 'CONCORDE', livery: 'white', ...SEA, alt: 6800, hdg: 31, bank: -6, gear: 1, conf: 0, wx: 'sea', light: 'Sunset', yaw: 142, pitch: 96, lens: 60, len: 0.68 },
  { name: 'm-machloop', type: 'F-15C', ...SEA, alt: 5200, hdg: 320, bank: -70, gear: 0, conf: 0, wx: 'fair', light: 'Morning', yaw: 28, pitch: 88, lens: 60, len: 0.55 },
];

const args = process.argv.slice(2), quick = args.includes('--try'), only = args.find((a) => !a.startsWith('--'));
const list = only ? SHOTS.filter((s) => only.split(',').some((n) => s.name === n || s.name === `m-${n}`)) : SHOTS;
if (!list.length) { console.error(`No such picture. There are: ${SHOTS.map((s) => s.name).join(', ')}`); process.exit(1); }
const OUT = path.join(ROOT, 'img', quick ? 'try' : '');
fs.mkdirSync(OUT, { recursive: true });
// ---------- the pictures ----------
/* global FG */
await open();
let bad = 0;
for (const s of list) {
  const at = Date.now();
  try {
    const W = s.w || 960, H = s.h || 540, k = quick ? 480 / W : 1;
    await setUp(s, Math.round(W * k), Math.round(H * k));
    // (as many samples as the photo mode takes with a graphics card, a few without one: it only gets less noisy)
    const n = quick ? 1 : process.env.SOFT ? Number(process.env.SOFT) || 6 : 40;
    // (without one all samples in one go: tiles of the map still loading start the picture over with every frame)
    await until((n, soft) => { const st = FG.view3d.photo.st; if (st.error) throw new Error(st.error); if (soft) st.tiles = n * Math.ceil(innerWidth / 512) * Math.ceil(innerHeight / 512); if (st.sample < n) FG.view3d.map.triggerRepaint(); return st.sample >= n; }, process.env.SOFT ? 3600000 : 300000, 'the picture', n, !!process.env.SOFT);
    const [data, small, looks] = await run((q) => new Promise((r) => {
      const m = FG.view3d.map, c = m.getCanvas(), st = FG.pilot.state;
      m.once('render', () => { const o = document.createElement('canvas'); o.width = c.width; o.height = c.height; o.getContext('2d').drawImage(c, 0, 0);
        const t = document.createElement('canvas'); t.width = 240; t.height = 135; const g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(o, o.width * 0.18, o.height * 0.17, o.width * 0.64, o.height * 0.64, 0, 0, 240, 135); // (nearer)
        const file = (x) => x.toDataURL('image/webp', q).split(',')[1]; r([file(o), file(t), `bank ${st.phi}, gear ${st.gear}, flaps ${st.flapPos}, zoom ${m.getZoom().toFixed(2)}, pitch ${m.getPitch().toFixed(0)}`]); });
      m.triggerRepaint();
    }), s.q || 0.82);
    const buf = Buffer.from(data, 'base64');
    fs.writeFileSync(path.join(OUT, `${s.name}.webp`), buf);
    if (/^m-/.test(s.name)) fs.writeFileSync(path.join(OUT, `${s.name.replace('m-', 's-')}.webp`), Buffer.from(small, 'base64')); // (for the list)
    console.log(`· ${s.name}: ${(buf.length / 1024).toFixed(0)} kB, ${((Date.now() - at) / 1000).toFixed(0)} s (${looks})`);
  } catch (e) { bad++; console.log(`✗ ${s.name}: ${e.message.split('\n')[0]}`); }
}
end(bad ? 1 : 0);

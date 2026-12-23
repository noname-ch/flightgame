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
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const APPROACH = { gear: 1, conf: 9 }; // (9: as far as its flaps go)
const SEA = { lat: 46.8, lon: 8.2 }; // (over the Alps: only the clouds are seen)
const SHOTS = [
  // the title and the two cards with the 3D view
  { name: 'title', w: 1920, h: 1080, type: 'A350-900', livery: 'classic-red', ...SEA, alt: 8200, hdg: 60, bank: 7, wx: 'sea', wxo: { cover: 1 }, light: 'Sunset', yaw: 152, pitch: 89, lens: 34, len: 0.42, pad: { bottom: 0.34, left: 0.24 } },
  { name: 'fly', w: 1080, h: 540, type: 'A350-900', ...SEA, alt: 8600, hdg: 236, wx: 'sea', light: 'Golden hour', cam: 'cockpit', lens: 22 },
  { name: 'missions', w: 1080, h: 540, type: 'B777-300ER', livery: 'classic-red', ...SEA, alt: 5200, hdg: 90, bank: -7, ...APPROACH, wx: 'storm', light: 'Golden hour', yaw: 158, pitch: 102, lens: 60, len: 0.62 },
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
];

const args = process.argv.slice(2), quick = args.includes('--try'), only = args.find((a) => !a.startsWith('--'));
const list = only ? SHOTS.filter((s) => only.split(',').some((n) => s.name === n || s.name === `m-${n}`)) : SHOTS;
if (!list.length) { console.error(`No such picture. There are: ${SHOTS.map((s) => s.name).join(', ')}`); process.exit(1); }
const OUT = path.join(ROOT, 'img', quick ? 'try' : '');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- a server and headless Chrome (as in tools/smoke.mjs) ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary' };
const server = http.createServer((req, res) => {
  const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => (err ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data)));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const which = (n) => { try { return execFileSync('which', [n], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; } };
const bin = process.env.CHROME || ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map(which).find(Boolean);
if (!bin) { console.error('No Chrome or Chromium found (set CHROME=/path/to/chrome)'); process.exit(1); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-pictures-'));
const chrome = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--mute-audio', '--window-size=1920,1080',
  ...(process.env.SOFT ? ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-gpu', '--ignore-gpu-blocklist']), 'about:blank'],
{ stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, XDG_CONFIG_HOME: profile } });
const end = (code) => { chrome.kill('SIGKILL'); server.close(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* left for the OS */ } process.exit(code); };
const ws = new WebSocket(await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\S+)/); if (m) resolve(m[1]); });
  chrome.on('exit', (code) => reject(new Error(`Chrome exited (${code})`)));
}));
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let nextId = 1, session;
const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data), p = pending.get(m.id); if (p) { pending.delete(m.id); if (m.error) p[1](new Error(m.error.message)); else p[0](m.result); } });
const cmd = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, [resolve, reject]); ws.send(JSON.stringify({ id, method, params, sessionId: session })); });
const { targetId } = await cmd('Target.createTarget', { url: 'about:blank' });
session = (await cmd('Target.attachToTarget', { targetId, flatten: true })).sessionId;
await cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
async function run(fn, ...a) {
  const r = await cmd('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text);
  return r.result.value;
}
async function until(fn, ms, what, ...a) {
  for (const stop = Date.now() + ms; Date.now() < stop; await sleep(200)) if (await run(fn, ...a).catch(() => false)) return;
  throw new Error(`timed out waiting for ${what}`);
}

// ---------- the pictures ----------
/* global FG */
await cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?play=fly` });
await until(() => FG.pilot && FG.flySelect && FG.photo && FG.cockpit3d && FG.view3d.ready, 120000, 'the flying page');
let bad = 0;
for (const s of list) {
  const at = Date.now();
  try {
    const W = s.w || 960, H = s.h || 540, k = quick ? 480 / W : 1;
    await cmd('Emulation.setDeviceMetricsOverride', { width: Math.round(W * k), height: Math.round(H * k), deviceScaleFactor: 1, mobile: false });
    await run((s) => {
      if (FG.photo.active) FG.photo.close();
      if (FG.pilot.active) FG.pilot.stop();
      FG.view3d.map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
      FG.flySelect.livery(s.livery || null);
      const start = document.getElementById('pilot-start'); if (start) start.remove();
      FG.pilot.start({ type: s.type, mode: 'takeover', crz: 300, state: { lat: s.lat, lon: s.lon, heading: s.hdg, altFt: s.alt, fieldFt: 0, speedKmh: (s.kt || (s.gear ? 150 : 270)) * 1.852, phase: 'cruise', lever: 0.6 } });
    }, s);
    await until(() => FG.pilot.active && !FG.pilot.state.loading, 90000, 'the flight');
    await run(() => { FG.pilot.state.paused = false; });
    await sleep(2500);
    // (how it hangs in the air; then the world stops)
    await run((s) => {
      const st = FG.pilot.state, conf = Math.min(s.conf || 0, FG.pilot.confs().length - 1);
      Object.assign(st, { paused: true, phi: s.bank || 0, gamma: ((s.gamma || 0) * Math.PI) / 180, alpha: s.gear ? 5 : 2.5, gearDown: !!s.gear || st.spec.gear === 'fixed', gear: s.gear || st.spec.gear === 'fixed' ? 1 : 0, conf, flapPos: conf });
      FG.view3d.pilotCam(s.cam || 'chase');
    }, s);
    await sleep(1500);
    await run(() => FG.photo.open());
    await until(() => FG.photo.active, 60000, 'photo mode');
    await run((s, W, H) => {
      const F = FG.photo, v = FG.view3d, m = v.map;
      F.setWeather(s.wx);
      Object.assign(F.own.wx, s.wxo);
      { F.own.lens = s.lens; m.setVerticalFieldOfView((2 * Math.atan(12 / s.lens) * 180) / Math.PI); }
      if (!s.cam) {
        v.orbit.yaw = s.yaw; v.orbit.pitch = s.pitch;
        // (as near as makes the plane that long in the picture, seen from the side)
        const long = (FG.data.looks[s.type] || {}).len || 40;
        m.setZoom(Math.log2((40075016 * Math.cos((s.lat * Math.PI) / 180) * s.len * W) / (512 * long)));
        if (s.pad) m.setPadding({ top: (s.pad.top || 0) * H, bottom: (s.pad.bottom || 0) * H, left: (s.pad.left || 0) * W, right: (s.pad.right || 0) * W });
      }
      Object.assign(F.s, { quality: 'high', look: s.look || 'natural', vignette: 0.1, exposure: s.exposure || 0 });
      F.light(s.light);
      F.set('quality', 'high');
    }, s, Math.round(W * k), Math.round(H * k));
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

// What tools/pictures.mjs and tools/videos.mjs share: the game in headless Chrome, and a shot set up in its photo mode.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- a server and headless Chrome (as in tools/smoke.mjs) ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary' };
const server = http.createServer((req, res) => {
  const file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => (err ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data)));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
export const which = (n) => { try { return execFileSync('which', [n], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; } };
const bin = process.env.CHROME || ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map(which).find(Boolean);
if (!bin) { console.error('No Chrome or Chromium found (set CHROME=/path/to/chrome)'); process.exit(1); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-pictures-'));
const chrome = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--mute-audio', '--window-size=1920,1080',
  ...(process.env.SOFT ? ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--enable-gpu', '--ignore-gpu-blocklist']), 'about:blank'],
{ stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, XDG_CONFIG_HOME: profile } });
export const end = (code) => { chrome.kill('SIGKILL'); server.close(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* left for the OS */ } process.exit(code); };
const ws = new WebSocket(await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\S+)/); if (m) resolve(m[1]); });
  chrome.on('exit', (code) => reject(new Error(`Chrome exited (${code})`)));
}));
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let nextId = 1, session;
const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data), p = pending.get(m.id); if (p) { pending.delete(m.id); if (m.error) p[1](new Error(m.error.message)); else p[0](m.result); } });
export const cmd = (method, params = {}) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, [resolve, reject]); ws.send(JSON.stringify({ id, method, params, sessionId: session })); });
const { targetId } = await cmd('Target.createTarget', { url: 'about:blank' });
session = (await cmd('Target.attachToTarget', { targetId, flatten: true })).sessionId;
await cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
export async function run(fn, ...a) {
  const r = await cmd('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text);
  return r.result.value;
}
export async function until(fn, ms, what, ...a) {
  for (const stop = Date.now() + ms; Date.now() < stop; await sleep(200)) if (await run(fn, ...a).catch(() => false)) return;
  throw new Error(`timed out waiting for ${what}`);
}

/* global FG */
export async function open() {
  await cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?play=fly` });
  await until(() => FG.pilot && FG.flySelect && FG.photo && FG.cockpit3d && FG.view3d.ready, 120000, 'the flying page');
}

// The shot's aircraft in the air, the photo mode open on it, its weather, light and camera set. W, H: the picture's size.
export async function setUp(s, W, H) {
  await cmd('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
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
  }, s, W, H);
}

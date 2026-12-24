#!/usr/bin/env node
// Smoke test for Fly it yourself: serves the game, loads ?play=fly in
// headless Chrome and flies: the start screen, an A350 lined up at Zurich (TOGA, the keys are the plane's, its 3D
// cockpit, a checkpoint, Esc menu, leave), then each of the twenty-two types starts and spools up; the cockpit sounds (muted). Fails on any script
// error, console.error or missing file of our own.
//
//   node fly/test/smoke.mjs            (needs Node 22+ and Chrome or Chromium; CHROME=/path overrides)

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..'); // (the game's folder)
const MAX_RUN_MS = 9 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const warnings = [];

// ---------- static server on a free port ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webp': 'image/webp', '.glb': 'model/gltf-binary' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (file.endsWith('/')) file += 'index.html';
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

// ---------- headless Chrome ----------
function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try { return execFileSync('which', [name], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* next */ }
  }
  throw new Error('No Chrome or Chromium found (set CHROME=/path/to/chrome)');
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-fly-smoke-'));
const chrome = spawn(findChrome(), [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
  '--no-sandbox', '--window-size=1400,900',
  // on a desktop the real graphics chip (the hand-flown plane steps once a frame: software 3D draws about one a second
  // and sometimes none for a minute); elsewhere (CI, SOFT3D=1) software
  ...(!process.env.SOFT3D && (process.env.WAYLAND_DISPLAY || process.env.DISPLAY)
    ? ['--enable-gpu', '--use-angle=gl-egl', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
  '--autoplay-policy=no-user-gesture-required', // (the aircraft sounds start without a real click)
  '--mute-audio', // (... and are measured, not heard: the meter and spectrum still work)
  'about:blank',
], {
  stdio: ['ignore', 'ignore', 'pipe'],
  // (not the user's ~/.config/chromium-flags.conf, which Arch's chromium reads: Omarchy's extensions and Wayland flags
  // there made the page hidden after the start, so the game drew nothing and half the steps failed)
  env: { ...process.env, XDG_CONFIG_HOME: profile },
});
const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\S+)/);
    if (m) resolve(m[1]);
  });
  chrome.on('exit', (code) => reject(new Error(`Chrome exited (${code}) before it was ready`)));
});

let finished = false;
function finish(code) {
  if (finished) return;
  finished = true;
  chrome.kill('SIGKILL');
  server.close();
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Chrome still writing: left for the OS */ }
  process.exit(code);
}
setTimeout(() => { console.error(`✗ smoke test took longer than ${MAX_RUN_MS / 60000} min`); finish(1); }, MAX_RUN_MS).unref();

// ---------- DevTools protocol ----------
const browser = new WebSocket(wsUrl);
await new Promise((r) => browser.addEventListener('open', r, { once: true }));
let nextId = 1;
const pending = new Map();
const handlers = [];
browser.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
  } else if (msg.method) for (const h of handlers) h(msg);
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  browser.send(JSON.stringify({ id, method, params, sessionId }));
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const cmd = (method, params) => send(method, params, sessionId);

const ours = (url) => url && url.startsWith(ORIGIN);
const where = (st) => {
  const f = st && st.callFrames && st.callFrames[0];
  return f ? ` (${f.url.replace(ORIGIN, '')}:${f.lineNumber + 1})` : '';
};
const requests = new Map();
handlers.push((msg) => {
  if (msg.sessionId !== sessionId) return;
  const p = msg.params;
  switch (msg.method) {
    case 'Runtime.exceptionThrown': {
      const d = p.exceptionDetails;
      const text = (d.exception && d.exception.description) || d.text;
      const url = d.url || (d.stackTrace && d.stackTrace.callFrames[0] && d.stackTrace.callFrames[0].url) || '';
      // A script from a CDN failing is the network's fault; ours failing is a bug.
      if (url && !ours(url) && !text.includes(ORIGIN)) warnings.push(`script error in ${url}: ${text.split('\n')[0]}`);
      else errors.push(`exception: ${text}`);
      break;
    }
    case 'Runtime.consoleAPICalled':
      if (p.type === 'error' || p.type === 'assert') {
        const text = p.args.map((a) => a.value ?? a.description ?? '').join(' ');
        // (a map tile that did not come is the network's fault, not ours)
        if (/AJAXError: .*https?:\/\/(?!127\.0\.0\.1)/.test(text)) { warnings.push(`map tile: ${text.split('\n')[0]}`); break; }
        // (a map error object logged without its message: MapLibre's minified AJAXError and the like)
        if (/^[A-Za-z]{1,3}$/.test(text.trim())) { warnings.push(`map error: ${text}`); break; }
        // (a terrain tile the leveller could not download: the network again)
        // (or a satellite picture or terrain tile through the prepared scenery's cache, the game's js/scenery.js)
        if (/^TypeError: Failed to fetch\s+at (protocol|cachedFetch) \(\S*(flatground|scenery)\.js/.test(text)) { warnings.push('terrain tile did not download'); break; }
        if (/^Error: satellite tile \d+/.test(text)) { warnings.push(`map tile: ${text.split('\n')[0]}`); break; }
        errors.push(`console.${p.type}: ${text}${where(p.stackTrace)}`);
      }
      break;
    case 'Network.requestWillBeSent': requests.set(p.requestId, p.request.url); break;
    case 'Network.responseReceived':
      // (the airport editor asks whether ./play.sh's server is there: not on a plain server)
      if (ours(p.response.url) && p.response.status >= 400 && !/\/__(fixes|checks|bugs)\b/.test(p.response.url)) errors.push(`HTTP ${p.response.status}: ${p.response.url.replace(ORIGIN, '')}`);
      break;
    case 'Network.loadingFailed': {
      const url = requests.get(p.requestId) || '?';
      if (p.canceled) break;
      if (ours(url)) errors.push(`failed to load ${url.replace(ORIGIN, '')}: ${p.errorText}`);
      else if (p.type === 'Script') warnings.push(`could not load ${url}: ${p.errorText}`);
      break;
    }
  }
});
await cmd('Runtime.enable');
await cmd('Network.enable');
await cmd('Page.enable');
// (headless Chrome here marks the page hidden after a while: the game then stops its sound, and the sound steps hung)
await cmd('Emulation.setFocusEmulationEnabled', { enabled: true });

async function evaluate(fn, ...args) {
  const r = await cmd('Runtime.evaluate', {
    expression: `(() => { const G = window.FG && FG.game; return (${fn})(...${JSON.stringify(args)}); })()`, awaitPromise: true, returnByValue: true,
  });
  if (r.exceptionDetails) throw new Error(`in page: ${(r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text}`);
  return r.result.value;
}
async function waitFor(fn, ms, what, ...args) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await evaluate(fn, ...args).catch(() => false)) return true;
    await sleep(250);
  }
  if (what) throw new Error(`timed out waiting for ${what}`);
  return false;
}
const key = (k) => evaluate((k) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })), k);
const step = (s) => console.log(`· ${s}`);

// ---------- the test ----------
try {
  step(`loading ${ORIGIN}/?play=fly&from=ZRH`);
  await cmd('Page.navigate', { url: `${ORIGIN}/?play=fly&from=ZRH` });
  await waitFor(() => window.FG && FG.pilot && FG.view3d && FG.view3d.map && FG.game.state, 90000, 'the fly page with its 3D view');
  await waitFor(() => !!document.getElementById('pilot-start'), 20000, 'the start screen');
  step('the start screen opened by itself; the game\'s save is never written (src/guard.js)');
  if (await evaluate(() => FG.game.save() !== false)) errors.push('FG.game.save wrote the save (src/guard.js)');

  step('start screen: a gallery of every type, airport search, runways at ZRH, start modes, livery, time and wind');
  const ss = await evaluate(() => {
    const el = document.getElementById('pilot-start');
    const q = (s) => el.querySelector(s);
    const out = { cards: el.querySelectorAll('.fs-plane').length, types: Object.keys(FG.pilot.types).length, rw: el.querySelectorAll('[data-rw]').length,
      map: !!q('.fs-map .leaflet-pane'), livs: q('#fs-livery').options.length, go: !!q('[data-ps=go]') };
    q('[data-fs-group=props]').click();
    out.props = el.querySelectorAll('.fs-plane').length;
    q('[data-fs-group=all]').click();
    const ap = q('#ps-ap'); ap.value = 'genev'; ap.dispatchEvent(new Event('input', { bubbles: true }));
    out.suggest = [...el.querySelectorAll('#fs-suggest [data-ap]')].map((b) => b.dataset.ap);
    const gva = q('#fs-suggest [data-ap=GVA]'); if (gva) gva.click();
    out.gvaRw = el.querySelectorAll('[data-rw]').length;
    q('[data-type="A350-900"]').click();
    q('[data-wind=set]').click();
    const f = q('#fs-wfrom'), k = q('#fs-wkt'); f.value = '270'; k.value = '20'; k.dispatchEvent(new Event('input', { bubbles: true }));
    q('[data-time=day]').click();
    out.clock = q('#fs-clock').textContent;
    out.xwind = q('#fs-xwind').textContent;
    return out;
  });
  if (ss.cards !== ss.types || ss.cards < 18 || !ss.rw || !ss.map || ss.livs < 2 || !ss.go) errors.push(`start screen: ${JSON.stringify(ss)}`);
  if (!(ss.props > 0 && ss.props < ss.cards)) errors.push(`start screen: the Propellers filter shows ${ss.props} of ${ss.cards}`);
  if (!ss.suggest.includes('GVA') || !ss.gvaRw) errors.push(`start screen: searching "genev" did not find Geneva and its runways: ${JSON.stringify(ss)}`);
  if (!/^12:00 local at GVA/.test(ss.clock) || !/crosswind/.test(ss.xwind)) errors.push(`start screen: time or wind not shown: ${JSON.stringify(ss)}`);
  step('start screen: Scenery → Prepare an area opens the game\'s picker round the airport, Esc closes it');
  const sc = await evaluate(() => {
    const b = document.querySelector('#pilot-start [data-fs-scenery]');
    if (!b || !FG.scenery) return { err: `button ${!!b}, FG.scenery ${!!FG.scenery}` };
    b.click();
    const side = document.querySelector('#scenery .sc-side');
    const out = { open: !!side, round: !!(side && side.querySelector('[data-sc=km]')), est: side ? (side.textContent.match(/([\d,']+) files/) || [])[1] : null };
    document.querySelector('#scenery').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    out.closed = !document.querySelector('#scenery');
    out.startStill = !!document.getElementById('pilot-start');
    return out;
  });
  if (sc.err || !sc.open || !sc.round || !sc.est || !sc.closed || !sc.startStill) errors.push(`start screen: prepare scenery: ${JSON.stringify(sc)}`);
  await evaluate(() => document.querySelector('#pilot-start [data-ps=go]').click());
  await waitFor(() => FG.pilot.active && !FG.pilot.state.loading, 20000, 'the A350 from the start screen');
  await sleep(1500);
  const started = await evaluate(() => {
    const s = FG.pilot.state, a = G.airportByCode.GVA;
    const lt = ((Math.floor(G.localTime('GVA', FG.ui.time)) % 1440) + 1440) % 1440;
    return { type: FG.pilot.type, near: G.distanceKm(s, a) < 5, wind: s.wind && Math.round(s.wind.kt), from: s.wind && s.wind.from, lt, gone: !document.getElementById('pilot-start') };
  });
  if (started.type !== 'A350-900' || !started.near || started.wind !== 20 || started.from !== 270 || Math.abs(started.lt - 720) > 10 || !started.gone) errors.push(`start screen: the flight did not start as picked: ${JSON.stringify(started)}`);
  // in the air the wind moves the plane: 900 m up, nose north at 130 m/s, a 20 kt west wind makes the track ~4.5° (headless
  // frames are slow, so the track, not the distance, is what to check)
  const drift = await evaluate(async () => {
    const s = FG.pilot.state;
    Object.assign(s, { onGround: false, h: s.groundH + 900, V: 130, gamma: 0, psi: 0, theta: 3, alpha: 3, lever: 0.86, gearDown: false, gear: 0 });
    const lon0 = s.lon;
    await new Promise((r) => setTimeout(r, 2500));
    return { east: (s.lon - lon0) * 111320 * Math.cos(s.lat * Math.PI / 180), track: s.track };
  });
  if (!(drift.east > 0.5) || !(drift.track > 3 && drift.track < 7)) errors.push(`wind: a 270° wind did not drift the plane east: ${JSON.stringify(drift)}`);
  await evaluate(() => FG.pilot.stop());
  await waitFor(() => !!document.getElementById('pilot-start'), 5000, 'the start screen again after leaving');
  await evaluate(() => { const el = document.getElementById('pilot-start'); el.querySelector('[data-wind=game]').click(); el.querySelector('[data-ps=no]').click(); });

    step('fly it yourself (P): an A350 lined up at Zurich, TOGA spools the engines, the keys are the plane\'s, its 3D cockpit, a checkpoint goes back, the touch controls, photo mode, Esc opens its menu, Q leaves');
    await evaluate(() => {
      const r = G.airportRunways('ZRH')[0];
      const course = G.bearing({ lat: r[0], lon: r[1] }, { lat: r[2], lon: r[3] });
      FG.pilot.start({ type: 'A350-900', mode: 'runway', end: { code: 'ZRH', lat: r[0], lon: r[1], far: [r[2], r[3]], course, len: G.runwayLength(r), width: 45, name: 'T' } });
    });
    {
      await waitFor(() => FG.pilot.active && !FG.pilot.state.loading, 20000, 'the hand-flown A350 to be ready');
      const speed0 = await evaluate(() => FG.ui.speed);
      await key('4');
      await key('ArrowRight'); // (the plane's now: not the game's speed key)
      await waitFor(() => FG.pilot.state.n1[0] > 30, 30000);
      const fl = await evaluate(() => ({ n1: FG.pilot.state.n1[0], lever: FG.pilot.state.lever, follow: FG.view3d.follow, drawn: !!FG.view3d.pilotE, speed: FG.ui.speed, hud: !document.getElementById('pilot-hud').hidden }));
      if (!(fl.n1 > 30) || fl.lever !== 1 || !fl.follow || !fl.drawn || !fl.hud) errors.push(`fly it yourself: ${JSON.stringify(fl)}`);
      if (fl.speed !== speed0) errors.push('fly it yourself: → changed the game speed while flying');
      // the A350's 3D flight deck round the cockpit camera (js/cockpit3d.js): built, its screens painted, the head turns
      await evaluate(() => { FG.pilot.state.cam = 'cockpit'; FG.view3d.pilotCam('cockpit'); });
      const deck = await waitFor(() => FG.cockpit3d && FG.cockpit3d.pit && FG.cockpit3d.pit.screens.length >= 7, 20000);
      if (!deck) errors.push('fly it yourself: the A350\'s 3D cockpit was not drawn in the cockpit camera');
      else {
        const pit = await evaluate(() => {
          const sc = FG.cockpit3d.pit.screens.find((x) => x.kind === 'pfdnd-c');
          const px = sc.ctx.getImageData(sc.cv.width * 0.25, sc.cv.height * 0.45, 1, 1).data; // (the PFD's sky or ground)
          const charm = FG.cockpit3d.pit.windowCharm;
          const projected = charm && FG.cockpit3d.project(charm.pendant.getWorldPosition(charm.direction.clone()).toArray());
          const state = FG.pilot.state;
          const original = state.touch;
          const rest = FG.pilot.windowCharm();
          const kick = (fpm) => {
            state.touch = { fpm, charmAge: 0.08 };
            return Math.hypot(...FG.pilot.windowCharm().map((v, i) => v - rest[i]));
          };
          const reacts = kick(-600) > 3 * kick(-120);
          state.touch = original;
          FG.view3d.look.yaw = -60; // (a drag turns the head)
          return { lit: px[0] + px[1] + px[2] > 60, eye: FG.pilot.LOOK_DOWN, projected, reacts };
        });
        if (!pit.lit) errors.push(`fly it yourself: the cockpit's PFD screen stayed blank: ${JSON.stringify(pit)}`);
        if (!pit.projected?.every((v) => Math.abs(v) < 1) || !pit.reacts) errors.push(`fly it yourself: the windshield charm was out of view or did not react to touchdown: ${JSON.stringify(pit)}`);
        await evaluate(() => { FG.view3d.look.yaw = 0; FG.pilot.state.cam = 'chase'; FG.view3d.pilotCam('chase'); });
      }
      // checkpoint: Z keeps the flight, Backspace puts it back there (paused), even after a crash
      await key('z');
      await evaluate(() => { const s = FG.pilot.state; s.lever = 0; s.crashed = 'test'; s.lat += 0.01; });
      await key('Backspace');
      const ck = await evaluate(() => { const s = FG.pilot.state; return { lever: s.lever, crashed: s.crashed, paused: s.paused, moved: !!s.ck && s.lat === s.ck.state.lat }; });
      if (ck.lever !== 1 || ck.crashed || !ck.paused || !ck.moved) errors.push(`fly it yourself: Backspace did not go back to the checkpoint: ${JSON.stringify(ck)}`);
      await key('p');
      // touch controls (src/touch.js, phones): the thrust lever, a button presses the plane's key, the stick, off again
      {
        const tc = await evaluate(async () => {
          FG.touch.set(true);
          await new Promise((r) => setTimeout(r, 400));
          const s = FG.pilot.state, ui = document.getElementById('touch-ui');
          const out = { shown: !!ui && !ui.hidden && document.body.classList.contains('fly-touch') };
          FG.pilot.setLever(0.86); out.lever = s.lever;
          const c0 = s.conf; ui.querySelector('[data-tc=flapdn]').click(); out.flap = s.conf - c0;
          ui.querySelector('[data-tc=flapup]').click();
          Object.assign(FG.touch.stick, { id: 99, x: 0, y: 1 }); out.pitch = FG.touch.input().pitch;
          Object.assign(FG.touch.stick, { id: null, x: 0, y: 0 });
          FG.touch.set(false); localStorage.removeItem('flightgame.fly.touch');
          await new Promise((r) => setTimeout(r, 300));
          out.off = ui.hidden && !document.body.classList.contains('fly-touch');
          FG.pilot.setLever(1);
          return out;
        });
        if (!tc.shown || tc.lever !== 0.86 || tc.flap !== 1 || !(tc.pitch > 0.9) || !tc.off) errors.push(`touch controls: ${JSON.stringify(tc)}`);
      }
      // photo mode (F9, the game's js/photo.js): the flight waits, the plane's keys do nothing, the cockpit is a camera,
      // Esc only closes it (not also the flight's menu) and the flight goes on
      {
        const px = await evaluate(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          const press = (k) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
          const s = FG.pilot.state, m = FG.view3d.map, P = FG.photo, ratio = m.getPixelRatio();
          const now = () => ({ lat: s.lat, h: s.h, V: s.V, lever: s.lever, gear: s.gearDown, paused: s.paused, cam: FG.view3d.cam, fov: Math.round(m.getVerticalFieldOfView()) });
          m.setPixelRatio(0.25); // (a software renderer draws it here)
          P.noSave = true;
          P.s.quality = 'game';
          const before = now();
          press('F9');
          await wait(600);
          const at = now();
          const out = { open: P.active, before, hud: getComputedStyle(document.getElementById('pilot-hud')).display };
          press('g'); press('1');
          P.setCamera('cockpit');
          await wait(1500);
          const then = now();
          out.deck = then.cam;
          out.held = then.lat === at.lat && then.h === at.h && then.V === at.V && then.lever === at.lever && then.gear === at.gear && then.paused;
          out.error = FG.view3d.photo.st.error;
          press('Escape');
          await wait(300);
          m.setPixelRatio(ratio);
          P.noSave = false;
          return { ...out, closed: !P.active, menu: !!document.getElementById('pilot-menu'), after: now() };
        });
        const { before: b, after: a } = px;
        if (!px.open || px.hud !== 'none' || !px.held || px.error || px.deck !== 'cockpit') errors.push(`photo mode while flying: ${JSON.stringify(px)}`);
        if (!px.closed || px.menu || a.paused !== b.paused || a.cam !== b.cam || a.fov !== b.fov) errors.push(`photo mode while flying: not as it was afterwards: ${JSON.stringify(px)}`);
      }
      // Esc: the flight's own menu (the flight waits), Esc again resumes, Q from the menu leaves
      await key('Escape');
      const pm = await evaluate(() => ({ active: FG.pilot.active, menu: !!document.getElementById('pilot-menu'), paused: FG.pilot.state.menu, game: !document.getElementById('menu').hidden }));
      if (!pm.active || !pm.menu || !pm.paused || pm.game) errors.push(`fly it yourself: Esc did not open the flight's menu: ${JSON.stringify(pm)}`);
      await key('Escape');
      if (await evaluate(() => !!document.getElementById('pilot-menu') || !FG.pilot.active)) errors.push('fly it yourself: Esc did not resume the flight');
      await key('Escape'); await key('q');
      const off = await evaluate(() => ({ active: FG.pilot.active, drawn: !!FG.view3d.pilotE, menu: !document.getElementById('menu').hidden, pm: !!document.getElementById('pilot-menu') }));
      if (off.active || off.menu || off.pm) errors.push(`fly it yourself: Esc, Q did not just leave the plane: ${JSON.stringify(off)}`);
      // crashes (src/pilot.js wingStrike, crash): an A320 on the runway, put where it hits, stepped by hand
      step('crashes: a wing strike tears the tip off and the pod strike kills that engine; a hard impact breaks the fuselage and burns; a fast dive goes up in a fireball');
      const startA320 = () => evaluate(() => {
        if (FG.pilot.active) FG.pilot.stop();
        const el = document.getElementById('pilot-start');
        if (el && el.querySelector('[data-ps=no]')) el.querySelector('[data-ps=no]').click();
        const r = G.airportRunways('ZRH')[0];
        const course = G.bearing({ lat: r[0], lon: r[1] }, { lat: r[2], lon: r[3] });
        FG.pilot.start({ type: 'A320', mode: 'runway', end: { code: 'ZRH', lat: r[0], lon: r[1], far: [r[2], r[3]], course, len: G.runwayLength(r), width: 45, name: 'T' } });
      });
      const crashCase = async (set, steps) => {
        await startA320();
        await waitFor(() => FG.pilot.active && !FG.pilot.state.loading, 20000, 'the A320 for the crash step');
        return evaluate((set, steps) => {
          const s = FG.pilot.state;
          Object.assign(s, set, { onGround: false, h: s.groundH + set.h });
          for (let i = 0; i < steps; i++) FG.pilot.step(0.02);
          return { crashed: s.crashed, cut: s.dmg.cut, pod: s.dmg.pod, body: s.dmg.body, gone: s.gone, belly: s.belly,
            pieces: s.pieces.map((q) => q.part.kind), blasts: G.blasts.filter((b) => b.id === 'fly').map((b) => b.kind || 'boom') };
        }, set, steps);
      };
      const strike = await crashCase({ h: 0.2, V: 72, gamma: 0, theta: 4, alpha: 4, phi: 16, p: 0, lever: 0.5, gearDown: true, gear: 1 }, 3);
      if (strike.crashed || !(strike.cut[1] > 0.5) || !strike.pod.length) errors.push(`crashes: a 16° wing strike did not tear the tip off and strike the pod: ${JSON.stringify(strike)}`);
      const hard = await crashCase({ h: 3, V: 78, gamma: -0.2, theta: -1, alpha: 4, phi: 0, lever: 0.3, gearDown: true, gear: 1 }, 300);
      if (!hard.crashed || !hard.body[1] || !hard.belly || !hard.pieces.includes('body') || !hard.blasts.includes('boom')) errors.push(`crashes: hitting at 3000 ft/min did not break the fuselage: ${JSON.stringify(hard)}`);
      const dive = await crashCase({ h: 40, V: 120, gamma: -0.35, theta: -18, alpha: 2, phi: 0, lever: 0.8, gearDown: false, gear: 0 }, 300);
      if (!dive.gone || !dive.blasts.includes('pool') || dive.pieces.length < 2) errors.push(`crashes: a fast dive into the ground did not go up in a fireball: ${JSON.stringify(dive)}`);
      await evaluate(() => { FG.pilot.stop(); const el = document.getElementById('pilot-start'); if (el && el.querySelector('[data-ps=no]')) el.querySelector('[data-ps=no]').click(); });
      // replays (src/replay.js, src/flights.js): an A320 flown for a minute and crashed, watched again
      step('replay: F10 plays the flight just flown: the timeline with its events, pause, speed, every camera, the plane where it was then; back to the flight as it was; kept in the list, played from there, saved, renamed, deleted');
      await startA320();
      await waitFor(() => FG.pilot.active && !FG.pilot.state.loading, 20000, 'the A320 for the replay step');
      const flown = await evaluate(() => {
        const s = FG.pilot.state, hud = document.getElementById('pilot-hud');
        hud.hidden = true; // (drawing each step would take minutes here)
        Object.assign(s, { onGround: false, h: s.groundH + 900, V: 120, gamma: 0, theta: 4, alpha: 4, lever: 0.6, gearDown: true, gear: 1 });
        const fly = (n, k) => { for (let i = 0; i < n; i++) { if (k) k(i); FG.pilot.step(1 / 30); } };
        fly(300); s.gearDown = false; fly(300); s.phi = 25; fly(300);
        const at = { t: FG.replay.now, lat: s.lat, lon: s.lon, h: s.h, psi: s.psi, phi: s.phi, V: s.V };
        fly(300); Object.assign(s, { h: s.groundH + 60, gamma: -0.3, theta: -15 }); fly(200);
        hud.hidden = false;
        return { at, crashed: s.crashed, now: FG.replay.now, kinds: FG.replay.live.events.map((e) => e.k), n: FG.replay.live.n, pieces: FG.replay.live.pieces.length };
      });
      if (!flown.crashed || !flown.kinds.includes('gear') || !flown.kinds.includes('crash') || flown.n < 200 || !flown.pieces) errors.push(`replay: the flight was not recorded: ${JSON.stringify(flown)}`);
      await key('F10');
      const seen = await evaluate(async (at) => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms)), s = FG.pilot.state, R = FG.replay, q = (x) => document.querySelector(`#replay ${x}`);
        const out = { on: !!R.on, marks: document.querySelectorAll('#replay .rp-ev').length, crash: !!q('.rp-ev.crash'), speeds: document.querySelectorAll('#replay [data-speed]').length };
        if (!out.on) return out;
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); // (pause)
        R.go(at.t); FG.pilot.step(0);
        const t0 = R.on.t; await wait(500); out.stood = R.on.t === t0 && !R.on.playing;
        out.off = { m: G.distanceKm(at, s) * 1000, h: Math.abs(s.h - at.h), psi: Math.abs(s.psi - at.psi), phi: Math.abs(s.phi - at.phi), V: Math.abs(s.V - at.V) };
        out.cams = ['cockpit', 'wing', 'flyby', 'spot', 'chase'].map((c) => { R.camera(c); return s.cam === c && FG.view3d.cam === c; });
        R.speed(8); await wait(100); const a = R.on.t; await wait(900); out.ran = R.on.t - a;
        R.go(R.on.r.time); FG.pilot.step(0); out.end = { crashed: !!s.crashed, pieces: s.pieces.length, blasts: G.blasts.filter((b) => b.id === 'fly' && b.clock != null).length };
        out.n = R.live.n;
        return out;
      }, flown.at);
      if (!seen.on || !seen.crash || seen.marks < 2 || seen.speeds !== 7 || !seen.stood || !(seen.ran > 1) || seen.cams.includes(false) || !seen.end.crashed || !seen.end.pieces || !seen.end.blasts) errors.push(`replay: ${JSON.stringify(seen)}`);
      else if (seen.off.m > 1 || seen.off.h > 0.5 || seen.off.psi > 0.2 || seen.off.phi > 0.3 || seen.off.V > 0.2) errors.push(`replay: the plane is not where it was: ${JSON.stringify(seen.off)}`);
      await key('Escape');
      const again = await evaluate(() => { const s = FG.pilot.state; return { on: !!FG.replay.on, active: FG.pilot.active, crashed: !!s.crashed, rp: !!s.rp, n: FG.replay.live.n, bar: !!document.getElementById('replay'), time: G.replayTime }; });
      if (again.on || !again.active || !again.crashed || again.rp || again.n < flown.n || again.bar || again.time != null) errors.push(`replay: not back in the flight as it was: ${JSON.stringify(again)}`);
      await evaluate(() => FG.pilot.stop());
      if (!await waitFor(async () => (await FG.replay.list()).length > 0, 60000)) errors.push('replay: the flight was not kept');
      else {
        await evaluate(() => { const el = document.querySelector('#pilot-start [data-ps=no]'); if (el) el.click(); FG.flights.open(); });
        await waitFor(() => !!document.querySelector('#flights .fl-item [data-do=play]'), 20000, 'the list of flights');
        await evaluate(() => document.querySelector('#flights [data-do=play]').click());
        await waitFor(() => !!FG.replay.on && !document.getElementById('flights'), 20000, 'the flight played from the list');
        await sleep(500);
        await key('Escape');
        const kept = await evaluate(async () => {
          const out = { list: !!document.getElementById('flights'), active: FG.pilot.active }, id = (await FG.replay.list())[0].id;
          await FG.replay.save(id, true); await FG.replay.rename(id, 'A test');
          const x = (await FG.replay.list()).find((y) => y.id === id);
          out.saved = x.saved; out.name = x.name;
          for (const y of await FG.replay.list()) await FG.replay.remove(y.id);
          out.left = (await FG.replay.list()).length;
          FG.flights.close();
          return out;
        });
        if (!kept.list || kept.active || !kept.saved || kept.name !== 'A test' || kept.left) errors.push(`replay: the list of flights: ${JSON.stringify(kept)}`);
      }
      // every other type: starts on the runway with its own engines and spools up at take-off thrust
      step('fly it yourself: each of the twenty-two aircraft starts, is drawn and spools up');
      const types = await evaluate(() => Object.keys(FG.pilot.types));
      if (types.length < 18) errors.push(`fly it yourself: only ${types.length} aircraft`);
      for (const type of types) {
        await evaluate((type) => {
          const r = G.airportRunways('ZRH')[0];
          const course = G.bearing({ lat: r[0], lon: r[1] }, { lat: r[2], lon: r[3] });
          FG.pilot.start({ type, mode: 'runway', end: { code: 'ZRH', lat: r[0], lon: r[1], far: [r[2], r[3]], course, len: G.runwayLength(r), width: 45, name: 'T' } });
        }, type);
        await waitFor(() => FG.pilot.active && !FG.pilot.state.loading, 20000, `the hand-flown ${type} to be ready`);
        await evaluate(() => { FG.pilot.state.lever = 1; });
        if (!await waitFor(() => FG.pilot.state.n1.every((n) => n > FG.pilot.state.spec.idle + 10) || FG.pilot.state.crashed, 75000)) { // (software 3D: few frames)
          const d = await evaluate(() => { const s = FG.pilot.state; return { n1: s.n1, lever: s.lever, idle: s.spec.idle, loading: s.loading, paused: s.paused, menu: s.menu, athr: s.athr, athrMode: s.athrMode, fm: !!(FG.fmgc && FG.fmgc.on), active: FG.pilot.active }; });
          throw new Error(`the ${type}'s engines did not spool up: ${JSON.stringify(d)}`);
        }
        const st = await evaluate(() => { const s = FG.pilot.state; return { type: FG.pilot.type, engines: s.n1.length, want: s.spec.engines, crashed: s.crashed, drawn: !!FG.view3d.pilotE && FG.view3d.pilotE.type === FG.pilot.type }; });
        if (st.type !== type || st.engines !== st.want || st.crashed || !st.drawn) errors.push(`fly it yourself, ${type}: ${JSON.stringify(st)}`);
        if (type === 'A350-900') {
          // the limiter: L turns the protections off (direct law) and back on, the 🛡 button says which
          await key('l');
          const off = await evaluate(() => ({ lim: FG.pilot.state.limiter, btn: document.querySelector('#pilot-hud [data-pl=limiter]').textContent }));
          await key('l');
          const on = await evaluate(() => FG.pilot.state.limiter);
          if (off.lim !== false || !/off/.test(off.btn) || on !== true) errors.push(`fly it yourself: the limiter did not toggle: ${JSON.stringify({ off, on })}`);
        }
        await evaluate(() => FG.pilot.stop());
      }
      // the flight deck's sounds (src/cocksnd.js; muted): each family its own voice and tones, the DC-3 none
      step('cockpit sounds: a 737 calls "one thousand" in its own voice, its recorded inside plays, it wails as the wing tears off (recorded metal); a DC-3 says nothing');
      const sounds = {};
      for (const type of ['B737-800', 'DC-3']) {
        await evaluate((type) => {
          FG.sound.set({ on: true });
          const r = G.airportRunways('ZRH')[0];
          const course = G.bearing({ lat: r[0], lon: r[1] }, { lat: r[2], lon: r[3] });
          FG.pilot.start({ type, mode: 'final', end: { code: 'ZRH', lat: r[0], lon: r[1], far: [r[2], r[3]], course, len: G.runwayLength(r), width: 45, name: 'T' } });
        }, type);
        await waitFor(() => FG.pilot.active && !FG.pilot.state.loading && FG.cocksnd.ctx, 20000, `the ${type} with its sounds`);
        await sleep(1500);
        await evaluate(() => { FG.cocksnd.log.length = 0; FG.pilot.state.calls = {}; FG.pilot.api.speak('one thousand'); FG.pilot.fail('wingL'); });
        await waitFor(() => FG.cocksnd.log.some((x) => x.what === 'tear') && FG.cocksnd.log.some((x) => x.what === 'say a1000'), 5000);
        await waitFor(() => FG.cocksnd.real['bed-idle'] && FG.cocksnd.real['bed-idle'].on && FG.cocksnd.real['bed-power'].on, 15000);
        sounds[type] = await evaluate(() => ({ fam: FG.cocksnd.family, log: FG.cocksnd.log.map((x) => x.what), lvl: FG.cocksnd.level(), real: FG.cocksnd.real }));
        await evaluate(() => FG.pilot.stop());
      }
      const b = sounds['B737-800'], d = sounds['DC-3'];
      if (b.fam !== 'boeing' || !b.log.includes('say a1000') || !b.log.includes('tear') || !b.log.includes('wailer') || !(b.lvl > 0)) errors.push(`cockpit sounds, 737: ${JSON.stringify(b)}`);
      // (the real recordings: the inside of a 737 and a radial engine, the GPWS words, the tearing metal: sounds/real)
      for (const [nm, x] of [['737', b], ['DC-3', d]]) if (!x.real['bed-idle'] || !x.real['bed-idle'].on || !x.real['bed-power'].on || !x.real.fire.on) errors.push(`cockpit sounds, ${nm}: the real recordings did not load: ${JSON.stringify(x.real)}`);
      if (!b.log.some((w) => /^rec tear-/.test(w))) errors.push(`cockpit sounds, 737: the wing tore off without the recorded tearing: ${JSON.stringify(b.log)}`);
      if (d.fam !== 'classic' || d.log.some((w) => /^say /.test(w)) || !d.log.includes('tear')) errors.push(`cockpit sounds, DC-3: ${JSON.stringify(d)}`);
      await evaluate(() => FG.sound.set({ on: false }));
    }
} catch (e) {
  errors.push(`test stopped: ${e.message}`);
}

for (const w of [...new Set(warnings)]) console.log(`⚠ ${w}`);
const unique = [...new Set(errors)];
if (unique.length) {
  console.error(`\n✗ smoke test failed with ${unique.length} error(s):`);
  for (const e of unique) console.error(`  ${e}`);
  finish(1);
} else {
  console.log('\n✓ smoke test passed');
  finish(0);
}

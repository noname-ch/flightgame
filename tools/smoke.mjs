#!/usr/bin/env node
// Smoke test: serves the game, loads it in headless Chrome, starts a new airline, flies a timetable
// for a few game days at full speed, opens every section, the airport editor and the 3D view, and fails on any script
// error, console.error or missing file of our own. Map tiles and CDNs that fail are only warnings.
//
//   node tools/smoke.mjs            (needs Node 22+ and Chrome or Chromium; CHROME=/path overrides)
//
// Runs on every push (.github/workflows/smoke.yml).

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // (a URL's pathname is /C:/… on Windows)
const MAX_RUN_MS = 6 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const warnings = [];

// ---------- static server on a free port ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (url.pathname.endsWith('/')) file = path.join(file, 'index.html'); // (path.join ends it with \ on Windows)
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
  // (Windows: Chrome, else Edge, which is Chromium too)
  const win = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)
    .flatMap((d) => [path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]);
  const found = win.find((f) => fs.existsSync(f));
  if (found) return found;
  throw new Error('No Chrome or Chromium found (set CHROME=/path/to/chrome)');
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-smoke-'));
const chrome = spawn(findChrome(), [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
  '--no-sandbox', '--window-size=1400,900', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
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
  step(`loading ${ORIGIN}/`);
  await cmd('Page.navigate', { url: `${ORIGIN}/` });
  await waitFor(() => window.FG && FG.ui && FG.game && !document.getElementById('start-screen').hidden, 60000, 'the start screen');

  step('first start: pick a style, main menu (four modes) → Tycoon → New game → Start, the loading screen until the map is in');
  await evaluate(() => {
    const first = document.querySelector('[data-st=styleDone]');
    if (!first) throw new Error('no style picker on the first start');
    first.click();
    const modes = [...document.querySelectorAll('.md-card')].map((b) => b.dataset.id).join();
    if (modes !== 'fly,tycoon,missions,career') throw new Error(`main menu: the modes are ${modes || 'missing'}`);
    if (FG.pilot || FG.missions) throw new Error('the flying was loaded for the main menu (js/modes.js)');
    if (document.querySelectorAll('.md-sky img, .md-card img').length !== 5) throw new Error('main menu: its pictures are missing');
  });
  // each mode picked: the big picture stays (no films), and there is something to do in it
  await waitFor(() => { const i = document.querySelector('.md-sky img'); return i && i.src.includes('/img/menu.webp') && i.naturalWidth >= 3840; }, 20000, 'the menu\'s picture (img/menu.webp)');
  if (await evaluate(() => !!document.querySelector('video'))) errors.push('main menu: there is a video on the page');
  for (const id of ['fly', 'missions', 'career', 'tycoon']) {
    await evaluate((id) => document.querySelector(`.md-card[data-id=${id}]`).click(), id);
    const m = await evaluate((id) => ({ h: document.querySelector('.md-now h2').textContent, main: document.querySelectorAll('.md-now .md-do.main').length, on: document.querySelector('.md-card.on').dataset.id }), id);
    if (!m.h || m.main !== 1 || m.on !== id) errors.push(`main menu, ${id}: ${JSON.stringify(m)}`);
  }
  // the typefaces of fonts/ are there (the Rust app builds in the same files)
  const faces = await evaluate(async () => { await Promise.all(['400 14px B612', '700 14px B612', '400 14px Nunito', '400 14px "Pixelify Sans"', '400 14px Silkscreen', '400 14px "B612 Mono"'].map((f) => document.fonts.load(f))); return [...document.fonts].filter((f) => f.status === 'error').map((f) => `${f.family} ${f.weight}`); });
  if (faces.length) errors.push(`typefaces missing: ${faces.join(', ')}`);
  await evaluate(() => {
    document.querySelector('[data-st=page][data-id=credits]').click();
    const names = [...document.querySelectorAll('.cr-devs li')].map((x) => x.textContent).join();
    if (names !== 'Eric,Lian' || !document.querySelector('.cr-list li')) throw new Error(`credits page: ${names || 'empty'}`);
    document.querySelector('[data-st=page][data-id=modes]').click();
  });
  await evaluate(() => {
    if (!document.querySelector('.md-beta')) throw new Error('main menu: no Beta badge');
    document.querySelector('[data-st=page][data-id=changelog]').click();
    if (!document.querySelector('.cl-entry')) throw new Error('changelog page: empty');
    document.querySelector('[data-st=page][data-id=modes]').click();
  });
  await evaluate(() => {
    document.querySelector('[data-st=page][data-id=new]').click();
    document.querySelector('[data-st=start]').click();
  });
  await waitFor(() => document.getElementById('start-screen').hidden && document.getElementById('loading').hidden, 30000, 'the loading screen to finish');
  const home = await evaluate(() => G.home());

  step(`lease a slot, plan a timetable from ${home}, add a second plane`);
  const plan = await evaluate((home) => {
    G.state.money += 50e6; // like the developer panel: enough for any slot
    const p = G.state.planes[0];
    const near = Object.values(G.airportByCode)
      .filter((a) => a.code !== home && a.size >= 3)
      .map((a) => ({ a, d: Math.hypot(a.lat - G.airportByCode[home].lat, a.lon - G.airportByCode[home].lon) }))
      .sort((x, y) => x.d - y.d).map((x) => x.a.code);
    for (const code of near) {
      if (G.leaseSlot(code) !== null) continue;
      const err = G.setSchedule(p.id, [home, code]);
      if (!err) {
        G.setScheduleActive(p.id, true); // what Save & fly does
        const p2 = G.addPlane(p.type, home, 'leased', 0);
        const err2 = G.setSchedule(p2, [home, code]) || G.setScheduleActive(p2, true);
        return { route: `${home}–${code}`, plane: p.id, err: err2 };
      }
    }
    return { err: 'no airport near home could be scheduled' };
  }, home);
  if (!plan.route) throw new Error(plan.err);
  if (plan.err) warnings.push(`second plane: ${plan.err}`);
  step(`flying ${plan.route}`);

  step('planner: the second plane\'s row in Schedule opens its timetable window; drag the start time, then ✨ find a time that fits the slots');
  const fit = await evaluate(async () => {
    const p2 = G.state.planes[G.state.planes.length - 1];
    document.querySelector('#rail [data-tab="schedule"]').click();
    await new Promise((r) => setTimeout(r, 300));
    const row = document.querySelector(`[data-pl="edit"][data-plane="${p2.id}"]`);
    if (!row) return { err: 'no row for the plane in Schedule' };
    row.click();
    await new Promise((r) => setTimeout(r, 300));
    const win = document.getElementById('win-timetable');
    if (!win || win.hidden) return { err: 'the timetable window did not open' };
    const range = win.querySelector('#pl-first-range');
    if (!range) return { err: 'no start-time slider in the planner' };
    range.value = Number(range.min) + 120;
    range.dispatchEvent(new Event('input', { bubbles: true }));
    const bars = document.querySelectorAll('#pl-fit .tl-bar.fit').length;
    const fitBtn = document.querySelector('[data-pl="fit"]');
    if (!fitBtn) return { err: 'no ✨ fit button' };
    fitBtn.click();
    await new Promise((r) => setTimeout(r, 300));
    const ok = !!document.querySelector('#pl-fit');
    document.querySelector('#win-timetable [data-pl="close"]').click();
    await new Promise((r) => setTimeout(r, 100));
    if (!win.hidden) return { err: 'Close did not close the timetable window' };
    return { bars, ok };
  });
  if (fit.err || !fit.bars || !fit.ok) errors.push(`planner fit: ${fit.err || `${fit.bars} slot bars`}`);
  else step(`fit: ${fit.bars} airport slot bars`);

  step('Fleet: rename the first plane (✏️, type a name, Enter)');
  const named = await evaluate(async () => {
    document.querySelector('#rail [data-tab="fleet"]').click();
    await new Promise((r) => setTimeout(r, 300));
    const btn = document.querySelector('[data-action="rename"]');
    if (!btn) return 'no ✏️ button on the plane card';
    btn.click();
    await new Promise((r) => setTimeout(r, 300));
    const i = document.getElementById('rename-input');
    if (!i) return 'no name field';
    i.value = 'Smoke Test One';
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const p = G.plane(i.dataset.plane);
    return p.name === 'Smoke Test One' && document.querySelector('.plane-card h3').textContent.includes('Smoke Test One') ? null : `name not shown (${p.name})`;
  });
  if (named) errors.push(`rename: ${named}`);

  step('full speed for 20 s with the 2D map, every section opened');
  await evaluate(() => document.querySelector('#speed-pop [data-speed]:last-child').click());
  const t0 = await evaluate(() => G.state.time);
  const tabs = await evaluate(() => [...document.querySelectorAll('#rail [data-tab]')].map((b) => b.dataset.tab));
  for (let i = 0; i < 20; i++) {
    const tab = tabs[i % tabs.length];
    await evaluate((tab) => document.querySelector(`#rail [data-tab="${tab}"]`).click(), tab);
    if (i === 5) await evaluate((home) => FG.ui.showAirport(home), home); // gates and stands at zoom 13
    if (i === 10) await evaluate(() => FG.ui.selectPlane(G.state.planes[0].id));
    await sleep(1000);
  }
  const t1 = await evaluate(() => G.state.time);
  if (t1 - t0 < 60) errors.push(`game time hardly moved at full speed (${t1 - t0} min in 20 s)`);

  step('the plane clicked has its window (camera, phase, route), then it is closed');
  const pw = await evaluate(() => {
    const w = document.getElementById('win-plane');
    if (!w || w.hidden) return { err: 'no plane window after clicking a plane' };
    const stats = w.querySelector('.pw-stats').innerText;
    // its runway choice: Auto, or one of the runways (from its next flight on)
    const sel = w.querySelector('.pw-rw select');
    if (!sel) return { err: 'no runway choice in the plane window' };
    const pick = [...sel.options].find((o) => o.value !== 'auto' && !o.disabled);
    if (pick) {
      sel.value = pick.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const p0 = G.state.planes[0];
      if (!p0.runways || p0.runways[sel.dataset.pwRw] !== pick.value) return { err: 'choosing a runway did not stick' };
      G.setRunway(p0.id, sel.dataset.pwRw, 'auto');
    }
    w.querySelector('.fg-win-close').click();
    return { stats: stats.split('\n')[0], closed: w.hidden };
  });
  if (pw.err) errors.push(`plane window: ${pw.err}`);
  else if (!pw.stats || !pw.closed) errors.push(`plane window: ${pw.stats ? 'its ✕ did not close it' : 'no phase shown'}`);
  else step(`plane window: ${pw.stats}`);

  step('30 more game days');
  await evaluate(() => { for (let d = 0; d < 30; d++) G.advance(24 * 60); G.dirty = true; });
  for (const tab of tabs) {
    await evaluate((tab) => document.querySelector(`#rail [data-tab="${tab}"]`).click(), tab);
    await sleep(300);
  }
  const result = await evaluate(() => ({
    day: Math.floor(G.state.time / 1440), money: Math.round(G.state.money), gameOver: !!G.state.gameOver,
    flights: G.state.planes.reduce((n, p) => n + p.stats.flights, 0),
  }));
  step(`day ${result.day}: ${result.flights} flights, money ${result.money.toLocaleString('en')}`);
  if (!result.flights) errors.push('no flight landed in 30 game days');
  if (result.gameOver) warnings.push('the airline went bankrupt during the test');

  // (no relay is reached: another player's airline is handed to the game as js/multiplayer.js would)
  step('multiplayer: another player on our route takes passengers, holds a slot, flies on the map, shows in Rivals; the 👥 window opens');
  const mpt = await evaluate(async () => {
    const me = G.mpAirline();
    const rt = me.routes[0];
    if (!rt) return { err: 'G.mpAirline() lists no route' };
    const before = G.marketShare(rt.a, rt.b);
    const utc = G.utcOf(G.state.time);
    G.setPeers([{ id: 'mp-test', name: 'Test Player Air', color: '#2563eb', home: rt.a,
      routes: [{ a: rt.a, b: rt.b, type: rt.type, perDay: 4, seats: rt.seats, fare: 0.9 }],
      slots: { [rt.a]: 1 }, flights: [{ type: rt.type, from: rt.a, to: rt.b, dep: utc - 10, arr: utc + 30 }] }]);
    const after = G.marketShare(rt.a, rt.b);
    const holder = G.slotHolders(rt.a).find((h) => h.id === 'mp-test');
    const offer = holder ? G.makeSlotOffer(rt.a, 'mp-test', 1e6) : null;
    const flying = G.rivalFlights(G.state.time).filter((f) => f.r.human).length;
    document.querySelector('#rail [data-tab="rivals"]').click();
    await new Promise((r) => setTimeout(r, 600));
    const listed = document.getElementById('tab-content').innerText.includes('Test Player Air');
    document.getElementById('mp-toggle').click();
    const win = !document.getElementById('mp').hidden && document.getElementById('mp').innerText.includes('Open a room');
    FG.mp.show(false);
    G.setPeers([]);
    return { route: `${rt.a}–${rt.b}`, before, after, holder: !!holder, offer, flying, listed, win, back: G.marketShare(rt.a, rt.b) };
  });
  if (mpt.err) errors.push(`multiplayer: ${mpt.err}`);
  else {
    if (!(mpt.after < mpt.before)) errors.push(`multiplayer: another player on ${mpt.route} took no passengers (${mpt.before} → ${mpt.after})`);
    if (!mpt.holder) errors.push('multiplayer: the other player\'s slot is not among the slot holders');
    if (typeof mpt.offer !== 'string') errors.push('multiplayer: a slot offer to another player was not refused');
    if (!mpt.flying) errors.push('multiplayer: the other player\'s plane in the air is not on the map');
    if (!mpt.listed) errors.push('multiplayer: the other player is not in the Rivals section');
    if (!mpt.win) errors.push('multiplayer: the 👥 Multiplayer window did not open');
    if (Math.abs(mpt.back - mpt.before) > 1e-9) errors.push('multiplayer: the market share did not come back without the other player');
    step(`multiplayer: on ${mpt.route} our share ${Math.round(mpt.before * 100)}% → ${Math.round(mpt.after * 100)}% with another player, ${mpt.flying} of their planes in the air`);
  }

  step('emergency: a mayday makes the news, a crash is set before it lands, else it lands and is grounded');
  const em = await evaluate(() => {
    const flying = () => G.state.planes.find((x) => x.status === 'flying' && !x.flight.emergency && x.flight.arr - G.state.time > 5);
    for (let m = 0; m < 2 * 1440 && !flying(); m += 5) G.advance(5); // (wait for one to take off)
    const p = flying();
    if (!p) return { skip: true };
    const share = FG.config.events.crashShare;
    FG.config.events.crashShare = 1;
    G.emergency(p);
    FG.config.events.crashShare = share;
    const f = p.flight;
    const crashOk = f.crashAt >= G.state.time && f.crashAt < f.arr;
    delete f.crashAt; // (and now it lands after all)
    G.advance(f.arr - G.state.time + 1);
    return { crashOk, landed: p.status !== 'flying', repair: p.repair,
      alive: G.state.planes.includes(p) };
  });
  if (em.skip) warnings.push('emergency: no plane in the air to test');
  else if (!em.crashOk || !em.alive || !em.landed || !em.repair) errors.push(`emergency: ${JSON.stringify(em)}`);
  else step(`emergency: crash timed before landing, safe landing grounded for "${em.repair}"`);

  step('developer tools: spawn a chosen incident (bird strike) and a chosen emergency (hydraulics) on planes');
  const sp = await evaluate(() => {
    const p = G.state.planes[0];
    G.incident(p, { from: p.location, to: p.location }, 'birdStrike');
    const incOk = p.repair === 'birdStrike';
    p.repair = null; // (ready again)
    p.readyAt = G.state.time;
    const q = G.state.planes.find((x) => x.status === 'flying' && !x.flight.emergency);
    if (!q) return { incOk, skip: true };
    G.emergency(q, 'hydraulics');
    return { incOk, emOk: q.flight.emergency === 'hydraulics' };
  });
  if (!sp.incOk || (!sp.skip && !sp.emOk)) errors.push(`developer tools spawns: ${JSON.stringify(sp)}`);
  else step(`developer tools spawns: incident ${sp.incOk ? 'bird strike' : ''}, emergency ${sp.skip ? 'skipped (no plane in the air)' : 'hydraulics'}`);

  step('plane stats: its strip card clicked, then clicked again, opens its stats window');
  // (paused, as for the ferry: at full speed a long task can hold up the click's timer)
  const psRunning = await evaluate(() => {
    const running = FG.ui.speed > 0;
    if (running) document.getElementById('pause').click();
    FG.ui.clearSelection();
    document.querySelector('.pcard[data-plane]').click();
    return running;
  });
  await sleep(600);
  await evaluate(() => document.querySelector('.pcard[data-plane]').click());
  await waitFor(() => { const w = document.getElementById('win-planestats'); return w && !w.hidden; }, 10000, 'the plane stats window');
  const ps = await evaluate((running) => {
    const w = document.getElementById('win-planestats');
    const p = G.plane(FG.planeWin.statsId);
    const r = G.planeStats(p);
    const out = { flights: r.year.flights, profit: r.profit.year, bars: w.querySelectorAll('svg.chart rect.bar').length,
      rows: w.querySelectorAll('.ps-table tr').length, recent: w.querySelectorAll('.ps-flights tr').length };
    w.querySelector('.fg-win-close').click();
    const pw = document.getElementById('win-plane');
    if (pw && !pw.hidden) pw.querySelector('.fg-win-close').click();
    if (running) document.getElementById('pause').click();
    return out;
  }, psRunning);
  if (!ps.flights || ps.rows < 9 || !ps.recent) errors.push(`plane stats: ${JSON.stringify(ps)}`);
  else step(`plane stats: ${ps.flights} flights this year, profit ${ps.profit.toLocaleString('en')}, ${ps.bars} week bars, ${ps.recent} last flights`);

  step('weather: clouds on the 2D map, the weather at home, the wind and crab of a plane in the air');
  const wx = await evaluate(() => {
    FG.ui.map.setView([47, 8], 5, { animate: false });
    FG.weather.redraw();
    const w = G.airportWeather(G.home());
    const p = G.state.planes.find((q) => q.status === 'flying');
    const st = p && G.flightState(p, G.state.time);
    // developer tools: a wind placed at home blows there, and goes again
    const a = G.airportByCode[G.home()];
    G.placeWind(a.lat, a.lon, 135, 55, 100);
    const pw = G.airportWeather(a.code);
    const placed = pw.windFrom === 135 && pw.windKt === 55;
    G.clearWinds();
    // a 55 kt crosswind at the runway: the crab builds up after lift-off instead of being all there at once
    // (GitHub issue #5): little under 300 ft, plenty higher up
    let lowCrab = null, highCrab = null;
    const q = G.state.planes.find((x) => x.status === 'flying' && x.flight);
    if (q) {
      const f = q.flight;
      const sts = [];
      for (let t = f.dep; t < f.arr; t += 0.05) sts.push(t);
      const first = sts.map((t) => G.flightState(q, t)).find((s) => s.phase === 'climb');
      if (first) {
        const at = G.airportByCode[f.from];
        G.placeWind(at.lat, at.lon, (first.heading + 90) % 360, 55, 300);
        for (const t of sts) {
          const s = G.flightState(q, t);
          if (s.phase !== 'climb') continue;
          const agl = s.altFt - s.fieldFt;
          if (agl < 300) lowCrab = Math.max(lowCrab || 0, Math.abs(s.crab));
          else if (agl > 1500 && agl < 4000) highCrab = Math.max(highCrab || 0, Math.abs(s.crab));
        }
        G.clearWinds();
      }
    }
    return { lowCrab, highCrab, puffs: FG.weather.stats.puffs2d, line: FG.weather.text(w), canvas: !!document.querySelector('canvas.fg-clouds'),
      crab: st ? st.crab : null, wind: st ? st.windKt : null, sane: !!w && w.tempC > -60 && w.tempC < 60 && w.windKt >= 0,
      placed, gone: G.airportWeather(a.code).windKt === w.windKt };
  });
  if (!wx.canvas || !wx.line || !wx.sane || !wx.placed || !wx.gone || (wx.crab != null && !Number.isFinite(wx.crab))) errors.push(`weather: ${JSON.stringify(wx)}`);
  else if (wx.lowCrab > 3 || (wx.highCrab != null && wx.highCrab < 5)) errors.push(`crab in a 55 kt crosswind after lift-off: up to ${wx.lowCrab}° under 300 ft (at most 3°), ${wx.highCrab}° at 1500-4000 ft (at least 5°)`);
  else step(`weather at home: ${wx.line}; ${wx.puffs} cloud puffs in view${wx.crab != null ? `; a plane in the air crabs ${wx.crab}° in ${wx.wind} kt` : ''}`);

  step('real-world weather: the climate (Dubai hot, Siberia cold in January), lows in winter, a hurricane in season, Settings → Weather');
  const rw = await evaluate(() => {
    const M = FG.wxModel;
    const ctx = { doy: (t) => Math.floor(t / 1440) % 365, utc: (t) => t, storms: [], key: 'smoke', now: 0, nowMs: 0 };
    const jan = 10 * 1440 + 720, sep = 250 * 1440 + 720;
    const temp = (lat, lon, t) => M.sample(lat, lon, t, ctx, false).tempC;
    // a week of September: hurricanes and typhoons under way at some time
    let tcs = 0, lows = 0;
    for (let d = 0; d < 7; d++) {
      const sy = M.systems(sep + d * 1440, ctx);
      tcs = Math.max(tcs, sy.filter((x) => x.kind === 1).length);
      lows = Math.max(lows, sy.filter((x) => x.kind === 0).length);
    }
    const hasClimate = !!(FG.data.climate && FG.data.climate.b64.length > 100000);
    const dubai = temp(25.25, 55.36, sep), yakutsk = temp(62.1, 129.8, jan), bern = temp(46.9, 7.5, jan);
    // dry Sahara, wet Singapore: cover over a month
    let sahara = 0, sing = 0;
    for (let d = 0; d < 30; d++) {
      sahara += M.sample(23, 10, (180 + d) * 1440 + 900, ctx, true).cover / 30;
      sing += M.sample(1.35, 103.9, (180 + d) * 1440 + 900, ctx, true).cover / 30;
    }
    document.getElementById('settings-btn').click();
    const ok = document.querySelectorAll('[data-set="weather"]').length;
    document.getElementById('settings').hidden = true;
    return { hasClimate, dubai, yakutsk, bern, tcs, lows, sahara: +sahara.toFixed(2), sing: +sing.toFixed(2), buttons: ok, mode: FG.weather.mode,
      line: FG.weather.text(G.airportWeather(G.home())) };
  });
  if (!rw.hasClimate || rw.dubai < 26 || rw.yakutsk > -20 || rw.bern > 10 || rw.tcs < 1 || rw.lows < 8 || rw.sahara > 0.3 || rw.sing < 0.5 || rw.buttons !== 2)
    errors.push(`real-world weather: ${JSON.stringify(rw)}`);
  else step(`real-world weather: Dubai ${rw.dubai} °C in September, Yakutsk ${rw.yakutsk} °C and Bern ${rw.bern} °C in January; ${rw.lows} lows, ${rw.tcs} tropical cyclones; cloud Sahara ${rw.sahara}, Singapore ${rw.sing}; mode ${rw.mode}`);

  step('weather by hand (F4): fog set at home in the Weather window, a slider changes it live, it is only there, it goes again');
  const wh = await evaluate(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true }));
    const win = document.getElementById('win-weather');
    const a = G.airportByCode[G.home()];
    FG.ui.map.setView([a.lat, a.lon], 9, { animate: false });
    win.querySelector('[data-group="kind"] [data-v="fog"]').click();
    win.querySelector('[data-do="here"]').click();
    const placed = G.state.wxAreas.length;
    const w = G.airportWeather(G.home());
    const r = win.querySelector('[data-wx="km"]');
    r.value = 300; r.dispatchEvent(new Event('input', { bubbles: true }));
    const km = G.state.wxAreas[0] && G.state.wxAreas[0].km;
    const far = G.weatherAt(a.lat + 20, a.lon, G.state.time);
    const items = win.querySelectorAll('.wxw-item').length;
    win.querySelector('[data-del]').click();
    const left = G.state.wxAreas.length;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true }));
    return { shown: !!win, placed, fog: w.fog, vis: w.visKm, km, farFog: far.fog && far.visKm < 1, items, left, closed: win.hidden };
  });
  if (!wh.shown || wh.placed !== 1 || !wh.fog || wh.km !== 300 || wh.farFog || wh.items !== 1 || wh.left !== 0 || !wh.closed)
    errors.push(`weather by hand: ${JSON.stringify(wh)}`);
  else step(`weather by hand: fog at home (visibility ${wh.vis} km), widened to ${wh.km} km, taken away again`);

  step('day and night: local times and time zones, sunrise at home, the night on the 2D map');
  const dn = await evaluate(() => {
    const out = { jfk: G.utcOffset('JFK', 0), syd: G.utcOffset('SYD', 0), ktm: G.utcOffset('KTM', 0), jfkJul: G.utcOffset('JFK', 190 * 1440) };
    const bern = G.sunTimes('BRN', 0);
    // the night curfew is local: New York at 21:00 and 23:00 its time
    const day = Math.floor(G.state.time / 1440) * 1440, ny = G.aheadOf('JFK', G.state.time);
    out.curfew = [G.curfewOpen('JFK', day + 21 * 60 - ny), G.curfewOpen('JFK', day + 23 * 60 - ny)];
    // timetable times are shown local: 07:00 at Kathmandu is 07:00 there, not at home
    out.ktm7 = G.fmtAt('KTM', 7 * 60 - G.aheadOf('KTM', G.state.time));
    out.rise = bern && bern.rise;
    out.on = FG.daynight.enabled();
    FG.ui.map.setView([20, 0], 1, { animate: false });
    FG.daynight.redraw();
    const c = document.querySelector('canvas.fg-night');
    if (c) {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let lo = 255, hi = 0;
      for (let i = 3; i < d.length; i += 4) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); }
      out.alpha = [lo, hi];
    }
    return out;
  });
  if (dn.jfk !== -300 || dn.jfkJul !== -240 || dn.syd !== 660 || dn.ktm !== 345) errors.push(`time zones: ${JSON.stringify(dn)}`);
  if (dn.ktm7 !== '07:00') errors.push(`local timetable time at Kathmandu: ${dn.ktm7} (07:00)`);
  if (!dn.curfew[0] || dn.curfew[1]) errors.push(`night curfew at New York not in its local time: open at 21:00 ${dn.curfew[0]}, at 23:00 ${dn.curfew[1]}`);
  if (!dn.rise || dn.rise < '08:00' || dn.rise > '08:30') errors.push(`sunrise at Bern on 1 January: ${dn.rise} (about 08:15)`);
  if (!dn.on || !dn.alpha || dn.alpha[0] > 20 || dn.alpha[1] < 120) errors.push(`2D night: no day and night side on the world map (${JSON.stringify(dn)})`);
  else step(`local time: JFK UTC${dn.jfk / 60} (summer ${dn.jfkJul / 60}), Sydney +${dn.syd / 60}, Kathmandu +${dn.ktm / 60}; sunrise at Bern ${dn.rise}`);

  step('sound: the engines through a flight (started in the pushback, take-off power, reverse thrust), heard following a plane on the 2D map; M off and on');
  const snd = await evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    FG.sound.set({ on: true }); // (off until turned on)
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); // (sound starts with the first click)
    // (one with half an hour of its flight still to go: one about to land parks for the night at a curfew, quiet)
    const flying = () => G.state.planes.find((q) => q.status === 'flying' && q.flight.kind === 'scheduled' && q.flight.arr - G.state.time > 30);
    // (at 10× first: still at full speed, the plane landed in the first wait (0.4 s were 4 game hours); in the day: at
    // night a flight can be parked for the night at a curfew, quiet; then on until one leaves)
    document.querySelector('#speed-pop [data-speed="10"]').click();
    for (let i = 0; i < 1440 && (G.state.time % 1440 < 480 || G.state.time % 1440 > 1080); i++) G.advance(1);
    for (let i = 0; i < 1440 && !flying(); i++) G.advance(1);
    const p = flying();
    if (!p) return { none: true };
    const f = p.flight;
    const pr = FG.sound.profile(p.type);
    const seen = { starter: false, lit: false, apu: !pr.apu, takeoff: 0, cruise: 0, rev: !pr.rev, bad: [] }; // (a type without reversers: js/data/reversers.js)
    for (let t = f.dep; t < f.arr; t += 0.1) {
      const e = FG.sound.engines(p, t);
      for (const k of ['run', 'pw', 'np', 'n2']) if (!Number.isFinite(e[k] || 0) || (e[k] || 0) < 0 || (e[k] || 0) > 1.01) seen.bad.push(`${k} ${e[k]} at ${e.phase}`);
      if (e.phase === 'boarding' && e.apu) seen.apu = true;
      if (e.start != null && !e.run && e.n2 > 0.05) seen.starter = true;
      if (e.start != null && e.lit) seen.lit = true;
      if (e.phase === 'takeoff') seen.takeoff = Math.max(seen.takeoff, e.pw);
      if (e.phase === 'cruise' || e.phase === 'climb') seen.cruise = Math.max(seen.cruise, e.pw);
      if (e.phase === 'landing' && e.rev) seen.rev = true;
    }
    // heard: follow it on the 2D map, close in, at 10×
    const heard = () => FG.ui.speed > 0 && FG.sound.playing.some((v) => v.id === p.id);
    // (a newspaper pauses the game: read them all first; until the followed plane itself plays)
    for (let k = 0; k < 8 && !heard(); k++) {
      FG.ui.follow(p.id);
      FG.ui.map.setZoom(16, { animate: false });
      document.querySelector('#speed-pop [data-speed="10"]').click();
      await sleep(400);
      for (let i = 0; i < 50 && !document.getElementById('newspaper').hidden; i++) document.querySelector('[data-action=newsNext]').click();
      document.querySelector('#speed-pop [data-speed="10"]').click();
      await sleep(1100);
    }
    const out = { kind: pr.kind, state: FG.sound.state, playing: heard(), db: FG.sound.meter(), sp: await FG.sound.spectrumOver(8), ...seen, bad: seen.bad.slice(0, 3) };
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
    out.mOff = !FG.sound.on && document.getElementById('sound-toggle').classList.contains('off');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
    out.mOn = FG.sound.on;
    const stop = document.querySelector('#follow-badge button');
    if (stop) stop.click();
    if (FG.ui.speed > 0) document.getElementById('pause').click();
    return out;
  });
  if (snd.none) warnings.push('sound: no plane in the air to listen to');
  else {
    const sp = snd.sp;
    if (sp && sp.hf > 0.3) errors.push(`sound: hiss (static): ${JSON.stringify(sp)}`);
    if (!snd.starter || !snd.lit || !snd.apu || snd.takeoff < 0.9 || snd.cruise < 0.6 || !snd.rev || snd.bad.length) errors.push(`sound: engines through a flight: ${JSON.stringify(snd)}`);
    if (!snd.mOff || !snd.mOn) errors.push(`sound: M did not turn the sound off and on again: ${JSON.stringify(snd)}`);
    if (snd.state !== 'running') warnings.push(`sound: no audio in this browser (${snd.state}): not heard`);
    else if (!snd.playing || !(snd.db > -120) || !Number.isFinite(snd.db)) errors.push(`sound: the followed plane was not heard: ${JSON.stringify(snd)}`);
    step(`sound: ${snd.kind} engines; take-off power ${snd.takeoff.toFixed(2)}, climb/cruise ${snd.cruise.toFixed(2)}; heard at ${snd.db == null ? '-∞' : snd.db.toFixed(1)} dB (${snd.state})`);
  }

  step('sound styles: Settings → Sound → ▶ Preview plays paused, every style and kind heard at take-off power, the recordings in, Stop');
  const pv = await evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const q = (sel) => document.querySelector(`#settings ${sel}`);
    if (document.getElementById('settings').hidden) document.getElementById('settings-btn').click();
    const out = { state: FG.sound.state, styles: FG.sound.styles.map((x) => x.id), heard: {}, bad: [] };
    if (!q('[data-set="preview"]') || out.styles.some((id) => !q(`[data-set="soundStyle"][data-v="${id}"]`))) return { ...out, noButtons: true };
    q('[data-set="preview"]').click();
    out.playing = FG.sound.previewing && q('[data-set="preview"]').textContent.includes('Stop');
    await sleep(2500);
    out.label = FG.sound.previewPhase; // (on to the engine start by now)
    out.recorded = FG.sound.recorded; // (sounds/: the jets' rumble, the far wash)
    for (const kind of ['jet', 'turboprop', 'piston']) {
      for (const id of out.styles) {
        q(`[data-set="soundStyle"][data-v="${id}"]`).click();
        FG.sound.preview({ kind, from: 'takeoff', hold: 'takeoff' });
        await sleep(800);
        const sp = await FG.sound.spectrumOver(8);
        const db = FG.sound.meter();
        out.heard[`${kind} ${id}`] = { db: Math.round(db), c: sp && sp.centroid, hf: sp && sp.hf };
        if (out.state === 'running' && (!(db > -120) || !sp || sp.hf > 0.3)) out.bad.push(`${kind} ${id}: ${Math.round(db)} dB ${JSON.stringify(sp)}`);
      }
    }
    q('[data-set="soundStyle"][data-v="standard"]').click();
    q('[data-set="previewKind"][data-v="jet"]').click();
    q('[data-set="preview"]').click();
    out.stopped = !FG.sound.previewing && q('[data-set="preview"]').textContent.includes('Preview');
    out.style = FG.sound.style;
    document.getElementById('settings').hidden = true;
    return out;
  });
  if (pv.noButtons) errors.push(`sound styles: Settings has no style or preview buttons: ${JSON.stringify(pv)}`);
  else {
    const h = pv.heard;
    if (!pv.playing || !pv.stopped || pv.style !== 'standard' || !pv.label || pv.bad.length) errors.push(`sound styles: ${JSON.stringify(pv)}`);
    if (pv.state === 'running' && !(pv.recorded.includes('rumble') && pv.recorded.includes('far'))) errors.push(`sound: the recordings (sounds/) did not all load: ${pv.recorded}`);
    if (pv.state !== 'running') warnings.push(`sound styles: no audio in this browser (${pv.state}): not heard`);
    // (Standard lies between them, but one reading varies by more than that: only the two ends are compared)
    else if (!(h['jet deep'].c < h['jet open'].c)) errors.push(`sound styles: Deep should be darker than Open: ${JSON.stringify(h)}`);
    step(`sound styles: ${Object.entries(h).filter(([k]) => k.startsWith('jet')).map(([k, x]) => `${k.slice(4)} ${x.db} dB ~${x.c} Hz`).join(', ')}`);
  }

  step('sound takes: the mixer picks another screech, bass and roar (F6 dropdowns), each heard; auto again after');
  const tk = await evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = { state: FG.sound.state, heard: {}, bad: [] };
    FG.soundMix.open();
    FG.soundMix.target = 'all';
    const picks = [...document.querySelectorAll('[data-pick]')].map((s) => s.dataset.pick);
    out.picks = picks;
    for (const [part, bank, id] of [['screechSound', 'screech', 'gritty'], ['bassSound', 'rumble', 'thunder'], ['roarSound', 'roar', 'deep']]) {
      const sel = document.querySelector(`[data-pick="${part}"]`);
      if (!sel) { out.bad.push(`no ${part} dropdown`); continue; }
      sel.value = id;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      if (FG.sound.takeFor('A320neo', bank) !== id) out.bad.push(`${part}: ${FG.sound.takeFor('A320neo', bank)} not ${id}`);
      FG.sound.preview({ kind: 'jet', type: 'A320neo', from: 'takeoff', hold: 'takeoff' });
      await sleep(1500);
      const db = FG.sound.meter();
      out.heard[id] = Math.round(db);
      if (out.state === 'running' && !(db > -60)) out.bad.push(`${id}: ${Math.round(db)} dB`);
      FG.sound.setMix('all', part, null);
    }
    // The screech's pitch and speed apart (the grain player, js/grains.js): slowed right down and higher, still heard.
    out.grains = FG.sound.grains;
    FG.sound.setMix('all', 'screechSpeed', 0.25);
    FG.sound.setMix('all', 'screechPitch', 1.5);
    FG.sound.preview({ kind: 'jet', type: 'A320neo', from: 'takeoff', hold: 'takeoff' });
    await sleep(1500);
    out.heard.slow = Math.round(FG.sound.meter());
    if (out.state === 'running' && !(out.heard.slow > -60)) out.bad.push(`slow, high screech: ${out.heard.slow} dB`);
    FG.sound.setMix('all', 'screechSpeed', null);
    FG.sound.setMix('all', 'screechPitch', null);
    FG.sound.preview(false);
    out.auto = FG.sound.takeFor('A320neo', 'screech');
    out.loaded = FG.sound.takesLoaded.length;
    FG.soundMix.toggle(false);
    return out;
  });
  if (tk.bad.length || tk.picks.length !== 3) errors.push(`sound takes: ${JSON.stringify(tk)}`);
  if (tk.state === 'running' && !tk.grains) errors.push('sound takes: the screech\'s grain player (js/grains.js) did not load');
  if (tk.state === 'running' && tk.loaded < 3) errors.push(`sound takes: only ${tk.loaded} takes loaded: ${JSON.stringify(tk)}`);
  step(`sound takes: ${Object.entries(tk.heard).map(([k, x]) => `${k} ${x} dB`).join(', ')}, ${tk.loaded} loaded`);

  step('parking: at Zurich an A320neo and a 777 (where it fits) stop short of the buildings (before: 31 of 42 noses of 777s were in one)');
  await evaluate(() => { FG.layouts.get('ZRH'); });
  await waitFor(() => !!FG.layouts.get('ZRH'), 30000, 'the Zurich layout');
  const park = await evaluate(() => {
    const walls = { terminal: 1, hangar: 1, other: 1, hall: 1, tower: 1, glass: 1, plant: 1 };
    const ap = G.apronOf('ZRH');
    const into = [];
    let n = 0;
    for (const type of ['A320neo', 'B777-300ER']) {
      const look = FG.data.looks[type];
      ap.stands.forEach((st, k) => {
        if (st.cls < G.typeClass(type)) return; // (the game gives that type a stand big enough for it)
        n++;
        const g = G.standSpot('ZRH', k, type);
        // free metres ahead of the middle of the plane, along its nose
        const kx = 111320 * Math.cos(g.lat * Math.PI / 180), h = g.heading * Math.PI / 180, d = [Math.sin(h), Math.cos(h)];
        let clear = Infinity;
        for (const b of ap.buildings) {
          if (!walls[b.kind] || (b.base || 0) > 3) continue;
          const ring = b.ring.map((q) => [(q[1] - g.lon) * kx, (q[0] - g.lat) * 111320]);
          for (let i = 0; i < ring.length; i++) {
            const [px, py] = ring[i], [qx, qy] = ring[(i + 1) % ring.length], ex = qx - px, ey = qy - py, den = d[0] * ey - d[1] * ex;
            if (Math.abs(den) < 1e-9) continue;
            const t = (ex * -py - ey * -px) / den, u = (d[0] * -py - d[1] * -px) / den;
            if (t > 0 && u >= 0 && u <= 1) clear = Math.min(clear, t);
          }
        }
        if (clear < look.len / 2 + 2.5) into.push(`${type} at ${st.name} (${(clear - look.len / 2).toFixed(1)} m)`);
      });
    }
    return { n, into };
  });
  step(`parking: ${park.n} planes on stands, ${park.into.length} with the nose closer than 2.5 m to a wall`);
  if (park.into.length) errors.push(`parking: noses into or right at buildings at Zurich: ${park.into.join(', ')}`);

  step('runway exits: at Zurich, on every runway, a landing A320neo rolls on to an exit at taxi speed and takes off from the side (before: it stopped and turned round on the spot)');
  const rollout = await evaluate(() => {
    const bad = [];
    const hdg = (a, b) => G.bearing({ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] });
    const km = (a, b) => G.distanceKm({ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] });
    // the sharpest turn between stretches longer than 3 m
    const sharpest = (pts) => {
      let most = 0;
      let h0 = null;
      for (let i = 1; i < pts.length; i++) {
        if (km(pts[i - 1], pts[i]) < 0.003) continue;
        const h = hdg(pts[i - 1], pts[i]);
        if (h0 !== null) most = Math.max(most, Math.abs(((h - h0 + 540) % 360) - 180));
        h0 = h;
      }
      return most;
    };
    const choices = G.runwayChoices('A320neo', 'ZRH').filter((c) => c.ok);
    for (const c of choices) {
      const tr = G.legTrack('A320neo', 'GVA', 'ZRH', { to: c.key });
      const { pts, idx, cum } = tr;
      const land = pts.filter((_, i) => i >= idx.touch && cum[i] - cum[idx.stop] < 0.3);
      if (sharpest(land) > 150) bad.push(`${c.name}: turns ${Math.round(sharpest(land))}° after landing`);
      const t2 = G.legTrack('A320neo', 'ZRH', 'GVA', { from: c.key });
      const up = t2.pts.filter((_, i) => i <= t2.idx.lift && t2.cum[t2.idx.thr] - t2.cum[i] < 0.15);
      if (sharpest(up) > 150) bad.push(`${c.name}: turns ${Math.round(sharpest(up))}° lining up`);
      // never standing still between touchdown and the gate: the landing run ends at taxi speed
      const p = { id: 'leg:A320neo', type: 'A320neo', flight: { from: 'GVA', to: 'ZRH', dep: 0, arr: tr.total, rw: { to: c.key } } };
      let m = 0;
      while (m < tr.total && tr.sAt(m) < cum[idx.stop]) m += 0.05;
      const exit = G.flightState(p, m).speedKmh;
      if (exit < 15) bad.push(`${c.name}: ${exit} km/h where it leaves the runway`);
    }
    return { n: choices.length, bad };
  });
  step(`runway exits: ${rollout.n} runways at Zurich, ${rollout.bad.length} with a turn round on the spot or a stop`);
  if (!rollout.n) errors.push('runway exits: no runway at Zurich for an A320neo');
  if (rollout.bad.length) errors.push(`runway exits at Zurich: ${rollout.bad.join('; ')}`);

  step('Fleet: Ferry there (to the other slot airport) says when the plane leaves');
  const ferry = await evaluate(async () => {
    const p = G.state.planes[0];
    // paused, or at full speed a short turnaround and the whole ferry can be over before we look
    const pause = document.getElementById('pause');
    const running = FG.ui.speed > 0;
    if (running) pause.click();
    document.querySelector('#rail [data-tab="fleet"]').click();
    await new Promise((r) => setTimeout(r, 300));
    const sel = document.getElementById(`send-${p.id}`);
    const btn = document.querySelector(`[data-action="sendSelect"][data-plane="${p.id}"]`);
    if (!sel || !btn) { if (running) pause.click(); return { err: 'no ferry select or button on the plane card' }; }
    const at = p.status === 'flying' && p.flight ? p.flight.to : p.location;
    const to = [...sel.options].map((o) => o.value).find((c) => c !== at);
    sel.value = to;
    btn.click();
    await new Promise((r) => setTimeout(r, 200));
    const text = document.getElementById('toast').textContent;
    const ok = p.pendingFerry === to && text.includes(`ferries to ${to}`);
    G.setScheduleActive(p.id, true); // back on its timetable for the rest of the test
    if (running) pause.click();
    return ok ? { text } : { err: `no ferry (${p.pendingFerry}, toast "${text}")` };
  });
  if (ferry.err) errors.push(`ferry: ${ferry.err}`);
  else step(`ferry: "${ferry.text}"`);

  step('Pacific route: LAX–HND drawn over the Pacific from both ends, never back across the map (it once ran through Europe)');
  const pac = await evaluate(async () => {
    const p = G.state.planes[G.state.planes.length - 1];
    const stops = p.schedule.stops;
    document.getElementById('pause').click();
    p.schedule.stops = ['LAX', 'HND']; // (only while paused: the route line is all that is looked at)
    G.dirty = true;
    await new Promise((r) => setTimeout(r, 600));
    const lines = [];
    FG.ui.map.eachLayer((l) => {
      if (!(l instanceof L.Polyline) || l.options.pane !== 'routes') return;
      const ll = l.getLatLngs();
      for (const r of Array.isArray(ll[0]) ? ll : [ll]) lines.push(r.map((q) => q.lng));
    });
    p.schedule.stops = stops;
    G.dirty = true;
    document.getElementById('pause').click();
    const at = (r, lon) => r.some((x) => Math.abs(x - lon) < 1);
    const ours = lines.filter((r) => [-118.4, 139.8, -220.2, 241.6].some((lon) => at(r, lon)));
    let jump = 0;
    for (const r of ours) for (let i = 1; i < r.length; i++) jump = Math.max(jump, Math.abs(r[i] - r[i - 1]));
    return {
      n: ours.length, jump: Math.round(jump),
      lax: ours.some((r) => at(r, -118.4) && Math.min(...r) < -180), tokyo: ours.some((r) => at(r, 139.8) && Math.max(...r) > 180),
    };
  });
  if (!pac.n || pac.jump > 90 || !pac.lax || !pac.tokyo) errors.push(`Pacific route: ${JSON.stringify(pac)} (wanted lines from LAX west and from Tokyo east past ±180°, no jumps)`);
  else step(`Pacific route: ${pac.n} lines, largest step ${pac.jump}°`);

  step('long haul: Zurich – Las Vegas fits a day with a second crew; a plane parked at home takes no slot there');
  const lh = await evaluate((home) => {
    const legs = G.buildTimetable('B787-9', ['ZRH', 'LAS'], 7 * 60);
    if (legs.length !== 2) return { err: `ZRH–LAS gave ${legs.length} flights a day, not 2` };
    if (G.crewsFor('B787-9', legs) !== 2) return { err: 'ZRH–LAS without a second crew' };
    // (a friend's 787 couldn't come home to Zurich: the base's one small slot was taken)
    const id = G.addPlane('B787-9', home, 'leased', 0);
    const p = G.plane(id);
    const err = G.roomReason(p.type, home, id) || (!G.slotFreeAt(home, G.state.time + 60, id) && 'no room to come home')
      || (G.slotOccupants(home).some((o) => o.p === p) && 'parked at home in a slot');
    G.disposePlane(id);
    return err ? { err } : { legs: legs.map((l) => `${G.fmtClock(l.dep)} ${l.from}→${l.to}`).join(', ') };
  }, home);
  if (lh.err) errors.push(`long haul: ${lh.err}`);
  else step(`long haul: ${lh.legs}`);

  step('ultra long-haul: Los Angeles – Singapore with an A350-1000 repeats every 2 days (an A320neo gets no such timetable)');
  const ul = await evaluate(() => {
    if (!G.ultraCapable('A350-1000') || G.ultraCapable('A320neo')) return { err: 'the wrong planes can fly ultra long-haul timetables' };
    if (G.buildTimetable('A350-1000', ['LAX', 'SIN'], 9 * 60).length) return { err: 'LAX–SIN fits into a day?' };
    const legs = G.buildLongTimetable('A350-1000', ['LAX', 'SIN'], 9 * 60, 1);
    const days = G.cycleDays('A350-1000', legs);
    if (legs.length !== 2 || days !== 2) return { err: `${legs.length} flights over ${days} days, not 2 over 2` };
    // (each flight leaves outside the night curfew, after the one before has landed and turned round)
    const late = legs.find((l, i) => i && l.dep < legs[i - 1].dep + G.legBlock('A350-1000', legs[i - 1].from, legs[i - 1].to) + G.turnaroundMin('A350-1000'));
    const night = legs.find((l) => l.dep % 1440 < FG.config.curfew.start || l.dep % 1440 > FG.config.curfew.end);
    if (late || night) return { err: `bad departure ${JSON.stringify(late || night)}` };
    return { legs: legs.map((l) => `${G.fmtLegDep(l.dep, days)} ${l.from}→${l.to}`).join(', ') };
  });
  if (ul.err) errors.push(`ultra long-haul: ${ul.err}`);
  else step(`ultra long-haul: ${ul.legs}`);

  step('A350-1000ULR: Sydney – London non-stop, out of the A350-1000\'s range');
  const sun = await evaluate(() => {
    const a = G.airportByCode.SYD, b = G.airportByCode.LHR, r = Math.PI / 180;
    const km = 12742 * Math.asin(Math.sqrt(Math.sin((b.lat - a.lat) * r / 2) ** 2 +
      Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2));
    const D = FG.data.aircraft;
    if (!(km > D['A350-1000'].rangeKm && km < D['A350-1000ULR'].rangeKm && km < D['A350-900ULR'].rangeKm)) return { err: `SYD–LHR ${Math.round(km)} km` };
    const legs = G.buildLongTimetable('A350-1000ULR', ['SYD', 'LHR'], 9 * 60, 1);
    if (legs.length !== 2) return { err: `${legs.length} flights` };
    return { legs: legs.map((l) => `${l.from}→${l.to}`).join(', '), km: Math.round(km) };
  });
  if (sun.err) errors.push(`A350-1000ULR: ${sun.err}`);
  else step(`A350-1000ULR: ${sun.legs} (${sun.km} km)`);

  step('A350-20000: only for an airline that owns 20 A350s; the plugged model is 1 unit long');
  const big = await evaluate(async () => {
    const home = G.home();
    const before = G.state.planes.length;
    const locked = G.notOnSale('A350-20000');
    if (!locked || !/20/.test(locked)) return { err: `not locked: ${locked}` };
    const ids = [];
    for (let i = 0; i < 20; i++) ids.push(G.addPlane('A350-900', home, 'owned', 0));
    const need = G.needsOf('A350-20000');
    const open = G.notOnSale('A350-20000');
    G.state.planes = G.state.planes.filter((p) => !ids.includes(p.id));
    G.state.crews = G.state.crews.filter((c) => !ids.some((id) => c.id === `crew-${id}`));
    if (G.state.planes.length !== before) return { err: 'test planes not removed' };
    if (open || need.have !== 20) return { err: `still locked with 20 A350s: ${open}` };
    if (G.state.market.listings.some((l) => FG.data.aircraft[l.type].needs)) return { err: 'offered pre-owned' };
    const { loadModel } = await import(new URL('js/models3d.js', location.href).href);
    const out = [];
    for (const t of ['A350-2000', 'A350-20000']) {
      const m = await loadModel(t);
      let y0 = Infinity, y1 = -Infinity;
      m.traverse((o) => { if (o.isMesh && o.name !== 'gear' && o.geometry.boundingBox && !o.parent?.name?.includes('gear')) { const b = o.geometry.boundingBox; y0 = Math.min(y0, b.min.y); y1 = Math.max(y1, b.max.y); } });
      if (Math.abs(y1 - y0 - 1) > 0.02 || Math.abs(y0 + y1) > 0.02) return { err: `${t} model from ${y0.toFixed(3)} to ${y1.toFixed(3)}` };
      out.push(`${t} ${FG.data.looks[t].len} m`);
    }
    return { msg: `locked until 20 A350s ("${locked.slice(0, 60)}…"); ${out.join(', ')}` };
  });
  if (big.err) errors.push(`A350-20000: ${big.err}`);
  else step(`A350-20000: ${big.msg}`);

  step('787-9, DC-10 and F-15 exterior dimensions on their landing gear');
  const airframeErrors = await evaluate(async () => {
    const { Box3, Vector3 } = await import('three');
    const { loadModel, modelSize } = await import('/js/models3d.js');
    const failures = [];
    // (how far off span, length and height may be, in metres: the 787-9 was built to its drawings; the
    // DC-10s come from a Sketchfab model whose -10 wing and fin are a few decimetres off: models/README.md)
    const exact = [0.03, 0.03, 0.03], sketch = [0.4, 0.03, 0.4];
    for (const [type, span, length, height, fans, tol] of [
      ['B787-9', 60.12, 62.81, 17.02, 2, exact],
      ['DC-10-10', 47.35, 55.5, 17.7, 3, sketch], ['DC-10-30', 50.40, 55.35, 17.55, 3, sketch],
      ['F-15C', 13.05, 19.43, 5.63, 0, sketch],
    ]) {
      const model = await loadModel(type);
      const size = modelSize(type);
      const box = new Box3().setFromObject(model, true).getSize(new Vector3());
      const metres = [box.x * size.wide, box.y * size.len, box.z * size.wide];
      if (metres.some((v, i) => Math.abs(v - [span, length, height][i]) > tol[i])) failures.push(type + ' dimensions ' + metres.join(', '));
      // (the F-15 has no flaps the search finds, and its stabilators and rudders are named: FG.data.ownSurfaces)
      if (model.userData.props !== fans || (type === 'F-15C' ? [1, 3, 4] : [1, 2, 3, 4]).some((k) => !model.userData.surfaces?.[k])) failures.push(type + ' missing fan or control surface');
      const centre = model.userData.oleo?.mains.some(([x]) => Math.abs(x) < 0.01);
      if (type === 'DC-10-30' && !centre) failures.push(type + ' missing center main gear');
      if (type === 'DC-10-10' && centre) failures.push(type + ' has the -30\'s center main gear');
      if (type === 'B787-9' && !(model.userData.wingFlexScale > 1)) failures.push(type + ' missing wing flex calibration');
    }
    return failures;
  });
  errors.push(...airframeErrors);

  step('airport categories: every airport in one of the four, named in the airport panel');
  const cats = await evaluate((home) => {
    const n = {};
    for (const code of Object.keys(G.airportByCode)) { const id = G.airportCategory(code).id; n[id] = (n[id] || 0) + 1; }
    document.querySelector('#rail [data-tab="airports"]').click();
    FG.ui.showAirport(home);
    return { n, name: G.airportCategory(home).name };
  }, home);
  if (Object.keys(cats.n).length !== 4) errors.push(`the airports fall into ${Object.keys(cats.n).length} categories, not 4: ${JSON.stringify(cats.n)}`);
  await waitFor((name) => (document.querySelector('.panel.airport .ap-cat') || {}).textContent === name, 5000, 'the category in the airport panel', cats.name);

  step(`airport editor (F3): add a stand at ${home}, then drop it`);
  await waitFor((h) => FG.layouts.settled(h), 60000, null, home);
  const ed = await evaluate(async (code) => {
    FG.ui.showAirport(code);
    await new Promise((r) => setTimeout(r, 500));
    FG.airportEdit.toggle(true);
    if (!FG.airportEdit.on) return { err: 'the editor did not open' };
    const lay = FG.layouts.get(code);
    const a = G.airportByCode[code];
    // the middle of the biggest apron, or the airport itself where the game made its layout up
    const ring = lay && lay.aprons.slice().sort((x, y) => y.length - x.length)[0];
    const p = ring ? [ring.reduce((s, q) => s + q[0], 0) / ring.length, ring.reduce((s, q) => s + q[1], 0) / ring.length] : [a.lat, a.lon];
    const n0 = lay ? lay.stands.length : 0;
    FG.airportEdit.click(p[0], p[1]);
    const b = document.querySelector('[data-ae="add"][data-kind="stand"]');
    if (!b) return { err: 'no "Add stand" button in the editor popup' };
    b.click();
    await new Promise((r) => setTimeout(r, 300));
    const lay2 = FG.layouts.get(code);
    const out = { real: !!lay, n0, n1: lay2 ? lay2.stands.length : 0, unsaved: FG.fixes.unsaved().includes(code) };
    G.apronOf(code); // the game lays the airport out with the fix
    FG.fixes.discard(code);
    FG.airportEdit.toggle(false);
    return out;
  }, home);
  if (ed.err) errors.push(`airport editor: ${ed.err}`);
  else {
    step(`editor: stands ${ed.n0} → ${ed.n1}${ed.real ? '' : ' (made-up layout)'}`);
    if (!ed.unsaved) errors.push('airport editor: the new stand is not an unsaved fix');
    if (ed.real && ed.n1 !== ed.n0 + 1) errors.push(`airport editor: the new stand did not reach the layout (${ed.n0} → ${ed.n1})`);
  }

  step(`build mode at ${home} (own it, 🏗 Build at the airport → Stand tool, click → it costs, undo gives it back)`);
  const bm = await evaluate(async (code) => {
    G.infraOf(code).stake = 100;
    FG.ui.showAirport(code);
    G.dirty = true;
    await new Promise((r) => setTimeout(r, 800));
    const btn = document.querySelector(`[data-action="airportBuild"][data-code="${code}"]`);
    if (!btn) return { err: 'no "Build at the airport" button in the airport panel' };
    btn.click();
    if (FG.airportEdit.building !== code) return { err: 'build mode did not open' };
    const lay = FG.layouts.get(code);
    const a = G.airportByCode[code];
    const ring = lay && lay.aprons.slice().sort((x, y) => y.length - x.length)[0];
    const p = ring ? [ring.reduce((s, q) => s + q[0], 0) / ring.length, ring.reduce((s, q) => s + q[1], 0) / ring.length] : [a.lat, a.lon];
    const stands0 = G.apronOf(code).stands.length;
    // (what it charges: the money itself moves with the flights meanwhile)
    const charged = [];
    const pay = G.payForBuilding;
    G.payForBuilding = function (c, full, what) { const err = pay.call(this, c, full, what); if (!err) charged.push(full); return err; };
    // the Runway tool: a click places one, the panel shows its price; not built (Cancel)
    const rt = document.querySelector('#apedit [data-ae="tool"][data-tool="runway"]');
    if (!rt) return { err: 'no Runway tool in the build panel' };
    rt.click();
    FG.airportEdit.click(a.lat - 0.01, a.lon + 0.01);
    const rinfo = document.getElementById('ae-pl-info');
    if (!rinfo || !/CHF/.test(rinfo.textContent)) return { err: 'placing a runway shows no price' };
    document.querySelector('#apedit [data-ae="cancel"]').click();
    if (FG.airportEdit.state.place) return { err: 'Cancel did not drop the runway being placed' };
    const b = document.querySelector('#apedit [data-ae="tool"][data-tool="stand"]');
    if (!b) return { err: 'no "Stand" tool in the build panel' };
    b.click();
    FG.airportEdit.click(p[0], p[1]);
    if (document.querySelector('.ae-popup')) return { err: 'build mode opened a window on the map' };
    await new Promise((r) => setTimeout(r, 300));
    const out = { paid: charged[0] || 0, ops: FG.fixes.player.ops(code).length, stands0, stands1: G.apronOf(code).stands.length, devUnsaved: FG.fixes.unsaved().length };
    document.querySelector('#apedit [data-ae="undo"]').click();
    out.back = -(charged[1] || 0);
    out.left = FG.fixes.player.ops(code).length;
    G.payForBuilding = pay;
    FG.airportEdit.toggle(false);
    return out;
  }, home);
  if (bm.err) errors.push(`build mode: ${bm.err}`);
  else {
    step(`build mode: stands ${bm.stands0} → ${bm.stands1}, paid ${bm.paid}, back ${bm.back}`);
    if (!(bm.paid > 0)) errors.push('build mode: the stand cost nothing');
    if (!bm.ops) errors.push('build mode: the stand is not in the save game (FG.fixes.player)');
    if (bm.devUnsaved) errors.push('build mode: it made an airport fix (it must stay in the save game)');
    if (bm.stands1 < bm.stands0) errors.push(`build mode: the airport lost stands (${bm.stands0} → ${bm.stands1})`);
    if (bm.back !== bm.paid || bm.left) errors.push(`build mode: undo did not take it back (${bm.back} of ${bm.paid} back, ${bm.left} changes left)`);
  }

  step(`airport editor: a new taxiway as a curve at ${home} (Add here → Curve, two points, 60°, Apply)`);
  const cu = await evaluate(async (code) => {
    FG.airportEdit.toggle(true);
    const a = G.airportByCode[code];
    const p = [a.lat + 0.004, a.lon + 0.004];
    FG.airportEdit.click(p[0], p[1]);
    const b = document.querySelector('[data-ae="add"][data-kind="curve"]');
    if (!b) return { err: 'no "Add Curve" button in the editor popup' };
    b.click();
    FG.airportEdit.click(p[0], p[1]);
    FG.airportEdit.click(p[0] + 0.0015, p[1] + 0.002);
    const st = FG.airportEdit.state;
    if (!st.curve) return { err: 'two clicks did not start a curve' };
    document.querySelector('[data-ae="curveAngle"][data-v="60"]').click();
    document.querySelector('[data-ae="applyCurve"]').click();
    const op = FG.fixes.ops(code).slice(-1)[0];
    const g = op && op.geom;
    const dir = (q, r) => Math.atan2(r[0] - q[0], (r[1] - q[1]) * Math.cos(q[0] * Math.PI / 180));
    const turn = g ? Math.abs((((dir(g[g.length - 2], g[g.length - 1]) - dir(g[0], g[1])) * 180) / Math.PI + 540) % 360 - 180) : 0;
    const out = { kind: op && op.op + ' ' + op.kind, points: g ? g.length : 0, turn: Math.round(turn), left: !!st.curve };
    // its width (as "Fit to satellite" sets it, without the satellite): the maps draw it that wide
    const wIn = document.getElementById('ae-twwidth');
    if (!wIn) out.width = 'no width field for the taxiway';
    else {
      wIn.value = '19';
      document.querySelector('[data-ae="setWidth"]').click();
      const last = FG.fixes.ops(code).slice(-1)[0];
      out.width = last && last.w === 19 && G.drawnTaxiways(code).some((l) => l.w === 19) ? 19 : `not drawn 19 m wide (${JSON.stringify(last && last.w)})`;
    }
    FG.fixes.discard(code);
    FG.airportEdit.toggle(false);
    return out;
  }, home);
  if (cu.err) errors.push(`airport editor, curve: ${cu.err}`);
  else {
    step(`curve: ${cu.kind}, ${cu.points} points, turns ${cu.turn}°, width ${cu.width}`);
    if (cu.width !== 19) errors.push(`airport editor: taxiway width: ${cu.width}`);
    if (cu.kind !== 'add taxiway' || cu.points < 10 || Math.abs(cu.turn - 60) > 1 || cu.left) errors.push(`airport editor: the curve went wrong (${JSON.stringify(cu)})`);
  }

  step('airport editor: delete part of a made-up layout (test airport ZZT on the sea, nothing mapped there)');
  const mu = await evaluate(async () => {
    const code = 'ZZT';
    const lat = 43.2;
    const lon = 7.6;
    FG.fixes.edit(code, [
      { op: 'add', kind: 'airport', geom: { code, name: 'Smoke test field', city: 'Test', country: 'FR', lat, lon, size: 2, minor: false } },
      { op: 'add', kind: 'runway', geom: [lat - 0.009, lon, lat + 0.009, lon, 30, 1] },
    ]);
    FG.layouts.get(code);
    const t0 = performance.now();
    while (FG.layouts.pending(code) && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 200));
    const made = FG.airportEdit.madeUp(code);
    const stands = made.filter((e) => e.kind === 'stand').length;
    const apron = made.find((e) => e.kind === 'apron');
    if (!apron || !stands) return { err: `no made-up layout to edit (${made.length} parts)` };
    FG.airportEdit.toggle(true);
    FG.ui.showAirport(code);
    const r = apron.geom;
    // a point on the apron, a third of the way in from its runway-side edge (clear of the stands)
    const at = [0, 1].map((k) => ((r[0][k] + r[1][k]) / 2) * 0.67 + ((r[2][k] + r[3][k]) / 2) * 0.33);
    FG.airportEdit.click(at[0], at[1]);
    const st = FG.airportEdit.state;
    const i = st.hits.findIndex((h) => h.kind === 'apron' && h.madeUp);
    if (i < 0) return { err: `the made-up apron can't be picked (hits: ${st.hits.map((h) => h.kind).join(', ') || 'none'})` };
    st.sel = st.hits[i]; // (as picked under "Also here")
    document.querySelector('[data-ae="del"]').click();
    const lay = FG.layouts.get(code);
    const out = {
      parts: made.length, stands, own: FG.layouts.has(code),
      apronGone: !!lay && !lay.aprons.some((g) => JSON.stringify(g) === JSON.stringify(apron.geom)),
      kept: lay ? lay.stands.length : 0, madeUpLeft: FG.airportEdit.madeUp(code).length,
    };
    G.apronOf(code); // the game lays it out from the fixes now
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    out.undone = !FG.layouts.has(code) && FG.airportEdit.madeUp(code).length === made.length;
    FG.fixes.discard(code);
    FG.airportEdit.toggle(false);
    out.unsaved = FG.fixes.unsaved();
    return out;
  });
  if (mu.err) errors.push(`airport editor, made-up layout: ${mu.err}`);
  else {
    step(`made up: ${mu.parts} parts, ${mu.stands} stands; after deleting its apron: own layout ${mu.own}, ${mu.kept} stands kept`);
    if (!mu.own || !mu.apronGone || mu.kept !== mu.stands || mu.madeUpLeft) errors.push(`airport editor: deleting a made-up apron went wrong (${JSON.stringify(mu)})`);
    if (!mu.undone) errors.push('airport editor: Ctrl+Z did not bring the made-up layout back');
    if (mu.unsaved.length) errors.push(`airport editor: unsaved fixes left (${mu.unsaved.join(', ')})`);
  }

  step('liveries (F7): the airline flies KLM, one plane Qatar, a design saved, its share code read back');
  const hasLw = await waitFor(() => window.FG && FG.liveryWin, 90000);
  if (!hasLw) warnings.push('Liveries window did not load in 90 s (CDN?): liveries not tested');
  else {
    await key('F7');
    const lw = await evaluate(async () => {
      const win = document.getElementById('win-liveries');
      if (!win || win.hidden) return { err: 'F7 opened no window' };
      const cards = win.querySelectorAll('.lw-card').length;
      if (cards < 30) return { err: `only ${cards} liveries to choose from` };
      win.querySelector('[data-lw=default][data-v=klm]').click();
      if (G.state.livery !== 'klm') return { err: 'Airline did not set the airline livery' };
      const p = G.state.planes[0];
      FG.liveryWin.open('choose', p.id);
      win.querySelector('[data-lw=plane][data-v=qatar]').click();
      if (p.livery !== 'qatar' || FG.livery(p).id !== 'qatar' || FG.livery(G.state.planes[1]).id !== 'klm') return { err: `plane livery: ${p.livery}` };
      win.querySelector('[data-lw=tab][data-v=design]').click();
      const title = win.querySelector('[data-lw-d=title]');
      title.value = 'SMOKE AIR';
      title.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 600));
      win.querySelector('[data-lw=save]').click();
      const mine = FG.liveries.library.find((l) => l.title === 'SMOKE AIR');
      if (!mine) return { err: 'the design was not saved' };
      const back = FG.liveryWin.fromCode(FG.liveryWin.shareCode(mine))[0];
      if (!back || back.title !== 'SMOKE AIR' || back.body !== mine.body) return { err: 'the share code did not read back' };
      FG.liveryWin.open('fleet');
      const rows = win.querySelectorAll('.lw-row').length;
      win.querySelector('.fg-win-close').click();
      return { cards, rows, mine: mine.name };
    });
    if (lw.err) errors.push(`liveries: ${lw.err}`);
    else step(`liveries: ${lw.cards} to choose from, ${lw.rows} planes in Fleet, saved "${lw.mine}"`);
  }

  step('3D view (V), following a plane');
  await evaluate(() => { document.querySelector('#speed-pop [data-speed="60"]').click(); });
  const has3d = await waitFor(() => window.FG && FG.view3d, 90000);
  if (!has3d) warnings.push('3D module did not load in 90 s (CDN?): 3D not tested');
  else {
    await evaluate(() => { FG.ui.map.setView([40.64, -73.78], 11, { animate: false }); }); // JFK
    await key('v');
    // (the first time: the warning that 3D is for strong devices)
    const warned = await waitFor(() => !!document.querySelector('#warn3d [data-w3=yes]'), 5000);
    if (!warned) errors.push('3D view: no warning before it opened the first time');
    else await evaluate(() => document.querySelector('#warn3d [data-w3=yes]').click());
    const loaded = await waitFor(() => FG.view3d.map && FG.view3d.map.loaded(), 60000);
    if (!loaded) warnings.push('3D map did not finish loading in 60 s (tiles?)');
    // Flat layers all come before labels, 3D buildings and planes: each flat layer after one of those costs
    // another 22 MB texture per terrain tile (2.6 GB low over the ground, and iPhones reloaded the page).
    const late = await evaluate(() => {
      const flat = ['background', 'fill', 'line', 'raster', 'hillshade', 'color-relief'];
      const ls = FG.view3d.map.getStyle().layers;
      const first = ls.findIndex((l) => !flat.includes(l.type));
      return first < 0 ? [] : ls.slice(first).filter((l) => flat.includes(l.type)).map((l) => `${l.id} (${l.type}) after ${ls[first].id}`);
    });
    if (late.length) errors.push(`3D: flat layers after labels or 3D layers (each adds a terrain texture per tile): ${late.join(', ')}`);
    // Switching keeps the place: 3D opens where the 2D map was, and 2D comes back where 3D was.
    const near = (a, lat, lon) => Math.abs(a.lat - lat) < 0.05 && Math.abs(a.lng - lon) < 0.05;
    const in3d = await evaluate(() => { const c = FG.view3d.map.getCenter(); return { lat: c.lat, lng: c.lng, z: FG.view3d.map.getZoom() }; });
    if (!near(in3d, 40.64, -73.78) || Math.abs(in3d.z - 10) > 0.01) errors.push(`3D did not open where the 2D map was (${JSON.stringify(in3d)})`);
    await evaluate(() => { FG.view3d.map.jumpTo({ center: [139.78, 35.55], zoom: 12 }); }); // HND
    await key('v');
    const in2d = await evaluate(() => { const c = FG.ui.map.getCenter(); return { lat: c.lat, lng: c.lng, z: FG.ui.map.getZoom() }; });
    if (!near(in2d, 35.55, 139.78) || in2d.z !== 13) errors.push(`2D did not come back where 3D was (${JSON.stringify(in2d)})`);
    await evaluate(() => { FG.ui.map.setView([46.91, 7.5], 14, { animate: false }); }); // BRN
    await key('v');
    const again = await evaluate(() => { const c = FG.view3d.map.getCenter(); return { lat: c.lat, lng: c.lng, z: FG.view3d.map.getZoom() }; });
    if (!near(again, 46.91, 7.5) || Math.abs(again.z - 13) > 0.01) errors.push(`3D did not open again where the 2D map was (${JSON.stringify(again)})`);
    // prepared scenery (js/scenery.js): the picker opens and closes; a small area at coarse detail is kept and read
    // back through fgsat://; deleting it takes its pictures out again
    step('prepared scenery: picker, a small area kept and read from the cache, deleted');
    const sc = await evaluate(() => Promise.race([new Promise((r) => setTimeout(() => r({ err: 'took over 60 s' }), 60000)), (async () => {
      if (!FG.scenery) return { err: 'FG.scenery missing' };
      // (paused while it downloads: the game at full speed meanwhile would only add crashes and the like to later steps)
      const running = FG.ui.speed > 0;
      if (running) document.getElementById('pause').click();
      try {
      FG.scenery.open({ code: 'BRN' });
      const shown = !!document.querySelector('#scenery .sc-side h2');
      const est = FG.scenery._estimate({ s: 46.7, w: 7.2, n: 47.1, e: 7.8, zmax: 16 });
      FG.scenery.close();
      if (!shown || document.querySelector('#scenery')) return { err: 'the picker did not open and close' };
      if (!(est.files > 1000 && est.files < 100000)) return { err: `estimate ${est.files} files` };
      if (!FG.scenery.ok) return { skip: 'no Cache Storage here' };
      const src = FG.view3d.map.getStyle().sources.satellite.tiles[0];
      if (!src.startsWith('fgsat://')) return { err: `3D satellite not through fgsat:// (${src})` };
      const area = { s: 46.91, w: 7.49, n: 46.92, e: 7.51, zmax: 7, name: 'smoke' };
      FG.scenery._start(area);
      while (FG.scenery.busy) await new Promise((r) => setTimeout(r, 200));
      const kept = FG.scenery.areas.find((a) => a.name === 'smoke');
      const before = FG.scenery.stats.cache;
      const lr = 46.915 * Math.PI / 180; // (BRN's zoom-7 tile)
      const [x, y] = [Math.floor((7.5 + 180) / 360 * 128), Math.floor((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2 * 128)];
      const got = await FG.scenery.protocol({ url: `fgsat://7/${y}/${x}` }).catch((e) => ({ e: String(e) }));
      const fromCache = FG.scenery.stats.cache - before;
      await FG.scenery._remove(FG.scenery.areas.indexOf(kept));
      return { files: kept && kept.files, complete: kept && kept.complete, bytes: got.data ? got.data.byteLength : got.e, fromCache, left: FG.scenery.areas.length };
      } finally { if (running && FG.ui.speed === 0) document.getElementById('pause').click(); }
    })()]));
    if (sc.err) errors.push(`prepared scenery: ${sc.err}`);
    else if (sc.skip) warnings.push(`prepared scenery: ${sc.skip}`);
    else if (!sc.files) warnings.push(`prepared scenery: nothing kept (${JSON.stringify(sc)}: tiles down?)`);
    else if (sc.fromCache !== 1 || !(sc.bytes > 1000)) errors.push(`prepared scenery: a kept picture not read from the cache (${JSON.stringify(sc)})`);
    else if (sc.left) errors.push('prepared scenery: the area was not deleted');
    // the ground under airports is levelled (js/flatground.js): Istanbul's runways lie over old mines in the heights
    step('3D ground: Istanbul\'s runways levelled');
    const level = await evaluate(() => Promise.race([new Promise((r) => setTimeout(() => r(null), 30000)), (async () => {
      const out = [];
      for (const rw of G.airportRunways('IST')) {
        const pts = [];
        for (let i = 0; i <= 30; i++) pts.push([rw[0] + (rw[2] - rw[0]) * i / 30, rw[1] + (rw[3] - rw[1]) * i / 30]);
        const h = await FG.flat.heightsAt(pts, 12);
        let bump = 0;
        for (let i = 1; i < h.length - 1; i++) bump = Math.max(bump, Math.abs(h[i] - (h[i - 1] + h[i + 1]) / 2));
        out.push({ bump, rise: Math.max(...h) - Math.min(...h) });
      }
      // the tile the map gets (a PNG made in js/flatground.js): no spikes (Brave's canvas noise made 256 m ones)
      const n = 4096, a = G.airportByCode.IST, sn = Math.sin(a.lat * Math.PI / 180);
      const res = await FG.flat.protocol({ url: `fgdem://12/${Math.floor((a.lon + 180) / 360 * n)}/${Math.floor((0.5 - Math.log((1 + sn) / (1 - sn)) / (4 * Math.PI)) * n)}` });
      const d = await FG.flat.pixels(await createImageBitmap(new Blob([res.data])));
      const hh = (k) => d[k * 4] * 256 + d[k * 4 + 1] + d[k * 4 + 2] / 256;
      let spikes = 0;
      for (let y = 1; y < 511; y++) for (let x = 1; x < 511; x++) { const k = y * 512 + x; if (Math.abs(hh(k) - (hh(k - 1) + hh(k + 1) + hh(k - 512) + hh(k + 512)) / 4) > 100) spikes++; }
      out.push({ bump: spikes, rise: 0 });
      return out;
    })()]));
    if (!level) warnings.push('3D ground: Istanbul\'s terrain tiles did not load in 30 s: levelling not tested');
    else if (level.some((r) => r.bump > 0.3 || r.rise > 40)) errors.push(`3D ground: Istanbul's runways not level: ${JSON.stringify(level)}`);
    else step(`levelled: bumps ≤ ${Math.max(...level.map((r) => r.bump)).toFixed(2)} m, rises ≤ ${Math.max(...level.map((r) => r.rise)).toFixed(0)} m`);
    // airport lights (js/airportlights.js, view3d.js lightsLayer): Zurich's long runways have full approach lights,
    // and zoomed out over it its lights are placed at their heights
    step('3D airport lights: Zurich from 15 km out');
    const sys = await evaluate(() => FG.airportLights.systems('ZRH').flat());
    if (!sys.includes('full')) errors.push(`airport lights: Zurich has no full approach lights (${JSON.stringify(sys)})`);
    await evaluate(() => { FG.view3d.lights.st.always = true; FG.view3d.map.jumpTo({ center: [8.40, 47.56], zoom: 11, pitch: 75, bearing: 140 }); });
    const lit = await waitFor(() => { const e = FG.view3d.lights.st.airports.get('ZRH'); return !!(e && e.heights && e.heights.every(Number.isFinite)); }, 30000);
    if (!lit) warnings.push('airport lights: Zurich\'s heights did not load in 30 s (terrain tiles?)');
    else {
      const n = await evaluate(() => ({ lights: FG.airportLights.of('ZRH').lights.length, airports: FG.view3d.lights.st.airports.size }));
      if (n.lights < 1000) errors.push(`airport lights: only ${n.lights} lights at Zurich`);
      else step(`${n.lights} lights at Zurich, ${n.airports} airports lit round the view`);
    }
    await evaluate(() => { FG.view3d.lights.st.always = false; });
    // water (js/water3d.js): the sea and the river Var at Nice, made from the map's water areas
    step('3D water: Nice by the sea');
    await evaluate(() => { FG.view3d.map.jumpTo({ center: [7.21, 43.655], zoom: 13.5, pitch: 70, bearing: 190 }); });
    const wet = await waitFor(() => [...FG.view3d.water.st.tiles.values()].some((e) => e.ready && e.mesh), 30000);
    if (!wet) {
      const n = await evaluate(() => ({ tiles: FG.view3d.water.st.tiles.size, masks: [...FG.view3d.water.st.tiles.values()].filter((e) => e.mask).length }));
      if (n.tiles && !n.masks) errors.push(`3D water: ${n.tiles} map tiles at Nice but no water in them`);
      else warnings.push(`3D water: not drawn at Nice in 30 s (map tiles? ${JSON.stringify(n)})`);
    }
    await evaluate(() => FG.ui.follow && FG.ui.follow(G.state.planes[0].id));
    await sleep(8000);
    // the chase camera starts close to the plane, in the air too (GitHub issue #6: at zoom 12 it was kilometres away)
    const chase = await evaluate(() => ({ follow: FG.view3d.follow, z: FG.view3d.map.getZoom() }));
    if (chase.follow && chase.z < 14.9) errors.push(`3D chase camera started far from the plane (zoom ${chase.z.toFixed(1)})`);
    // the ring round the followed plane (js/trackring.js) shows on the 3D map too
    const ring = await evaluate(() => !!document.querySelector('#view3d .track-ring:not([hidden])'));
    if (chase.follow && !ring) errors.push('track ring: not shown on the followed plane in 3D');
    // its model (once loaded) stands on landing gear (js/gear3d.js)
    const gear = await evaluate(() => { const e = FG.view3d.planes[G.state.planes[0].id]; return e ? { loaded: e.obj.userData.lift != null, gear: !!e.obj.userData.gear } : null; });
    if (gear && gear.loaded && !gear.gear) errors.push('3D view: the followed plane has no landing gear');
    // ... with working shock absorbers: a stroke for its legs, and the spring state once it is drawn
    const oleo = await evaluate(() => { const e = FG.view3d.planes[G.state.planes[0].id]; const o = e && e.obj.userData.oleo; return e && e.obj.userData.lift != null ? { o: !!o && o.main > 0 && o.mains.length >= 2, drawn: !!e.oleo } : null; });
    if (oleo && (!oleo.o || !oleo.drawn)) errors.push(`3D view: the followed plane's shock absorbers are missing (${JSON.stringify(oleo)})`);
    // the A320's and A350's doors (js/gearrig.js) are cut out of the plane's skin: shut they stay, flush, and only the
    // legs behind them go; halfway they are open with the legs on their way, and every stay still reaches its ends
    const doors = await evaluate(async () => {
      const { loadModel } = await import(new URL('js/models3d.js', location.href).href);
      const { setGear } = await import('./js/gear3d.js').catch(() => import(new URL('js/gear3d.js', location.href).href));
      const out = [];
      for (const t of ['A320', 'A350-900', 'A350-1000']) {
        const g = (await loadModel(t)).clone().getObjectByName('gear'), skins = [], hard = [], hinge = [], bars = [];
        g.traverse((o) => { if (o.userData.skin) skins.push(o); else if (o.isMesh && !o.userData.keep) hard.push(o); if (o.userData.hinge) hinge.push(o); if (o.userData.bar) bars.push(o); });
        const turned = () => hinge.filter((o) => Math.abs(o.quaternion.w) < 0.999).map((o) => o.name);
        setGear(g, 0.5);
        const mid = turned(), knees = bars.every((o) => o.children.every((q) => Number.isFinite(q.position.x + q.quaternion.w)));
        setGear(g, 0);
        const shut = turned().filter((n) => /^(md|n[af]|mh)/.test(n));
        const ok = skins.length >= 10 && skins.every((o) => o.visible) && hard.length > 30 && hard.every((o) => !o.visible) && ['mdl', 'mdr', 'mll', 'mlr', 'nfl', 'nl'].every((n) => mid.includes(n)) && !shut.length && knees;
        if (!ok) out.push(`${t}: ${skins.length} doors (${skins.filter((o) => o.visible).length} shown shut), ${hard.filter((o) => o.visible).length} parts still shown, moving ${mid.join(' ')}, not shut ${shut.join(' ')}`);
      }
      return out;
    });
    if (doors.length) errors.push(`landing gear doors: ${doors.join('; ')}`);
    step('landing gear doors (A320, A350): cut out of the skin, open with the legs on their way, shut they stay flush');
    step('3D cameras: B fly-by, N wing camera (N again: the other wing), V back to the chase camera');
    await evaluate(() => { if (!FG.ui.selectedPlane) FG.ui.selectPlane(G.state.planes[0].id); });
    await key('b');
    // (the spot is chosen in the next 3D frame: headless that can be 2 s or more away, so wait for it)
    await waitFor(() => !!FG.view3d.flyby, 10000);
    const fly = await evaluate(() => ({ cam: FG.view3d.follow && FG.view3d.cam, spot: !!FG.view3d.flyby }));
    await key('n');
    await sleep(1500);
    const side1 = await evaluate(() => FG.view3d.follow && FG.view3d.cam === 'wing' && FG.view3d.wingSide);
    await key('n');
    await sleep(1000);
    const side2 = await evaluate(() => FG.view3d.wingSide);
    await key('v');
    await sleep(1000);
    await waitFor(() => FG.view3d.map.getPitch() <= 80.01, 10000); // (the next 3D frame, as above)
    const back = await evaluate(() => ({ on: FG.view3d.on, follow: FG.view3d.follow, cam: FG.view3d.cam, pitch: FG.view3d.map.getPitch() }));
    if (fly.cam !== 'flyby' || !fly.spot) errors.push(`3D fly-by camera (B) did not start: ${JSON.stringify(fly)}`);
    if (!side1 || side2 !== -side1) errors.push(`3D wing camera (N, N again for the other wing) went wrong: ${side1} then ${side2}`);
    if (!back.on || !back.follow || back.cam !== 'chase' || back.pitch > 80.01) errors.push(`V did not bring back the chase camera: ${JSON.stringify(back)}`);

    step('fly it yourself (✈ Fly, P): the link to the flying mode (?play=fly) carries the plane and airport');
    const fl = await evaluate(() => {
      if (!FG.flyLink) return { err: 'js/flylink.js not loaded' };
      FG.ui.selectPlane(G.state.planes[0].id);
      const u = new URL(FG.flyLink.url(), location.href);
      const p = G.state.planes[0];
      return { play: u.searchParams.get('play'), type: u.searchParams.get('type'), want: p.type, from: u.searchParams.get('from'), back: u.searchParams.get('back'), btn: !!document.querySelector('.view3d-controls .fly'), pilot: !!FG.pilot };
    });
    if (fl.err || fl.play !== 'fly' || fl.type !== fl.want || !fl.from || !fl.back || !fl.btn || fl.pilot) errors.push(`fly it yourself link: ${JSON.stringify(fl)}`);

    step('3D wing bending and propellers: every drawn aircraft has its own livFlex, up in the air and drooping on the ground; propellers, control surfaces and the parts that can break off found');
    const flex = await evaluate(() => {
      const out = { air: [], ground: [], shared: 0, noParts: 0 };
      const seen = new Set();
      for (const [id, e] of Object.entries(FG.view3d.planes)) {
        const u = e.obj.userData.liv;
        if (!u || e.flex == null) continue; // (no model yet, or not drawn)
        for (const x of u) { if (seen.has(x) || seen.has(x.livCut && x.livCut.value)) out.shared++; seen.add(x); seen.add(x.livCut && x.livCut.value); }
        // (the parts that can break off: their own livCut / livKeep, nothing broken on the airline's planes)
        for (const x of u) if (!(x.livCut && x.livCut.value.isVector4 && x.livKeep && x.livKeep.value.isVector4 && x.livCut.value.length() === 0)) out.noParts++;
        const p = G.state.planes.find((q) => q.id === id);
        const st = p && p.status === 'flying' && G.flightState(p, FG.ui.time);
        if (st && ['climb', 'cruise', 'descent', 'approach'].includes(st.phase)) out.air.push(e.flex);
        else if (!st) out.ground.push(e.flex);
      }
      return out;
    });
    if (flex.shared) errors.push(`3D wing bending: ${flex.shared} livFlex or livCut uniforms shared between aircraft`);
    if (flex.noParts) errors.push(`3D broken-off parts: ${flex.noParts} aircraft materials without their own livCut / livKeep, or with parts broken off`);
    if (flex.air.some((f) => !(f > 0.01 && f < 0.1))) errors.push(`3D wing bending: wings in the air not bent up a little: ${flex.air.join(', ')}`);
    if (flex.ground.some((f) => !(f < 0 && f > -0.03))) errors.push(`3D wing bending: parked wings not drooping a little: ${flex.ground.join(', ')}`);
    if (!flex.air.length && !flex.ground.length) warnings.push('3D wing bending: no aircraft model drawn to check');
    // (the Q400's, ATR's and DC-3's propellers and the A320's, A350-900's and A330's fans are found and turn: livHub;
    // the A320's and the ATR's ailerons, flaps, elevators and rudder are found: livSurf, js/livery.js)
    const parts = await evaluate(async () => {
      const m = await import('/js/models3d.js');
      const { inPart, PARTS } = await import('/js/livery.js');
      const out = {};
      for (const file of ['q400', 'atr42', 'a320', 'a20n', 'a359', 'a359-9', 'a333', 'dc3', 'b738']) {
        const type = Object.keys(FG.data.models).find((t) => FG.data.models[t] === file);
        const s = await m.loadModel(type, undefined, false); // (the full model, also where Chrome draws without a graphics chip)
        // (what turns reaches in to its hub: a ring that doesn't is a cowling, as the 737's inlet lip was)
        const hubs = {};
        s.traverse((o) => {
          const h = o.isMesh && o.geometry.attributes.livHub, pos = h && o.geometry.attributes.position;
          if (h) for (let i = 0; i < pos.count; i++) if (h.getZ(i) > 0.5) {
            const r = Math.hypot(pos.getX(i) - h.getX(i), pos.getZ(i) - h.getY(i));
            const k = `${h.getX(i)},${h.getY(i)}`;
            const b = hubs[k] || (hubs[k] = [r, r]);
            b[0] = Math.min(b[0], r); b[1] = Math.max(b[1], r);
          }
        });
        // (how far out the elevators reach, inner end over outer, and how much of the fin's height the rudder has)
        const e = [Infinity, 0], r = [Infinity, -Infinity];
        let top = -Infinity;
        s.traverse((o) => {
          const a = o.isMesh && o.geometry.attributes.livSurf, p = a && o.geometry.attributes.position;
          if (a) for (let i = 0; i < p.count; i++) {
            top = Math.max(top, p.getZ(i));
            if (a.getX(i) === 3) { e[0] = Math.min(e[0], Math.abs(p.getX(i))); e[1] = Math.max(e[1], Math.abs(p.getX(i))); }
            if (a.getX(i) === 4) { r[0] = Math.min(r[0], p.getZ(i)); r[1] = Math.max(r[1], p.getZ(i)); }
          }
        });
        // (the parts that break off, as the shader cuts them: js/livery.js PARTS, inPart)
        const pieces = { tip: 0, wing: 0, elev: 0, rud: 0, nose: 0, tail: 0, both: 0, surfOff: 0, wingInTail: 0 };
        s.traverse((o) => {
          const span = o.isMesh && o.material.userData && o.material.userData.livSpanOf, a = span && o.geometry.attributes.livSurf, p = a && o.geometry.attributes.position;
          if (p) for (let i = 0; i < p.count; i++) {
            const x = p.getX(i), k = a.getX(i);
            if (inPart({ kind: 'wing', side: -1, cut: PARTS.tip.cut }, x, k, span)) pieces.tip++;
            if (inPart({ kind: 'wing', side: -1, cut: PARTS.wing.cut }, x, k, span)) pieces.wing++;
            if (inPart({ kind: 'elev', side: 0 }, x, k, span)) pieces.elev++;
            if (inPart({ kind: 'rud', side: 0 }, x, k, span)) pieces.rud++;
            // (the fuselage's sections: the nose and the tail apart, the tail with all of the elevators and rudder, no wing in it)
            const brk = o.material.userData.livBreakOf, hw = o.material.userData.livHalfOf, y = p.getY(i);
            const nose = inPart({ kind: 'body', side: 1 }, x, k, span, y, brk, hw), tail = inPart({ kind: 'body', side: -1 }, x, k, span, y, brk, hw);
            if (nose) pieces.nose++;
            if (tail) pieces.tail++;
            if (nose && tail) pieces.both++;
            if (k > 2.5 && !tail) pieces.surfOff++;
            if (tail && (k === 1 || k === 2)) pieces.wingInTail++;
          }
        });
        out[file] = { props: s.userData.props, surfaces: s.userData.surfaces, flapFaces: s.userData.flapFaces, hollow: Object.values(hubs).filter(([a, b]) => a > 0.5 * b).length, elevIn: e[0] / e[1], rudShare: (r[1] - r[0]) / (top - r[0]), pieces };
      }
      return out;
    });
    // (and the jets' fans: one in each engine, nothing else turning: GitHub issues #8, #9. Not the old A350 model's (the
    // A350-1000's): its fan is a picture on the cowling, nothing there can turn; the A350-900's own model has blades)
    for (const file of ['q400', 'atr42', 'a320', 'a20n', 'a359-9', 'a333', 'dc3', 'b738']) {
      if (parts[file].props !== 2) errors.push(`3D propellers and fans: ${file} has ${parts[file].props} found, not 2`);
      if (parts[file].hollow) errors.push(`3D propellers and fans: ${file} turns ${parts[file].hollow} ring(s) that do not reach their hub (a cowling?)`);
    }
    // (all of the A350-900's blades turn with the spinner, and nothing round them: three of 22 did, with a band of the inlet)
    const a359 = await evaluate(async () => {
      const turns = {};
      (await (await import('/js/models3d.js')).loadModel('A350-900', undefined, false)).traverse((o) => {
        const h = o.isMesh && o.geometry.attributes.livHub;
        if (h) { let n = 0; for (let i = 0; i < h.count; i++) n += h.getZ(i) > 0.5; turns[o.name] = n / h.count; }
      });
      return turns;
    });
    for (const [name, share] of Object.entries(a359)) {
      const want = /^(fan_left|fan_right|spinners)$/.test(name) ? 1 : 0;
      if (share !== want) errors.push(`3D A350-900 fans: ${share} of ${name} turns, not ${want}`);
    }
    if (!('fan_left' in a359 && 'fan_right' in a359 && 'spinners' in a359)) errors.push(`3D A350-900 fans: no fan meshes of their own in ${Object.keys(a359).join(', ')}`);
    // (every model can lose a wing tip, a wing, its elevators and its rudder: the tip a part of the outer wing)
    for (const file of ['q400', 'atr42', 'a320', 'a20n', 'a359', 'a359-9', 'a333', 'dc3', 'b738']) {
      const q = parts[file].pieces;
      if (!(q.tip > 0 && q.wing > q.tip && q.elev > 0 && q.rud > 0)) errors.push(`3D broken-off parts: ${file} ${JSON.stringify(q)}`);
      if (!(q.nose > 0 && q.tail > 0) || q.both || q.surfOff || q.wingInTail) errors.push(`3D fuselage sections (js/livery.js bodyBreaks): ${file} ${JSON.stringify(q)}`);
    }
    for (const file of ['atr42', 'a320', 'a20n']) {
      const missing = ['aileron', 'flap', 'elevator', 'rudder'].filter((_, i) => !(parts[file].surfaces && parts[file].surfaces[i + 1] > 0));
      if (missing.length) errors.push(`3D control surfaces: ${file} has no ${missing.join(', ')}`);
    }
    // (elevators from beside the tail cone out to the tips, the rudder up the whole fin: the A350 had no elevators,
    // the A320's were a few vertices at the tips and its rudder only the top of the fin)
    for (const file of ['q400', 'atr42', 'a320', 'a20n', 'a359', 'a359-9', 'a333', 'dc3']) {
      const { elevIn, rudShare } = parts[file];
      if (!(elevIn < 0.35)) errors.push(`3D elevators: ${file}'s start ${elevIn} of the way out, not beside the fuselage`);
      if (!(rudShare > 0.8)) errors.push(`3D rudder: ${file}'s covers ${rudShare} of the fin's height`);
    }
    // (the flaps are cut out of the wing, so they slide back on their own and are painted apart: cutFlaps)
    for (const file of ['atr42', 'q400', 'a320', 'a20n']) if (!(parts[file].flapFaces > 0)) errors.push(`3D flaps: ${file} has no flaps cut out of its wing`);

    step("3D thrust reversers: every type has its kind; each engine found once (the CRJ's nacelle in two pieces, not the A350's wing tip, Concorde's four nozzles in its twin nacelles); they brake harder than brakes alone)");
    const revs = await evaluate(async () => {
      const m = await import('/js/models3d.js');
      const D = FG.data;
      const out = { missing: Object.keys(D.aircraft).filter((t) => !D.reversers[t]), engines: {}, own: 0, drawn: 0,
        // (they slow it down: an A320 brakes harder than a BAe 146, which has none, and an A380 in between)
        decel: ['A320', 'A380-800', 'BAE146'].map((t) => G.brakeDecel(t)) };
      for (const type of ['A320', 'B737-800', 'CRJ900', 'A350-900', 'A380-800', 'CONCORDE']) out.engines[type] = ((await m.loadModel(type)).userData.revX || []).length;
      for (const e of Object.values(FG.view3d.planes)) {
        const u = e.obj.userData.liv;
        if (!u || !u.length) continue;
        out.drawn++;
        if (u.every((x) => x.livRev && x.livRevKind && x.livRevX)) out.own++;
      }
      return out;
    });
    if (revs.missing.length) errors.push(`3D thrust reversers: no kind for ${revs.missing.join(', ')}`);
    const wantEngines = { A320: 2, 'B737-800': 2, CRJ900: 2, 'A350-900': 2, 'A380-800': 4, CONCORDE: 4 };
    if (!(revs.decel[0] > revs.decel[1] && revs.decel[1] > revs.decel[2])) errors.push(`3D thrust reversers: landing decelerations A320, A380, BAe 146 not in order: ${revs.decel.join(', ')}`);
    for (const [t, n] of Object.entries(wantEngines)) if (revs.engines[t] !== n) errors.push(`3D thrust reversers: ${t} has ${revs.engines[t]} engines found, not ${n}`);
    if (revs.own !== revs.drawn) errors.push(`3D thrust reversers: ${revs.drawn - revs.own} of ${revs.drawn} drawn aircraft without their own livRev uniforms`);

    step('3D night: the night side of the world on the ground (not one darkness from the view centre), each aircraft as light as it is where it is, their lights');
    await sleep(1500);
    const n3 = await evaluate(() => {
      const m = FG.view3d.map;
      const c = m.getCenter();
      const want = 1 - G.daylight(c.lat, c.lng, FG.ui.time);
      const lit = Object.values(FG.view3d.planes).filter((e) => e.obj.userData.nav).length;
      // the picture: dark where the sun is far under the horizon, clear where it is high
      const sp = G.sunPoint(FG.ui.time);
      const night = m.fgDay && m.fgDay.pic;
      const shade = [];
      for (const k of FG.view3d.planes ? Object.values(FG.view3d.planes) : []) {
        const u = k.obj.userData.liv && k.obj.userData.liv[0];
        if (u && u.livLight) shade.push(u.livLight.value);
      }
      return { want, have: m.fgDay && m.fgDay.night, night, antipode: [-sp.lat, sp.lon > 0 ? sp.lon - 180 : sp.lon + 180], shade,
        lit, models: Object.values(FG.view3d.planes).filter((e) => e.obj.userData.liv).length };
    });
    if (n3.have == null || Math.abs(n3.have - n3.want) > 0.1 || !n3.night) errors.push(`3D night: ${JSON.stringify(n3)}`);
    if (n3.shade.some((x) => !(x >= 0.15 && x <= 1))) errors.push(`3D night: aircraft light out of range ${n3.shade.join(', ')}`);
    if (n3.models && n3.lit < n3.models) errors.push(`3D aircraft lights: ${n3.lit} of ${n3.models} models have them`);

    step('3D satellite: 🛰 not under the plane window while following; Settings → Map style switches the 3D ground too');
    const sat = await evaluate(async () => {
      const v = FG.view3d;
      const shown = () => ({ sat: v.satellite, layer: v.map.getLayoutProperty('satellite', 'visibility'),
        bg: v.map.getPaintProperty(v.map.getStyle().layers.find((l) => l.type === 'background').id, 'background-color') });
      FG.planeWin.open(G.state.planes[0].id);
      await new Promise((r) => setTimeout(r, 300));
      // (the plane window opens top left, where the 3D buttons were; other popups the test left open don't count)
      const b = document.querySelector('#view3d .sat').getBoundingClientRect();
      const w = document.querySelector('.plane-win').getBoundingClientRect();
      const covered = b.width && w.width && b.left < w.right && w.left < b.right && b.top < w.bottom && w.top < b.bottom
        ? `the plane window (${Math.round(w.left)},${Math.round(w.top)} ${Math.round(w.width)}×${Math.round(w.height)})` : !b.width ? 'not shown' : null;
      document.getElementById('settings-btn').click();
      document.querySelector('[data-set="base"][data-v="Standard"]').click();
      const std = shown();
      document.querySelector('[data-set="base"][data-v="Satellite"]').click();
      const back = shown();
      document.getElementById('settings').hidden = true;
      return { covered, std, back };
    });
    if (sat.covered) errors.push(`3D: the 🛰 Satellite button is covered (by ${sat.covered}) while following`);
    if (sat.std.sat || sat.std.layer !== 'none') errors.push(`3D: Settings → Map style → Standard did not switch the 3D satellite off (${JSON.stringify(sat.std)})`);
    if (!sat.back.sat || sat.back.layer !== 'visible' || sat.back.bg === sat.std.bg) errors.push(`3D: Settings → Map style → Satellite did not bring the 3D satellite back (${JSON.stringify(sat.back)})`);

    step('photo mode (F9): the game paused, own time and weather, the High renderer draws, a picture, all as it was afterwards');
    const ph0 = await evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      if (FG.ui.speed === 0) document.getElementById('pause').click();
      const m = FG.view3d.map, c = m.getCenter();
      m.setPixelRatio(0.25); // (small pictures: a software renderer draws them)
      const was = { speed: FG.ui.speed, fov: m.getVerticalFieldOfView(), cover: G.weatherAt(c.lat, c.lng, G.state.time).cover };
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F9', bubbles: true }));
      await wait(800);
      const P = FG.photo, out = { was, active: P.active, paused: FG.ui.speed === 0, t: G.state.time };
      if (!P.active) return out;
      P.noSave = true;
      P.set('lens', 35);
      P.setWeather('broken');
      P.light('Golden hour');
      P.s.quality = 'high';
      P.set('contrast', 0);
      if (m.getZoom() < 9) m.jumpTo({ zoom: 9 });
      const st = FG.view3d.photo.st;
      st.quick = false; // (from here on)
      // (its first quick picture has the same light and clouds; without a graphics card the fine ones take minutes: stop there)
      const iv = setInterval(() => {
        if (!st.error && !(st.hdr && st.lit && st.quick)) return;
        clearInterval(iv);
        window.phFirst = { error: st.error, elev: st.lit && st.lit.elev };
        P.s.quality = 'game';
        P.set('contrast', 0);
      }, 20);
      return out;
    });
    if (!ph0.active || !ph0.paused) errors.push(`photo mode: F9 did not open it with the game paused (${JSON.stringify(ph0)})`);
    else {
      await waitFor(() => !!window.phFirst, 90000, 'the photo renderer\'s first picture');
      const ph1 = await evaluate(async () => {
        const P = FG.photo, m = FG.view3d.map;
        const out = { ...window.phFirst, same: G.state.time };
        P.s.size = 'screen';
        P.set('contrast', 0);
        const pic = await P.shoot();
        out.pic = pic && { w: pic.w, h: pic.h, size: pic.blob.size, name: pic.name };
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise((r) => setTimeout(r, 300));
        P.noSave = false;
        P.s.quality = 'high';
        m.setPixelRatio(1);
        const c = m.getCenter();
        return { ...out, active: P.active, speed: FG.ui.speed, fov: m.getVerticalFieldOfView(), sunTime: G.sunTime, photoWx: G.photoWx, cover: G.weatherAt(c.lat, c.lng, out.same).cover };
      });
      if (ph1.error) errors.push(`photo mode: the High renderer failed: ${ph1.error}`);
      if (!(Math.abs(ph1.elev - 7) < 2)) errors.push(`photo mode: golden hour has the sun at ${ph1.elev}°`);
      if (ph1.same !== ph0.t) errors.push('photo mode: the game ran on');
      if (!ph1.pic || !(ph1.pic.w > 300) || !(ph1.pic.size > 5000)) errors.push(`photo mode: no picture (${JSON.stringify(ph1.pic)})`);
      if (ph1.active || ph1.speed !== ph0.was.speed || Math.abs(ph1.fov - ph0.was.fov) > 0.01 || ph1.sunTime != null || ph1.photoWx) errors.push(`photo mode: not all as it was after leaving (${JSON.stringify(ph1)}, before ${JSON.stringify(ph0.was)})`);
      else step(`photo mode: sun at ${ph1.elev.toFixed(1)}°, picture ${ph1.pic && `${ph1.pic.w}×${ph1.pic.h}, ${Math.round(ph1.pic.size / 1024)} kB`}`);
    }
    await key('v');
    await sleep(1000);
  }

  step('bug report (F5): the panel opens instead of a reload, with the game details');
  for (const type of ['rawKeyDown', 'keyUp']) await cmd('Input.dispatchKeyEvent', { type, key: 'F5', code: 'F5', windowsVirtualKeyCode: 116 });
  await sleep(500);
  const bug = await evaluate(() => {
    const el = document.getElementById('bugreport');
    const out = { open: !el.hidden, form: !!document.getElementById('br-title'), details: FG.bugs.details() };
    document.querySelector('#bugreport [data-br="kind"][data-k="idea"]').click();
    out.kind = FG.bugs.state.kind;
    out.stillForm = !!document.getElementById('br-text');
    FG.bugs.toggle(false);
    return out;
  });
  if (!bug.open || !bug.form || !bug.stillForm || bug.kind !== 'idea') errors.push(`bug report panel: ${JSON.stringify({ ...bug, details: undefined })}`);
  if (!/Version: \d+/.test(bug.details) || !/Game: /.test(bug.details)) errors.push(`bug report details incomplete:\n${bug.details}`);

  step('background tab: another tab in front, the game runs on (at 60×: 4 s are 4 game minutes)');
  await evaluate(() => { // (a newspaper pauses the game: read them all first)
    for (let i = 0; i < 50 && !document.getElementById('newspaper').hidden; i++) document.querySelector('[data-action=newsNext]').click();
    if (FG.ui.speed === 0) document.getElementById('pause').click();
  });
  const front = await send('Target.createTarget', { url: 'about:blank' });
  await sleep(500);
  const bg = { t0: await evaluate(() => FG.ui.time), hidden: await evaluate(() => document.hidden) };
  await sleep(4000);
  bg.t1 = await evaluate(() => FG.ui.time);
  await send('Target.closeTarget', { targetId: front.targetId });
  await send('Target.activateTarget', { targetId });
  step(`background tab: ${(bg.t1 - bg.t0).toFixed(1)} game minutes in 4 s${bg.hidden ? '' : ' (the page was not hidden)'}`);
  if (bg.hidden && bg.t1 - bg.t0 < 3) errors.push(`background tab: the game slowed down (${(bg.t1 - bg.t0).toFixed(1)} game minutes in 4 s at 60×)`);

  step('save and reload');
  await evaluate(() => { G.save(); window.fgOldPage = true; }); // (marks this page: the wait below is for the new one)
  await cmd('Page.reload');
  await waitFor(() => !window.fgOldPage && window.FG && FG.ui && FG.game && G.state.planes.length >= 1, 60000, 'the game after a reload');
  await evaluate(() => document.querySelector('[data-st=continue]') && document.querySelector('[data-st=continue]').click());
  await sleep(2000);

  step('missions (?play=missions): the list, every mission\'s airport, runway and aircraft are there, one starts and waits, the airline\'s save is left alone; and back');
  const saved = await evaluate(() => { G.save(); return localStorage.length && JSON.stringify(Object.entries(localStorage).filter(([k]) => /save/i.test(k)).map(([k, v]) => [k, v.length])); });
  await cmd('Page.navigate', { url: `${ORIGIN}/?play=missions` });
  await waitFor(() => window.FG && FG.missions && document.getElementById('mission-screen') && FG.game.state, 90000, 'the missions');
  const ms = await evaluate(async () => {
    const bad = [], P = FG.pilot;
    for (const m of FG.missions.list) {
      if (!P.types[m.type]) bad.push(`${m.id}: no ${m.type}`);
      for (const code of [m.at, m.start.from].filter(Boolean)) if (!G.airportByCode[code] || !P.ends(code).length) bad.push(`${m.id}: no runway at ${code}`);
      const e = m.at && P.ends(m.at).slice().sort((a, b) => Math.abs(((a.course - m.rw + 540) % 360) - 180) - Math.abs(((b.course - m.rw + 540) % 360) - 180))[0];
      if (e && Math.abs(((e.course - m.rw + 540) % 360) - 180) > 8) bad.push(`${m.id}: the runway at ${m.at} runs ${Math.round(e.course)}°, not ${m.rw}°`);
      if (m.bonus.length !== 2 || m.bonus.some((b) => !FG.missions.BONUS[b.k])) bad.push(`${m.id}: its stars`);
      for (const k of ['m', 's']) if (!(await fetch(`img/${k}-${m.id}.webp`)).ok) bad.push(`${m.id}: no picture (tools/pictures.mjs)`);
    }
    const n = document.querySelectorAll('.ms-item').length;
    if (n !== FG.modes.MISSIONS) bad.push(`the menu says ${FG.modes.MISSIONS} missions, there are ${n} (js/modes.js)`);
    if (Object.keys(P.types).length !== FG.modes.AIRCRAFT) bad.push(`the menu says ${FG.modes.AIRCRAFT} aircraft, there are ${Object.keys(P.types).length} (js/modes.js)`);
    FG.missions.start('woods');
    return { n, list: FG.missions.list.length, bad, save: G.save() };
  });
  if (ms.bad.length || ms.n !== ms.list || ms.save !== false) errors.push(`missions: ${JSON.stringify(ms)}`);
  await waitFor(() => document.querySelector('#mission-ready button:not(:disabled)'), 60000, 'the mission to be ready');
  const mr = await evaluate(async () => {
    const s = FG.pilot.state, h = s.h, waits = s.paused;
    document.querySelector('#mission-ready button').click();
    const go = !s.paused && FG.missions.run.ready;
    for (let i = 0; i < 100; i++) FG.pilot.step(0.05);
    await new Promise((ok) => setTimeout(ok, 400));
    const out = { type: FG.pilot.type, waits, go, moved: s.airT > 4, h, line: document.getElementById('mission-line').textContent, wx: G.airportWeather('QBC').windKt };
    FG.pilot.stop();
    return out;
  });
  if (mr.type !== 'DC-3' || !mr.waits || !mr.go || !mr.moved || !/Runway/.test(mr.line)) errors.push(`mission: ${JSON.stringify(mr)}`);
  else step(`missions: ${ms.n} of them; the first: ${mr.line}`);
  await waitFor(() => !!document.getElementById('mission-screen'), 10000, 'the list after the mission');

  step('career (?play=career): a DC-3 to begin with, every aircraft and special flight can be flown, a job pays, research and buying, a place and the balloon found, the speed-up');
  await cmd('Page.navigate', { url: `${ORIGIN}/?play=career` });
  await waitFor(() => window.FG && FG.career && document.querySelector('.ca-welcome') && FG.game.state && FG.view3d && FG.view3d.on, 90000, 'the career');
  const ca = await evaluate(async () => {
    const bad = [], D = FG.data.career, P = FG.pilot, C = FG.career, nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
    for (const t of Object.keys(P.types)) if (!D.planes[t]) bad.push(`no ${t} in D.planes`);
    for (const [t, p] of Object.entries(D.planes)) { if (!P.types[t]) bad.push(`${t} can't be flown`); if (!p.special && p.price && !D.planes[p.after]) bad.push(`${t}: comes after nothing`); if (p.special && !D.special.some((s) => s.id === p.special && s.type === t)) bad.push(`${t}: no way to win it`); }
    for (const h of D.homes) if (!G.airportByCode[h]) bad.push(`no airport ${h}`);
    for (const m of [...D.presents, ...D.cargo]) { const e = G.airportByCode[m.at] && P.ends(m.at).find((x) => Math.abs(((x.course - m.rw + 540) % 360) - 180) < 8); if (!e) bad.push(`${m.id}: no runway ${m.rw}° at ${m.at}`); if (m.bonus.some((b) => !FG.missions.BONUS[b.k])) bad.push(`${m.id}: its stars`); }
    if (new Set(D.finds.map((f) => f.id)).size !== D.finds.length) bad.push('two places with one id');
    document.querySelector('[data-do=begin]').click();
    for (const t of Object.keys(D.planes)) { C.c = { at: 'ZRH', planes: ['DC-3', t], known: ['DC-3', t], plane: t }; const n = C.jobs().length; if (n < 4) bad.push(`${t}: ${n} jobs from Zurich`); }
    C.c = { at: 'ZRH', planes: ['DC-3'], known: ['DC-3'], plane: 'DC-3', points: 100, money: 70000 };
    for (const t of ['explore', 'special', 'flights', 'planes']) { C.open({ tab: t }); await nap(150); if (!document.querySelector(`.ca-p-${t}`) || !document.querySelector(`.ca-p-${t}`).children.length) bad.push(`the page ${t} is empty`); }
    document.querySelector('[data-learn="ATR72-600"]').click(); document.querySelector('[data-buy="ATR72-600"]').click();
    if (!C.c.planes.includes('ATR72-600') || C.c.points !== 20 || C.c.money !== 5000) bad.push(`research and buying: ${JSON.stringify([C.c.planes, C.c.points, C.c.money])}`);
    C.c.plane = 'DC-3'; C.open({ tab: 'flights' });
    document.querySelector('[data-job="0"][data-half]').click();
    return bad;
  });
  if (ca.length) errors.push(`career: ${ca.join('; ')}`);
  await waitFor(() => document.querySelector('#mission-ready button:not(:disabled)'), 60000, 'the job to be ready');
  const pay = await evaluate(async () => {
    const s = FG.pilot.state, c = FG.career.c, was = c.money, e = FG.missions.run.end;
    document.querySelector('#mission-ready button').click();
    await new Promise((ok) => setTimeout(ok, 300));
    // (set down on the runway: this is about the money)
    const [lat, lon] = FG.pilot.api.offset(e.lat, e.lon, e.course, 300);
    Object.assign(s, { lat, lon, psi: e.course, track: e.course, onGround: true, landed: true, V: 0, gsMs: 0, h: s.groundH, gearDown: true, gear: 1, lever: 0, touch: { fpm: -120, kt: 80, crab: 0, lat, lon, at: performance.now(), on: true, rating: 'smooth' } });
    for (let i = 0; i < 100 && !document.getElementById('mission-result'); i++) await new Promise((ok) => setTimeout(ok, 100));
    return { got: c.money - was, at: c.at === FG.missions.run.m.at, said: !!document.querySelector('#mission-result .ca-pay'), kept: JSON.parse(localStorage.getItem('flightgame.career')).money === c.money };
  });
  if (!(pay.got > 1000) || !pay.at || !pay.said || !pay.kept) errors.push(`career, a job's pay: ${JSON.stringify(pay)}`);
  await evaluate(() => document.querySelector('#mission-result [data-r=list]').click());
  await waitFor(() => !!document.getElementById('career-screen'), 10000, 'the career after the job');
  await evaluate(() => { FG.career.c.at = 'INN'; FG.career.startFree(); });
  await waitFor(() => FG.pilot.active && !FG.pilot.state.loading, 60000, 'the free flight');
  const fr = await evaluate(async () => {
    const P = FG.pilot, s = P.state, c = FG.career.c, nap = (ms) => new Promise((ok) => setTimeout(ok, ms)), out = {};
    Object.assign(s, { lat: 47.4, lon: 10.985, h: s.groundH + 3000, V: 80, onGround: false, gearDown: false, gear: 0, gamma: 0, paused: true });
    await nap(50); s.paused = false; await nap(500);
    out.found = !!c.finds.zugspitze; out.line = document.getElementById('career-line').textContent;
    s.h = s.groundH + 2000; s.warn = []; P.setWarp(16); out.hand = s.warp;
    const a = { lat: s.lat, lon: s.lon }; P.step(0.05); out.fast = (G.distanceKm(a, s) * 1000) / s.V / 0.05;
    s.h = s.groundH + 150; P.step(0.02); out.low = s.warp;
    // watched again (F10, fly/src/replay.js) over the same place: nothing is found or paid a second time
    const found = c.finds.zugspitze; delete c.finds.zugspitze;
    const was = JSON.stringify(c);
    s.h = s.groundH + 2500; out.replay = FG.replay.watch({ t: 0 });
    await nap(900); out.over = s.lat > 47.3 && P.replaying;
    FG.replay.close(); out.same = JSON.stringify(c) === was; out.back = P.active && !P.replaying;
    c.finds.zugspitze = found;
    P.stop();
    return out;
  });
  if (!fr.found || !fr.line || fr.hand !== 4 || !(fr.fast > 3 && fr.fast < 5) || fr.low !== 1 || !fr.replay || !fr.over || !fr.same || !fr.back) errors.push(`career, a free flight: ${JSON.stringify(fr)}`);
  await cmd('Page.navigate', { url: `${ORIGIN}/?play=tycoon&go=1` });
  await waitFor(() => window.FG && FG.modes && FG.modes.current === 'tycoon' && FG.ui && document.getElementById('start-screen').hidden && document.getElementById('loading').hidden, 60000, 'the airline again (?play=tycoon&go=1)');
  const saved2 = await evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /save/i.test(k)).map(([k, v]) => [k, v.length])));
  if (saved !== saved2) errors.push(`missions changed the airline's save: ${saved} → ${saved2}`);

  step('save file: the same game loads from its own file; the desktop game\'s own save.json is turned down with a hint');
  const fileLoad = await evaluate(() => {
    const before = { time: G.state.time, planes: G.state.planes.length };
    const own = G.loadFile(G.saveFile());
    const desktop = G.loadFile(JSON.stringify({ carried_today: {}, planes: [], slots: {}, time: 0 }));
    return { own, desktop, same: G.state.time === before.time && G.state.planes.length === before.planes };
  });
  if (fileLoad.own || !/desktop game/.test(fileLoad.desktop || '') || !fileLoad.same) errors.push(`save file: ${JSON.stringify(fileLoad)}`);

  step('styles: each one picked in Settings, the section bar still there');
  for (const id of await evaluate(() => FG.themes.list.map((t) => t.id))) {
    const bar = await evaluate((id) => {
      if (document.getElementById('settings').hidden) document.getElementById('settings-btn').click();
      document.querySelector(`[data-set="theme"][data-v="${id}"]`).click();
      const r = document.getElementById('rail').getBoundingClientRect();
      return { on: document.documentElement.dataset.theme, w: r.width, h: r.height };
    }, id);
    if (bar.on !== id || !bar.w || !bar.h) errors.push(`style ${id}: not applied or no section bar (${JSON.stringify(bar)})`);
    await sleep(400);
  }
  await evaluate(() => { document.querySelector('[data-set="theme"][data-v="night"]').click(); document.getElementById('settings').hidden = true; });

  step('story mode from 1955: the market, then New Year 1958 (Comet 4 and Boeing 707)');
  await evaluate(() => document.getElementById('newgame').click());
  await evaluate(() => {
    document.querySelector('[data-st=story][data-id="1955"]').click();
    document.querySelector('[data-st=start]').click();
  });
  // (the airline is founded behind the loading screen)
  await waitFor(() => !!G.state.story && document.getElementById('loading').hidden, 30000, 'the story game to start');
  const story = await evaluate(() => {
    const out = { date: G.fmtTime(G.state.time), early: G.onSale('A320'), sale: G.onSale('DC-6B') };
    G.state.money = 1e9;
    while (G.dateOf(G.state.time).getUTCFullYear() < 1958) G.advance(24 * 60);
    out.jets = G.onSale('B707-120') && G.onSale('COMET4');
    out.news = G.state.news.filter((n) => n.picture === 'plane').length;
    G.dirty = true;
    return out;
  });
  step(`story: ${story.date}, ${story.news} newspaper stories about new aircraft by 1958`);
  if (!/1955/.test(story.date)) errors.push(`story mode: the date should be in 1955, it is ${story.date}`);
  if (story.early || !story.sale) errors.push('story mode: the 1955 market sells the wrong types');
  if (!story.jets || !story.news) errors.push('story mode: no new types arrived by 1958');
  await evaluate(() => document.querySelector('#rail [data-tab="market"]').click());
  await sleep(1000);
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

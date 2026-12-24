// The pilots' tablets in the A350's cockpit: a small system of its own with a home screen and apps, drawn on a canvas that
// src/a350cabin.js puts on their glass and src/cockpit3d.js passes the clicks on (FG.tablet). Flight (what the aircraft
// does), Map, Weather, Events (failures and crashes started with a tap: src/pilot.js EVENTS), Checklists, Cameras, Cabin
// and Settings. Both tablets show the same. The Rust app has the same one (its src/tablet.rs): change both.
import * as THREE from 'three';

const FG = (window.FG = window.FG || {});
export const W = 1200, H = 836;
const KT = 0.514444, FT = 0.3048;
const saved = (() => { try { return JSON.parse(localStorage.getItem('flightgame.fly.tablet') || '{}'); } catch (e) { return {}; } })();
const S = { app: null, from: null, at: 0, light: !!saved.light, wall: saved.wall || 0, bright: saved.bright ?? 1, taps: saved.taps !== false, tab: 0, sure: null, sureAt: 0, list: 0, ticks: {}, range: 40, press: null, pressAt: 0 };
const keep = () => { try { localStorage.setItem('flightgame.fly.tablet', JSON.stringify({ light: S.light, wall: S.wall, bright: S.bright, taps: S.taps })); } catch (e) { /* private window */ } };

const P = () => FG.pilot, st = () => FG.pilot.state, api = () => FG.pilot.api;
const SY = () => (FG.systems && FG.systems.ready && FG.systems.ready() ? FG.systems : null);
const plan = () => (FG.fmgc && FG.fmgc.F ? FG.fmgc.F.plan : null);
const place = (code) => (FG.game && FG.game.airportByCode[code]) || null;

// ---------- drawing ----------
let cv = null, c = null, tex = null, hits = [];
const DARK = { bg: '#0c1118', card: '#18202b', card2: '#212c3a', ink: '#f2f6fa', dim: '#8fa1b5', line: '#2b3848', blue: '#4aa8ff', green: '#35d07f', amber: '#ffb340', red: '#ff5a52' };
const LIGHT = { bg: '#eef2f6', card: '#ffffff', card2: '#e3e9f0', ink: '#141b24', dim: '#5d6d7f', line: '#cfd8e2', blue: '#0a74e0', green: '#128a4a', amber: '#b86e00', red: '#d42f28' };
let K = DARK;
function box(x, y, w, h, r, col) { c.fillStyle = col; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); }
function ring(x, y, w, h, r, col, lw = 2) { c.strokeStyle = col; c.lineWidth = lw; c.beginPath(); c.roundRect(x, y, w, h, r); c.stroke(); }
function text(t, x, y, size, col = K.ink, al = 'left', weight = 500) { c.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`; c.textAlign = al; c.textBaseline = 'middle'; c.fillStyle = col; c.fillText(t, x, y); }
function line(pts, col, lw = 2) { c.strokeStyle = col; c.lineWidth = lw; c.lineJoin = c.lineCap = 'round'; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); }
function shape(pts, col) { c.fillStyle = col; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill(); }
function dot(x, y, r, col) { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
function hoop(x, y, r, col, lw = 2) { c.strokeStyle = col; c.lineWidth = lw; c.beginPath(); c.arc(x, y, r, 0, 7); c.stroke(); }
const hit = (x, y, w, h, tip, act) => { hits.push({ x, y, w, h, tip, act }); const p = S.press; return !!p && performance.now() - S.pressAt < 160 && p[0] >= x && p[0] < x + w && p[1] >= y && p[1] < y + h; };
function button(x, y, w, h, label, tip, act, { on = false, col = null, size = 26 } = {}) {
  const down = hit(x, y, w, h, tip, act);
  box(x, y, w, h, 14, on ? col || K.blue : down ? K.line : K.card2);
  text(label, x + w / 2, y + h / 2 + 1, size, on ? '#ffffff' : col || K.ink, 'center', 600);
}
function toggle(x, y, on, tip, act) { hit(x, y, 92, 52, tip, act); box(x, y, 92, 52, 26, on ? K.green : K.line); dot(x + (on ? 66 : 26), y + 26, 21, '#ffffff'); }
function slider(x, y, w, v, tip, act) {
  for (let i = 0; i <= 10; i++) hit(x - 20 + (i * w) / 10 - (i ? w / 20 - 20 : 0), y - 30, w / 10 + (i === 0 || i === 10 ? 20 : 0), 60, tip, () => act(i / 10));
  box(x, y - 5, w, 10, 5, K.line); box(x, y - 5, Math.max(10, w * v), 10, 5, K.blue); dot(x + w * v, y, 17, '#ffffff'); hoop(x + w * v, y, 17, K.line, 2);
}

// ---------- the apps' pictures ----------
const ICON = {
  flight: ['#2f7ef0', (x, y, k) => shape([[0, -34], [6, -22], [6, -8], [34, 10], [34, 17], [6, 9], [5, 24], [13, 31], [13, 36], [0, 32], [-13, 36], [-13, 31], [-5, 24], [-6, 9], [-34, 17], [-34, 10], [-6, -8], [-6, -22]].map(([a, b]) => [x + a * k, y + b * k]), '#ffffff')],
  map: ['#1f9d63', (x, y, k) => { line([[-30, 22], [-10, 4], [8, 14], [28, -18]].map(([a, b]) => [x + a * k, y + b * k]), '#d6f7e4', 5 * k); dot(x - 30 * k, y + 22 * k, 7 * k, '#ffffff'); dot(x + 28 * k, y - 18 * k, 10 * k, '#ffffff'); dot(x + 28 * k, y - 18 * k, 4 * k, '#1f9d63'); }],
  weather: ['#3b8fd4', (x, y, k) => { dot(x + 14 * k, y - 14 * k, 15 * k, '#ffd35a'); dot(x - 14 * k, y + 8 * k, 14 * k, '#ffffff'); dot(x + 4 * k, y + 2 * k, 18 * k, '#ffffff'); dot(x + 22 * k, y + 10 * k, 12 * k, '#ffffff'); box(x - 14 * k, y + 8 * k, 36 * k, 14 * k, 7 * k, '#ffffff'); }],
  events: ['#d8392f', (x, y, k) => { shape([[0, -32], [34, 28], [-34, 28]].map(([a, b]) => [x + a * k, y + b * k]), '#ffffff'); box(x - 4 * k, y - 10 * k, 8 * k, 22 * k, 3 * k, '#d8392f'); dot(x, y + 19 * k, 4.5 * k, '#d8392f'); }],
  lists: ['#7a5bd6', (x, y, k) => { for (let i = 0; i < 3; i++) { const v = y + (i - 1) * 21 * k; line([[x - 30 * k, v], [x - 25 * k, v + 6 * k], [x - 15 * k, v - 7 * k]], '#ffffff', 4.5 * k); box(x - 4 * k, v - 3.5 * k, 34 * k, 7 * k, 3.5 * k, '#ffffff'); } }],
  cameras: ['#39434f', (x, y, k) => { box(x - 32 * k, y - 18 * k, 64 * k, 44 * k, 9 * k, '#ffffff'); box(x - 12 * k, y - 27 * k, 24 * k, 14 * k, 5 * k, '#ffffff'); dot(x, y + 4 * k, 14 * k, '#39434f'); dot(x, y + 4 * k, 7 * k, '#7fb8ff'); }],
  cabin: ['#d08a22', (x, y, k) => { line([[-12, -28], [-6, 8], [18, 8], [22, 30]].map(([a, b]) => [x + a * k, y + b * k]), '#ffffff', 11 * k); line([[-20, 10], [-14, 28], [12, 28]].map(([a, b]) => [x + a * k, y + b * k]), '#ffe2b0', 5 * k); }],
  settings: ['#66717d', (x, y, k) => { for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; line([[x + Math.cos(a) * 18 * k, y + Math.sin(a) * 18 * k], [x + Math.cos(a) * 30 * k, y + Math.sin(a) * 30 * k]], '#ffffff', 10 * k); } dot(x, y, 22 * k, '#ffffff'); dot(x, y, 9 * k, '#66717d'); }],
};
const APPS = [['flight', 'Flight'], ['map', 'Map'], ['weather', 'Weather'], ['events', 'Events'], ['lists', 'Checklists'], ['cameras', 'Cameras'], ['cabin', 'Cabin'], ['settings', 'Settings']];
const WALLS = [['Dawn', ['#1b2a4a', '#7a4f7f', '#f0a56b']], ['Ocean', ['#06203a', '#0d5d86', '#3bb3b5']], ['Alps', ['#16202c', '#3a5a78', '#b9d3e6']], ['Night', ['#05070d', '#101a33', '#2b2f5c']]];

// ---------- numbers ----------
const n0 = (v) => Math.round(v).toLocaleString('en-US').replace(/,/g, ' ');
const hhmm = (m) => { m = ((Math.round(m) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const utc = () => { const G = FG.game, t = FG.ui && FG.ui.time != null ? FG.ui.time : G && G.state ? G.state.time : 0; return t; };
const km = (a, b) => (FG.game && a && b ? FG.game.distanceKm(a, b) : 0);
function trip() { // the route: from, to, how far it is and what is left (NM), minutes to go
  const p = plan(), s = st();
  if (!p) return null;
  const a = place(p.from), b = place(p.to), total = Math.max(1, p.total || km(a, b) / 1.852), left = Math.max(0, FG.fmgc.dtg() ?? total), gs = gsKt(s);
  return { from: p.from || '----', to: p.to || '----', total, left, done: Math.max(0, Math.min(1, 1 - left / total)), min: gs > 80 ? (left / gs) * 60 : null, a, b };
}
const gsKt = (s) => { const w = s.wind || { kt: 0, from: 0 }; return Math.max(0, (s.V * Math.cos(s.gamma || 0)) / KT - (s.onGround ? 0 : w.kt * Math.cos(((w.from - s.psi) * Math.PI) / 180))); };
const fuelKg = () => { const y = SY(); if (!y || !y.S.fuel) return null; const F = y.S.fuel; return F.L + F.C + F.R + (F.T || 0); };

// ---------- the screens ----------
function wall(k = 1) {
  const g = c.createLinearGradient(0, 0, 0, H), cols = WALLS[S.wall][1]; cols.forEach((q, i) => g.addColorStop(i / 2, q)); c.fillStyle = g; c.fillRect(0, 0, W, H);
  // (ridges, one behind the other)
  for (let r = 0; r < 4; r++) {
    c.fillStyle = `rgba(6,12,22,${0.16 + r * 0.1})`; c.beginPath(); c.moveTo(0, H);
    for (let x = 0; x <= W; x += 20) c.lineTo(x, 470 + r * 85 - 60 * Math.sin(x / (170 - r * 22) + r * 1.9) - 26 * Math.sin(x / 61 + r * 2.7) * (1 - r * 0.15));
    c.lineTo(W, H); c.fill();
  }
  if (k < 1) { c.fillStyle = `rgba(0,0,0,${1 - k})`; c.fillRect(0, 0, W, H); }
}
function bar(col) { // the line at the top: the time, the flight, the battery; a bar at the bottom: home
  const s = st(), p = plan();
  text(`${hhmm(utc())} UTC`, 34, 26, 22, col, 'left', 600);
  text(p ? `${p.from || '----'} – ${p.to || '----'}` : s.spec ? s.spec.name : '', W / 2, 26, 22, col, 'center', 600);
  for (let i = 0; i < 4; i++) box(W - 190 + i * 11, 34 - i * 5 - 6, 7, 6 + i * 5, 2, col);
  ring(W - 128, 15, 44, 22, 6, col, 2); { const X5 = FG.a350sys && FG.a350sys.on ? FG.a350sys.X : null, v = X5 ? X5.batt[0] : 0.8; box(W - 124, 19, Math.max(3, 36 * v), 14, 3, v < 0.2 ? K.red : K.green); } // (charged while PC PWR is in) box(W - 82, 21, 4, 10, 2, col);
  if (S.near) { hit(W - 74, 0, 74, 56, 'Lean back', () => FG.cockpit3d && FG.cockpit3d.lean(null)); line([[W - 52, 17], [W - 32, 36]], col, 4); line([[W - 32, 17], [W - 52, 36]], col, 4); }
  if (S.app) { hit(W / 2 - 220, H - 44, 440, 44, 'Home', () => go(null)); box(W / 2 - 110, H - 20, 220, 8, 4, col); }
}
function home() {
  wall();
  const s = st(), t = trip();
  text(hhmm(utc()), 76, 128, 96, '#ffffff', 'left', 300);
  text(s.spec ? s.spec.name : '', 80, 200, 26, '#dfe8f2', 'left', 500);
  // the flight at a glance
  c.globalAlpha = 0.72; box(470, 76, 664, 150, 26, '#0d141d'); c.globalAlpha = 1; hit(470, 76, 664, 150, 'Flight', () => go('flight'));
  if (s.crashed) { text('Crashed', 502, 116, 30, '#ff7a72', 'left', 700); text(fit(s.crashed, 600, 21), 502, 156, 21, '#dfe8f2'); text('Events → Start again', 502, 194, 21, '#8fb8e6', 'left', 600); }
  else if (t) {
    text(t.from, 502, 118, 38, '#ffffff', 'left', 700); text(t.to, 1102, 118, 38, '#ffffff', 'right', 700);
    box(640, 114, 324, 8, 4, '#3a4a5d'); box(640, 114, Math.max(8, 324 * t.done), 8, 4, '#4aa8ff'); ICON.flight[1](640 + 324 * t.done, 118, 0.42);
    text(`${n0(t.left)} NM to go`, 502, 182, 24, '#c5d3e2'); text(t.min != null ? `lands ${hhmm(utc() + t.min)}` : 'on the ground', 1102, 182, 24, '#c5d3e2', 'right');
  } else { text('No flight plan', 502, 122, 32, '#ffffff', 'left', 700); text('Enter one on INIT (the keyboard on the pedestal)', 502, 178, 22, '#c5d3e2'); }
  APPS.forEach(([id, name], i) => {
    const x = 148 + (i % 4) * 302, y = 380 + Math.floor(i / 4) * 210, down = hit(x - 80, y - 74, 160, 184, name, () => go(id, [x, y])), k = down ? 0.92 : 1;
    box(x - 62 * k, y - 62 * k, 124 * k, 124 * k, 30 * k, ICON[id][0]); c.globalAlpha = 0.16; box(x - 62 * k, y - 62 * k, 124 * k, 56 * k, 30 * k, '#ffffff'); c.globalAlpha = 1;
    ICON[id][1](x, y, 1.12 * k); text(name, x, y + 90, 23, '#ffffff', 'center', 600);
  });
}
const fit = (t, w, size) => { c.font = `500 ${size}px system-ui, sans-serif`; if (c.measureText(t).width <= w) return t; while (t.length > 3 && c.measureText(t + '…').width > w) t = t.slice(0, -1); return t + '…'; };
function head(title, tabs, at, pick) {
  c.fillStyle = K.bg; c.fillRect(0, 0, W, H);
  hit(16, 54, 110, 70, 'Home', () => go(null)); line([[56, 74], [40, 90], [56, 106]], K.blue, 5);
  text(title, 84, 91, 38, K.ink, 'left', 700);
  if (tabs) { const w = Math.min(190, 800 / tabs.length), x0 = W - 34 - w * tabs.length; box(x0 - 6, 62, w * tabs.length + 12, 58, 18, K.card); tabs.forEach((t, i) => { hit(x0 + i * w, 62, w, 58, t, () => pick(i)); if (i === at) box(x0 + i * w, 68, w, 46, 14, K.blue); text(t, x0 + (i + 0.5) * w, 92, 21, i === at ? '#ffffff' : K.dim, 'center', 600); }); }
}
function tile(x, y, w, h, name, val, unit = '', col = K.ink) { box(x, y, w, h, 20, K.card); text(name, x + 22, y + 32, 20, K.dim, 'left', 600); text(val, x + 22, y + h * 0.62, Math.min(46, h * 0.36), col, 'left', 700); if (unit) { c.font = `700 ${Math.min(46, h * 0.36)}px system-ui, sans-serif`; text(unit, x + 32 + c.measureText(val).width, y + h * 0.62 + 6, 21, K.dim, 'left', 600); } }

const SCREENS = {
  flight() {
    const s = st(), A = api(), t = trip(), sys = SY(), f = fuelKg();
    head('Flight'); text(s.spec ? s.spec.name : '', W - 36, 91, 26, K.dim, 'right', 600);
    box(34, 140, W - 68, 136, 22, K.card);
    if (t) {
      text(t.from, 66, 184, 44, K.ink, 'left', 700); text(t.a ? fit(t.a.city || t.a.name, 250, 21) : '', 66, 232, 21, K.dim);
      text(t.to, W - 66, 184, 44, K.ink, 'right', 700); text(t.b ? fit(t.b.city || t.b.name, 250, 21) : '', W - 66, 232, 21, K.dim, 'right');
      const x0 = 260, w = W - 520; box(x0, 180, w, 10, 5, K.line); box(x0, 180, Math.max(10, w * t.done), 10, 5, K.blue); ICON.flight[1](x0 + w * t.done, 185, 0.5); if (!S.light) dot(x0 + w * t.done, 185, 0, '#fff');
      text(`${n0(t.left)} of ${n0(t.total)} NM to go${t.min != null ? `  ·  ${Math.floor(t.min / 60)} h ${String(Math.round(t.min % 60)).padStart(2, '0')}  ·  lands ${hhmm(utc() + t.min)} UTC` : ''}`, W / 2, 236, 23, K.dim, 'center', 600);
    } else { text('No flight plan', 66, 190, 34, K.ink, 'left', 700); text('Enter one on INIT with the keyboard on the pedestal', 66, 238, 22, K.dim); }
    const run = (s.n1 || []).map((v) => Math.round(v)).join('  ·  '), vs = Math.round(A.vsFpm() / 50) * 50, w = s.wind || { kt: 0, from: 0 };
    const T = [['AIRSPEED', n0(A.ias()), 'kt'], ['ALTITUDE', n0(s.h / FT), 'ft'], ['CLIMB', `${vs > 0 ? '+' : ''}${n0(vs)}`, 'ft/min', vs < -2500 ? K.red : K.ink], ['HEADING', String(Math.round(s.psi) % 360 || 360).padStart(3, '0'), '°'],
      ['OVER THE GROUND', n0(gsKt(s)), 'kt'], ['ABOVE THE GROUND', n0(Math.max(0, (s.h - s.groundH) / FT)), 'ft'], ['WIND', `${String(Math.round(w.from) || 360).padStart(3, '0')}/${Math.round(w.kt)}`, 'kt'], ['LOAD', (s.load ?? 1).toFixed(1), 'g', Math.abs(s.load ?? 1) > 2 ? K.amber : K.ink],
      ['FUEL', f != null ? n0(f / 100) / 10 + '' : '–', 't', f != null && f < 2000 ? K.red : K.ink], ['WEIGHT', n0(s.mass / 1000), 't'], ['ENGINES N1', run, '%'], ['GEAR · FLAPS', `${s.gear > 0.99 ? 'DN' : s.gear < 0.01 ? 'UP' : '...'} · ${(P().confs()[s.conf] || {}).name ?? s.conf}`, '']];
    if (f != null) T[8][1] = (f / 1000).toFixed(1);
    T.forEach((q, i) => tile(34 + (i % 4) * 286, 294 + Math.floor(i / 4) * 162, 274, 148, ...q));
    void sys;
  },
  map() {
    const s = st(), p = plan(); head('Map', ['−', '+'], -1, (i) => { const R = [5, 10, 20, 40, 80, 160, 320, 640], k = Math.max(0, Math.min(7, R.indexOf(S.range) + (i ? -1 : 1))); S.range = R[k]; });
    const x0 = 34, y0 = 138, w = W - 68, h = 656, cx = x0 + w / 2, cy = y0 + h * 0.56, k = (h * 0.5) / S.range, cosL = Math.cos((s.lat * Math.PI) / 180);
    box(x0, y0, w, h, 22, S.light ? '#dfe9ef' : '#0f1822'); c.save(); c.beginPath(); c.roundRect(x0, y0, w, h, 22); c.clip();
    const at = (q) => [cx + (((q.lon - s.lon + 540) % 360) - 180) * 60 * cosL * k, cy - (q.lat - s.lat) * 60 * k];
    for (const r of [0.5, 1]) { hoop(cx, cy, S.range * r * k, K.line, 2); text(`${S.range * r} NM`, cx, cy - S.range * r * k + 16, 18, K.dim, 'center'); }
    text('N', cx, y0 + 26, 24, K.dim, 'center', 700);
    const G = FG.game, near = (G ? Object.values(G.airportByCode || {}) : []).filter((a) => Math.abs(a.lat - s.lat) < S.range / 40 && Math.abs(a.lon - s.lon) * cosL < S.range / 30).slice(0, 60);
    for (const a of near) {
      const [x, y] = at(a);
      if (S.range <= 20 && G.airportRunways) for (const r of G.airportRunways(a.code)) line([at({ lat: r[0], lon: r[1] }), at({ lat: r[2], lon: r[3] })], K.ink, Math.max(3, 0.03 * k));
      dot(x, y, 6, K.green); text(a.code, x + 12, y - 12, 20, K.ink, 'left', 600);
    }
    if (p && p.wps) { line(p.wps.map(at), '#d45cff', 4); for (const q of p.wps) { const [x, y] = at(q); shape([[x, y - 8], [x + 8, y], [x, y + 8], [x - 8, y]], '#d45cff'); if (S.range <= 160) text(q.name || q.id || '', x + 12, y + 14, 18, '#d45cff', 'left', 600); } }
    const T = FG.radio && FG.radio.traffic ? (typeof FG.radio.traffic === 'function' ? FG.radio.traffic() : FG.radio.traffic) : null;
    if (Array.isArray(T)) for (const q of T.slice(0, 30)) if (q.lat != null) { const [x, y] = at(q); shape([[x, y - 8], [x + 8, y], [x, y + 8], [x - 8, y]], K.amber); }
    const a = (s.psi * Math.PI) / 180, r2 = ([u, v]) => [cx + u * Math.cos(a) - v * Math.sin(a), cy + u * Math.sin(a) + v * Math.cos(a)];
    line([[cx, cy], r2([0, -S.range * k * 0.5])], K.blue, 2); shape([[0, -26], [18, 20], [0, 10], [-18, 20]].map(r2), '#ffcc33');
    c.restore(); box(x0 + 16, y0 + h - 58, 250, 42, 12, K.card); text(`${S.range} NM  ·  ${Math.abs(s.lat).toFixed(2)}°${s.lat < 0 ? 'S' : 'N'} ${Math.abs(s.lon).toFixed(2)}°${s.lon < 0 ? 'W' : 'E'}`, x0 + 141, y0 + h - 36, 18, K.dim, 'center', 600);
  },
  weather() {
    head('Weather'); const s = st(), p = plan(), G = FG.game;
    const spots = [['HERE', { lat: s.lat, lon: s.lon }], ['DEPARTURE', p && place(p.from)], ['ARRIVAL', p && place(p.to)]];
    spots.forEach(([name, q], i) => {
      const x = 34 + i * 382, w = 368, y = 140, h = 650; box(x, y, w, h, 24, K.card);
      text(name, x + 26, y + 38, 20, K.dim, 'left', 700); text(i ? (q ? `${q.code} ${fit(q.city || q.name || '', 220, 26)}` : 'No flight plan') : `${n0(s.h / FT)} ft`, x + 26, y + 78, 26, K.ink, 'left', 700);
      if (!q || !G || !G.weatherAt) return;
      let m; try { m = i && FG.radio && FG.radio.metar ? FG.radio.metar(q) : null; } catch (e) { m = null; }
      const v = m ? m.w : G.weatherAt(q.lat, q.lon, G.state.time), wind = i ? { from: v.windFrom ?? 0, kt: v.windKt ?? 0 } : s.wind || { from: 0, kt: 0 };
      const cx = x + w / 2, cy = y + 210, word = v.storm ? 'Thunderstorms' : v.snow ? 'Snow' : v.fog ? 'Fog' : v.rain > 0.3 ? 'Rain' : v.rain > 0.05 ? 'Light rain' : v.cover > 0.8 ? 'Overcast' : v.cover > 0.4 ? 'Clouds' : v.cover > 0.12 ? 'A few clouds' : 'Clear';
      if (v.cover < 0.8) { dot(cx + (v.cover > 0.12 ? 34 : 0), cy - (v.cover > 0.12 ? 22 : 0), 42, '#ffce4a'); }
      if (v.cover > 0.12) { const q2 = v.storm || v.rain > 0.3 ? '#8796a6' : S.light ? '#b9c7d4' : '#e8eef4'; dot(cx - 36, cy + 18, 30, q2); dot(cx + 4, cy + 2, 42, q2); dot(cx + 44, cy + 20, 28, q2); box(cx - 36, cy + 14, 80, 34, 17, q2); }
      if (v.rain > 0.05 || v.snow) for (let j = 0; j < 5; j++) (v.snow ? dot(cx - 40 + j * 20, cy + 70 + (j % 2) * 10, 5, '#ffffff') : line([[cx - 36 + j * 20, cy + 60], [cx - 44 + j * 20, cy + 80]], '#5cb4ff', 5));
      if (v.storm) shape([[cx + 6, cy + 44], [cx - 14, cy + 82], [cx + 2, cy + 82], [cx - 8, cy + 112], [cx + 24, cy + 70], [cx + 8, cy + 70]], '#ffd23a');
      text(word, cx, y + 338, 28, K.ink, 'center', 700);
      const rows = [['Temperature', `${Math.round(i ? v.tempC : (v.tempC ?? 15) - (s.h / FT) * 0.00198)} °C`], ['Wind', `${String(Math.round(wind.from) || 360).padStart(3, '0')}° ${Math.round(wind.kt)} kt`], ['QNH', `${v.qnh ?? (m ? m.qnh : 1013)}`], ['Sight', v.visKm != null ? `${v.visKm >= 10 ? '10+' : v.visKm.toFixed(1)} km` : m && m.vis ? `${m.vis}` : '10+ km']];
      rows.forEach(([a, b], j) => { const yy = y + 398 + j * 60; line([[x + 26, yy - 26], [x + w - 26, yy - 26]], K.line, 1.5); text(a, x + 26, yy + 4, 22, K.dim, 'left', 600); text(b, x + w - 26, yy + 4, 24, K.ink, 'right', 700); });
    });
  },
  events() {
    const E = P().EVENTS, s = st(), now = performance.now(); if (S.sure && now - S.sureAt > 4000) S.sure = null;
    head('Events', E.map((q) => q[0]), S.tab, (i) => { S.tab = i; S.sure = null; });
    const last = S.tab === E.length - 1;
    text(s.crashed ? fit(s.crashed, 760, 22) : s.tumble ? 'Out of control' : last ? 'These end the flight. Tap twice.' : 'Tap one and it happens at once.', 40, 156, 22, s.crashed || s.tumble || last ? K.red : K.dim, 'left', 600);
    button(W - 334, 132, 300, 50, s.crashed ? 'Start again' : 'Repair everything', s.crashed ? 'Start this flight again' : 'Repair everything', () => P().event('repair'), { on: true, col: K.green, size: 23 });
    E[S.tab][1].forEach(([k, name0, note], i) => {
      const name = name0.replace('Last engine', `Engine ${s.spec.engines}`);
      const x = 34 + (i % 2) * 572, y = 202 + Math.floor(i / 2) * 148, w = 560, h = 134, sure = S.sure === k, off = !!s.crashed;
      const down = hit(x, y, w, h, off ? 'It has crashed: start again first' : name, () => { if (off) return; if (last && S.sure !== k) { S.sure = k; S.sureAt = performance.now(); return; } S.sure = null; P().event(k); });
      box(x, y, w, h, 22, sure ? K.red : down ? K.line : K.card); box(x + 22, y + 27, 80, 80, 22, sure ? '#ffffff' : last ? K.red : K.amber); sign(k, x + 62, y + 67, sure ? K.red : '#ffffff');
      text(name, x + 126, y + 50, 28, sure ? '#ffffff' : off ? K.dim : K.ink, 'left', 700); text(sure ? 'Sure? Tap again' : note, x + 126, y + 90, 21, sure ? '#ffffff' : K.dim, 'left', 500);
    });
  },
  lists() {
    const L = LISTS(); S.list = Math.min(S.list, L.length - 1); head('Checklists', L.map((q) => q[0]), S.list, (i) => { S.list = i; });
    const rows = L[S.list][1], done = rows.filter((r) => ticked(r)).length;
    rows.forEach((r, i) => { const y = 146 + i * 76, on = ticked(r), auto = typeof r[2] === 'function'; const down = hit(34, y, W - 68, 66, auto ? `${r[0]}: ticks itself` : `Tick: ${r[0]}`, () => { if (!auto) S.ticks[r[0]] = !S.ticks[r[0]]; });
      box(34, y, W - 68, 66, 16, down ? K.line : K.card); box(56, y + 15, 36, 36, 10, on ? K.green : K.card2); if (on) line([[64, y + 34], [71, y + 42], [84, y + 24]], '#ffffff', 5); text(r[0], 116, y + 34, 25, K.ink, 'left', 600); text(r[1], W - 62, y + 34, 24, on ? K.green : K.blue, 'right', 700); });
    text(done === rows.length ? 'Checklist complete' : `${done} of ${rows.length}`, W / 2, 780, 24, done === rows.length ? K.green : K.dim, 'center', 700);
  },
  cameras() {
    const s = st(), C = FG.cockpit3d; head('Cameras');
    text('FROM THE SEATS', 40, 158, 20, K.dim, 'left', 700);
    [['Captain', 'home'], ['First officer', [1, 3]], ['Overhead', [0, 2]], ['Pedestal', [2, 2]], ['Left window', [1, 0]], ['Right window', [1, 4]], ['Screens', [2, 1]], ['Behind the seats', 'rear']].forEach(([name, v], i) => button(34 + (i % 4) * 286, 180 + Math.floor(i / 4) * 108, 274, 96, name, name, () => C && C.view(v), { size: 25 }));
    text('OUTSIDE', 40, 430, 20, K.dim, 'left', 700);
    [['Chase', 'chase'], ['Wing', 'wing'], ['Fly-by', 'flyby']].forEach(([name, v], i) => button(34 + i * 286, 452, 274, 96, name, `${name} camera (C: on to the next)`, () => { s.cam = v; FG.view3d.pilotCam(v); }, { size: 25 }));
    if (FG.photo) button(34 + 3 * 286, 452, 274, 96, 'Photo mode', 'Photo mode (F9)', () => FG.photo.open(), { size: 25 });
    text('TIME', 40, 598, 20, K.dim, 'left', 700); button(34, 620, 274, 96, s.paused ? 'Go on' : 'Pause', 'Pause (P)', () => { s.paused = !s.paused; }, { size: 25, on: s.paused });
    text('C brings the cockpit back from outside.', 330, 668, 23, K.dim);
  },
  cabin() {
    head('Cabin'); const y = SY(), D = y ? y.S : null, C = FG.cockpit3d; if (!D) { text('Cold and dark', W / 2, 420, 30, K.dim, 'center'); return; }
    const row = (i, name, note, draw) => { const x = 34 + (i % 2) * 572, yy = 142 + Math.floor(i / 2) * 128; box(x, yy, 560, 114, 22, K.card); text(name, x + 26, yy + 42, 27, K.ink, 'left', 700); text(note, x + 26, yy + 78, 20, K.dim); draw(x, yy); };
    const sw = (on, tip, act) => (x, yy) => toggle(x + 442, yy + 31, on, tip, act), win = C && C.windows ? C.windows() : null;
    row(0, 'Seat belts', 'The sign and its chime', sw(!!D.signs.belts, 'Seat belts sign', () => y.set('belts')));
    row(1, 'No smoking', 'The sign', sw(!!D.signs.smoke, 'No smoking sign', () => y.set('smoke')));
    for (const i of [0, 1]) row(2 + i, i ? "First officer's window" : "Captain's window", win && win[i].to !== win[i].open ? 'The crank turns…' : win && win[i].open ? 'Open' : 'Shut', sw(!!(win && win[i].to), 'Turn the window\'s crank', () => C.crank(i)));
    row(4, 'Dome light', { OFF: 'Off', DIM: 'Dim', BRT: 'Bright' }[D.lt.dome], (x, yy) => button(x + 400, yy + 28, 134, 58, 'Next', 'Dome light', () => y.set('dome'), { size: 23 }));
    row(5, 'Cabin crew', 'Call them to the interphone', (x, yy) => button(x + 400, yy + 28, 134, 58, 'Call', 'Call the cabin crew', () => y.set('callAll'), { size: 23 }));
    row(6, 'Panel lettering', `${Math.round(D.lt.integ * 100)} %`, (x, yy) => slider(x + 280, yy + 57, 240, D.lt.integ, 'Panel lettering', (v) => y.set('integ', v)));
    row(7, 'Flood light', `${Math.round(D.lt.flood * 100)} %`, (x, yy) => slider(x + 280, yy + 57, 240, D.lt.flood, 'Flood light', (v) => y.set('flood', v)));
    text(D.air ? `Cabin altitude ${n0(Math.max(0, D.air.cabAlt))} ft` : '', 40, 690, 24, D.air && D.air.cabAlt > 9500 ? K.red : K.dim, 'left', 600);
  },
  settings() {
    head('Settings'); const y = SY(); let q = 142; const row = (name, note, draw, h = 92) => { box(34, q, W - 68, h, 20, K.card); text(name, 62, q + (note ? 34 : h / 2), 26, K.ink, 'left', 700); if (note) text(note, 62, q + 64, 19, K.dim); draw(q + h / 2); q += h + 12; };
    row('Brightness', '', (v) => slider(700, v, 400, S.bright, 'Brightness', (b) => { S.bright = Math.max(0.1, b); keep(); }));
    row('Light theme', 'White pages, for bright days', (v) => toggle(W - 154, v - 26, S.light, 'Light theme', () => { S.light = !S.light; keep(); }));
    row('Sound of taps', '', (v) => toggle(W - 154, v - 26, S.taps, 'Sound of taps', () => { S.taps = !S.taps; keep(); }));
    row('Surprise failures', 'Now and then something breaks by itself', (v) => toggle(W - 154, v - 26, !!(y && y.S.random), 'Surprise failures', () => y && y.set('random')));
    row('Wallpaper', '', () => WALLS.forEach(([name, cols], i) => { const x = 330 + i * 196, yy = q + 18; hit(x, yy, 180, 116, name, () => { S.wall = i; keep(); }); const g = c.createLinearGradient(0, yy, 0, yy + 116); cols.forEach((col, j) => g.addColorStop(j / 2, col)); box(x, yy, 180, 116, 16, g); if (S.wall === i) ring(x, yy, 180, 116, 16, K.blue, 6); text(name, x + 90, yy + 58, 22, '#ffffff', 'center', 700); }), 152);
    text(`FlightPad OS 1.0  ·  ${P().state.spec ? P().state.spec.name : ''}`, W / 2, 780, 20, K.dim, 'center', 600);
  },
};
// an event's small picture (the flame: smooth, a notch on its left)
const FLAME = [[2, -30], [8, -20], [15, -11], [20, -1], [21, 9], [18, 18], [12, 25], [4, 29], [-4, 29], [-12, 25], [-18, 18], [-21, 9], [-20, 1], [-16, -7], [-12, -1], [-8, 2], [-7, -8], [-4, -19]];
function sign(k, x, y, col) {
  if (/^fire|apuFire|explode/.test(k)) { shape(FLAME.map(([a, b]) => [x + a, y + b]), col); return; }
  if (/^fail|birds/.test(k)) { hoop(x, y, 22, col, 5); for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; line([[x, y], [x + Math.cos(a) * 20, y + Math.sin(a) * 20]], col, 4); } return; }
  if (k === 'elec') { shape([[4, -28], [-16, 4], [-2, 4], [-6, 28], [16, -6], [2, -6]].map(([a, b]) => [x + a, y + b]), col); return; }
  if (k === 'hyd') { shape([[0, -26], [17, 4], [12, 20], [0, 26], [-12, 20], [-17, 4]].map(([a, b]) => [x + a, y + b]), col); return; }
  if (k === 'cargo') { box(x - 22, y - 2, 44, 28, 5, col); shape(FLAME.map(([a, b]) => [x + a * 0.6, y - 14 + b * 0.55]), col); return; }
  if (k === 'smoke') { for (let i = 0; i < 3; i++) dot(x - 14 + i * 14, y + 8 - i * 11, 12 - i * 2, col); return; }
  if (k === 'leak') { shape([[0, -26], [17, 4], [12, 20], [0, 26], [-12, 20], [-17, 4]].map(([a, b]) => [x + a * 0.7 - 8, y + b * 0.8 - 4]), col); dot(x + 16, y + 20, 5, col); dot(x + 20, y + 4, 3.5, col); return; }
  if (k === 'computers') { ring(x - 22, y - 20, 44, 32, 5, col, 5); box(x - 10, y + 18, 20, 5, 2, col); line([[x - 7, y - 11], [x + 7, y + 3]], col, 4); line([[x + 7, y - 11], [x - 7, y + 3]], col, 4); return; }
  if (k === 'press' || k === 'rough') { for (let i = -1; i < 2; i++) line([[-24, 0], [-12, -9], [0, 0], [12, 9], [24, 0]].map(([a, b]) => [x + a, y + b + i * 16]), col, 5); return; }
  if (k === 'dive') { line([[x - 16, y - 24], [x + 12, y + 16]], col, 7); shape([[x + 20, y + 28], [x - 4, y + 18], [x + 18, y + 2]], col); return; }
  if (k === 'gear') { dot(x - 14, y + 16, 9, col); dot(x + 14, y + 16, 9, col); line([[x, y - 24], [x, y + 4], [x - 14, y + 14]], col, 5); line([[x, y + 4], [x + 14, y + 14]], col, 5); return; }
  shape([[0, -26], [5, -16], [5, -6], [26, 8], [26, 14], [5, 7], [4, 18], [10, 23], [10, 27], [0, 24], [-10, 27], [-10, 23], [-4, 18], [-5, 7], [-26, 14], [-26, 8], [-5, -6], [-5, -16]].map(([a, b]) => [x + a, y + b]), col); line([[x - 24, y - 24], [x + 24, y + 24]], K.card, 5);
}
// the checklists: what, how it should be, and what ticks it by itself (else a tap)
function LISTS() {
  const s = st(), y = SY(), D = y ? y.S : null, xp = D && D.radio ? D.radio.xpdr : null, big = P().confs().length > 1;
  const f = (g) => g;
  return [
    ['Take-off', [['Parking brake', 'OFF', f(() => !s.parking)], ['Flaps', 'SET', f(() => !big || s.conf > 0)], ['Ground spoilers', 'ARMED', f(() => !!s.armed || !s.spec.groundSpoilers)], ['Seat belts', 'ON', f(() => !!(D && D.signs.belts))], ['Strobes and landing lights', 'ON', f(() => !!(D && D.lt.land === 'ON'))], ['TCAS', 'TA/RA', f(() => !!(xp && xp.tcas === 'TA/RA'))], ['Cabin crew', 'ADVISED']]],
    ['Climb', [['Landing gear', 'UP', f(() => s.gear < 0.01)], ['Flaps', 'ZERO', f(() => s.conf === 0)], ['Ground spoilers', 'DISARMED', f(() => !s.armed)], ['Packs', 'ON', f(() => !!(D && D.air && D.air.pack.every(Boolean)))], ['Baro reference', 'STD']]],
    ['Approach', [['Seat belts', 'ON', f(() => !!(D && D.signs.belts))], ['Minimums', 'SET'], ['Baro reference', 'QNH'], ['Autobrake', 'SET', f(() => !!(FG.fmgc && FG.fmgc.F.abrk))], ['Engine mode', 'NORM', f(() => !!(D && D.engMode === 'NORM'))]]],
    ['Landing', [['Landing gear', 'DOWN', f(() => s.gear > 0.99)], ['Flaps', 'SET', f(() => s.conf >= Math.max(1, P().confs().length - 2))], ['Ground spoilers', 'ARMED', f(() => !!s.armed || !s.spec.groundSpoilers)], ['Landing lights', 'ON', f(() => !!(D && D.lt.land === 'ON'))], ['Cabin', 'READY']]],
    ['Parking', [['Parking brake', 'ON', f(() => !!s.parking)], ['Engines', 'OFF', f(() => !!(D && D.eng.every((e) => !e.master)))], ['Seat belts', 'OFF', f(() => !!(D && !D.signs.belts))], ['Beacon', 'OFF', f(() => !!(D && !D.lt.beacon))], ['Flight papers', 'SIGNED']]],
  ];
}
const ticked = (r) => (typeof r[2] === 'function' ? !!r[2]() : !!S.ticks[r[0]]);

function go(app, from) { if (app === S.app) return; S.was = S.app; S.app = app; S.from = from || S.from || [W / 2, H / 2]; S.at = performance.now(); S.sure = null; }

// ---------- the glass ----------
function make() {
  if (cv) return;
  cv = document.createElement('canvas'); cv.width = W; cv.height = H; c = cv.getContext('2d');
  tex = new THREE.CanvasTexture(cv); tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
}
let paintedAt = 0;
export function paint(now = performance.now(), near = false) { // → whether it still moves (an app opening)
  make(); S.near = near;
  const busy = now - S.at < 220 || now - S.pressAt < 200;
  if (now - paintedAt < (busy ? 15 : near ? 100 : 400)) return busy;
  paintedAt = now; if (!P() || !P().active || !st().spec) return false;
  K = S.light ? LIGHT : DARK; c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; hits = [];
  // (an app opens out of its picture, and goes back into it)
  const k = Math.max(0, Math.min(1, (now - S.at) / 200)), e = 1 - (1 - k) ** 3, app = S.app || (k < 1 ? S.was : null);
  if (!app || k < 1) home();
  if (app) {
    const z = S.app ? e : 1 - e;
    if (k < 1) { hits = []; const [fx, fy] = S.from; c.save(); c.globalAlpha = Math.min(1, z * 1.6); c.translate(fx * (1 - z), fy * (1 - z)); c.scale(Math.max(0.02, z), Math.max(0.02, z)); c.beginPath(); c.roundRect(0, 0, W, H, 60 * (1 - z)); c.clip(); }
    try { SCREENS[app](); bar(S.light ? '#141b24' : '#ffffff'); } catch (err) { text('This app stopped.', W / 2, H / 2, 28, K.red, 'center'); if (!S.told) { S.told = true; console.warn('tablet', app, err); } }
    if (k < 1) c.restore();
  }
  if (!S.app) { K = DARK; bar('#ffffff'); }
  if (S.bright < 1) { c.fillStyle = `rgba(0,0,0,${(1 - S.bright) * 0.85})`; c.fillRect(0, 0, W, H); }
  tex.needsUpdate = true;
  return busy;
}
const under = (u, v) => { const x = u * W, y = v * H; for (let i = hits.length - 1; i >= 0; i--) { const h = hits[i]; if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return h; } return null; };
export function click(u, v) { const h = under(u, v); S.press = [u * W, v * H]; S.pressAt = performance.now(); if (h) { if (S.taps && FG.cocksnd && FG.cocksnd.tap) FG.cocksnd.tap(); h.act(); } paintedAt = 0; return !!h; }
export const tipAt = (u, v) => { const h = under(u, v); return h ? h.tip : ''; };
export const tablet = { texture: () => { make(); return tex; }, paint, click, tipAt, go, get canvas() { return cv; }, S, get hits() { return hits; }, tap(tip) { const h = hits.find((q) => q.tip === tip); if (h) { h.act(); paintedAt = 0; } return !!h; } };
FG.tablet = tablet;

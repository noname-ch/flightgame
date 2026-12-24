// The A350's panels as things you can press: every panel its own raised plate with its fasteners and a gap round it,
// every pushbutton a cap that goes down and comes up again, guards that open, knobs and toggles that turn.
//
// Where they are was read off photos of the real flight deck, laid out flat in millimetres (the cameras are those of
// tools/build_a350_windows.py): the overhead, the pedestal, the FCU and EFIS panels, the screens' frames and the strips
// beside them, the glareshield's ends.
// What the captions say where the photos are too coarse to read follows the A320's panels.
//
// What a control does: `use` names one of the A320-family controls of src/panels.js (its lights and its switch, so
// the systems work as before), `go` says what a key does (run below); all the others are the A350's own and are found by
// their name in src/a350sys.js. Every one is pressed, lights up and is remembered:
//
//     FG.buttons.state['ovh.fctl.prim-1']      { n: how often, on: latched, at: position, t: when }
//     FG.buttons.on('ovh.fctl.prim-1', (s, id) => ...)       ('*': any of them); returns what takes it off again
//     FG.buttons.press('ovh.fctl.prim-1')      as if clicked;  FG.buttons.list(): every one there is;  .log: the last 200
//     addEventListener('flightgame:button', (e) => e.detail.id)
import * as THREE from 'three';
// (the same panels.js as src/cockpit3d.js: the same ?v=)
const { MODULES, LIT, canvas, texture, annTest, annDim } = await import(`./panels.js${new URL(import.meta.url).search}`);

// ---------- the overhead as a page (0: src/panels.js) ----------
// The same plates painted flat, with their knobs, toggles and guards drawn on: a live panel as src/panels.js's own.
export function sheet(nEng) {
  const find = finder(nEng), k = 2, ps = plates(nEng).filter((p) => p.surf === 'ovh' && !p.bare).map((p) => ({ ...p, flat: true }));
  const x0 = Math.min(...ps.map((p) => p.x)) - 6, y0 = Math.min(...ps.map((p) => p.y)) - 6;
  const W = Math.round((Math.max(...ps.map((p) => p.x + p.w)) + 6 - x0) * k), H = Math.round((Math.max(...ps.map((p) => p.y + p.h)) + 6 - y0) * k);
  const base = canvas(W, H), B2 = base.getContext('2d'), none = canvas(1, 1).getContext('2d');
  B2.fillStyle = '#14171a'; B2.fillRect(0, 0, W, H);
  const list = ps.map((plate) => {
    const cs = plate.items.map((it) => control(it, plate, find, true)), w = Math.round(plate.w * k), h = Math.round(plate.h * k), cv = canvas(w, h);
    for (const c of cs) { c.ox = (plate.x - x0); c.oy = (plate.y - y0); }
    return { plate, cs, cv, w, h, b: cv.getContext('2d'), face: ground(plate, cs, k, w, h), sig: null };
  });
  const controls = list.flatMap((q) => q.cs.filter((c) => c.can));
  const metal = (b, x, y, r) => { const q = b.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r); q.addColorStop(0, '#f1efe9'); q.addColorStop(1, '#8f9297'); return q; };
  const movers = (b, c) => {
    const { x, y, w, h } = c;
    if (c.k === 'sel' || c.k === 'dim') {
      const r = Math.min(w, h) * 0.44, a = c.angs ? -c.angs[c.value()] : c.k === 'dim' ? -2.3 + 4.6 * c.level() : selAng(c.value(), c.opts.length);
      b.fillStyle = c.black ? '#23272c' : metal(b, x, y, r); b.beginPath(); b.arc(x, y, r, 0, 7); b.fill(); b.strokeStyle = '#14171a'; b.lineWidth = 0.6; b.stroke();
      b.strokeStyle = c.black ? '#eef2f6' : '#14171a'; b.lineWidth = 2; b.beginPath(); b.moveTo(x, y); b.lineTo(x + Math.sin(a) * r * 0.92, y - Math.cos(a) * r * 0.92); b.stroke();
    } else if (c.k === 'tog') {
      const n = c.opts.length, ky = y + (n > 1 ? c.value() / (n - 1) - 0.5 : 0) * h * 0.62;
      b.fillStyle = '#0d0f11'; b.beginPath(); b.roundRect(x - 3, y - h * 0.4, 6, h * 0.8, 3); b.fill(); b.strokeStyle = '#6d757d'; b.lineWidth = 0.5; b.stroke();
      b.strokeStyle = '#b9bec4'; b.lineWidth = 2.6; b.beginPath(); b.moveTo(x, y); b.lineTo(x, ky); b.stroke(); b.fillStyle = metal(b, x, ky, 4.4); b.beginPath(); b.arc(x, ky, 4.4, 0, 7); b.fill();
    }
    if (c.g != null) { b.strokeStyle = hex(c.g); b.lineWidth = 1.8; b.strokeRect(x - w / 2 - 1.4, y - h / 2 - 1.4, w + 2.8, h + 2.8); } // (its guard: the colour round it)
  };
  const at = (c) => (c.opts || c.k === 'dim' ? String(c.k === 'dim' ? c.level() : c.value()) : '');
  const page = { W, H, base, controls, k, paint(force) {
    let any = false; const lamps = annTest() ? 'T' : annDim() ? 'D' : '';
    for (const q of list) {
      const sig = q.cs.map((c) => c.sig() + at(c)).join('|') + lamps;
      if (!force && sig === q.sig) continue;
      q.sig = sig; any = true; paint(q.plate, q.cs, q.b, none, k, q.w, q.h, q.face);
      q.b.setTransform(k, 0, 0, k, 0, 0); for (const c of q.cs) movers(q.b, c);
      B2.drawImage(q.cv, Math.round((q.plate.x - x0) * k), Math.round((q.plate.y - y0) * k));
    }
    return any;
  }, hitXY(x, y) {
    let best = null;
    for (const c of controls) {
      const dx = x / k - c.ox - c.x, dy = y / k - c.oy - c.y, w = Math.max(c.w, 13) / 2, h = Math.max(c.h, 13) / 2;
      if (Math.abs(dx) <= w && Math.abs(dy) <= h && (!best || Math.hypot(dx, dy) < best.d)) best = { c: { click: c.click, tip: c.tip(), id: c.id }, fx: dx / w, fy: dy / h, d: Math.hypot(dx, dy) };
    }
    return best;
  } };
  page.paint(true);
  return page;
}

// ---------- the register ----------
const heard = {}, known = {};
const B = FG.buttons = {
  state: {}, log: [],
  on(id, fn) { (heard[id] ||= new Set()).add(fn); return () => heard[id].delete(fn); },
  list: () => Object.values(known).map(({ id, label, kind, works }) => ({ id, label, kind, works })),
  press(id, o = {}) { const k = known[id]; if (!k) return false; k.press({ fx: 1, fy: -1, button: 0, ...o }); return true; },
};
FG.a350page = sheet;
const slot = (id) => (B.state[id] ||= { n: 0, on: false, at: null, t: 0 });
function register(c) {
  const s = slot(c.id);
  s.n++; s.t = Date.now(); s.on = c.isOn(); s.at = c.value();
  B.log.push({ id: c.id, n: s.n, on: s.on, at: s.at, t: s.t });
  if (B.log.length > 200) B.log.shift();
  for (const k of [c.id, '*']) for (const fn of heard[k] || []) { try { fn(s, c.id); } catch (e) { console.error('buttons:', c.id, e); } }
  window.dispatchEvent(new CustomEvent('flightgame:button', { detail: { id: c.id, ...s } }));
}

// ---------- the controls' shapes, millimetres ----------
// pb: a pushbutton (g: under a guard of that colour), rp: a small round one, key: a flat key, fire: a FIRE pushbutton,
// sel: a selector with its positions, dim: a knob without them (0 … 1), tog: a toggle (its first position up),
// win: a number window (nothing to press unless `use` has something)
const pb = (x, y, label, o = {}) => ({ k: 'pb', x, y, w: 17.5, h: 17.5, label, ...o });
const rp = (x, y, label, o = {}) => ({ k: 'rp', x, y, w: 11, h: 11, label, ...o });
const key = (x, y, text, o = {}) => ({ k: 'key', x, y, w: 12, h: 8.5, label: text, text, ...o });
const sel = (x, y, label, opts, o = {}) => ({ k: 'sel', x, y, w: 21, h: 21, label, opts, ...o });
const dim = (x, y, label, o = {}) => ({ k: 'dim', x, y, w: 17, h: 17, label, ...o });
// rkey: a flat round key; roll: a scroll wheel; body: something solid that is pressed (a hand rest's ball, the handset)
const rkey = (x, y, text, o = {}) => key(x, y, text, { w: 10.5, h: 10.5, round: true, ...o });
const roll = (x, y, label, o = {}) => ({ k: 'roll', x, y, w: 10, h: 26, label, ...o });
const solid = (what, x, y, o = {}) => ({ k: 'solid', what, x, y, w: 0, h: 0, ...o });
const tog = (x, y, label, opts, o = {}) => ({ k: 'tog', x, y, w: 13, h: 24, label, opts, ...o });
const fire = (x, y, name, o = {}) => ({ k: 'fire', x, y, w: 66, h: 42, label: `${name} FIRE`, name, ...o });
const win = (x, y, w, h, o) => ({ k: 'win', x, y, w, h, label: o.label || '', ...o });
// what is only printed: a line (green: a system's flow), a frame, words, a coloured name bar
const line = (pts, col = '#e9edf1', w = 0.7) => ({ k: 'line', pts, col, lw: w });
const flow = (...pts) => line(pts, '#35d45c', 1.6);
const frame = (x, y, w, h) => ({ k: 'frame', x, y, w, h });
const text = (x, y, t, size = 3.4, col = '#eef2f6') => ({ k: 'text', x, y, t, size, col });
const bar = (x, y, t, col) => ({ k: 'bar', x, y, t, col });
const plabel = (x, y, t) => ({ k: 'plabel', x, y, t, ground: true }); // (words in a frame's line)
const arrow = (x, y0, y1) => ({ k: 'arrow', x, y: y0, y1 });
const U = (mod, tip, i) => ({ mod, tip, i });
// knob: a round knob turned without end (the FCU's: pushed and pulled too); lkey: a flat key with its light under its
// name; lcd: a number window (lcdPage below says what is in it); strip: words of light on a dark ground, two rows
const knob = (x, y, id, label2, o = {}) => ({ k: 'knob', x, y, w: 21, h: 21, id, label: label2, label2, ...o });
const lkey = (x, y, text, o = {}) => key(x, y, text, { w: 14, h: 9.5, green: true, low: true, ...o });
const lcd = (x, y, w, h, what) => ({ k: 'win', x, y, w, h, label: '', lcd: what });
const strip = (x, y, w, h, rows, xs) => ({ k: 'strip', x, y, w, h, rows, xs });
const cw = (...deg) => deg.map((d) => -d * Math.PI / 180); // (a selector's positions, degrees clockwise from up)

// ---------- the panels ----------
// [id, the surface it lies on, x, y, w, h (from the surface's top left corner), what is on it (the same corner)]
// (screws: [x, y, radius] each; out: the plate's outline where it is no rectangle)
// Overhead: seen from below, aft at the top, the captain's side left. Pedestal: front at the top.
const RED = 0x8e1f18, BLACK = 0x17191c, YELLOW = 0xc79a1a;
const ONOFF = ['ON', 'OFF'];
export function plates(nEng) {
  const n4 = nEng > 2, E = [...Array(nEng).keys()];
  const P = [];
  const add = (id, surf, x, y, w, h, items, o = {}) => P.push({ id, surf, x, y, w, h, items: items.flat(9).filter(Boolean), ...o });

  // ----- overhead: every place read off two photos of the real panel, turned square on (millimetres of the layout: 0.929
  // of a real one). The columns' plates are the real ones'; `gid`: whose button it is, for its name in FG.buttons -----
  const G_ = (gid, ...items) => items.flat(9).filter(Boolean).map((q) => ({ gid, ...q }));
  const op = (x, y, l, o = {}) => pb(x, y, l, { w: 19.5, h: 19.5, ...o }), box = (x, y, w, h) => ({ k: 'box', x, y, w, h });
  // two side by side in one frame: the left one under a guard (or not), the right one bare
  const duo = (x, y, a, b) => [box(x, y, 49, 26), op(x - 12, y, a[0], { nf: true, ...a[1] }), op(x + 12, y, b[0], { nf: true, ...b[1] })];
  const cb = (x, y, l, o = {}) => rp(x, y, l, { w: 13, h: 13, cb: true, ...o }), stub = (x, y) => solid('stub', x, y);
  const osel = (x, y, l, opts, o = {}) => sel(x, y, l, opts, { tall: true, w: 23, h: 23, ...o }), odim = (x, y, l, o = {}) => dim(x, y, l, { tall: true, w: 23, h: 23, ...o });
  const otog = (x, y, l, opts, o = {}) => tog(x, y, l, opts, { long: true, ...o }), rule = (y, x0, x1) => line([[x0, y], [x1, y]], '#dfe5ea', 0.8);

  // left column
  add('ovh.cb-l', 'ovh', 14, -78, 173, 155, [[['3', -55], ['4', -20], ['5', 7], ['6', 45]].map(([t, y]) => [text(22, y, t, 4.5), text(174, y, t, 4.5)]),
    ['ELEC 1', 'ELEC 2', 'HYD 1', 'FUEL 1', 'AIR 1', 'NAV 1'].map((l, i) => cb(38 + i * 23.5, -55, l)), [38, 61.5, 85, 108.5].map((x) => stub(x, -20)), cb(132, -20, 'COM 1'), cb(155.5, -20, 'SURV 1'),
    rule(22, 18, 183), text(96, 27.5, 'CAPT EQPT POWER SUPPLY', 4.6, '#f0c98a'), G_('ovh.capt-pwr', ['OIS', 'HUD', 'EFB', 'RMP 1', 'PC PWR'].map((l, i) => cb(38 + i * 23.5, 47, l))), stub(155.5, 47)]);
  add('ovh.cabin', 'ovh', 14, 79, 173, 244, [text(98, 92, 'CABIN', 4.6),
    op(116, 146, 'PAX PWR\nSPLY', { id: 'pax-sys' }), op(149.5, 146, 'LANDSCAPE\nCAMERA', { id: 'commercial' }), op(83, 184, 'PAX INFO', { id: 'galley' }), op(116.5, 184, 'MOBILE TEL', { id: 'pax-seats' }), op(150, 184, 'LAVATORY', { id: 'cab-lt' }),
    rule(201, 20, 182), { k: 'plabel', x: 101, y: 201, t: 'ADIRS', ground: true, size: 4.4 },
    G_('ovh.adirs', [[48, 226, 0], [101, 237, 2], [153, 226, 1]].map(([x, y, k]) => [op(x, y, `IR ${k + 1}`, { id: `ir-${k + 1}-fault`, use: U('adirs', `IR ${k + 1}: FAULT`) }), osel(x, y + 37, '', ['OFF', 'NAV', 'ATT'], { id: `ir-${k + 1}`, label2: `IR ${k + 1} mode`, use: U('adirs', `IR ${k + 1} MODE`) }),
      op(x + 5, y + 71, '', { id: `adr-${k + 1}`, label2: `ADR ${k + 1}`, w: 17, h: 15, use: U('adirs', `ADR ${k + 1}`) })]))]);
  add('ovh.left', 'ovh', 14, 325, 173, 397, [
    G_('ovh.fctl', text(103, 334, 'F/CTL', 4.4), [['PRIM 1', 48], ['PRIM 3', 81], ['SEC 1', 125], ['SEC 3', 157]].map(([l, x]) => op(x, 361, l, { g: BLACK, leg: 'OFF' }))), rule(381, 20, 182), { k: 'plabel', x: 141, y: 381, t: 'EMER ELEC', ground: true, size: 3.6 },
    G_('ovh.emer', box(141, 404, 50, 27), op(128.5, 404, '', { id: 'rat-man-on', label2: 'RAT MAN ON', nf: true, g: RED, use: U('emerElec', 'EMER ELEC PWR MAN ON') }), op(153.5, 404, '', { id: 'emer-gen', label2: 'EMER GEN', nf: true, g: RED }), rule(421, 20, 110), rule(421, 172, 184),
      { k: 'plabel', x: 71, y: 421, t: 'EVAC', ground: true, size: 4.2 }, line([[104, 424], [104, 474]]), op(60, 451, 'COMMAND', { id: 'evac-cmd', label2: 'EVAC COMMAND', w: 18, h: 18, g: RED, use: U('evac', 'EVAC COMMAND') }), op(122, 457, 'GEN 1 LINE', { use: U('emerElec', 'GEN 1 LINE') }),
      op(152, 455, 'BUS ISOL', { id: 'stby-inv', g: RED, long: 14 }), rule(478, 20, 46), rule(478, 76, 138), rp(58, 505, 'HORN OFF', { w: 10 }), rp(92, 505, 'CAPT & PURS', { id: 'purs', w: 10 }), op(131, 503, 'RCDR\nGND CTL', { id: 'rcdr', use: U('rcdr', 'RCDR GND CTL') })),
    rule(520, 20, 182),
    G_('ovh.oxy', { k: 'plabel', x: 101, y: 520, t: 'OXYGEN', ground: true, size: 4 }, op(100, 545, '', { id: 'mask-man-on', label2: 'MASK MAN ON', g: RED, long: 34, use: U('oxygen', 'MASK MAN ON') }), op(129, 551, 'PASSENGER'), op(162, 547, 'CREW SUPPLY', { use: U('oxygen', 'CREW SUPPLY') }), rule(569, 40, 84),
      rp(57, 595, 'FLT INT', { id: 'flt-int', w: 13, holes: true }), rp(131, 587, 'TMR RESET', { w: 10 }), otog(160, 606, '', ['ON', 'ARM', 'OFF'], { id: 'emer-exit-lt', label2: 'EMER EXIT LT', use: U('signs', 'EMER EXIT LT') }), text(160, 571, 'EMER EXIT', 2.8), text(160, 574.6, 'LT', 2.8)),
    rule(605, 108, 140), text(124, 609.5, 'CALLS', 3.4),
    G_('ovh.calls', [['MECH', 57, 630, U('calls', 'MECH')], ['FWD', 82, 630], ['MID', 107, 632], ['AFT', 131, 630], ['ALL', 57, 661, U('calls', 'ALL')], ['PURS', 82, 661], ['REST', 107, 661], ['CKPT', 131, 661], ['EMER', 156, 661]].map(([l, x, y, use]) => rp(x, y, l, { use, ...(l === 'EMER' ? { col: RED } : {}) }))),
    rule(676, 28, 182), G_('ovh.wiper-l', osel(108, 703, 'WIPER', ['OFF', 'SLOW', 'FAST'], { id: 'wiper-capt', label2: 'WIPER CAPT', use: U('wiper', '', 0) }), rp(155, 700, 'RAIN RPLNT'))]);

  // middle column
  add('ovh.maint', 'ovh', 189, -78, 368, 64, [box(239, -28, 52, 26), op(226, -28, '', { id: 'fadec-1', label2: 'FADEC 1 GND PWR', nf: true, g: BLACK }), op(252, -28, '', { id: 'fadec-2', label2: 'FADEC 2 GND PWR', nf: true, g: BLACK }), text(239, -46, 'FADEC GND PWR', 3.2), op(288, -28, 'HYD', { g: BLACK }), op(328, -28, 'AVNCS', { g: BLACK }), op(365, -30, 'APU TEST')]);
  {
    const items = [{ k: 'light', x: 372, y: 61, w: 40, h: 46 }, frame(201, 133, 344, 94), { k: 'vtext', x: 195, y: 180, t: 'FIRE', size: 5.4 }, { k: 'vtext', x: 551, y: 180, t: 'FIRE', size: 5.4 }];
    const at = n4 ? [226, 294, 452, 520] : [248, 498];
    if (!n4) items.push(line([[292, 145], [292, 224]]), line([[453, 145], [453, 224]]), line([[292, 193], [332, 193], [332, 224]]));
    E.forEach((i) => { const x = at[i];
      items.push(fire(x, 169, `ENG ${i + 1}`, { use: U('fire', `ENG ${i + 1} FIRE`), ...(n4 ? { w: 42 } : {}) }));
      [0, 1].forEach((b) => items.push(op(x + (b ? 1 : -1) * (n4 ? 14 : 22.5), 212, `AGENT ${b + 1}`, { id: `eng-${i + 1}-agent-${b + 1}`, ...(n4 ? { w: 16 } : {}), use: U('fire', `ENG ${i + 1} AGENT ${b + 1}`) }))); });
    items.push(fire(373, n4 ? 169 : 181, 'APU', { use: U('fire', 'APU FIRE'), ...(n4 ? { w: 42 } : {}) }), op(n4 ? 389 : 430, 212, 'AGENT', { id: 'apu-agent', use: U('fire', 'APU AGENT'), ...(n4 ? { w: 16 } : {}) }), rp(n4 ? 352 : 312, 213, 'TEST', { use: U('fire', 'FIRE TEST'), w: 12 }));
    add('ovh.fire', 'ovh', 189, -12, 368, 241, items, { screws: [[194, 8], [552, 8], [194, 118], [552, 118], [194, 215], [552, 215], [282, 113], [467, 113]].map(([x, y]) => [x, y, 2.4]) });
  }
  {
    const hyd = n4
      ? [[250, '1', 'GREEN'], [330, '2', 'GREEN'], [418, '3', 'YELLOW'], [498, '4', 'YELLOW']]
      : [[258, '1', 'GREEN'], [328, '1', 'YELLOW'], [422, '2', 'GREEN'], [491, '2', 'YELLOW']];
    add('ovh.hyd-fuel', 'ovh', 189, 231, 368, 172, [frame(203, 233, 340, 54), frame(203, 288, 340, 113), { k: 'vtext', x: 195, y: 262, t: 'HYD', size: 5 }, { k: 'vtext', x: 551, y: 262, t: 'HYD', size: 5 }, { k: 'vtext', x: 195, y: 350, t: 'FUEL', size: 5 }, { k: 'vtext', x: 551, y: 350, t: 'FUEL', size: 5 },
      n4 ? null : [text(293, 241, 'ENG 1', 3.8), text(457, 241, 'ENG 2', 3.8)],
      hyd.map(([x, e, nm]) => [bar(x + 1, 241, nm, { GREEN: '#35d45c', YELLOW: '#ffb400' }[nm]), duo(x, 271, ['', { id: `${nm}-disc-${e}`, label2: `${nm} ENG ${e} PUMP DISC`, g: RED }], ['', { id: `${nm}-eng-${e}`, label2: `${nm} ENG ${e} PUMP` }])]),
      flow([245, 306], [245, 330]), flow([245, 319], [329, 319]), flow([329, 325], [329, 300], [397, 300]), flow([329, 325], [417, 325], [417, 304]), flow([417, 318], [502, 318]), flow([502, 306], [502, 330]), flow([308, 319], [308, 336]), flow([437, 318], [437, 336]),
      op(350, 316, 'X FEED', { nf2: true, use: U('fuel', 'X FEED') }), op(397, 304, 'X FEED 2', { nf2: true }),
      line([[211, 333], [211, 365], [535, 365], [535, 333]]), line([[276, 333], [276, 365]]), line([[469, 333], [469, 365]]), line([[211, 333], [535, 333]]),
      duo(245, 351, ['L MAIN', { use: U('fuel', 'L TK PUMP 1') }], ['L STBY', { use: U('fuel', 'L TK PUMP 2') }]), op(308, 350, 'CTR L', { use: U('fuel', 'CTR TK PUMP 1') }), op(372, 350, 'JETTISON', { g: BLACK }),
      op(436, 350, 'CTR R', { use: U('fuel', 'CTR TK PUMP 2') }), duo(501, 351, ['R MAIN', { use: U('fuel', 'R TK PUMP 1') }], ['R STBY', { use: U('fuel', 'R TK PUMP 2') }]),
      flow([232, 366], [232, 386], [288, 386], [288, 366]), flow([458, 366], [458, 386], [513, 386], [513, 366]),
      op(259, 385, 'CTR FEED', { id: 'ctr-feed-l', g: BLACK, use: U('fuel', 'MODE SEL') }), op(487, 385, 'CTR FEED', { id: 'ctr-feed-r', g: BLACK })]);
  }
  {
    // (the generators under their red guards, with each engine's drive)
    const gx = n4 ? [234, 312, 433, 512] : [234, 512];
    const gens = n4 ? E.map((i) => [gx[i], `GEN ${i + 1}`, `GEN ${i + 1}`]) : [[234, 'GEN 1A'], [312, 'GEN 1B'], [433, 'GEN 2A'], [512, 'GEN 2B']];
    add('ovh.elec-air', 'ovh', 189, 405, 368, 210, [frame(204, 408, 338, 107), frame(204, 517, 338, 96), { k: 'vtext', x: 196, y: 460, t: 'ELEC', size: 5 }, { k: 'vtext', x: 550, y: 460, t: 'ELEC', size: 5 }, { k: 'vtext', x: 196, y: 565, t: 'AIR', size: 5 }, { k: 'vtext', x: 550, y: 565, t: 'AIR', size: 5 },
      op(225, 431, 'BAT 1', { use: U('elec', 'BAT 1') }), op(255, 431, 'EMER 1'), op(285, 431, 'EMER 2'), op(315, 431, 'BAT 2', { use: U('elec', 'BAT 2') }), op(372, 429, 'BUS TIE', { use: U('elec', 'BUS TIE') }), op(409, 431, 'APU GEN', { use: U('elec', 'APU GEN') }),
      duo(455, 431, ['EXT 1', { use: U('elec', 'EXT PWR') }], ['EXT 2', {}]), duo(512, 431, ['GALLEY', {}], ['REMOTE', {}]),
      flow([234, 450], [234, 470]), flow([234, 459], [352, 459]), flow([391, 459], [512, 459]), flow([512, 450], [512, 470]), flow([312, 450], [312, 470]), flow([434, 450], [434, 470]), flow([273, 459], [273, 480]), flow([352, 459], [352, 480]), flow([473, 459], [473, 480]),
      op(371, 464, '', { id: 'ac-ess', label2: 'AC ESS FEED', w: 18, h: 18 }), text(386, 460, 'AC', 2.5), text(386, 463.4, 'ESS', 2.5), text(386, 466.8, 'FEED', 2.5),
      gens.map(([x, l, use]) => [text(x, 447, l, 3.2), duo(x, 485, ['', { id: `drive-${l}`, label2: `${l} DRIVE DISC`, g: RED }], ['', { id: l, label2: l, use: use && U('elec', use) }])]),
      op(273, 493, 'BUS 1'), op(352, 493, 'TR 1'), op(473, 493, 'BUS 2'),
      flow([270, 552], [270, 590]), flow([270, 567], [476, 567]), flow([476, 552], [476, 590]), flow([345, 567], [345, 590]), { k: 'arc', x: 397, y: 567, r: 6, a0: 0, a1: 6.3, col: '#35d45c', lw: 1.6 },
      op(270, 541, 'PACK 1', { use: U('air', 'PACK 1') }), op(476, 541, 'PACK 2', { use: U('air', 'PACK 2') }),
      osel(312, 543, 'AIR FLOW', ['LO', 'NORM', 'HI'], { id: 'pack-flow' }), odim(373, 542, 'CKPT TEMP', { id: 'ckpt' }), odim(435, 542, 'CABIN TEMP', { id: 'cabin' }), osel(397, 590, '', ['CLOSE', 'AUTO', 'OPEN'], { id: 'x-bleed', label2: 'X BLEED' }), text(420, 578, 'X BLEED', 3),
      op(299, 594, 'HOT AIR 1', { w: 17, h: 17 }), op(443, 594, 'HOT AIR 2', { w: 17, h: 17 }), op(n4 ? 358 : 345, 597, 'APU BLEED', { use: U('air', 'APU BLEED') }), op(513, 562, 'CAB FANS'), op(513, 597, 'RAM AIR', { g: BLACK }),
      E.map((i) => op(n4 ? [240, 270, 476, 443][i] : [270, 476][i], n4 && i === 3 ? 562 : 597, `ENG ${i + 1} BLEED`, { ...(n4 ? { w: 17, h: 17 } : {}), use: U('air', `ENG ${i + 1} BLEED`) }))].filter((q) => !(n4 && q && q.label === 'HOT AIR 2')));
  }
  add('ovh.lights', 'ovh', 189, 617, 368, 156, [text(285, 626, 'ANTI ICE', 4.4), text(458, 628, 'CABIN PRESS', 4.4), line([[327, 640], [327, 668]]), line([[371, 624], [371, 668]]),
    op(225, 655, 'WING', { use: U('antiIce', 'WING ANTI ICE') }), n4 ? E.map((i) => op([254, 274, 294, 314][i], 655, `ENG ${i + 1}`, { w: 15, nf: true, id: `anti-ice-${i + 1}`, use: U('antiIce', `ENG ${i + 1} ANTI ICE`) })) : duo(300, 655, ['ENG 1', { id: 'anti-ice-1', use: U('antiIce', 'ENG 1 ANTI ICE') }], ['ENG 2', { id: 'anti-ice-2', use: U('antiIce', 'ENG 2 ANTI ICE') }]), op(346, 655, 'PROBE', { use: U('antiIce', 'PROBE') }),
    odim(390, 656, 'ALT TRGT', { id: 'ldg-elev' }), op(420, 658, 'ALT MODE', { id: 'mode-sel' }), op(457, 658, 'V/S MODE', { id: 'cab-alt' }), osel(490, 658, 'V/S TRGT', ['UP', '', 'DN'], { id: 'man-v-s', use: U('air', 'MAN V/S') }), op(527, 655, 'DITCHING', { g: BLACK, use: U('air', 'DITCHING') }),
    rule(679, 196, 356), rule(679, 388, 520), { k: 'plabel', x: 283, y: 679, t: 'EXT LT', ground: true, size: 4 }, { k: 'plabel', x: 455, y: 679, t: 'SIGNS', ground: true, size: 4 },
    [['STROBE', 231, 698, 'STROBE'], ['BEACON', 265, 698, 'BEACON'], ['WING', 298, 698, 'WING'], ['NAV', 333, 698, 'NAV&LOGO'], ['TURN OFF', 265, 742, 'RWY TURN OFF'], ['LAND', 298, 742, 'LAND'], ['NOSE', 333, 742, 'NOSE']].map(([l, x, y, u]) => otog(x, y, l, u === 'STROBE' ? ['ON', 'AUTO', 'OFF'] : u === 'LAND' ? ['ON', 'OFF', 'RET'] : u === 'NOSE' ? ['T.O', 'TAXI', 'OFF'] : ONOFF, { ...(u === 'LAND' ? { wide: true } : {}), id: `ext-lt-${l}`, use: U('extLt', `${u} light`) })),
    line([[357, 690], [357, 768], [387, 768], [387, 690], [357, 690]]), { k: 'plabel', x: 372, y: 690, t: 'APU', ground: true, size: 4 }, op(372, 710, 'MASTER', { h: 17, w: 21, id: 'apu-master', use: U('apu', 'APU MASTER') }), op(372, 748, 'START', { h: 17, w: 21, id: 'apu-start', use: U('apu', 'APU START') }),
    otog(404, 698, 'BELTS', ONOFF, { use: U('signs', 'SEAT BELTS') }), otog(438, 698, 'NO SMOKE', ONOFF, { use: U('signs', 'NO SMOKING') }), rule(722, 392, 502), { k: 'plabel', x: 447, y: 722, t: 'INT LT', ground: true, size: 4 },
    otog(400, 742, 'STBY COMPASS', ONOFF, { use: U('intLt', 'ICE IND') }), otog(438, 742, 'DOME', ['BRT', 'DIM', 'OFF'], { use: U('intLt', 'DOME') }), otog(476, 742, 'STORM', ONOFF, { id: 'storm-lt' }), otog(513, 742, 'ANN LT', ['TEST', 'BRT', 'DIM'], { use: U('intLt', 'ANN LT') })]);

  // right column
  add('ovh.cb-r', 'ovh', 559, -78, 173, 151, [[['3', -55], ['4', -20], ['5', 7], ['6', 45]].map(([t, y]) => [text(572, y, t, 4.5), text(724, y, t, 4.5)]),
    ['ELEC 3', 'ELEC 4', 'HYD 2', 'FUEL 2', 'AIR 2', 'NAV 2'].map((l, i) => cb(591 + i * 23.5, -55, l)), ['COM 2', 'SURV 2', 'FCGC', 'CDS', 'OIS'].map((l, i) => cb([591, 614.5, 638, 688, 712][i], -20, l, { id: `cb-${l}` })),
    rule(20, 563, 728), text(646, 25.5, 'F/O EQPT POWER SUPPLY', 4.6, '#f0c98a'), G_('ovh.fo-pwr', ['OIS', 'HUD', 'EFB', 'RMP 2', 'PC PWR'].map((l, i) => cb(591 + i * 23.5, 45, l))), stub(708.5, 45)]);
  add('ovh.cvr', 'ovh', 559, 75, 173, 61, [text(650, 81, 'CVR', 4.4), rp(593, 106, 'TEST'), { k: 'jack', x: 650, y: 107, w: 30, h: 40 }, { k: 'vtext', x: 671, y: 107, t: 'HEADSET', size: 2.7 }, rp(705, 106, 'ERASE')]);
  add('ovh.gpws', 'ovh', 559, 138, 173, 185, [rule(172, 564, 728), { k: 'plabel', x: 613, y: 172, t: 'SURV', ground: true, size: 4.2 }, op(595, 199, 'TAWS SYS', { use: U('gpws', 'GPWS SYS') }), op(631, 199, 'TERR SYS', { use: U('gpws', 'GPWS TERR') }),
    rule(217, 564, 728), op(595, 245, 'G/S MODE', { use: U('gpws', 'G/S MODE') }), op(630, 245, 'FLAP MODE', { use: U('gpws', 'FLAP MODE') }), op(665, 245, 'LDG FLAP 3', { use: U('gpws', 'LDG FLAP 3') }), rule(264, 564, 728),
    G_('ovh.elec-pumps', { k: 'plabel', x: 643, y: 264, t: 'HYD ELEC PMPS', ground: true, size: 3.4 }, bar(615, 274, 'GREEN', '#35d45c'), bar(677, 274, 'YELLOW', '#ffb400'),
      duo(615, 298, ['', { id: 'green-a', label2: 'GREEN ELEC PUMP A', g: BLACK }], ['', { id: 'green-b', label2: 'GREEN ELEC PUMP B' }]), duo(677, 298, ['', { id: 'yellow-a', label2: 'YELLOW ELEC PUMP A', g: BLACK }], ['', { id: 'yellow-b', label2: 'YELLOW ELEC PUMP B' }]))]);
  add('ovh.right', 'ovh', 559, 325, 173, 397, [
    G_('ovh.fctl-r', text(645, 333, 'F/CTL', 4.4), op(589, 360, 'PRIM 2', { g: BLACK, leg: 'OFF' }), op(622, 360, 'SEC 2', { g: BLACK, leg: 'OFF' }), line([[653, 342], [653, 372]]), op(686, 355, 'FCDC')), rule(382, 563, 728), { k: 'plabel', x: 641, y: 382, t: 'CARGO AIR COND', ground: true, size: 3.6 },
    G_('ovh.cargo-air', line([[621, 388], [621, 510]]), line([[662, 388], [662, 510]]), op(601, 411, 'FWD ISOL'), op(642, 411, 'BULK ISOL'), op(684, 411, 'AFT ISOL'), odim(601, 453, 'FWD TEMP'), odim(684, 453, 'AFT TEMP'), op(601, 495, 'FWD COOL', { h: 15 }), op(684, 495, 'AFT COOL', { h: 15 })), rule(514, 563, 728),
    G_('ovh.cargo-smoke', { k: 'plabel', x: 631, y: 514, t: 'CARGO SMOKE', ground: true, size: 3.8 }, line([[674, 520], [674, 566]]), op(588, 545, 'FWD', { id: 'fwd-agent', label2: 'FWD CARGO AGENT', g: RED }), op(655, 545, 'AFT', { id: 'aft-agent', label2: 'AFT CARGO AGENT', g: RED }), op(691, 545, 'DISCH', { id: 'disch-1' }), rule(569, 563, 728),
      ['AVNCS', 'COOLG', 'EXTRACT', 'CAB FANS'].map((l, i) => op(586 + i * 34.7, 592, l))),
    G_('ovh.vent', rule(611, 563, 728), { k: 'plabel', x: 598, y: 611, t: 'VENT', ground: true, size: 4 }, box(598.5, 638, 50, 26), op(586, 638, '', { id: 'ovbd-vlv', label2: 'VENT OVBD VLV', nf: true, g: BLACK }), op(611, 638, '', { id: 'blower', label2: 'VENT BLOWER', nf: true, g: BLACK }), op(656, 638, 'FUEL PNL'), op(690, 638, 'WINDOW HT', { g: BLACK })),
    rule(666, 563, 728), G_('ovh.wiper-r', osel(637, 702, 'WIPER', ['OFF', 'SLOW', 'FAST'], { id: 'wiper-f-o', label2: 'WIPER F/O', use: U('wiper', '', 1) }), rp(585, 698, 'RAIN RPLNT'))]);

  // ----- the pedestal's front: the two keyboard and cursor units (KCCU) either side of the thrust levers, the radio
  // panels behind them, the engine and ECAM panel between those. `go`: what a key does (run below: k: the flight
  // management pages' scratchpad, f: one of their pages, m: the screen itself, r0 r1 r2: a radio panel) -----
  add('ped.body', 'fore', 0, 0, 520, 402, [solid('fore', 260, 200)], { bare: true });
  for (const i of [0, 1]) {
    // (both keyboards the same way round, the hand rest outboard, the number pad inboard)
    const d = i ? 322 : 0, X = (x) => x + d, fk = (x, y, t, go, o = {}) => key(X(x), y, t, { w: 15.5, h: 11, go, ...o });
    const N = (k) => X(i ? 31 + k * 14.5 : 137 + k * 14), at = (x) => (i ? 512 - (x - 8) : x);
    const small = ['OIS', 'ND', 'MFD', 'MAIL\nBOX'];
    add(`ped.kccu-${i + 1}`, 'fore', i ? 336 : 8, 6, 176, 208, [
      fk(28, 21, 'ESC', 'k:ESC', { id: 'esc' }), fk(28, 36.5, 'CLR\nINFO', 'k:CLR', { id: 'clr-info', w: 16 }),
      [['▲', 50, 20], ['◀', 41.5, 29], ['▶', 58.5, 29], ['▼', 50, 38]].map(([t, x, y], k) => key(X(x), y, t, { w: 8.5, h: 7.5, id: ['up', 'left', 'right', 'down'][k], go: `f:${'↑←→↓'[k]}` })),
      [['DIR', 'f:DIR'], ['PERF', 'f:PERF'], ['INIT', 'f:INIT'], ['NAV\nAID', 'f:RAD NAV'], ['C/L\nMENU', 'm:CL']].map(([t, go], k) => fk(73.5 + k * 18, 21, t, go)),
      [['F-PLN', 'f:F-PLN'], ['DEST', 'f:AIRPORT'], ['SEC\nINDEX', 'f:SEC F-PLN'], ['SURV', 'm:SURV'], ['ATC\nCOM', 'f:ATC COMM'], ['', null]].map(([t, go], k) => fk(73.5 + k * 18, 36.5, t, go, t ? {} : { id: 'spare-1', w: 10, x: X(161) })),
      [...'QWERTYUIOP'].map((t, k) => key(X(23.5 + k * 14.2), 53.5, t, { w: 11.5, h: 11, go: `k:${t}` })), key(X(165.5), 53.5, '←', { w: 12, h: 11, id: 'back', go: 'k:CLR' }),
      [...'ASDFGHJKL'].map((t, k) => key(X(30.5 + k * 14.2), 69.5, t, { w: 11.5, h: 11, go: `k:${t}` })), key(X(160), 69.5, 'NOTE\nPAD', { w: 15, h: 11 }),
      [...'/ZXCVBNM'].map((t, k) => key(X(23.5 + k * 14.2), 85.5, t, { w: 11.5, h: 11, id: t === '/' ? 'slash' : t, go: `k:${t}` })), key(X(140), 85.5, 'SPACE', { w: 15.5, h: 11, go: 'k:SP' }), key(X(159), 85.5, 'ENT', { w: 15.5, h: 11, ring: true, go: 'm:ENT' }),
      // the display's keys, the scroll wheel, the hand rest with its ball
      small.map((t, k) => key(at(24 + k * 14.4), 104, t, { w: 12, h: 10.5, go: t === 'MFD' ? 'm:MFD' : null })), line([[at(18), 111.5], [at(74), 111.5]], '#e9edf1', 1),
      ['', '◀◀', '▶▶'].map((t, k) => key(at(31 + k * 14.4), 118.5, t, { w: 12, h: 9, id: ['spare-2', 'prev', 'next'][k], go: k ? `f:${k > 1 ? '↓' : '↑'}` : null })),
      line([[at(76), 111.5], [at(85), 97.5], [at(124), 97.5], [at(128), 186], [at(176), 186]], '#c9b9a4', 0.6),
      roll(at(97), 112, 'Scroll wheel', { id: 'scroll', go: 'f:↑↓' }),
      solid('rest', at(62), 171, { w: 104, h: 80 }), solid('ball', at(66), 149, { id: 'ball', label: 'Trackball: the flight management pages large, to type on the keyboard (Y)', can: true, w: 26, h: 26, go: 'm:BIG' }),
      // the number pad and the keys under it
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '+/-'].map((t, k) => rkey(N(k % 3), 104 + Math.floor(k / 3) * 12.8, t, { id: t === '.' ? 'dot' : t === '+/-' ? 'sign' : t, go: `k:${t}` })),
      [['SPACE', 'k:SP', 157], ['', null, 157], ['', null, 170], ['', null, 170], ['', null, 181], ['', null, 181], ['KBD', 'm:BIG', 197], ['ESC', 'k:ESC', 197]].map(([t, go, y], k) => key(N(0) + 4.5 + (k % 2) * 18.5, y, t, { w: 16, h: 9.5, id: `pad-${k + 1}${t ? `-${t}` : ''}`, go })),
      line([[N(0) - 4, 189], [N(2) + 5, 189]], '#e9edf1', 1), text(N(2) + (i ? 0 : 1), 193 + 13, `KCCU ${i + 1}`, 2.6)]);
  }
  add('ped.thrust', 'fore', 186, 0, 148, 250, [solid('quadrant', 260, 120, { nEng }), ...E.map((i) => solid('thrust', 260 + (n4 ? [-32, -11, 11, 32] : [-21, 21])[i], 108, { lever: 'thrust', i, wide: n4 ? 18 : 25 })),
    ...['TOGA', 'FLX/MCT', 'CL', '', '0', 'REV'].map((t, k) => text(196 + (k % 3) * 24, 20 + Math.floor(k / 3) * 10, t, 5))], { bare: true });
  const rmp = (i, surf, x0, y0, sy) => {
    const Y = (y) => y0 + y * sy, X = (x) => x0 + x, r = (k) => `r${i}:${k}`, C = [20.4, 37, 53.4], K = [69.3, 83.5, 97.7];
    const tx = (x, y, l, o) => key(X(x), Y(y), 'CALL', { w: 14, h: 10.5, call: true, id: `call-${l}`, label: `${l}: transmit`, ...o });
    const rx = (x, y, l) => dim(X(x), Y(y), l, { id: `vol-${l}`, w: 11, h: 11, small: true, black: true, bare: true });
    add(`ped.rmp-${i + 1}`, surf, x0, y0, 146, 176 * sy, [
      ['VHF', 'HF', 'TEL', 'SQWK', '', 'MENU', 'NAV'].map((l, k) => key(X(25 + k * 16.25), Y(8.5), l, { w: 14, h: 8.5, id: l ? `page-${l}` : 'spare', go: l && r(l) })),
      { k: 'bezel', x: X(77), y: Y(56), w: 102, h: 54 * sy + 7 }, { k: 'win', x: X(77), y: Y(56), w: 94, h: 54 * sy, label: `RMP ${i + 1}`, rmp: i },
      [0, 1, 2].map((k) => [rkey(X(11), Y(33 + k * 15.5), '●', { w: 9.5, h: 9.5, id: `l${k + 1}`, label: `RMP left key ${k + 1}: on the VHF page the standby frequency becomes the active one`, go: r(`L${k + 1}`) }), key(X(133), Y(33 + k * 15.5), '—', { w: 11, h: 9.5, id: `r${k + 1}`, label: `RMP right key ${k + 1}: on the VHF page this standby frequency to type in`, go: r(`R${k + 1}`) })]),
      key(X(11), Y(77), 'MSG\nCLR', { w: 11.5, h: 10, id: 'msg-clr', go: r('CLR') }), key(X(133), Y(77), 'RST', { w: 11.5, h: 10, tc: '#f29a3a', go: r('RST') }),
      ['VHF1', 'HF1', 'TEL1'].map((l, k) => [tx(C[k], 92, l, k ? {} : { use: U('rmp', 'VHF1: tune', Math.min(i, 1)) }), text(X(C[k]), Y(99.6), l, 2.9), rx(C[k], 107.5, l)]),
      ['VHF2', 'HF2', 'TEL2'].map((l, k) => [tx(C[k], 123, l, k ? {} : { use: U('rmp', 'VHF2: tune', Math.min(i, 1)) }), text(X(C[k]), Y(130.6), l, 2.9), rx(C[k], 138.5, l)]),
      tx(C[0], 151.5, 'VHF3', { use: U('rmp', 'VHF3: tune', Math.min(i, 1)) }), text(X(C[0]), Y(159), 'VHF3', 2.9), rx(C[0], 167, 'VHF3'), key(X(C[2]), Y(151.5), '', { w: 14, h: 10.5, id: 'spare-2' }), rx(C[2], 166, 'AUX'),
      { k: 'plabel', x: X(C[1]), y: Y(150), t: 'INT' }, tog(X(C[1]), Y(158), 'INT/RAD', ['INT', '', 'RAD'], { w: 10, h: 14, bare: true }), { k: 'plabel', x: X(C[1]), y: Y(168), t: 'RAD' },
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'CLR'].map((l, k) => rkey(X(K[k % 3]), Y(93 + Math.floor(k / 3) * 11.6), l, { w: 10, h: 10, id: l === '.' ? 'dot' : l, go: r(l) })),
      dim(X(121), Y(95.5), 'BRT', { w: 13, h: 13, small: true, black: true, id: 'brt' }), key(X(112.5), Y(115), '↑', { w: 9, h: 9, id: 'up', go: r('UP') }), key(X(112.5), Y(127), '↓', { w: 9, h: 9, id: 'down', go: r('DN') }),
      key(X(128), Y(120), 'LOAD', { w: 14, h: 11, go: r('LOAD') }), key(X(126.5), Y(139.5), 'VOICE', { w: 14, h: 11 }), rx(126.5, 154.5, 'VOICE'),
      line([[X(136), Y(131.5)], [X(117), Y(131.5)], [X(117), Y(156)]], '#c9b9a4', 0.6),
      [['MECH', 'INT', 72.3], ['ATT', 'CAB', 88.6], ['', 'PA', 104.5]].map(([t, l, x]) => [key(X(x), Y(139.5), t, { w: 13.5, h: 10.5, id: `call-${l}`, label: `${l}: transmit`, call: !!t }), text(X(x), Y(147), l, 2.9), rx(x, 154.5, l)]),
      line([[X(65), Y(173)], [X(65), Y(162.5)], [X(96), Y(162.5)]], '#c9b9a4', 0.6),
      key(X(78), Y(168.8), 'STBY', { w: 15, h: 10, id: 'stby-rad-nav', label: 'STBY RAD NAV', green: true, go: r('STBY') }), text(X(91.5), Y(166.8), 'RAD', 2.6), text(X(91.5), Y(170.6), 'NAV', 2.6),
      sel(X(110.5), Y(168), '', ['ADF 1', 'ADF 2', 'LS', 'VOR 1', 'VOR 2', 'MKR'], { id: 'navaid', label2: 'Navaid to listen to', w: 11, h: 11, small: true, black: true, fine: true })]);
  };
  rmp(0, 'fore', 8, 217, 1); rmp(1, 'fore', 366, 217, 1);
  {
    // (the page keys as on the real one; EL/AC and EL/DC both call the electrics' page)
    const pages = [['ENG', 'ENG'], ['DOOR', 'DOOR'], ['WHEEL', 'WHEEL'], ['FUEL', 'FUEL'], ['EL/AC', 'ELEC'], ['EL/DC', 'ELEC'], ['HYD', 'HYD'], ['F/CTL', 'F/CTL'], ['APU', 'APU'], ['BLEED', 'BLEED'], ['COND', 'COND'], ['PRESS', 'PRESS']];
    const mx = n4 ? [181, 215, 307, 341] : [202, 320], K = { w: 15.5, h: 10 };
    add('ped.eng-ecam', 'fore', 156, 217, 208, 181, [
      E.map((i) => [{ k: 'plabel', x: mx[i] - (n4 ? 13 : 19), y: 256, t: 'ON' }, { k: 'plabel', x: mx[i] - (n4 ? 13 : 19), y: 283, t: 'OFF' }, tog(mx[i], 269, `ENG ${i + 1} MASTER`, ONOFF, { id: `master-${i + 1}`, w: 24, h: 28, big: true, num: String(i + 1), use: U('engPanel', `ENG MASTER ${i + 1}`) })]),
      text(260, 262, 'ENG START', 4.6), sel(260, 283, '', ['CRANK', 'NORM', 'IGN START'], { id: 'eng-start', big: true, w: 23, h: 23, use: U('engPanel', 'ENG MODE') }), line([[164, 300], [356, 300]]),
      E.map((i) => ({ k: 'lamp', x: (n4 ? [181, 215, 307, 341] : [231, 289])[i], y: n4 ? 292 : 290, w: 12, h: n4 ? 7 : 9, use: U('engPanel', `ENG ${i + 1}: FIRE`) })),
      rkey(178, 310, '✓', { w: 13, h: 13, id: 'check-l', label: 'ECAM: line done' }), rkey(345, 310, '✓', { w: 13, h: 13, id: 'check-r', label: 'ECAM: line done' }), roll(179, 338, 'ECAM: the marker up and down', { id: 'scroll-l', ring: true }), roll(345, 338, 'ECAM: the marker up and down', { id: 'scroll-r', ring: true }),
      key(216, 307, 'T.O\nCONFIG', { ...K, id: 'to-config', use: U('ecp', 'TO CONFIG') }), key(253, 318.5, 'DEFRD\nPROC', { ...K, id: 'defrd-proc' }), key(271.5, 318.5, 'ABN\nPROC', { ...K, id: 'abn-proc' }), key(307, 307, 'EMER\nCANC', { w: 20, h: 12.5, col: RED, id: 'emer-canc', use: U('ecp', 'EMER CANC') }),
      key(216, 330, 'RCL\nLAST', { ...K, id: 'rcl-last', use: U('ecp', 'RCL') }), key(307, 330, 'RCL\nALL', { ...K, id: 'rcl-all' }), key(243, 341.5, 'DISPCH', K), key(262, 341.5, 'STS', { ...K, ring: true, use: U('ecp', 'STS') }), key(281, 341.5, 'MORE', K),
      frame(198.5, 352, 139, 44.5), pages.map(([l, use], k) => key(234 + (k % 4) * 19.3, [360, 376, 389.5][Math.floor(k / 4)], l, { ...K, use: U('ecp', use) })),
      key(326, 360, 'VIDEO', K), key(210, 389.5, 'ALL', { ...K, use: U('ecp', 'ALL') }), dim(210, 369, 'SD', { w: 16, h: 16, bare: true, use: U('dispBright', 'LOWER DISP') }), text(210, 356.5, 'SD', 3), dim(326, 380, 'VIDEO BRT', { w: 18, h: 18, bare: true, two: true }),
      key(176, 374, 'CLEAR', { id: 'clear-l', w: 17, h: 11.5, ring: true, use: U('ecp', 'CLR') }), key(349, 374, 'CLEAR', { id: 'clear-r', w: 17, h: 11.5, ring: true, use: U('ecp', 'CLR') })]);
  }
  // ----- the pedestal behind the step -----
  add('ped.tail', 'aft', 0, 0, 460, 440, [solid('aft', 230, 220)], { bare: true });
  add('ped.spd-brk', 'aft', 10, 3, 148, 82, [text(74, 42, 'SPEED', 4.4), text(74, 48, 'BRAKE', 4.4), pb(41, 23, 'EMER DESCENT', { g: BLACK, h: 15 }), { k: 'slot', x: 123, y: 46, w: 13, h: 64 },
    frame(100, 5.5, 46, 6), text(123, 8.6, 'GND SPLRS    ARMED', 2.8), ...[-1, 1].map((d) => line([[123 + d * 11, 22], [123 + d * 11, 70]], '#e9edf1', 0.6)), ['RET', '', '1/2', '', 'FULL'].map((l, i) => [-1, 1].map((d) => [line([[123 + d * 11, 22 + i * 12], [123 + d * 13.5, 22 + i * 12]], '#e9edf1', 0.6), text(123 + d * 18.5, 22 + i * 12, l, 3)])),
    solid('sb', 123, 46, { lever: 'sb' })]);
  add('ped.surv', 'aft', 160, 3, 140, 82, [text(228, 7, 'TCAS', 3.6), text(184, 6, 'WXR', 3.4), text(275, 6, 'WXR', 3.4), line([[201, 5], [201, 83]]), line([[258, 5], [258, 83]]), line([[203, 29.5], [256, 29.5]]), line([[203, 51.5], [256, 51.5]]),
    [['c', 184, 'CAPT'], ['f', 275, 'F/O']].map(([w, x, who]) => [{ k: 'vtext', x: x + (w === 'c' ? -18 : 18), y: 44, t: who, size: 3.4 }, dim(x, 20, 'ELEVN', { id: `elevn-${w}`, smooth: true, w: 17, h: 17 }), dim(x, 44.5, 'GAIN', { id: `gain-${w}`, smooth: true, w: 17, h: 17 }), dim(x, 69, 'VD AZIM', { id: `vd-azim-${w}`, smooth: true, w: 17, h: 17 })]),
    key(212, 15, 'ABV', { w: 14, h: 9.5, tcas: 'ABV', go: 'x:ABV' }), key(212, 25.5, 'BLW', { w: 14, h: 9.5, tcas: 'BLW', go: 'x:BLW' }), key(247, 18.5, '', { w: 15, h: 10.5, id: 'spare', ring: true }),
    text(229, 33.5, 'G/S MODE', 2.9), pb(229, 42.5, '', { id: 'gs-mode', g: BLACK, w: 15, h: 10.5, use: U('gpws', 'G/S MODE') }),
    [['wxr', 60, 'WXR'], ['xpdr', 75.5, 'XPDR']].map(([w, y, t]) => [key(212, y, 'SYS1', { id: `${w}-sys1`, w: 15, h: 10, ring: true, green: true, go: `s:${w}1` }), text(229.5, w === 'wxr' ? y : y - 2, t, 2.9), key(247, y, 'SYS2', { id: `${w}-sys2`, w: 15, h: 10, ring: true, green: true, go: `s:${w}2` })]), text(229.5, 77.2, 'TCAS', 2.9)]);
  add('ped.flaps', 'aft', 302, 3, 148, 92, [text(425, 48, 'FLAPS', 4.4), { k: 'slot', x: 365, y: 49, w: 15, h: 78 }, solid('arcs', 365, 49), ['0', '1', '2', '3', 'FULL'].map((l, i) => [-1, 1].map((d) => text(365 + d * 14, 17 + i * 16, l, l.length > 1 ? 2.7 : 3.6))), solid('flaps', 365, 49, { lever: 'flaps' })]);
  add('ped.park-brk', 'aft', 10, 87, 290, 146, [line([[16, 146], [209, 146]]), line([[127, 146], [127, 229]]), line([[209, 93], [209, 229]]), line([[209, 134.5], [280, 134.5]]), line([[209, 184], [280, 184]]),
    text(66, 93.5, 'PARK BRK', 4), { k: 'arc', x: 53, y: 122, r: 25, a0: -Math.PI / 2, a1: 0 }, text(47, 98, 'OFF', 3), text(83.5, 122, 'ON', 3), sel(53, 122, 'PARK BRK', ['OFF', 'ON'], { park: true, w: 28, h: 56, tbar: true, angs: [Math.PI / 2, 0], bare: true }),
    text(105, 97.5, 'ACCU', 2.9), text(105, 101.2, 'REINFLATE', 2.9), rp(105, 111, '', { id: 'accu', label2: 'ACCU REINFLATE' }), { k: 'gauge', x: 162, y: 118.5, r: 23 },
    text(66, 152, 'L/G GRVTY EXTN', 3.6), { k: 'haz', x: 67, y: 188, w: 80, h: 58 }, pb(67, 188, 'L/G GRVTY EXTN', { id: 'lg-gravity', w: 42, h: 16, haz: true, leg: 'DOWN', bare: true }), ['RESET', 'OFF', 'DOWN'].map((l, i) => text(118, 171.5 + i * 14.2, l, 2.6)),
    text(168, 151.5, 'CKPT LT', 3.6), dim(147, 172, 'FLOOD LT', { above: true, use: U('intLt', 'FLOOD') }), dim(189, 172, 'INTEG LT', { above: true, use: U('intLt', 'OVHD INTEG') }), dim(147, 211, 'DOME LT', { above: true }), text(147, 225.5, 'STORM', 2.7), dim(189, 211, 'DU MASTER BRT', { above: true, use: U('dispBright', 'UPPER DISP') }),
    text(234, 94.5, 'PITCH TRIM', 3.6), roll(234, 115, 'PITCH TRIM', { w: 27, h: 28, wide: true }),
    text(236, 139.5, 'RUDDER TRIM', 3.6), sel(236, 164, '', ['NOSE L', '', 'NOSE R'], { id: 'rudder-trim', label2: 'RUDDER TRIM', big: true, w: 30, h: 30, spring: true }), rp(273, 165, 'RESET', { id: 'rudder-trim-reset', w: 10 }),
    text(243, 189, 'CKPT DOOR', 3.6), pb(222, 207, '', { id: 'ckpt-door', w: 16, h: 16, leg: 'OPEN' }), ['UNLOCK', 'NORM', 'LOCK'].map((l, i) => text(250, 200 + i * 7, l, 2.7)), tog(267, 207, 'COCKPIT DOOR', ['UNLOCK', 'NORM', 'LOCK'], { w: 14, h: 20, bare: true }), solid('hoop', 283, 207)], { decal: 'PULL & TURN', extra: 12 });
  add('ped.blank', 'aft', 302, 97, 148, 62, [], { latch: true });
  add('ped.printer', 'aft', 10, 235, 268, 124, [line([[36, 236], [36, 264], [252, 264], [252, 236]], '#4a525b', 0.8), ['ABORT', 'SLEW', 'TEST', 'STATUS'].map((l, i) => key(115 + i * 21, 249, l, { w: 14, h: 13, green: l === 'STATUS' }))]);
  add('ped.spacer', 'aft', 280, 235, 20, 124, []);
  rmp(2, 'aft', 303, 161, 1.125);
  add('ped.end', 'aft', 0, 362, 460, 78, [solid('cord', 80, 390), solid('handset', 233, 390, { id: 'handset', label: 'Handset', can: true, w: 206, h: 36 })], { bare: true });

  // ----- the glareshield's middle: an EFIS control panel for each pilot, the autopilot's between them (x from 30 cm left
  // of the middle, y from 4 mm over the face's top) -----
  for (const i of [0, 1]) {
    const X = (x) => (i ? 600 - x : x), who = i ? 'F/O' : 'CAPT', E5 = [80, 101, 122, 143, 164].map((x) => (i ? x + 354.5 : x));
    const nd = (tip) => U('efis', tip, i), opt = { w: 13.5, h: 8.5 };
    add(`gs.efis-${i + 1}`, 'gsM', i ? 414.5 : 14, 4, 171.5, 86, [
      lkey(X(34), 9, 'TAXI', { id: 'taxi', label: 'TAXI: the taxi camera', w: 13.5, h: 8.5 }), lkey(X(51), 9, '', { id: 'spare', w: 13.5, h: 8.5 }),
      lcd(X(44), 30, 33, 21, `baro${i}`),
      text(X(39), 45.6, 'in Hg      hPa', 2.4), { k: 'arc', x: X(39), y: 59, r: 11.8, a0: -2.2, a1: -0.95 }, knob(X(39), 59, 'baro', 'BARO: push QNH, pull (right-click) STD, turn: hPa or in Hg', { go: `b:${i}`, w: 19, h: 19, ring: true }),
      lkey(X(i ? 50 : 32), 82, 'VV', { ...opt, id: 'vv', label: 'VV: the flight path vector' }), lkey(X(i ? 32 : 51), 82, 'LS', { ...opt, id: 'ls', use: nd('LS') }),
      line([[X(62.5), 44], [X(62.5), 88]], '#c5ccd3', 0.5),
      strip(E5[2], 30, 105, 21, [['CSTR', 'WPT', 'VORD', 'NDB', 'ARPT'], ['<1', 'WX', 'TERR', 'TRAF', '2>']], E5),
      ['CSTR', 'WPT', 'VOR.D', 'NDB', 'ARPT'].map((l, k) => lkey(E5[k], 9, '', { ...opt, id: slug(l), label: l, use: nd(l) })),
      [['1', 'n:1', 'Bearing needle 1: VOR, ADF, off'], ['WX', null, 'WX: the weather radar on the ND'], ['TERR', null, 'TERR'], ['TRAF', null, 'TRAF: the traffic on the ND'], ['2', 'n:2', 'Bearing needle 2: VOR, ADF, off']].map(([l, go, tip], k) => lkey(E5[k], 49, '', { ...opt, id: `nd-${slug(l)}`, label: tip, go: go && `${go}${i}`, ...(l === 'TERR' ? { use: U('bright', i ? 'F/O TERR' : 'CAPT TERR', i) } : {}) })),
      sel(i ? 509 : 88, 74, '', ['LS', 'VOR', 'NAV', 'ARC', 'PLAN'], { id: 'nd-mode', label2: `${who} ND mode`, w: 17, h: 17, angs: cw(-78, -40, 4, 48, 88), use: nd(`${who} ND MODE`) }), { k: 'arc', x: i ? 509 : 88, y: 74, r: 15.6, a0: -2.75, a1: -1.95 }, text((i ? 509 : 88) - 17, 60.4, 'ROSE', 2.2),
      sel(i ? 446 : 151, 74, '', ['ZOOM', '10', '20', '40', '80', '160', '320'], { id: 'nd-range', label2: `${who} ND range (NM); ZOOM: the airport map`, w: 17, h: 17, angs: cw(-122, -82, -44, -4, 38, 78, 118), use: nd(`${who} ND RANGE`) }),
    ], { screws: i ? [[419, 9], [419, 85], [478.5, 82], [581, 9], [581, 82]] : [[19, 82], [120, 82], [181, 9], [181, 85]] });
  }
  add('gs.fcu', 'gsM', 187, 4, 226, 86, [
    text(202, 8.5, 'SPD', 2.5), rkey(213.5, 8.5, '', { id: 'spd-mach', label: 'SPD / MACH', w: 7, h: 7, use: U('fcu', 'SPD MACH') }), text(226, 8.5, 'MACH', 2.5),
    text(246, 8.5, 'TRUE', 2.5), rkey(258, 8.5, '', { id: 'true-mag', label: 'TRUE / MAG', w: 7, h: 7 }), text(269.5, 8.5, 'MAG', 2.5),
    text(300, 6.8, 'HDG   V/S', 2.5), rkey(300, 14.6, '', { id: 'trk-fpa', label: 'HDG V/S or TRK FPA', w: 7.5, h: 7.5, use: U('fcu', 'HDG V/S TRK FPA') }), text(300, 22.4, 'TRK   FPA', 2.5),
    rkey(340.5, 8.5, '', { id: 'metric-alt', label: 'METRIC ALT', w: 7, h: 7 }), text(356, 8.5, 'METRIC ALT', 2.5),
    lcd(238.5, 30, 84, 21, 'fcul'), lcd(361.5, 30, 84, 21, 'fcur'),
    knob(210, 59, 'spd', 'Speed: wheel turns, click pushes (managed), right-click pulls (selected)', { use: U('fcu', 'SPD knob') }), knob(258, 59, 'hdg', 'Heading: wheel turns, click pushes (managed), right-click pulls (selected)', { use: U('fcu', 'HDG knob') }),
    text(323.5, 46.4, '100', 2.5), text(354.5, 46.4, '1000', 2.5), { k: 'arc', x: 338, y: 59, r: 14.6, a0: -2.1, a1: -1.05 },
    rkey(355.5, 53.5, '', { id: 'alt-inc', label: 'ALT knob: 100 or 1000 ft a step', w: 6.5, h: 6.5, use: U('fcu', 'the ALT knob') }),
    knob(338, 59, 'alt', 'Altitude: wheel turns, click pushes (managed), right-click pulls (selected)', { use: U('fcu', 'ALT knob'), ring: true }), knob(386.5, 59, 'vs', 'Vertical speed: wheel turns, click levels off, right-click pulls', { use: U('fcu', 'VS knob') }),
    { k: 'arc', x: 386.5, y: 59, r: 13.6, a0: 2.3, a1: 3.95 }, text(369.5, 49.5, 'UP', 2.5), text(371, 70.5, 'DN', 2.5),
    lkey(300, 39.5, 'FD', { use: U('efis', 'FD') }), lkey(288, 60, 'AP1', { w: 15, h: 11, use: U('fcu', 'AP1') }), lkey(312, 60, 'AP2', { w: 15, h: 11, use: U('fcu', 'AP2') }), lkey(300, 81, 'A/THR', { w: 15, h: 11, use: U('fcu', 'A/THR') }),
    lkey(259, 82, 'LOC', { w: 15, use: U('fcu', 'LOC') }), lkey(339, 82, 'ALT', { w: 15, id: 'alt-hold', label: 'ALT: level off here', go: 'a:ALT' }), lkey(387, 82, 'APPR', { w: 15, use: U('fcu', 'APPR') }),
    line([[277.5, 44], [277.5, 88]], '#c5ccd3', 0.5),
  ], { screws: [[192, 9], [192, 85], [234.5, 82], [282.5, 82], [363, 82], [408, 9], [408, 85]] });

  // ----- the glareshield's ends, from the EFIS panel outboard (k: from their inner end; gsL mirrored) -----
  for (const i of [0, 1]) {
    const W = 565, X = (k) => (i ? k : W - k), who = i ? 'fo' : 'capt', surf = i ? 'gsR' : 'gsL', put = (id, k0, k1, y, h, items, o) => add(id, surf, i ? k0 : W - k1, y, k1 - k0, h, items, o);
    put(`gs.${who}-warn`, 1, 118.5, 8, 73, [pb(X(20), 37, '', { id: 'master-warn', w: 18, h: 18, use: U('warn', 'MASTER WARN', i) }), pb(X(20), 63.5, '', { id: 'master-caut', w: 18, h: 18, use: U('warn', 'MASTER CAUT', i) }),
      text(X(54), 47.4, 'SIDESTICK', 2.6), text(X(54), 50.8, 'PRIORITY', 2.6), pb(X(54), 63.5, '', { id: 'sidestick', label2: 'SIDESTICK PRIORITY', w: 17, h: 17, leg: i ? 'F/O' : 'CAPT' }), text(X(84), 51, 'CHRONO', 2.8), rp(X(84), 63, '', { id: 'chrono', label2: 'CHRONO', w: 15.5, holes: true, use: U('clock', 'CHR') })],
    { out: [[1, 8], [14, 11], [28, 20], [45, 32], [62, 42.5], [80, 48], [118.5, 48], [118.5, 81], [1, 81]].map(([k, y]) => [X(k), y]), screws: [[X(38), 74], [X(6), 16], [X(112), 54], [X(112), 75]] });
    put(`gs.${who}-blank`, 120.5, 267, 48, 33, [], { screws: [[X(127), 64.5], [X(225), 64.5], [X(261), 64.5]] });
    put(`gs.${who}`, 269, 557, 48, 33, [pb(X(289), 65.5, '', { id: 'atc-msg', label2: 'ATC MSG', w: 16.5, h: 16.5, bare: true }), pb(X(366), 65.5, '', { id: 'autoland', label2: 'AUTOLAND', w: 15.5, h: 15.5, leg: 'AUTO\u00a0LAND', bare: true }),
      text(X(403), 51.2, 'LOUDSPEAKER', 2.6), dim(X(403), 65, '', { id: 'loudspeaker', label2: 'LOUDSPEAKER', w: 18, h: 18, ends: ['OFF', 'MAX'] }), text(X(447), 51.4, 'MIC', 2.6), rp(X(447), 65, '', { id: 'mic', label2: 'MIC: the hand microphone\'s socket', w: 14, holes: true })],
    { screws: [[X(275), 54], [X(309), 64.5], [X(428), 64.5], [X(480), 64.5], [X(550), 64.5]] });
  }

  // ----- the main panel: a frame round each display unit; the strips beside the middle one, the panels at its ends -----
  // (on each frame a pair of keys for each half of its screen: ▼ darker, ▲ brighter)
  const keys2 = (cx, y, halves) => halves.map(([id, tip, use], h) => [-1, 1].map((q) => solid('pill', cx + (h ? -1.5 : -75) + q * 14, y, { id: `${id}-${q < 0 ? 'down' : 'up'}`, label: `${tip} ${q < 0 ? 'darker' : 'brighter'}`, can: true, w: 14, h: 6.4, up: q, use })));
  [['du0', [['ois-l', 'OIS'], ['ois-r', 'OIS']]], ['du1', [['pfd', 'PFD', U('bright', 'PFD', 0)], ['nd', 'ND', U('bright', 'ND', 0)]]], ['du2', [['ewd', 'E/WD', U('dispBright', 'UPPER DISP')], ['sd', 'SD', U('dispBright', 'LOWER DISP')]]], ['du3', [['nd', 'ND', U('bright', 'ND', 1)], ['pfd', 'PFD', U('bright', 'PFD', 1)]]], ['du4', [['ois-l', 'OIS'], ['ois-r', 'OIS']]]]
    .forEach(([d, halves]) => add(`main.${d}`, d, 0, 0, 347, 236, [solid('duframe', 173.5, 118, { top: 22, bot: 11 }), keys2(173.5, 8.5, halves)], { bare: true }));
  add('main.du5', 'du5', 0, 0, 349, 236, [solid('duframe', 174.5, 118, { top: 11, bot: 22 }), keys2(174.5, 227.5, [['mfd-l', 'MFD'], ['mfd-r', 'MFD']])], { bare: true });
  add('main.switching', 'stripL', 0, 0, 68, 236, [{ k: 'placard', x: 34, y: 45, w: 52, h: 58 }, [[104, 'ATT HDG', ['CAPT ON\nSTBY', 'NORM', 'F/O ON\nSTBY'], 'ATT HDG'], [152, 'AIR DATA', ['CAPT ON\nBKUP', 'AUTO', 'F/O ON\nBKUP'], 'AIR DATA'], [200, 'FMS', ['BOTH\nON 2', 'NORM', 'BOTH\nON 1'], null]].map(([y, t, opts, u], i) => [
    i ? line([[5, y - 17.5], [63, y - 17.5]], '#c5ccd3', 0.6) : null, text(34, y - 11.5, t, 4), sel(34, y + 12, '', opts, { id: t, label2: t, w: 22, h: 22, fs: 2.3, angs: cw(-62, 0, 62), use: u && U('switching', u) })])],
  { screws: [[5, 8], [63, 8], [13, 79], [55, 79], [5, 118], [63, 118], [5, 229], [63, 229], [18, 230, 2.2], [50, 230, 2.2]] });
  add('main.brakes', 'stripR', 0, 0, 68, 121, [text(20, 20.5, 'BRK FAN', 3.2), pb(20, 35, '', { id: 'brk-fans', label2: 'BRK FAN', w: 18, h: 18 }), text(49, 19, 'ANTI SKID', 3), text(49, 47.5, 'OFF', 3), tog(49, 34, '', ONOFF, { id: 'a-skid', label2: 'ANTI SKID', bare: true, use: U('askid', 'A/SKID') }),
    text(14, 58, 'RWY', 3), text(14, 61.8, 'COND', 3), text(52, 58, 'BRAKING', 3), text(52, 61.8, 'ACTION', 3), { k: 'arc', x: 32, y: 75, r: 14, a0: -2.2, a1: -0.95 }, knob(32, 75, 'rwy-cond', 'RWY COND / BRAKING ACTION: turn it, how hard the automatic brake brakes (LO, MED, MAX)', { abrk: true, w: 22, h: 22 }),
    pb(29, 104, '', { id: 'a-brk', label2: 'A-BRK: the automatic brake armed or off', w: 17, h: 15, leg: 'A-BRK', go: 'B:ARM', nf: true })], { screws: [[10, 8, 4], [58, 8, 4], [9, 104], [53, 104], [35, 24, 1.8]] });
  add('main.gear', 'stripR', 0, 123, 68, 113, [{ k: 'frame', x: 8, y: 128, w: 52, h: 102 }, text(47, 141, 'UP', 4), text(47, 218, 'DOWN', 4), arrow(47, 172, 148), arrow(47, 180, 211), { k: 'slot', x: 24, y: 180, w: 12, h: 78 }, solid('gear', 24, 180, { id: 'gear', label: 'Landing gear lever (G)', can: true, lever: 'gear', go: 'g:GEAR', w: 22, h: 90 })],
    { screws: [[12, 129, 3.6], [57, 129, 3.6], [12, 229, 3.6], [57, 229, 3.6]] });
  for (const i of [0, 1]) {
    // (outboard: the knobs; beside the screen: the information system's switches)
    const X = (x) => (i ? 90 - x : x), cut = [[0, 52], [90, 18], [90, 236], [0, 236]].map(([x, y]) => [X(x), y]);
    add(`main.${i ? 'fo' : 'capt'}-lt`, i ? 'sideR' : 'sideL', 0, 18, 90, 218, [{ k: 'frame', x: X(68) - 15, y: 84, w: 30, h: 82 }, plabel(X(68), 84, 'OIS'),
      ['MAP LT', 'CONSOLE LT'].map((t, k) => [text(X(27), 92 + k * 45, t, 3), dim(X(27), 109 + k * 45, '', { id: t, label2: t, w: 21, h: 21, ends: ['OFF', 'BRT'] })]),
      text(X(27), 181, 'PEDALS LT', 3), text(X(27), 185, 'ON', 2.8), tog(X(27), 199, '', ONOFF, { id: 'pedals-lt', label2: 'PEDALS LT', bare: true }), text(X(27), 214, 'OFF', 2.8),
      text(X(68), 95.5, 'AVNCS', 2.8), tog(X(68), 108, '', ['AVNCS', 'EFB'], { id: 'ois', label2: 'OIS source', bare: true }), text(X(68), 121, 'EFB', 2.8), text(X(68), 132, 'VIEW', 2.8), text(X(68), 135.8, 'OFFSIDE', 2.8), pb(X(68), 150, '', { id: 'view-offside', label2: 'VIEW OFFSIDE', w: 18, h: 18 })],
    { out: cut, screws: [[X(6), 58], [X(22), 62], [X(83), 30], [X(83), 128], [X(6), 229], [X(48), 229], [X(83), 229]] });
  }
  // ----- beside the lower screen: the standby instrument on the left, a blanking cover on the right -----
  const sfd = (cx, i) => { // (its housing with the keys round the screen, its baro knob, the two pushbuttons under it)
    const n = i ? 'sfd2' : 'sfd', X = (d) => cx + d, K = (d, y, id, t, w, h) => key(X(d), y, t, { w, h, id: `${n}-${id}`, label: `Standby instrument ${id.toUpperCase()}`, lift: 0.0085 }), P2 = i ? [['F/O OIS', 'ON CENTER', 'fo-ois'], ['DISPLAY', 'CYCLE', 'display-cycle']] : [['DISPLAY', 'CYCLE', 'display-cycle'], ['CAPT OIS', 'ON CENTER', 'capt-ois']];
    return [solid('sfd', cx, 67.5), K(-20, 31.6, 'plus', '+', 10, 4.6), K(-6, 31.6, 'minus', '-', 10, 4.6), K(20, 31.6, 'ls', 'LS', 10, 4.6), K(-37.5, 52, 'bug', 'BUG', 6.5, 9), K(-37.5, 68, 'rst', 'RST', 6.5, 9), K(-37.5, 84, 'brt', 'BRT', 6.5, 9),
      knob(X(32.5), 103, `${n}-baro`, 'Standby instrument: its baro reference', { w: 12, h: 12, lift: 0.0085 }), P2.map(([a, b2, id], k) => [text(X(k ? 18 : -18), 121.5, a, 2.7), text(X(k ? 18 : -18), 125, b2, 2.7), pb(X(k ? 18 : -18), 138, '', { id, label2: `${a} ${b2}`, w: 17, h: 17 })])];
  };
  add('low.l', 'low', 28, 4, 100, 235, sfd(81, 0), { out: [[28, 4], [128, 4], [128, 239], [42, 239], [28, 100]], screws: [[50, 11], [106, 11], [79, 131], [47, 210], [113, 210], [54, 232], [108, 232]] });
  add('low.r', 'low', 484, 4, 106, 235, sfd(537, 1), { out: [[484, 4], [590, 4], [590, 100], [576, 239], [484, 239]], screws: [[504, 11], [566, 11], [537, 131], [497, 210], [565, 210], [504, 232], [562, 232]] });

  // ----- the console's front under the information system: the window's and the pilot's heating -----
  for (const i of [0, 1]) { // (its outboard edge first on the left)
    const X = (x) => (i ? 105 - x : x);
    add(`side.heat-${i + 1}`, i ? 'heatR' : 'heatL', 0, 0, 105, 90, [text(X(33), 9, 'LAT WINDOW DEFOG', 3), dim(X(33), 26, '', { id: 'window-defog', label2: 'LAT WINDOW DEFOG', w: 18, h: 18, ends: ['OFF', 'MAX'] }), text(X(33), 49, 'FOOT HEAT', 3), dim(X(33), 66, '', { id: 'foot-heat', label2: 'FOOT HEAT', w: 18, h: 18, ends: ['OFF', 'MAX'] })],
      { screws: [[X(8), 8], [X(98), 8], [X(8), 82], [X(98), 82]] });
  }
  return P;
}

// ---------- a plate: its picture and its shape ----------
const T_ = 0.0035; // (how thick: the raised face)
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const FACE = { ovh: '#53616f', fore: '#5a6e84', aft: '#5a6e84', stripL: '#5a6e84', stripR: '#5a6e84', sideL: '#5a6e84', sideR: '#5a6e84', heatL: '#3d4a59', heatR: '#3d4a59', gsL: '#4c5b6c', gsR: '#4c5b6c', gsM: '#4c5b6c', low: '#5a6e84', ...Object.fromEntries([0, 1, 2, 3, 4, 5].map((d) => [`du${d}`, '#5a6e84'])) };
const FONT = 'system-ui, sans-serif', PRESS = 0.0028;

// the A320-family control a `use` names
function finder(nEng) {
  const made = {};
  return (u) => {
    if (!u) return null;
    const k = `${u.mod}|${u.i || 0}`, m = (made[k] ||= MODULES[u.mod]({ kind: 'a350', nEng, i: u.i || 0 }));
    const c = (u.mod === 'ecp' && m.controls.find((q) => q.key === u.tip)) || m.controls.find((q) => String(typeof q.tip === 'function' ? q.tip() : q.tip || '').startsWith(u.tip));
    if (!c) console.warn('a350panels: no control', u.mod, u.tip);
    return c || null;
  };
}

// ---------- what the keys do ----------
// The deck's own state: what each half of the lower screen shows (FMS: the flight management pages, SURV: transponder,
// TCAS and terrain, MAIL: the messages, NOTE: the pilot's own notes; src/cockpit3d.js draws them), the systems chosen on the SURV panel, the radio panels.
const A = FG.a350 = { mfd: ['FMS', 'SURV'], sys: { wxr: 1, xpdr: 1 }, baro: [0, 1].map(() => ({ std: false, inHg: false })), rmp: [0, 1, 2].map(() => ({ page: 'VHF', typed: '', edit: false, stby: false })) };
const radio = () => (FG.systems && FG.systems.ready && FG.systems.ready() && FG.systems.S.radio) || null;
const rmpSel = (i) => { const R = radio(); return R ? R.rmp[Math.min(i, R.rmp.length - 1)].sel : 'VHF1'; };
// A frequency typed (118.1, 1181, 118100 …), or null: the airband's 118.000 to 136.990
const freqOf = (t) => { const d = t.replace('.', ''), f = Number(`${d.slice(0, 3)}.${d.slice(3) || '0'}`); return d.length >= 3 && f >= 118 && f < 136.995 ? f : null; };
// A radio panel's key. VHF page: a right key takes that row's standby frequency to type in, a left key makes the
// standby frequency the active one; SQWK page: four digits are the transponder's code, the third left key IDENT.
function rmpKey(i, k) {
  const u = A.rmp[i], R = radio(), set = FG.systems && FG.systems.set, j = Math.min(i, 1);
  if (!R) return;
  if (['VHF', 'HF', 'TEL', 'SQWK', 'MENU', 'NAV'].includes(k)) { u.page = k; u.typed = ''; u.edit = false; return; }
  if (k === 'STBY') { u.stby = !u.stby; return; }
  if (k === 'RST') { u.typed = ''; u.edit = false; u.page = 'VHF'; return; }
  if (u.page === 'VHF') {
    const enter = () => { const f = freqOf(u.typed); if (f) set('rmpFreq', f, j); u.typed = ''; };
    if (/^R[123]$/.test(k)) { set('rmpSel', `VHF${k[1]}`, j); u.typed = ''; }
    else if (/^L[123]$/.test(k)) { const was = rmpSel(i); set('rmpSel', `VHF${k[1]}`, j); if (u.typed && was === `VHF${k[1]}`) enter(); set('rmpXfer', undefined, j); set('rmpSel', was, j); u.typed = ''; }
    else if (k === 'UP' || k === 'DN') set('rmpTune', k === 'UP' ? 1 : -1, j);
    else if (k === 'LOAD') enter();
    else if (k === 'CLR') u.typed = u.typed.slice(0, -1);
    else if (/^[0-9.]$/.test(k)) { if (k === '.' ? u.typed.length === 3 : true) u.typed += k; if (u.typed.length === 3 && k !== '.') u.typed += '.'; if (u.typed.replace('.', '').length >= 6) enter(); }
  } else if (u.page === 'HF' && FG.a350sys && FG.a350sys.X) { // (HF: kHz; a right key takes a row's standby to type, a left key swaps it in)
    const H = FG.a350sys.X.hf, n = u.hf || 'HF1', put = () => { const f = Number(u.typed); if (f >= 2000 && f < 30000) H[n].stby = f; u.typed = ''; };
    if (/^R[12]$/.test(k)) { u.hf = `HF${k[1]}`; u.typed = ''; }
    else if (/^L[12]$/.test(k)) { const q = `HF${k[1]}`; if (u.typed && q === n) put(); [H[q].act, H[q].stby] = [H[q].stby, H[q].act]; u.hf = q; u.typed = ''; }
    else if (k === 'UP' || k === 'DN') H[n].stby = Math.max(2000, Math.min(29999, H[n].stby + (k === 'UP' ? 1 : -1)));
    else if (k === 'LOAD') put(); else if (k === 'CLR') u.typed = u.typed.slice(0, -1);
    else if (/^[0-9]$/.test(k)) { u.typed += k; if (u.typed.length === 5) put(); }
  } else if (u.page === 'TEL') { // (the satellite phone's two numbers: a key beside one calls it)
    if (/^[LR][12]$/.test(k)) FG.buttons.press(`ped.rmp-${i + 1}.call-tel${k[1]}`);
  } else if (u.page === 'NAV') { // (which navaid is heard)
    const at = { L1: 2, R1: 2, L2: 3, R2: 3, L3: 4, R3: 4 }[k], X = FG.a350sys && FG.a350sys.X;
    if (at != null && X) X.v[`ped.rmp-${i + 1}.navaid`] = at;
  } else if (u.page === 'SQWK') {
    if (k === 'L3') set('ident');
    else if (k === 'L1') set('xpdrMode', R.xpdr.mode === 'AUTO' ? 'STBY' : 'AUTO');
    else if (k === 'CLR') u.typed = u.typed.slice(0, -1);
    else if (/^[0-7]$/.test(k)) { u.typed += k; if (u.typed.length === 4) { set('xpdrCode', u.typed); u.typed = ''; } }
  }
}
// What a radio panel's screen shows, 0 … 1 across and down: [text, x, y, size (of the height), colour, 'l' 'c' 'r'],
// ['#', x0, y0, x1, y1, colour] a filled box, ['_', x0, y0, x1, y1, colour] a frame. (src/plates.rs has the same.)
const RCOL = ['#e9edf1', '#30d158', '#8d96a0', '#3ccfff', '#f2b35a', '#0a0d10', '#8bc53f'];
export function rmpPage(i) {
  const R = radio(), u = A.rmp[i], o = [];
  if (!R) return o;
  const rule = (y) => o.push(['#', 0.02, y, 0.98, y + 0.008, 2]);
  if (u.page === 'VHF') {
    const sel = rmpSel(i);
    [1, 2, 3].forEach((n, r) => {
      const v = R.vhf[`VHF${n}`], y = 0.17 + r * 0.29, on = sel === `VHF${n}`, act = v.act.toFixed(3);
      if (n === 3 && act === '131.725') o.push(['DATA', 0.17, y, 0.14, 0, 'c']); else o.push([act, 0.02, y, 0.14, 0, 'l']);
      if (on) { o.push(['#', 0.415, y - 0.065, 0.585, y + 0.065, 6]); o.push(['<', 0.375, y, 0.12, 0, 'c']); }
      o.push([`VHF${n}`, 0.5, y, 0.1, on ? 5 : 0, 'c']);
      if (on) { o.push(['_', 0.65, y - 0.135, 0.985, y + 0.115, 3]); o.push(['STBY', 0.82, y - 0.075, 0.075, 0, 'c']); }
      o.push([on && u.typed ? u.typed.padEnd(7, '-') : v.stby.toFixed(3), 0.82, y + (on ? 0.045 : 0), 0.105, on ? 3 : 0, 'c']);
      if (r < 2) rule(0.32 + r * 0.29);
    });
  } else if (u.page === 'SQWK') {
    o.push([R.xpdr.mode === 'STBY' ? 'STBY' : 'AUTO', 0.5, 0.13, 0.09, R.xpdr.mode === 'STBY' ? 0 : 1, 'c'], ['_', 0.34, 0.24, 0.66, 0.6, 3], ['SQWK', 0.5, 0.32, 0.08, 0, 'c'], [u.typed ? u.typed.padEnd(4, '-') : R.xpdr.code, 0.5, 0.48, 0.15, u.typed ? 3 : 1, 'c'],
      [R.xpdr.mode === 'STBY' ? '*AUTO' : '*STBY', 0.02, 0.17, 0.08, 3, 'l'], ['*IDENT', 0.02, 0.76, 0.08, 3, 'l']);
    if (R.xpdr.ident > 0) o.push(['TRANSMITTING IDENT', 0.98, 0.76, 0.07, 1, 'r']);
  } else if (u.page === 'NAV') {
    const at = FG.a350sys ? FG.a350sys.val(`ped.rmp-${i + 1}.navaid`) : 5, id = FG.a350sys && FG.a350sys.ident ? FG.a350sys.ident(i) : null;
    o.push(['STBY RAD NAV', 0.5, 0.13, 0.09, u.stby ? 1 : 0, 'c'], ['LS >', 0.97, 0.22, 0.09, at === 2 ? 1 : 0, 'r'], ['VOR1 >', 0.97, 0.5, 0.09, at === 3 ? 1 : 0, 'r'], ['VOR2 >', 0.97, 0.76, 0.09, at === 4 ? 1 : 0, 'r'], [id ? `HEARD: ${id}` : u.stby ? '' : 'PRESS STBY', 0.36, 0.5, 0.08, id ? 1 : 2, 'c']);
  } else if (u.page === 'HF' && FG.a350sys && FG.a350sys.X) {
    const H = FG.a350sys.X.hf;
    ['HF1', 'HF2'].forEach((n, r) => {
      const y = 0.17 + r * 0.29, on = (u.hf || 'HF1') === n;
      o.push([String(H[n].act), 0.04, y, 0.14, 0, 'l']);
      if (on) o.push(['#', 0.435, y - 0.065, 0.565, y + 0.065, 6], ['<', 0.375, y, 0.12, 0, 'c'], ['_', 0.65, y - 0.135, 0.985, y + 0.115, 3], ['STBY', 0.82, y - 0.075, 0.075, 0, 'c']);
      o.push([n, 0.5, y, 0.1, on ? 5 : 0, 'c'], [on && u.typed ? u.typed.padEnd(5, '-') : String(H[n].stby), 0.82, y + (on ? 0.045 : 0), 0.105, on ? 3 : 0, 'c']);
      rule(0.32 + r * 0.29);
    });
    o.push(['KHZ', 0.5, 0.75, 0.07, 2, 'c']);
  } else if (u.page === 'TEL') {
    const X = FG.a350sys && FG.a350sys.X, busy = X && X.tx[i];
    o.push(['TEL1', 0.02, 0.17, 0.1, busy === 'TEL1' ? 1 : 0, 'l'], ['AIRLINE', 0.6, 0.17, 0.1, busy === 'TEL1' ? 1 : 3, 'c']); rule(0.32);
    o.push(['TEL2', 0.02, 0.46, 0.1, busy === 'TEL2' ? 1 : 0, 'l'], ['DOCTOR', 0.6, 0.46, 0.1, busy === 'TEL2' ? 1 : 3, 'c']); rule(0.61);
    o.push([/^TEL/.test(busy || '') ? 'CONNECTED' : 'READY', 0.5, 0.75, 0.08, /^TEL/.test(busy || '') ? 1 : 2, 'c']);
  } else o.push(['MENU', 0.5, 0.13, 0.09, 0, 'c'], ['VHF DATA MODE', 0.5, 0.45, 0.08, 2, 'c']);
  rule(0.89);
  o.push([`SQUAWK : ${R.xpdr.code}`, 0.02, 0.952, 0.07, 0, 'l']);
  return o.filter((q) => q[0]);
}
// The FCU's and EFIS panels' windows (as rmpPage): the selected speed and heading, altitude and vertical speed, dashes
// and a dot where the managed ones are flown; the air pressure the altimeter is set to (the weather's, or Std)
let qnhAt = 0, qnh = 1013;
function qnhHere() { // (as the airports' reports have it, src/radio.js metar; looked up every few seconds)
  const G = FG.game, s = FG.pilot && FG.pilot.state, now = performance.now();
  if (G && G.weatherAt && G.state && s && s.lat != null && now > qnhAt) { qnhAt = now + 5000; const w = G.weatherAt(s.lat, s.lon, G.state.time); if (w) qnh = Math.round(1013 + (0.5 - w.cover) * 22 - w.rain * 8 - (w.storm ? 6 : 0)); }
  return qnh;
}
export function lcdPage(what) {
  const o = [], f = FG.fcu && FG.fcu.windows && FG.fmgc ? FG.fcu.windows() : null;
  const pair = (l1, v1, l2, v2) => { o.push([l1, 0.27, 0.2, 0.17, 0, 'c'], [v1, 0.27, 0.63, 0.46, 0, 'c'], [l2, 0.77, 0.2, 0.17, 0, 'c'], [v2, 0.77, 0.63, 0.46, 0, 'c']); };
  if (what.startsWith('baro')) {
    const b = A.baro[Number(what[4])], q = qnhHere();
    if (!b.std) o.push(['QNH', 0.24, 0.2, 0.17, 0, 'c']);
    o.push([b.std ? 'Std' : b.inHg ? (q * 0.02953).toFixed(2) : String(Math.round(q)).padStart(4, '0'), 0.5, 0.63, 0.46, 0, 'c']);
  } else if (f) {
    const Q = FG.a350sys, hdg = f.hdg != null && Q && Q.magnetic && Q.magnetic() ? String(Math.round(Q.heading(Number(f.hdg))) % 360).padStart(3, '0') : f.hdg;
    if (what === 'fcul') pair(f.mach ? 'MACH' : 'SPD', f.spd ?? (f.spdMgd ? '---•' : '---'), f.trkFpa ? 'TRK' : 'HDG', hdg ?? (f.hdgMgd ? '---•' : '---'));
    else if (Q && Q.view && Q.view.metric()) pair('ALT M', String(Math.round(Number(f.alt) * 0.3048 / 10) * 10), f.trkFpa ? 'FPA' : 'V/S', f.vs ?? '-----');
    else pair('ALT', `${f.alt}${f.altMgd ? '•' : ''}`, f.trkFpa ? 'FPA' : 'V/S', f.vs ?? '-----');
  }
  return o;
}
// The automatic brake's selector: which of its positions is armed.
const BRK = [null, 'LO', 'MED', 'MAX'], abrkAt = () => { const M = FG.fmgc; return Math.max(0, BRK.indexOf(M && M.F ? M.F.abrk ?? null : null)); };
function abrkTo(i) { const M = FG.fmgc; if (M && i !== abrkAt()) M.press(`BRK ${BRK[i] || BRK[abrkAt()]}`); }
const ndOf = (i) => (FG.fmgc && FG.fmgc.F && FG.fmgc.F.nds ? FG.fmgc.F.nds[i] : null);
// A key's `go` carried out; side: the captain's (0) or first officer's.
export function run(go, side, up = true, o = {}) {
  const at = go.indexOf(':'), kind = go.slice(0, at), k = go.slice(at + 1);
  if (kind[0] === 'r') return rmpKey(Number(kind[1]), k);
  if (kind === 'b') { const b = A.baro[Number(k)]; if (o.wheel || Math.abs(o.fx || 0) > 0.6) b.inHg = !b.inHg; else b.std = o.button === 2; return; } // (a baro knob)
  if (kind === 'n') { const n = ndOf(Number(k[1])), j = Number(k[0]) - 1; if (n) n.needle[j] = { OFF: 'VOR', VOR: 'ADF' }[n.needle[j]] || 'OFF'; return; } // (a bearing needle)
  if (kind === 'a') { if (FG.fmgc) FG.fmgc.push('vs'); return; } // (level off)
  if (kind === 'g') { if (A.gear) A.gear(); return; }
  if (kind === 'B') { const at = abrkAt(); abrkTo(at ? 0 : 2); return; } // (A-BRK: the automatic brake armed, or off again)
  if (kind === 's') { A.sys[k.slice(0, -1)] = Number(k.slice(-1)); return; }
  if (kind === 'x') { const R = radio(); if (R) FG.systems.set('traffic', R.xpdr.traffic === k ? 'ALL' : k); return; }
  if (kind === 'm') {
    if (k === 'SURV') A.mfd[side] = 'SURV'; else if (k === 'MFD') A.mfd[side] = 'FMS';
    else if (k === 'ENT' && A.mfd[side] === 'NOTE' && FG.a350sys && FG.a350sys.X) FG.a350sys.X.note[side] += '\n';
    else if (k === 'CL') { if (A.checklist) A.checklist(side); } else if (k === 'BIG' && FG.mcdu) FG.mcdu.toggle();
    return;
  }
  const X = FG.a350sys && FG.a350sys.X;
  if (A.mfd[side] === 'NOTE' && X && (kind === 'k' || k === '↑↓')) { X.note[side] = k === 'CLR' ? X.note[side].slice(0, -1) : k === 'ESC' ? '' : kind === 'k' ? (X.note[side] + (k === 'SP' ? ' ' : k === '+/-' ? '-' : k)).slice(0, 400) : X.note[side]; return; }
  A.mfd[side] = 'FMS';
  if (FG.mcdu) FG.mcdu.press(kind, k === '↑↓' ? (up ? '↑' : '↓') : k);
}
A.run = run;
const goOn = (go) => { const [a, k] = go.split(':'), R = radio(), F = FG.fmgc && FG.fmgc.F; return a === 'B' ? abrkAt() > 0 : a === 'n' ? !!ndOf(Number(k[1])) && ndOf(Number(k[1])).needle[Number(k[0]) - 1] !== 'OFF' : a === 'a' ? !!F && /^ALT/.test(F.vert || '') : a === 's' ? A.sys[k.slice(0, -1)] === Number(k.slice(-1)) : a === 'x' ? !!R && R.xpdr.traffic === k : a[0] === 'r' && k === 'STBY' ? A.rmp[Number(a[1])].stby : false; };

// (how bright a radio panel's screen is; the brake pressure gauge: accumulator, left and right brakes, 0 … 1)
const rmpBrt = (i) => (FG.a350sys && FG.a350sys.view ? FG.a350sys.view.rmpBrt(i) : 1);
function gaugeAt() {
  const X = FG.a350sys && FG.a350sys.X, st = FG.pilot.state || {}, b = X ? Math.max(st.brake || 0, st.parking ? 1 : 0) : 0.35;
  return [X ? X.accu : 1, b * (X && X.accu < 0.08 ? 0 : 0.9), b * (X && X.accu < 0.08 ? 0 : 0.9)];
}
// a control: what it shows, what a click on it does
function control(it, plate, find, flat) {
  const c = { ...it, x: it.x - plate.x, y: it.y - plate.y, press0: 0, open: 0, openT: 0, ang: null };
  c.id = `${it.gid || plate.id}.${slug(it.id || it.label || it.k)}`;
  const side = /-2$/.test(plate.id) ? 1 : 0;
  c.u = (FG.a350sys && FG.a350sys.control(c.id)) || find(it.use); // (the A350's own: src/a350sys.js; else the A320's)
  if (it.fine) c.angs = it.opts.map((_, i) => 1.35 - (2.7 * i) / (it.opts.length - 1));
  const can = ['pb', 'rp', 'key', 'sel', 'dim', 'tog', 'fire', 'roll', 'knob'].includes(it.k) || (it.k === 'win' && !!c.u) || !!it.can;
  const s = can ? slot(c.id) : { n: 0, on: false, at: null }, u = c.u;
  const nOpt = it.opts ? it.opts.length : 0;
  const cur = () => { // (a selector's or toggle's position)
    if (it.park) return FG.pilot.state && FG.pilot.state.parking ? 1 : 0;
    if (u && u.opts) return Math.max(0, u.opts.findIndex((o) => String(o[0]) === String(u.get())));
    return s.at ?? (it.spring || nOpt === 3 || it.opts[1] === 'OFF' ? 1 : 0);
  };
  c.value = () => (it.opts ? cur() : it.k === 'dim' ? c.level() : it.k === 'roll' || it.k === 'knob' ? s.at || 0 : null);
  c.level = () => (u && u.get ? u.get() : s.at ?? 0.7);
  c.isOn = () => (it.go ? goOn(it.go) : it.k === 'pb' || it.k === 'rp' || it.k === 'key' ? (u ? (u.bot ? !!(u.bot() && u.bot().on) : !!u.sig && u.sig() === 'true') : s.on) : false);
  c.lit = () => !!(u && u.lit && u.lit()); // (a FIRE pushbutton's light)
  // the two legends of a pushbutton
  c.legends = () => {
    if (u && (u.top || u.bot)) return [u.top && u.top(), u.bot && u.bot()];
    return [null, { t: it.leg || 'ON', col: it.leg === 'OFF' ? 'white' : it.go ? 'green' : 'blue', on: it.go ? c.isOn() : s.on }];
  };
  const works = !!u || !!it.park || !!it.abrk || !!it.go;
  c.tip = () => { const t = u && (typeof u.tip === 'function' ? u.tip() : u.tip); return `${(u && u.sys && t) || it.label2 || t || (it.label || 'Pushbutton').replace('\n', ' ')}${it.g ? ' (guarded)' : ''}`; };
  c.click = (o = {}) => {
    c.press0 = 0.13;
    if (it.g != null) c.openT = 2.2;
    const step = (d, n) => Math.max(0, Math.min(n - 1, cur() + d));
    // (a knob without end: a step where it was turned, by the wheel or a click at its edge)
    if (it.k === 'knob' && (o.wheel || Math.abs(o.fx || 0) > 0.6)) s.at = (s.at || 0) + ((o.wheel || o.fx) > 0 ? 1 : -1);
    // (the runway condition's knob: how hard the automatic brake will brake)
    if (it.abrk) { if (!o.wheel && Math.abs(o.fx || 0) <= 0.6) abrkTo((abrkAt() + 1) % BRK.length); else abrkTo(Math.max(0, Math.min(BRK.length - 1, abrkAt() + ((o.wheel || o.fx) > 0 ? 1 : -1)))); }
    else if (it.park) { if (step(o.wheel ? (o.wheel > 0 ? 1 : -1) : cur() ? -1 : 1, 2) !== cur()) FG.pilot.state.parking = !FG.pilot.state.parking; }
    else if (u && u.sys) {
      if (it.k === 'roll') s.at = (s.at || 0) + ((o.wheel ? o.wheel > 0 : (o.fy ?? -1) < 0) ? 1 : -1);
      u.click(o);
    } else if (u && u.click) {
      if (it.k === 'tog') u.click({ ...o, fy: o.fy ?? -1 });
      else if (it.up) u.click({ ...o, fx: it.up });
      else u.click(o);
    } else if (it.k === 'roll') { const up = o.wheel ? o.wheel > 0 : (o.fy ?? -1) < 0; s.at = (s.at || 0) + (up ? 1 : -1); if (it.go) run(it.go, side, up); }
    else if (it.go) run(it.go, side, true, o);
    else if (it.k === 'knob') { /* (only turned) */ }
    else if (it.opts) {
      const d = o.wheel ? (o.wheel > 0 ? 1 : -1) * (it.k === 'tog' ? -1 : 1) : it.k === 'tog' ? (o.fy < 0 ? -1 : 1) : o.fx < 0 ? -1 : 1;
      s.at = step(d, nOpt);
      if (it.spring) setTimeout(() => { s.at = 1; }, 350);
    } else if (it.k === 'dim') s.at = Math.round(Math.max(0, Math.min(1, c.level() + (o.wheel ? o.wheel * 0.1 : o.fx < 0 ? -0.2 : 0.2))) * 20) / 20;
    else s.on = !s.on;
    register(c);
  };
  if (can) {
    c.can = true;
    if (!flat || !known[c.id]) known[c.id] = { id: c.id, label: c.tip(), kind: it.g != null ? 'guarded' : it.k, works, press: c.click };
  }
  c.sig = () => {
    if (it.k === 'knob') return '';
    if (it.go || (it.k === 'key' && u && !u.bot)) return String(c.isOn());
    if (it.k === 'pb' || it.k === 'rp' || it.k === 'key' || it.k === 'lamp') return JSON.stringify(c.legends());
    if (it.k === 'fire') return u ? u.sig() : '';
    if (it.k === 'gauge') return gaugeAt().map((v) => Math.round(v * 20)).join();
    if (it.k === 'win') return it.lcd ? JSON.stringify(lcdPage(it.lcd)) : it.rmp != null ? `${rmpBrt(it.rmp)}${JSON.stringify(rmpPage(it.rmp))}` : u ? u.sig() : '';
    return '';
  };
  return c;
}
// A plate's bare face: its edges catch the light, and each button stands in its own shadow.
const RAISED = { pb: 1, rp: 1, key: 0.7, fire: 1.5, sel: 1, dim: 1, knob: 1.5, tog: 0.6, roll: 0.8, win: 0.5, bezel: 0.7 };
// Where a plate's fasteners are, millimetres from its corner: [x, y, radius]
const screwsOf = (plate) => {
  if (plate.screws) return plate.screws.map(([x, y, r]) => [x - plate.x, y - plate.y, r || 3.1]);
  if (plate.bare || plate.h <= 40 || plate.w <= 60) return [];
  const nx = plate.w > 250 ? 3 : 2, ny = plate.h > 150 ? 3 : 2, o = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) if (i === 0 || i === nx - 1) o.push([4.2 + (plate.w - 8.4) * i / (nx - 1), 5 + (plate.h - 10) * j / (ny - 1), plate.latch ? 4.6 : 2.4]);
  return o;
};
const outOf = (plate) => (plate.out ? plate.out.map(([x, y]) => [x - plate.x, y - plate.y]) : null);
function ground(plate, cs, k, W, H) {
  const cv = canvas(W, H), b = cv.getContext('2d');
  b.fillStyle = '#fff'; b.fillRect(0, 0, W, H); // (the strip under the picture stays white: what is only coloured)
  b.setTransform(k, 0, 0, k, 0, 0); b.fillStyle = FACE[plate.surf]; b.fillRect(0, 0, plate.w, plate.h);
  if (plate.bare || k < 1) return cv;
  b.save(); b.beginPath(); b.rect(0, 0, plate.w, plate.h); b.clip();
  for (const c of cs) {
    const h = RAISED[c.k]; if (!h) continue;
    const round = ['sel', 'dim', 'tog', 'knob'].includes(c.k), w = round ? Math.min(c.w, c.h) : c.w, t = round ? w : c.h;
    b.shadowColor = 'rgba(0,0,0,.62)'; b.shadowBlur = 4.2 * h * k; b.shadowOffsetY = 1.3 * h * k; b.fillStyle = '#20242a';
    b.beginPath(); if (round) b.arc(c.x, c.y, w * (c.k === 'tog' ? 0.28 : 0.42), 0, 7); else b.roundRect(c.x - w / 2 + 0.4, c.y - t / 2 + 0.4, w - 0.8, t - 0.8, 1.5); b.fill();
  }
  for (const [x, y, r] of screwsOf(plate)) { b.shadowColor = 'rgba(0,0,0,.55)'; b.shadowBlur = 1.6 * k; b.shadowOffsetY = 0.4 * k; b.fillStyle = '#1d2126'; b.beginPath(); b.arc(x, y, r + 0.7, 0, 7); b.fill(); }
  b.restore();
  const O = outOf(plate);
  if (O) { b.lineJoin = 'round'; O.forEach(([x0, y0], i) => { const [x1, y1] = O[(i + 1) % O.length], up = Math.abs(x1 - x0) > Math.abs(y1 - y0) && (y0 + y1) / 2 < plate.h / 2; b.strokeStyle = up ? 'rgba(255,255,255,.24)' : 'rgba(0,0,0,.3)'; b.lineWidth = 1.6; b.beginPath(); b.moveTo(x0, y0); b.lineTo(x1, y1); b.stroke(); }); }
  else for (const [x0, y0, x1, y1, col] of [[0, 0.35, plate.w, 0.35, 'rgba(255,255,255,.22)'], [0.35, 0, 0.35, plate.h, 'rgba(255,255,255,.12)'], [0, plate.h - 0.4, plate.w, plate.h - 0.4, 'rgba(0,0,0,.38)'], [plate.w - 0.4, 0, plate.w - 0.4, plate.h, 'rgba(0,0,0,.28)']]) { b.strokeStyle = col; b.lineWidth = 0.8; b.beginPath(); b.moveTo(x0, y0); b.lineTo(x1, y1); b.stroke(); }
  return cv;
}
function paint(plate, cs, b, g, k, W, H, face) {
  const mm = (c) => { c.setTransform(k, 0, 0, k, 0, 0); };
  b.setTransform(1, 0, 0, 1, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  b.drawImage(face, 0, 0);
  mm(b); mm(g);
  if (plate.decal) { b.fillStyle = '#101215'; b.fillRect(0, plate.h, plate.w, plate.extra); }
  const say = (x, y, t, size, col = '#eef2f6', weight = 600, only = null) => {
    if (!t) return;
    for (const c of only ? [only] : [b, g]) { c.font = `${weight} ${size}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = c === b ? col : col === '#eef2f6' ? '#b9c4cf' : col; c.fillText(t, x, y); }
  };
  if (plate.decal) for (const q of [b, g]) { q.font = `700 6px ${FONT}`; q.textAlign = 'center'; q.textBaseline = 'middle'; q.fillStyle = q === b ? '#eef2f6' : '#b9c4cf'; q.fillText(plate.decal, 30, plate.h + 6); }
  const test = annTest(), dimmed = annDim();
  const legend = (x, y, w, h, [top, bot]) => {
    const two = top && top.t && bot && bot.t;
    for (const [L, dy] of [[top, two ? -0.21 : 0], [bot, two ? 0.21 : 0]]) {
      if (!L || !L.t) continue;
      const on = L.on || test, f = Math.min(h * (two ? 0.27 : 0.34), (w * 1.45) / Math.max(3, L.t.length));
      for (const c of [b, g]) { c.globalAlpha = on && dimmed ? 0.6 : 1; c.font = `700 ${f}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = on ? LIT[L.col] || LIT.white : c === b ? '#3b4149' : '#000'; c.fillText(L.t, x, y + h * dy); c.globalAlpha = 1; }
    }
  };
  for (const c of cs) {
    const { x, y, w, h } = c, ox = plate.x, oy = plate.y;
    switch (c.k) {
      case 'line': case 'flow':
        b.strokeStyle = c.col; b.lineWidth = c.lw; b.lineJoin = 'round'; b.beginPath(); c.pts.forEach(([a, d], i) => (i ? b.lineTo(a - ox, d - oy) : b.moveTo(a - ox, d - oy))); b.stroke();
        break;
      case 'box': b.strokeStyle = '#dfe5ea'; b.lineWidth = 0.8; b.strokeRect(x - w / 2, y - h / 2, w, h); break; // (two buttons in one frame)
      case 'frame': b.strokeStyle = '#dfe5ea'; b.lineWidth = 0.7; b.beginPath(); b.roundRect(x, y, w, h, 4); b.stroke(); break;
      case 'text': say(x, y, c.t, c.size, c.col); break;
      case 'vtext': [...c.t].forEach((l, i) => say(x, y + (i - (c.t.length - 1) / 2) * (c.size ? c.size * 1.35 : 5.6), l, c.size || 4.6)); break;
      case 'plabel': { const f = c.size || (c.ground ? 3 : 2.8); if (c.ground) { b.fillStyle = FACE[plate.surf]; const l = Math.max(10, c.t.length * f * 0.72 + 3); b.fillRect(x - l / 2, y - 2, l, 4); } say(x, y, c.t, f); break; }
      case 'arrow': { const y1 = c.y1 - oy, d = Math.sign(y1 - y); b.strokeStyle = '#eef2f6'; b.fillStyle = '#eef2f6'; b.lineWidth = 1.5; b.beginPath(); b.moveTo(x, y); b.lineTo(x, y1 - d * 3); b.stroke(); b.beginPath(); b.moveTo(x, y1); b.lineTo(x - 2.4, y1 - d * 4.6); b.lineTo(x + 2.4, y1 - d * 4.6); b.fill(); break; }
      case 'strip': {
        b.fillStyle = '#05070a'; b.fillRect(x - w / 2, y - h / 2, w, h); b.strokeStyle = '#23272c'; b.lineWidth = 1.2; b.strokeRect(x - w / 2, y - h / 2, w, h);
        c.rows.forEach((row, r) => row.forEach((t, i) => {
          const X = c.xs[i] - ox, Y = y + (r ? 0.25 : -0.25) * h;
          for (const q of [b, g]) {
            q.fillStyle = q.strokeStyle = q === b ? '#eef2f6' : '#dfe6ec';
            if (/[<>]/.test(t)) { // (a bearing needle)
              const d = t[0] === '<' ? -1 : 1, two = t.includes('2'); q.lineWidth = 0.5; q.beginPath();
              for (const e of two ? [-0.8, 0.8] : [0]) { q.moveTo(X - 7, Y + e); q.lineTo(X + 7, Y + e); }
              q.stroke(); q.beginPath(); q.moveTo(X + d * 7.4, Y); q.lineTo(X + d * 4.4, Y - 1.9); q.lineTo(X + d * 4.4, Y + 1.9); q.fill();
            } else { q.font = `700 4.3px ${FONT}`; q.textAlign = 'center'; q.textBaseline = 'middle'; q.fillText(t, X, Y + 0.2); }
          }
        }));
        break;
      }
      case 'solid': break;
      case 'bezel': b.fillStyle = '#7d8791'; b.beginPath(); b.roundRect(x - w / 2, y - h / 2, w, h, 3); b.fill(); b.strokeStyle = '#4b545d'; b.lineWidth = 0.8; b.stroke(); break;
      case 'arc': b.strokeStyle = c.col || '#e9edf1'; b.lineWidth = c.lw || 0.7; b.beginPath(); b.arc(x, y, c.r, c.a0, c.a1); b.stroke(); break;
      case 'haz': { // (the yellow and black frame round the gravity extension's handle)
        b.save(); b.beginPath(); b.rect(x - w / 2, y - h / 2, w, h); b.clip(); b.fillStyle = '#d9a514'; b.fillRect(x - w / 2, y - h / 2, w, h); b.strokeStyle = '#17191c'; b.lineWidth = 4.6;
        for (let q = -h; q < w + h; q += 11) { b.beginPath(); b.moveTo(x - w / 2 + q, y + h / 2); b.lineTo(x - w / 2 + q + h, y - h / 2); b.stroke(); } b.restore();
        b.fillStyle = '#1a1d21'; b.beginPath(); b.roundRect(x - w / 2 + 11, y - h / 2 + 10, w - 22, h - 20, 5); b.fill(); break;
      }
      case 'gauge': { // (the brakes' pressure: accumulator above, the two sides below)
        b.fillStyle = '#7d8791'; b.beginPath(); b.arc(x, y, c.r + 1.2, 0, 7); b.fill(); b.fillStyle = '#08090b'; b.beginPath(); b.arc(x, y, c.r, 0, 7); b.fill();
        say(x, y - 13, 'YELLOW', 2.9); say(x, y + 13.5, 'GREEN', 2.9); say(x - 16.5, y, 'ACCU', 2.3); say(x + 16.5, y - 1.5, 'PSI', 2.1); say(x + 16.5, y + 1.4, 'x1000', 2.1);
        const [acc, bl, br] = gaugeAt();
        for (const q of [b, g]) {
          q.lineWidth = 0.9; for (const [px, a0, a1] of [[-3, 2.4, 3.9], [3, -0.75, 0.75]]) { q.strokeStyle = '#30d158'; q.beginPath(); q.arc(x + px, y, 7.5, a0, a1); q.stroke(); }
          q.strokeStyle = '#f2b35a'; q.lineWidth = 0.8;
          const hand = (dx, dy, a, l) => { q.beginPath(); q.moveTo(x + dx, y + dy); q.lineTo(x + dx + Math.cos(a) * l, y + dy + Math.sin(a) * l); q.stroke(); };
          hand(-2, -1, 2.55 + 1.2 * acc, 9); hand(2, -1, 0.55 - 1.2 * bl, 9); hand(2, 2, 0.75 - 1.2 * br, 9);
        }
        break;
      }
      case 'roll': b.fillStyle = '#0b0c0e'; b.beginPath(); b.roundRect(x - w / 2 - 2, y - h / 2 - 1, w + 4, h + 2, 2.5); b.fill(); if (c.ring || c.wide) { b.strokeStyle = '#cfd6dd'; b.lineWidth = 0.7; b.beginPath(); b.roundRect(x - w / 2 - 4, y - h / 2 - 3, w + 8, h + 6, 4); b.stroke(); } break;
      case 'bar': b.fillStyle = c.col; b.beginPath(); b.roundRect(x - 18, y - 4.6, 36, 9.2, 1); b.fill(); say(x, y + 0.3, c.t, 5, '#101316', 800, b); b.strokeStyle = c.col; b.lineWidth = 1.4; b.beginPath(); b.moveTo(x, y + 4); b.lineTo(x, y + 12); b.stroke(); break;
      case 'slot': b.fillStyle = '#0c0d0f'; b.beginPath(); b.roundRect(x - w / 2, y - h / 2, w, h, w / 2); b.fill(); break;
      case 'disc': b.fillStyle = '#2b3036'; b.beginPath(); b.arc(x, y, c.r, 0, 7); b.fill(); b.fillStyle = '#15171a'; for (let i = -4; i <= 4; i++) { const l = Math.sqrt(Math.max(0, (c.r - 3) ** 2 - (i * 3.6) ** 2)); b.fillRect(x - l, y + i * 3.6 - 0.8, 2 * l, 1.6); } break;
      case 'placard': b.fillStyle = '#506275'; b.fillRect(x - w / 2, y - h / 2, w, h); b.strokeStyle = 'rgba(20,24,28,.55)'; b.lineWidth = 0.5; b.strokeRect(x - w / 2, y - h / 2, w, h); say(x, y - 24, 'LIMIT SPD', 4.2); say(x, y - 19, '(IAS KT)', 3.4);
        [['VLO - VLE', '250'], ['VFE  1', '255'], ['1+F', '220'], ['2', '212'], ['3', '195'], ['FULL', '186']].forEach(([a, v], i) => { say(x - 10, y - 11.5 + i * 7, a, 3.3, '#cfd7de'); say(x + 17, y - 11.5 + i * 7, v, 3.3, '#cfd7de'); }); break;
      case 'light': b.fillStyle = '#d8d3c4'; b.fillRect(x - w / 2, y - h / 2, w, h); b.strokeStyle = '#2b3036'; b.lineWidth = 1.5; b.strokeRect(x - w / 2, y - h / 2, w, h); g.fillStyle = '#5a564a'; g.fillRect(x - w / 2, y - h / 2, w, h); break;
      case 'jack': b.fillStyle = '#9aa1a8'; b.fillRect(x - w / 2, y - h / 2, w, h); b.fillStyle = '#1a1c1f'; b.beginPath(); b.arc(x, y, 9, 0, 7); b.fill(); b.strokeStyle = '#6d747c'; b.lineWidth = 1.4; b.stroke(); if (h < 35) say(x, y + h / 2 + 5, 'HEADSET', 3); break;
      case 'lamp': b.fillStyle = '#0d0e10'; b.fillRect(x - w / 2, y - h / 2, w, h); legend(x, y, w, h, c.legends()); break;
      case 'win': {
        b.fillStyle = '#05070a'; b.fillRect(x - w / 2, y - h / 2, w, h); b.strokeStyle = '#23272c'; b.lineWidth = 1.6; b.strokeRect(x - w / 2, y - h / 2, w, h);
        const digits = (px, py, t, size, col, al = 'center') => { for (const q of [b, g]) { q.font = `600 ${size}px ui-monospace, monospace`; q.textAlign = al; q.textBaseline = 'middle'; q.fillStyle = col; q.fillText(t, px, py); } };
        const dimmed2 = c.rmp != null ? rmpBrt(c.rmp) : 1;
        if (c.rmp != null || c.lcd) for (const q of c.rmp != null && dimmed2 < 0.02 ? [] : c.lcd ? lcdPage(c.lcd) : rmpPage(c.rmp)) {
          const X = (v) => x + (v - 0.5) * w, Y = (v) => y + (v - 0.5) * h;
          if (q[0] === '#') { for (const z of [b, g]) { z.fillStyle = RCOL[q[5]]; z.fillRect(X(q[1]), Y(q[2]), X(q[3]) - X(q[1]), Y(q[4]) - Y(q[2])); } }
          else if (q[0] === '_') { for (const z of [b, g]) { z.strokeStyle = RCOL[q[5]]; z.lineWidth = 0.5; z.strokeRect(X(q[1]), Y(q[2]), X(q[3]) - X(q[1]), Y(q[4]) - Y(q[2])); } }
          else digits(X(q[1]), Y(q[2]), q[0], q[3] * h, RCOL[q[4]], { l: 'left', c: 'center', r: 'right' }[q[5]]);
        }
        if (dimmed2 < 0.98 && dimmed2 > 0.02) for (const z of [b, g]) { z.fillStyle = `rgba(3,5,7,${(1 - dimmed2) * 0.8})`; z.fillRect(x - w / 2, y - h / 2, w, h); }
        if (c.u && c.rmp == null && !c.lcd) { const S = FG.systems && FG.systems.ready && FG.systems.ready() ? FG.systems.S : null; digits(x, y + 0.4, S && S.radio ? S.radio.xpdr.code : '----', h * 0.8, '#f2b35a'); }
        break;
      }
      case 'pb': case 'rp': case 'key': {
        const small = c.k === 'key', round = c.k === 'rp' || !!c.round;
        if (c.haz) break;
        if (!small && !round && !c.nf) { b.strokeStyle = '#dfe5ea'; b.lineWidth = plate.surf === 'ovh' ? 0.8 : 0.6; b.strokeRect(x - w / 2 - 2.8, y - h / 2 - 2.8, w + 5.6, h + 5.6); }
        if (c.ring) { b.strokeStyle = '#dfe5ea'; b.lineWidth = 0.6; b.beginPath(); b.roundRect(x - w / 2 - 1.8, y - h / 2 - 1.8, w + 3.6, h + 3.6, 2); b.stroke(); }
        b.fillStyle = c.col ? hex(c.col) : '#101215'; if (round) { b.beginPath(); b.arc(x, y, w / 2 + 0.4, 0, 7); b.fill(); } else b.fillRect(x - w / 2 - 0.3, y - h / 2 - 0.3, w + 0.6, h + 0.6);
        if (small) {
          const lit = c.isOn() && !!(c.u || c.go || c.call || c.green), rows = String(c.text).split('\n'), n = rows.length, bars = c.call || c.green;
          const f = Math.min(h * (n > 1 ? 0.36 : bars ? 0.36 : 0.52), (w * 1.18) / Math.max(1.9, ...rows.map((r) => r.length)));
          if (c.low) { // (its light under the name)
            if (c.text) say(x, y - h * 0.12, c.text, Math.min(h * 0.4, (w * 1.3) / Math.max(2.4, c.text.length))); else { b.fillStyle = '#7f8993'; b.fillRect(x - 1.5, y - h * 0.24, 3, 0.55); }
            if (lit || test) for (const q of [b, g]) { q.fillStyle = '#35e060'; q.fillRect(x - w * 0.27, y + h * 0.2, w * 0.54, h * 0.15); }
            break;
          }
          rows.forEach((r, i) => say(x, y + 0.2 + (bars ? h * 0.2 : 0) + (i - (n - 1) / 2) * f * 1.08, r, f, c.tc || (c.call ? (lit ? '#c9d2da' : '#4a525b') : lit && !bars ? '#4be07a' : '#eef2f6')));
          if (bars && lit) for (const q of [b, g]) { q.fillStyle = '#35e060'; if (c.call) for (let i = 0; i < 3; i++) q.fillRect(x - w * 0.24, y - h * 0.36 + i * h * 0.11, w * 0.48, h * 0.06); else q.fillRect(x - w * 0.25, y - h * 0.34, w * 0.5, h * 0.2); }
        } else if (!round) legend(x, y, w * 0.94, h * 0.94, c.legends());
        else {
          if (c.holes) { b.fillStyle = '#6d757d'; for (const d of [-1, 1]) { b.beginPath(); b.arc(x + d * w * 0.17, y, w * 0.06, 0, 7); b.fill(); } b.strokeStyle = '#c9d1d8'; b.lineWidth = 0.7; b.beginPath(); b.arc(x, y, w / 2 + 2.6, 0, 7); b.stroke(); }
          if (c.isOn()) for (const q of [b, g]) { q.fillStyle = '#6fc8ff'; q.beginPath(); q.arc(x, y, w * 0.12, 0, 7); q.fill(); }
        }
        if (!small && !c.bare) { const L = c.label.split('\n'), f = plate.flat ? Math.min(4.3, 42 / Math.max(6, ...L.map((l) => l.length))) : Math.min(plate.surf === 'ovh' ? 3.3 : 3.1, 34 / Math.max(6, ...L.map((l) => l.length)) + 0.4); L.forEach((l, i) => say(x, y - h / 2 - (c.cb ? 6.2 : round ? 4.2 : c.g != null ? 6.6 : 5.6) - (L.length - 1 - i) * f * 1.12, l, f)); }
        break;
      }
      case 'fire': {
        // (a dark key deep in its red guard; it lights up red)
        const on = c.lit() || test;
        b.strokeStyle = '#dfe5ea'; b.lineWidth = 0.9; b.strokeRect(x - w / 2 - 2.4, y - h / 2 - 2.4, w + 4.8, h + 4.8);
        b.fillStyle = on ? '#d0261a' : '#1a1517'; b.fillRect(x - w / 2, y - h / 2, w, h); if (on) { g.fillStyle = '#ff3b30'; g.fillRect(x - w / 2, y - h / 2, w, h); }
        say(x, y + 3, 'FIRE', 7.5, on ? '#fff3e8' : '#6b4540', 800); say(x, y + 11.5, 'PUSH', 4, on ? '#fff3e8' : '#8d6a64'); say(x, y - h / 2 - 7.5, c.name, 7, '#eef2f6', 700);
        break;
      }
      case 'sel': case 'dim': case 'tog': {
        const r = w / 2;
        if (c.num) { b.fillStyle = '#d5dade'; b.fillRect(x - 11, y - 9.5, 22, 19); b.fillStyle = '#121417'; b.fillRect(x - 7.5, y - 6.5, 15, 13); say(x, y + 0.4, c.num, 9); break; }
        if (c.fine) { ['1', '2', 'LS', '1', '2', 'MKR'].forEach((l, i) => { const a = -c.angs[i]; say(x + Math.sin(a) * (r + 2.6 + (l.length - 1) * 0.9), y - Math.cos(a) * (r + 2.4), l, 2.3); }); say(x - 10.5, y - 8, 'ADF', 2.4); say(x + 10.5, y - 8, 'VOR', 2.4); break; }
        if (c.ends) for (const [d, t] of [[-1, c.ends[0]], [1, c.ends[1]]]) say(x + d * (r + 1.6), y + r * 0.94 + 1.4, t, 2.3); // (the two ends of its turn)
        if (c.bare) break;
        if (c.k === 'sel' && c.angs) { c.opts.forEach((l, i) => { const a = -c.angs[i], sn = Math.sin(a), cs2 = Math.cos(a), f = c.fs || (r > 11 ? 3.2 : 2.5); b.strokeStyle = '#dfe5ea'; b.lineWidth = 0.6; b.beginPath(); b.moveTo(x + sn * (r + 0.8), y - cs2 * (r + 0.8)); b.lineTo(x + sn * (r + 2.2), y - cs2 * (r + 2.2)); b.stroke(); const L = l.split('\n'), n = Math.max(...L.map((t) => t.length)); L.forEach((t, k) => say(x + sn * (r + 3.6 + 0.27 * f * n), y - cs2 * (r + 4.4) + (k - (L.length - 1) / 2) * f * 1.1, t, f)); }); break; }
        if (c.k === 'sel') c.opts.forEach((l, i) => { const a = selAng(i, c.opts.length); say(x + Math.sin(a) * (r + 4.4 + 0.75 * l.length), y - Math.cos(a) * (r + 3.4), l, 2.7); b.strokeStyle = '#dfe5ea'; b.lineWidth = 0.6; b.beginPath(); b.moveTo(x + Math.sin(a) * (r + 0.6), y - Math.cos(a) * (r + 0.6)); b.lineTo(x + Math.sin(a) * (r + 1.8), y - Math.cos(a) * (r + 1.8)); b.stroke(); });
        else if (c.k === 'dim' && !c.black) { b.strokeStyle = '#dfe5ea'; b.lineWidth = 0.6; b.beginPath(); b.arc(x, y, r + 1.8, Math.PI * 0.8, Math.PI * 2.2); b.stroke(); }
        else if (c.k === 'tog') c.opts.forEach((l, i) => say(x + (c.big ? 0 : 0), y - h / 2 - 1.2 + (i / Math.max(1, c.opts.length - 1)) * (h + 2.4), i === 0 || i === c.opts.length - 1 ? l : '', 2.6));
        if (c.label) say(x, c.k === 'tog' ? y - h / 2 - 5.2 : c.k === 'sel' ? y - r - 7.4 : plate.surf.startsWith('gs') || plate.surf === 'ovh' || c.above ? y - r - 4.4 : y + r + (c.black ? 2.6 : 3.6), c.label, c.black ? 2.3 : plate.flat ? Math.min(4, 42 / Math.max(6, c.label.length)) : Math.min(3.1, 34 / Math.max(6, c.label.length) + 0.4));
        break;
      }
    }
  }
}
const selAng = (i, n) => (n > 1 ? -0.95 + (1.9 * i) / (n - 1) : 0);

// the plate's shape: one mesh, its moving parts turned by hand (only while something moves)
function shape(plate, cs, W, H, k) {
  const pos = [], nor = [], uv = [], col = [], own = [], idx = [], parts = [];
  const px = (x) => (x - plate.w / 2) / 1000, py = (y) => (plate.h / 2 - y) / 1000;
  const white = new THREE.Color(1, 1, 1), sw = [0.5, 4 / H];
  let who = -1;
  const quad = (p, uvs, color) => {
    const a = new THREE.Vector3(...p[0]), n = new THREE.Vector3(...p[1]).sub(a).cross(new THREE.Vector3(...p[2]).sub(a)).normalize(), i0 = pos.length / 3;
    p.forEach((q, i) => { pos.push(...q); nor.push(n.x, n.y, n.z); uv.push(...(uvs ? uvs[i] : sw)); col.push(color.r, color.g, color.b); own.push(who); });
    idx.push(i0, i0 + 1, i0 + 2); if (p.length === 4) idx.push(i0, i0 + 2, i0 + 3);
  };
  const C = (n) => new THREE.Color(n);
  // a block with sloping sides: w × h at z0, less `s` all round at z1; its top shows the picture there (pic) or a colour
  const block = (cx, cy, w, h, z0, z1, s, color, pic) => {
    const c0 = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, d]) => [cx + a * w / 2, cy + d * h / 2, z0]), c1 = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, d]) => [cx + a * (w / 2 - s), cy + d * (h / 2 - s), z1]);
    for (let i = 0; i < 4; i++) quad([c0[i], c0[(i + 1) % 4], c1[(i + 1) % 4], c1[i]], null, color);
    quad(c1, pic ? c1.map(([x, y]) => pict(x, y)) : null, pic ? white : color);
  };
  const pict = (x, y) => [(x * 1000 + plate.w / 2) * k / W, 1 - ((plate.h / 2 - y * 1000) * k) / H];
  const drum = (cx, cy, r0, r1, z0, z1, n, color, pic) => {
    const at = (i, r, z) => { const a = (i / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, z]; };
    for (let i = 0; i < n; i++) { quad([at(i, r0, z0), at(i + 1, r0, z0), at(i + 1, r1, z1), at(i, r1, z1)], null, color);
      const t = [[cx, cy, z1], at(i, r1, z1), at(i + 1, r1, z1)]; quad(t, pic ? t.map(([x, y]) => pict(x, y)) : null, pic ? white : color); }
  };
  // a smooth skin: nu × nv steps of f(u, v) (0 … 1 each); its outside where u × v points; normals from nrm or the skin
  const skin = (nu, nv, f, color, nrm) => {
    const i0 = pos.length / 3, e = 1e-3, P3 = (u, v) => new THREE.Vector3(...f(u, v));
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const u = i / nu, v = j / nv, q = f(u, v);
      const n = nrm ? new THREE.Vector3(...nrm(u, v)).normalize() : P3(Math.min(1, u + e), v).sub(P3(Math.max(0, u - e), v)).cross(P3(u, Math.min(1, v + e)).sub(P3(u, Math.max(0, v - e)))).normalize();
      pos.push(...q); nor.push(n.x || 0, n.y || 0, n.lengthSq() > 0.5 ? n.z : 1); uv.push(...sw); col.push(color.r, color.g, color.b); own.push(who);
      if (i < nu && j < nv) { const a = i0 + i * (nv + 1) + j, d = a + nv + 1; idx.push(a, d, d + 1, a, d + 1, a + 1); }
    }
  };
  // a rounded lump: half sizes a b c (m); k 1: an ellipsoid, towards 0: a box
  const pw = (v, k) => Math.sign(v) * Math.abs(v) ** k;
  const lump = (cx, cy, cz, a, b, c, k, color, nu = 20, nv = 10) => skin(nu, nv, (u, v) => { const A = u * 2 * Math.PI, V = (v - 0.5) * Math.PI, r = pw(Math.cos(V), k); return [cx + a * r * pw(Math.cos(A), k), cy + b * r * pw(Math.sin(A), k), cz + c * pw(Math.sin(V), k)]; }, color,
    (u, v) => { const A = u * 2 * Math.PI, V = (v - 0.5) * Math.PI, r = Math.max(1e-3, Math.cos(V)) ** (2 - k); return [r * pw(Math.cos(A), 2 - k) / a, r * pw(Math.sin(A), 2 - k) / b, pw(Math.sin(V), 2 - k) / c]; });
  // a corner list (m) as one flat face, a side wall along it, a shape pushed out across (profile y, z between two x)
  const poly = (pts, color) => { for (let i = 1; i < pts.length - 1; i++) quad([pts[0], pts[i], pts[i + 1]], null, color); };
  const across = (prof, x0, x1, color) => { // (prof: anticlockwise seen from +x, y to the right)
    const at = (x) => prof.map(([y, z]) => [x, y, z]);
    poly(at(x1), color); poly(at(x0).reverse(), color);
    prof.forEach((q, i) => { const n = prof[(i + 1) % prof.length]; quad([[x1, ...q], [x0, ...q], [x0, ...n], [x1, ...n]], null, color); });
  };
  // a round segment standing on the plate: from y0 to y1, `up` high (a quadrant beside a lever)
  const arch = (y0, y1, z0, up, n = 22) => { const q = []; for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI; q.push([(y0 + y1) / 2 + Math.cos(a) * (y1 - y0) / 2, z0 + Math.sin(a) ** 0.8 * up]); } return q; };
  // a body standing round a panel: its outline (mm from the plate's corner, going round clockwise), the gap's dark face,
  // a raised rim, and its sides down to the floor
  const body = (out, dn, deep, rim, color) => {
    const P2 = out.map(([x, y]) => [px(x), py(y)]), n = P2.length, z = -0.0012;
    const off = P2.map((q, i) => { const a = P2[Math.max(0, i - 1)], b = P2[Math.min(n - 1, i + 1)], t = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(...t); return [q[0] - t[1] / l * rim * -1, q[1] + t[0] / l * rim * -1]; });
    for (const q of [P2, [...P2].reverse()]) poly(q.map(([x, y]) => [x, y, z]), C(0x15171a));
    const hi = 0.008;
    for (let i = 0; i < n - 1; i++) {
      const a = P2[i], b = P2[i + 1], c = off[i + 1], d = off[i];
      const both = (q) => { const u = new THREE.Vector3(...q[1]).sub(new THREE.Vector3(...q[0])), v = new THREE.Vector3(...q[2]).sub(new THREE.Vector3(...q[0])); return u.cross(v); };
      const face = (q, dir) => quad(both(q).dot(new THREE.Vector3(...dir)) >= 0 ? q : [...q].reverse(), null, color);
      const o = [d[0] - a[0], d[1] - a[1], 0];
      face([[...a, z], [...b, z], [...b, hi], [...a, hi]], o.map((v) => -v));
      face([[...a, hi], [...b, hi], [...c, hi], [...d, hi]], [0, 0, 1]);
      face([[...d, hi], [...c, hi], [c[0] + dn[0] * deep, c[1] + dn[1] * deep, hi + dn[2] * deep], [d[0] + dn[0] * deep, d[1] + dn[1] * deep, hi + dn[2] * deep]], o);
    }
  };
  // something turned on a lathe about the plate's normal: profile [radius, height] from its foot up, a flat top if `top`;
  // flutes: grooves round its side, `deep` of the radius
  const turned = (cx, cy, z0, prof, n, color, { top = true, flutes = 0, deep = 0.06, pic = false } = {}) => {
    const R = (a) => 1 - (flutes ? deep * (0.5 - 0.5 * Math.cos(a * flutes)) : 0), i0 = () => pos.length / 3;
    const put = (x, y, z, nx, ny, nz, t) => { pos.push(x, y, z); const l = Math.hypot(nx, ny, nz) || 1; nor.push(nx / l, ny / l, nz / l); uv.push(...(t || sw)); const q = t ? white : color; col.push(q.r, q.g, q.b); own.push(who); };
    for (let k = 0; k + 1 < prof.length; k++) {
      const [r0, h0] = prof[k], [r1, h1] = prof[k + 1], nr = h1 - h0, nz = r0 - r1, s = i0();
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2, c = Math.cos(a), t = Math.sin(a), g = R(a), dg = flutes ? -deep * 0.5 * flutes * Math.sin(a * flutes) : 0;
        const nx = nr * (c * g + t * dg), ny = nr * (t * g - c * dg);
        put(cx + c * r0 * g, cy + t * r0 * g, z0 + h0, nx, ny, nz); put(cx + c * r1 * g, cy + t * r1 * g, z0 + h1, nx, ny, nz);
        if (i < n) idx.push(s + i * 2, s + i * 2 + 2, s + i * 2 + 3, s + i * 2, s + i * 2 + 3, s + i * 2 + 1);
      }
    }
    if (!top) return;
    const [r, h] = prof[prof.length - 1], s = i0(); put(cx, cy, z0 + h, 0, 0, 1, pic && pict(cx, cy));
    for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2, x = cx + Math.cos(a) * r * R(a), y = cy + Math.sin(a) * r * R(a); put(x, y, z0 + h, 0, 0, 1, pic && pict(x, y)); if (i < n) idx.push(s, s + i + 1, s + i + 2); }
  };
  // an outline (m, anticlockwise) pushed up from z0 to z1, its top edge taken off by `s`; its top a colour or the picture
  const slab = (pts, z0, z1, s, side, color, pic) => {
    const n = pts.length, inn = pts.map((p, i) => {
      const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(...u), lv = Math.hypot(...v);
      const m = [-(u[1] / lu + v[1] / lv), u[0] / lu + v[0] / lv], q = m[0] * -u[1] / lu + m[1] * u[0] / lu; return [p[0] + m[0] / q * s, p[1] + m[1] / q * s];
    });
    pts.forEach((p, i) => { const j = (i + 1) % n; quad([[...p, z0], [...pts[j], z0], [...pts[j], z1 - s], [...p, z1 - s]], null, side); if (s) quad([[...p, z1 - s], [...pts[j], z1 - s], [...inn[j], z1], [...inn[i], z1]], null, side); });
    for (const t of THREE.ShapeUtils.triangulateShape(inn.map(([x, y]) => new THREE.Vector2(x, y)), [])) { let q = t.map((i) => [...inn[i], z1]); if ((q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]) < 0) q = [q[0], q[2], q[1]]; quad(q, pic ? q.map(([x, y]) => pict(x, y)) : null, pic ? white : color); }
  };
  // rectangles one after the other ([half width, half height, z]), joined: a frame's outside, front and inside
  const loft = (cx, cy, rs, cols) => { for (let k = 0; k + 1 < rs.length; k++) { const at = ([w, h, z, dy = 0]) => [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => [cx + x, cy + dy + y, z]), a = at(rs[k]), b = at(rs[k + 1]); for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad([a[i], a[j], b[j], b[i]], null, cols[k]); } } };
  // a fastener: its dark bed, the head with its edge taken off, the slot (each turned another way)
  const screw = (x, y, r, z = T_) => {
    const a = ((x * 7919 + y * 104729) * 1000) % Math.PI, c = Math.cos(a), t = Math.sin(a), h = r * 0.24, big = r > 0.0035;
    turned(x, y, z, [[r + 0.0007, 0], [r + 0.0005, 0.0003]], 14, C(0x14171a));
    turned(x, y, z, [[r, 0.0002], [r, h], [r * 0.8, h + r * 0.14]], 14, C(big ? 0x2c3137 : 0x59626b));
    const q = (u, v) => [x + c * u - t * v, y + t * u + c * v, z + h + r * 0.14 + 0.00005], L = r * 0.72, W2 = r * 0.13;
    quad([q(-L, -W2), q(L, -W2), q(L, W2), q(-L, W2)], null, C(0x08090a)); if (big) quad([q(-W2, -L), q(W2, -L), q(W2, L), q(-W2, L)], null, C(0x08090a));
  };
  const corner = (cx, cy, r, a0, a1, n = 8) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
  const decal = (p, x, y, w, h) => quad(p, [[x, y + h], [x + w, y + h], [x + w, y], [x, y]].map(([u, v]) => [u * k / W, 1 - v * k / H]), white); // (a piece of the picture, mm)
  const part = (c, name, pivot, make) => { const a = pos.length / 3; make(); parts.push({ c, name, a, b: pos.length / 3, pivot, at: NaN }); };

  const face = C(FACE[plate.surf]), edge = face.clone().multiplyScalar(0.62);
  // the plate: a chamfer round it so that its edge catches the light
  const O = outOf(plate);
  if (O) { const P2 = O.map(([x, y]) => [px(x), py(y)]), area = P2.reduce((a, p, i) => { const q = P2[(i + 1) % P2.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0); slab(area > 0 ? P2 : P2.reverse(), 0, T_, 0.0008, face.clone().multiplyScalar(0.95), face, true); }
  else if (!plate.bare) block(0, 0, plate.w / 1000, plate.h / 1000, 0, T_ - 0.0008, 0, edge); if (!plate.bare && !O) block(0, 0, plate.w / 1000, plate.h / 1000, T_ - 0.0008, T_, 0.0008, face.clone().multiplyScalar(1.25), true);
  const beige = C(0xd2d2cb), dark = C(0x1a1c1f), black = C(0x2a2d31), steel = C(0xb9c0c8);
  for (const [x, y, r] of screwsOf(plate)) screw(px(x), py(y), r / 1000);
  cs.forEach((c, i) => {
    who = c.can ? i : -1;
    const x = px(c.x), y = py(c.y), w = (c.w || 0) / 1000, h = (c.h || 0) / 1000, r = w / 2;
    if (c.k === 'solid') { solidShape(c, x, y, w, h); return; }
    if (c.haz) { // (the gravity extension: its handle under a cover hinged on the left)
      block(x, y, 0.050, 0.034, T_, T_ + 0.0006, 0, C(0x14171a));
      part(c, 'cap', null, () => { block(x, y, w, 0.0085, T_, T_ + 0.0065, 0.0012, C(0xdfe4e8)); for (const q of [-1, 1]) block(x + q * 0.0215, y, 0.007, 0.017, T_, T_ + 0.0075, 0.001, C(0xb8402e)); });
      const hx = x - 0.0415;
      part(c, 'gate', [hx, T_ + 0.004], () => { for (const [dx, dy, a, b] of [[0, 0.024, 0.08, 0.010], [0, -0.024, 0.08, 0.010], [-0.0345, 0, 0.011, 0.038], [0.0345, 0, 0.011, 0.038]]) block(x + dx, y + dy, a, b, T_ + 0.006, T_ + 0.0115, 0.0006, C(0x6d5510), true); });
      block(hx, y, 0.005, 0.058, T_, T_ + 0.008, 0.001, C(0x15171a));
      return;
    }
    if (c.k === 'roll') { // (a wheel across the plate, a bit of it over the face)
      const R = c.wide ? 0.0145 : 0.0125, zc = T_ + (c.wide ? 0.0085 : 0.0075) - R, n = 24, half = w / 2;
      if (c.wide) for (const q of [-1, 1]) across(arch(y - 0.016, y + 0.016, T_, 0.010, 12), x + q * (half + 0.0022) - 0.0018, x + q * (half + 0.0022) + 0.0018, C(0x506377));
      part(c, 'roll', [y, zc], () => {
        for (let i = 0; i < n; i++) {
          const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2, r = i % 2 ? R : R - 0.0007, q = (a, X) => [X, y + Math.cos(a) * r, zc + Math.sin(a) * r];
          quad([q(a0, x - half), q(a1, x - half), q(a1, x + half), q(a0, x + half)], null, C(i % 2 ? 0x34383d : 0x1b1d20));
          for (const e of [-1, 1]) { const t = [[x + e * half, y, zc], q(a0, x + e * half), q(a1, x + e * half)]; quad(e > 0 ? t : t.reverse(), null, C(0x24272b)); }
        }
      });
      return;
    }
    if (c.k === 'pb' || c.k === 'fire') {
      if (!c.nf) block(x, y, w + 0.004, h + 0.004, T_, T_ + 0.0012, 0.0004, C(0x24272b));
      part(c, 'cap', null, () => block(x, y, c.k === 'fire' ? w * 0.80 : w, c.k === 'fire' ? h * 0.92 : h, T_ - 0.002, T_ + (c.k === 'fire' ? 0.006 : 0.0046), 0.0007, dark, true));
      if (c.k === 'fire') { // (its guard: red arms at the sides, broad at the hinge, a dark bridge between them, a tab in front)
        const G = C(0xb3301f), z = T_ + 0.0125;
        for (const q of [-1, 1]) { block(x + q * (w / 2 - 0.0028), y, 0.0056, h, T_, z, 0.0008, G); block(x + q * (w / 2 - 0.0085), y + h / 2 - 0.0055, 0.0170, 0.0110, T_ + 0.004, z + 0.0012, 0.0010, C(0xc9412c)); }
        block(x, y + h / 2 - 0.0045, w * 0.52, 0.0090, T_ + 0.004, z, 0.0008, C(0x2a1d1c)); block(x, y - h / 2 - 0.0035, 0.0085, 0.0070, T_, T_ + 0.0075, 0.0008, G);
      }
      if (c.g != null) {
        const G = C(c.g), hx = y + h / 2 + 0.0035, gw = w + 0.0055, z = T_ + 0.0095;
        part(c, 'guard', [hx, T_ + 0.004], () => {
          block(x, y + 0.0008, gw, h + 0.0055, z - 0.0018, z, 0.0008, G);
          for (const s of [-1, 1]) block(x + s * (gw / 2 - 0.0007), y + 0.0008, 0.0014, h + 0.0055, T_ + 0.0014, z - 0.0016, 0, G);
          block(x, y - h / 2 - 0.0012, gw, 0.0016, T_ + 0.0014, z - 0.0016, 0, G);
          const tab = (c.long || (plate.surf === 'ovh' ? 7 : 4.5)) / 1000; block(x, y - h / 2 - 0.0014 - tab / 2, gw * 0.56, tab, T_ + 0.004, T_ + 0.0075, 0.0008, G); // (the tab it is lifted by)
        });
        block(x, hx + 0.0004, gw, 0.0022, T_, T_ + 0.0052, 0.0003, G.clone().multiplyScalar(0.7));
      }
    } else if (c.tbar) { // (the parking brake: a T-handle over its hub, the pointer beside it; drawn at ON)
      drum(x, y, 0.0125, 0.0115, T_, T_ + 0.003, 24, C(0x33383e));
      part(c, 'turn', [x, y], () => {
        drum(x, y, 0.0095, 0.0075, T_ + 0.002, T_ + 0.026, 16, dark);
        across([[y - 0.0045, T_ + 0.004], [y + 0.0045, T_ + 0.004], [y + 0.0045, T_ + 0.012], [y - 0.0045, T_ + 0.012]], x + 0.004, x + 0.0225, C(0x24272b));
        lump(x, y, T_ + 0.031, 0.0080, 0.0310, 0.0080, 0.42, C(0x1b1d20), 28, 12);
        const z = T_ + 0.0392; decal([[x - 0.0034, y + 0.022, z], [x - 0.0034, y - 0.022, z], [x + 0.0034, y - 0.022, z], [x + 0.0034, y + 0.022, z]], 3, plate.h + 1.8, 54, 8.4);
      });
    } else if (c.k === 'win' && c.can) block(x, y, w, h, T_, T_ + 0.0002, 0, dark, true); // (a window to click on)
    else if (c.k === 'key' && c.lift) part(c, 'cap', null, () => block(x, y, w, h, T_ + c.lift - 0.002, T_ + c.lift + 0.0022, 0.0005, dark, true));
    else if (c.k === 'key' && c.round) part(c, 'cap', null, () => drum(x, y, r, r - 0.0005, T_ - 0.002, T_ + 0.0028, 18, dark, true));
    else if (c.k === 'key') part(c, 'cap', null, () => block(x, y, w, h, T_ - 0.002, T_ + 0.0026, 0.0006, c.col ? C(c.col) : dark, true));
    else if (c.k === 'rp' && c.cb) { // (a circuit breaker's switch: a white ring open towards the front, in it a black bat)
      const n = 22, R0 = r + 0.0016, R1 = r + 0.0034;
      for (let i = 0; i < n; i++) { const a0 = -0.95 + (i / n) * 5.05, a1 = -0.95 + ((i + 1) / n) * 5.05, q = (a, R) => [x + Math.cos(a) * R, y + Math.sin(a) * R, T_ + 0.0004]; quad([q(a0, R0), q(a0, R1), q(a1, R1), q(a1, R0)], null, C(0xe4e8ec)); }
      turned(x, y, T_, [[r + 0.0009, 0], [r + 0.0006, 0.0014]], 22, C(0x2b2f34));
      part(c, 'cap', null, () => { turned(x, y, T_, [[r * 0.86, -0.002], [r * 0.86, 0.0032], [r * 0.7, 0.0044]], 20, dark); block(x, y - r * 0.75, 0.0052, r * 1.7, T_ + 0.0015, T_ + 0.0095, 0.0010, C(0x212429)); });
    }
    else if (c.k === 'rp') { turned(x, y, T_, [[r + 0.0018, 0], [r + 0.0015, 0.0016], [r + 0.0003, 0.0018]], 24, C(0x7f95ac), { top: false }); part(c, 'cap', null, () => turned(x, y, T_, [[r, -0.002], [r, 0.0040], [r - 0.0007, 0.0048]], 24, c.col ? C(c.col) : dark, { pic: true })); }
    else if (c.k === 'sel' || c.k === 'dim') {
      // a knob: a skirt, over it a fluted body with a white line (dim) or a grip pointing at its position (sel)
      const K = c.black ? black : beige, tall = c.black ? 0.011 : c.tall ? 0.024 : c.big ? 0.014 : c.two ? 0.010 : 0.0135, R = c.small && !c.black ? r * 0.82 : r, n = R > 0.0065 ? 28 : 18, mark = c.black ? C(0xe9edf1) : dark;
      turned(x, y, T_, [[R + 0.0013, 0], [R + 0.0011, 0.0008]], n, C(0x23272b));
      part(c, 'turn', [x, y], () => {
        if (c.k === 'sel') {
          turned(x, y, T_, [[R, 0.0008], [R, 0.0030], [R * 0.9, 0.0040]], n, K);
          const g = [[-0.36, -0.90], [-0.18, -1.0], [0.18, -1.0], [0.36, -0.90], [0.40, 0.35], [0.12, 1.03], [-0.12, 1.03], [-0.40, 0.35]].map(([a, d]) => [x + a * R, y + d * R]);
          slab(g, T_ + 0.0036, T_ + tall + 0.001, 0.0011, K.clone().multiplyScalar(0.93), K);
          block(x, y + R * 0.52, R * 0.1, R * 0.72, T_ + tall + 0.001, T_ + tall + 0.0012, 0, mark);
        } else {
          turned(x, y, T_, [[R, 0.0008], [R, 0.0022], [R * 0.88, 0.0034]], n, K);
          if (c.tall) { turned(x, y, T_, [[R * 0.60, 0.003], [R * 0.55, 0.020]], 24, K); const g = [[-0.30, -0.95], [0.30, -0.95], [0.40, 0.3], [0.13, 1.02], [-0.13, 1.02], [-0.40, 0.3]].map(([a, d]) => [x + a * R, y + d * R]); slab(g, T_ + 0.0036, T_ + tall, 0.0011, K.clone().multiplyScalar(0.93), K); }
          else if (c.smooth) { turned(x, y, T_, [[R * 0.80, 0.003], [R * 0.76, tall - 0.0010], [R * 0.68, tall]], 30, K); turned(x, y, T_ + tall, [[R * 0.52, 0.0001], [R * 0.50, 0.0003]], 24, C(0xf2f3ef)); return; }
          else turned(x, y, T_, [[R * 0.86, 0.003], [R * 0.80, tall - 0.0009], [R * 0.71, tall]], c.black ? n : 48, K, { flutes: c.black ? 0 : 12, deep: 0.075 });
          if (c.two) { turned(x, y, T_ + tall, [[R * 0.56, 0], [R * 0.52, 0.0092], [R * 0.45, 0.010]], 20, K); block(x, y + R * 0.24, 0.0011, R * 0.4, T_ + tall + 0.010, T_ + tall + 0.0102, 0, mark); }
          else block(x, y + R * 0.42, Math.max(0.0009, R * 0.09), R * 0.56, T_ + tall, T_ + tall + 0.0002, 0, mark);
        }
      });
    } else if (c.k === 'knob') {
      // (one that turns without end: fluted, its face goes in when it is pushed)
      const z = T_ + (c.lift || 0), n = 48, tall = c.lift ? 0.009 : 0.0165;
      turned(x, y, z, [[r + 0.0015, 0], [r + 0.0013, 0.0012]], 28, C(0x1d2024));
      if (c.ring) turned(x, y, z, [[r + 0.0010, 0.001], [r + 0.0008, 0.0062], [r * 0.93, 0.0070]], 44, C(0x15171a), { flutes: 22, deep: 0.03 });
      part(c, 'turn', [x, y], () => { turned(x, y, z, [[r * 0.90, 0.001], [r * 0.88, 0.0045], [r * 0.80, 0.0056], [r * 0.77, tall - 0.0012], [r * 0.70, tall]], n, beige, { flutes: 12, deep: 0.07 }); });
      part(c, 'cap', null, () => turned(x, y, z, [[r * 0.60, tall - 0.004], [r * 0.60, tall + 0.0016], [r * 0.52, tall + 0.0024]], 24, C(0xdedfda)));
    } else if (c.k === 'tog') {
      const q = c.big ? 1.7 : 1;
      if (c.big) { // (an engine master: a square knob with the engine's number on a rubber boot)
        block(x, y, w, h, T_, T_ + 0.0012, 0.0004, C(0xaeb6bd)); block(x, y, w - 0.003, h - 0.003, T_, T_ + 0.0016, 0.0004, C(0x15171a));
        part(c, 'tip', [y, T_ + 0.002], () => {
          for (let i = 0; i < 4; i++) drum(x, y, 0.0098 - i * 0.0014, 0.0088 - i * 0.0014, T_ + 0.001 + i * 0.0034, T_ + 0.0048 + i * 0.0034, 16, C(i % 2 ? 0x22262a : 0x2d3136));
          drum(x, y, 0.0032, 0.0032, T_ + 0.013, T_ + 0.024, 10, steel); block(x, y, 0.022, 0.019, T_ + 0.022, T_ + 0.031, 0.0006, C(0xcfd5da), true);
        });
        return;
      }
      // (a nut with six sides on its washer, the bat with a round end)
      turned(x, y, T_, [[0.0060 * q, 0], [0.0058 * q, 0.0006]], 18, C(0x7d94aa)); turned(x, y, T_, [[0.0050 * q, 0.0006], [0.0050 * q, 0.0024], [0.0043 * q, 0.0029]], 6, steel); turned(x, y, T_, [[0.0033 * q, 0.0028], [0.0031 * q, 0.0042]], 14, steel);
      if (c.long) { // (the overhead's: a long flat bat, wider towards its end; the landing lights' two under one bar)
        part(c, 'tip', [y, T_ + 0.002], () => { for (const d of c.wide ? [-0.0065, 0.0065] : [0]) { turned(x + d, y, T_, [[0.0019, 0.003], [0.0024, 0.012]], 12, steel); block(x + d, y, 0.0058, 0.0044, T_ + 0.009, T_ + 0.0285, 0.0009, C(0xcdc8b4)); } if (c.wide) block(x, y, 0.0225, 0.0062, T_ + 0.0245, T_ + 0.0310, 0.0012, C(0xcdc8b4)); });
        return;
      }
      part(c, 'tip', [y, T_ + 0.002], () => turned(x, y, T_, [[0.0014 * q, 0.003], [0.0025 * q, 0.0125 * q], [0.0024 * q, 0.0142 * q], [0.0014 * q, 0.0152 * q]], 14, steel));
    }
  });
  // the bigger things: the hand rests, the levers with their quadrants, the handset, the pedestal itself
  function solidShape(c, x, y, w, h) {
    const mm = (v) => v / 1000, black = C(0x16181b);
    const lever = (deep, make) => part(c, 'lever', [y, -deep], make);
    switch (c.what) {
      case 'fore': body([[0, -13], ...corner(490, 372, 30, 0, Math.PI / 2).map(([a, b]) => [520 - a, b]), ...corner(490, 372, 30, Math.PI / 2, 0), [520, -13]], [0, -0.2148, -0.9766], 0.62, 0.007, C(0x516479)); break;
      case 'aft': {
        body([[0, -10], ...corner(400, 380, 60, Math.PI / 2, 0).map(([a, b]) => [460 - a, b]).reverse(), ...corner(400, 380, 60, Math.PI / 2, 0), [460, -10]], [0, -0.0767, -0.9971], 0.52, 0.007, C(0x516479));
        // (behind the plates: the end, with the handset's bed in it)
        poly([[460, 362], [0, 362], ...corner(400, 380, 60, Math.PI / 2, 0).map(([a, b]) => [460 - a, b]).reverse(), ...corner(400, 380, 60, Math.PI / 2, 0)].reverse().map(([a, b]) => [px(a), py(b), T_]).reverse(), face);
        for (const a of [4.5, 455.5]) block(px(a), py(178), 0.0085, 0.360, 0, T_ - 0.0004, 0.0004, face); // (the edges beside the plates)
        block(px(178), py(393), 0.330, 0.050, T_, T_ + 0.0003, 0, C(0x2b3036));
        for (const [a, b, q, r] of [[178, 367, 330, 2], [178, 419, 330, 2], [12.5, 393, 2, 54], [344, 393, 2, 54]]) block(px(a), py(b), mm(q), mm(r), T_, T_ + 0.004, 0.0004, C(0x435364));
        break;
      }
      case 'rest': { // (a dome, tall and round behind, falling away to the ball in front; its dark hollow back towards the pilot, a small button low at each side)
        const w2 = w / 2, y0 = y - h / 2, H_ = 0.074, light = C(0x7089a1), at = (t, f, q) => { const s = (1 - 0.10 * t * t) * q, hh = H_ * (1 - 0.74 * t ** 1.05) * Math.sqrt(Math.max(0, 1 - t ** 7)); return [x + w2 * s * pw(Math.cos(f), 0.80), y0 + 0.004 + t * (h - 0.004), T_ + hh * q * pw(Math.sin(f), 0.72)]; };
        skin(18, 40, (a, b) => at(a, b * Math.PI, 1), light);
        const back = (q, dy) => (a, b) => { const p = at(0, (1 - b) * Math.PI, 1 + a * (q - 1)); return [p[0], y0 + 0.004 + dy(a), p[2]]; };
        skin(6, 40, back(0.88, (a) => -0.005 * Math.sin(a * Math.PI / 2)), light);
        skin(8, 40, (a, b) => { const p = at(0, (1 - b) * Math.PI, 0.88 * (1 - a)); return [p[0], y0 - 0.001 + 0.006 * Math.sin(Math.min(1, a * 2.5) * Math.PI / 2), p[2]]; }, C(0x435262));
        for (const q of [-1, 1]) lump(x + q * w2 * 0.985, y0 + 0.017, T_ + 0.016, 0.0035, 0.0052, 0.0052, 1, C(0x17191c), 16, 8);
        break;
      }
      case 'ball': // (its bed in the hump's front, the ball standing out of it)
        drum(x, y, 0.0205, 0.0185, T_ + 0.014, T_ + 0.0385, 28, C(0x24272b));
        part(c, 'cap', null, () => lump(x, y, T_ + 0.0375, 0.0135, 0.0135, 0.0115, 1, C(0x3a4048), 20, 12));
        break;
      case 'quadrant': {
        const Y = (v) => py(v), side = C(0x7088a0), grey = C(0x5d7287), four = c.nEng > 2;
        // (a round cheek each side, the lit scale on the lower rim inside it, black under the levers, a rib between them)
        for (const q of [-1, 1]) { across(arch(Y(210), Y(4), 0, 0.078, 30), x + q * 0.0555 - 0.0035, x + q * 0.0555 + 0.0035, side); if (!four) across(arch(Y(204), Y(10), 0, 0.064, 30), x + q * 0.0450 - 0.0072, x + q * 0.0450 + 0.0072, grey); }
        across(arch(Y(188), Y(24), 0, 0.048, 24), x - (four ? 0.052 : 0.038), x + (four ? 0.052 : 0.038), C(0x101214)); if (!four) across(arch(Y(196), Y(18), 0, 0.054, 24), x - 0.0065, x + 0.0065, grey);
        // (the wedge behind them, falling to the panel, a dark plate let into it, its low dark wings)
        across([[Y(246), 0], [Y(196), 0], [Y(196), 0.030], [Y(204), 0.031], [Y(243), 0.006]], x - 0.043, x + 0.043, C(0x60768c));
        { const a = [Y(240), 0.0080], b = [Y(207), 0.0293], n = 0.0006; quad([[x - 0.036, a[0], a[1] + n], [x + 0.036, a[0], a[1] + n], [x + 0.036, b[0], b[1] + n], [x - 0.036, b[0], b[1] + n]], null, C(0x445566)); }
        for (const q of [-1, 1]) across([[Y(247), 0], [Y(200), 0], [Y(200), 0.026], [Y(208), 0.026], [Y(240), 0.005]], x + q * 0.054 - 0.0110, x + q * 0.054 + 0.0110, C(0x343a41));
        for (const q of [-1, 1]) block(x + q * 0.067, Y(107), 0.0135, 0.214, 0, 0.003, 0.0006, C(0x5a6e84));
        // (the detents' names on the rims)
        const X0 = four ? 0.0555 : 0.0450, w0 = four ? 0.0034 : 0.0066, rim = four ? arch(Y(210), Y(4), 0, 0.078, 200) : arch(Y(204), Y(10), 0, 0.064, 200), at = (yy) => rim.reduce((m, p) => (Math.abs(p[0] - yy) < Math.abs(m[0] - yy) ? p : m), rim[0]);
        [[30, 0], [48, 1], [68, 2], [148, 4], [176, 5]].forEach(([yy, n]) => { const p = at(Y(yy + 2.6)), t = at(Y(yy - 2.6)); for (const q of [-1, 1]) { const X = x + q * X0, e = 0.0006; decal([[X - w0, p[0], p[1] + e], [X + w0, p[0], p[1] + e], [X + w0, t[0], t[1] + e], [X - w0, t[0], t[1] + e]], 10 + (n % 3) * 24 - 11.5, 20 + Math.floor(n / 3) * 10 - 4.6, 23, 9.2); } });
        break;
      }
      case 'thrust': {
        const W2 = mm(c.wide) / 2, out = c.x > plate.w / 2 ? 1 : -1;
        lever(0.030, () => {
          across([[y - 0.018, -0.01], [y + 0.014, -0.01], [y + 0.012, 0.106], [y - 0.013, 0.106]], x - W2, x + W2, black);
          if (c.wide < 20) { lump(x, y, 0.114, W2, 0.0165, 0.0145, 0.38, C(0x1d1f22), 28, 12); lump(x + out * (W2 + 0.0005), y, 0.114, 0.0025, 0.0055, 0.0055, 1, C(0xc22a1e), 14, 8); return; }
          // (a lying cylinder for the hand, a ring at its inner end, a cone at its outer one with the red button; the reverser's grip ahead of it)
          const bar = (cy, cz, prof, col, n = 26) => prof.slice(1).forEach(([q1, r1], k) => { const [q0, r0] = prof[k], pt = (q, R, i) => { const a = (i / n) * 2 * Math.PI; return [x + out * q, cy + Math.cos(a) * R, cz + Math.sin(a) * R]; }; skin(1, n, (a, b) => pt(q0 + (q1 - q0) * a, Math.max(1e-5, r0 + (r1 - r0) * a), b * n * -out), col); });
          const L = 0.020; // (from the lever's middle in to the deck's)
          bar(y, 0.114, [[-L, 0], [-L, 0.0110], [-L + 0.001, 0.0122], [0.0185, 0.0125], [0.0195, 0.0119]], C(0x1f2225)); bar(y, 0.114, [[-0.0045, 0.0127], [-0.0030, 0.0129], [-0.0015, 0.0127]], C(0x617588));
          bar(y, 0.114, [[0.0195, 0.0119], [0.0290, 0.0068], [0.0300, 0.0052], [0.0300, 0]], C(0x1b1d20)); bar(y, 0.114, [[0.0300, 0.0044], [0.0328, 0.0042], [0.0336, 0.0030], [0.0336, 0]], C(0xc22a1e), 18);
          bar(y + 0.021, 0.106, [[-L + 0.002, 0], [-L + 0.002, 0.0070], [0.0160, 0.0070], [0.0175, 0.0055], [0.0175, 0]], C(0x2a2d31), 18); for (const q of [-0.010, 0.010]) block(x + q, y + 0.012, 0.005, 0.020, 0.098, 0.108, 0.0005, black);
        });
        break;
      }
      case 'sb': lever(0.060, () => { block(x, y, 0.0085, 0.012, -0.02, 0.050, 0.0008, black); skin(6, 28, (a, b) => { const A = b * 2 * Math.PI, q = a * a * (3 - 2 * a), rx = 0.0075 + 0.0080 * q, ry = 0.0070 + 0.0055 * q; return [x + rx * pw(Math.cos(A), 0.6), y + ry * pw(Math.sin(A), 0.6), 0.092 - 0.050 * (1 - a)]; }, black); lump(x, y, 0.092, 0.0156, 0.0126, 0.0045, 0.6, C(0x202327), 28, 8); }); break;
      case 'flaps': lever(0.060, () => { block(x, y, 0.011, 0.012, -0.02, 0.066, 0.0008, black); lump(x, y - 0.002, 0.074, 0.0250, 0.0120, 0.0085, 0.55, black, 26, 10); lump(x, y + 0.010, 0.050, 0.0225, 0.0075, 0.0065, 0.5, C(0x1d2024), 24, 8); }); break;
      case 'duframe': { // (a display unit's own: the frame, the black edge of its glass, the pairs of latches along it, its screws)
        const w2 = plate.w / 2000, h2 = plate.h / 2000, dy = mm(c.top - c.bot) / -2, z = 0.0100, F = face, D = face.clone().multiplyScalar(0.8), I = [0.163 + 0.0042, 0.1015 + 0.0042];
        loft(x, y, [[w2, h2, 0], [w2, h2, z - 0.0012], [w2 - 0.0012, h2 - 0.0012, z], [I[0], I[1], z, dy], [I[0] - 0.0014, I[1] - 0.0014, 0.0072, dy], [0.1628, 0.1013, 0.0070, dy]], [D, face.clone().multiplyScalar(1.3), F, C(0x1a1d21), C(0x08090b)]);
        const ly = c.top > c.bot ? h2 - 0.0085 : -h2 + 0.0085;
        // (the groove round the frame, the latches: two pins in a bed)
        block(x + 0.084, y + ly, 0.013, 0.0052, z, z + 0.0008, 0.0004, C(0x0f1114));
        { const L = x + 0.128, q = c.top > c.bot ? 1 : -1; slab([[L - 0.026, y + ly - 0.0048], [L + 0.030, y + ly - 0.0048], [L + 0.030, y + ly + 0.0048], [L - 0.020, y + ly + 0.0048]], z, z + 0.0014, 0.0005, D, F); block(L, y + ly, 0.022, 0.0050, z + 0.0014, z + 0.0032, 0.0008, C(0x7f94ab)); block(L, y + ly + q * 0.0004, 0.0060, 0.0056, z + 0.0014, z + 0.0040, 0.0006, C(0x5a6c80)); } // (what lets it out of the panel)
        for (const [a, b2] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) screw(x + a * (w2 - 0.0056), y + b2 * (h2 - 0.0058), 0.0024, z);
        for (const a of [-1, 1]) screw(x + a * (w2 - 0.0052), y - 0.05, 0.0018, z);
        break;
      }
      case 'pill': { // (a small black key with two white arrows, on a screen's frame)
        const z = 0.0100, q = c.up;
        part(c, 'cap', null, () => { block(x, y, w, h, z - 0.001, z + 0.0016, 0.0007, C(0x101215)); for (const d of [-1, 1]) { const X = x + d * w * 0.2, e = 0.00165; poly(q > 0 ? [[X - e, y - e * 0.8, z + 0.00165], [X + e, y - e * 0.8, z + 0.00165], [X, y + e, z + 0.00165]] : [[X - e, y + e * 0.8, z + 0.00165], [X, y - e, z + 0.00165], [X + e, y + e * 0.8, z + 0.00165]], C(0xe9edf1)); } });
        break;
      }
      case 'sfd': { // (the standby instrument's housing round its screen)
        const z = T_ + 0.0085, B = C(0x23272c);
        loft(x, y, [[0.0465, 0.0425, T_], [0.0465, 0.0425, z - 0.0012], [0.0455, 0.0415, z], [0.0325, 0.0318, z, 0], [0.0312, 0.0305, 0.0072, 0], [0.0299, 0.0299, 0.0070, 0]], [C(0x1b1e22), C(0x3a4047), B, C(0x101215), C(0x08090b)]);
        for (const [a, b2] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) screw(x + a * 0.0418, y + b2 * 0.0378, 0.0022, z);
        break;
      }
      case 'cover': // (nothing fitted: a blank cover held by four)
        block(x, y, w, h, T_, T_ + 0.0014, 0.0007, face.clone().multiplyScalar(1.05));
        for (const [a, b2] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) screw(x + a * (w / 2 - 0.0055), y + b2 * (h / 2 - 0.0055), 0.0032, T_ + 0.0014);
        break;
      case 'gear': // (its lever through the slot: a flat arm, the handle a wheel)
        lever(0.050, () => {
          block(x, y, 0.0070, 0.0115, -0.01, 0.0315, 0.0008, C(0x24272b));
          for (const q of [-1, 1]) across([[y - 0.0052, 0.024], [y + 0.0052, 0.024], [y + 0.0052, 0.034], [y - 0.0052, 0.034]], x + q * 0.0045 - 0.0012, x + q * 0.0045 + 0.0012, C(0x1d2024));
          skin(28, 8, (u, v) => { const a = u * 2 * Math.PI, e = v * 2 - 1, R = 0.0125 * (1 - 0.16 * e ** 6); return [x + e * 0.0092, y + Math.cos(a) * R, 0.0385 + Math.sin(a) * R]; }, C(0x202327), (u, v) => { const a = u * 2 * Math.PI, e = v * 2 - 1; return [e ** 7 * 1.4, Math.cos(a), Math.sin(a)]; });
          for (const q of [-1, 1]) { const f = Array.from({ length: 20 }, (_, i) => { const a = (i / 20) * 2 * Math.PI * q; return [x + q * 0.0092, y + Math.cos(a) * 0.0105, 0.0385 + Math.sin(a) * 0.0105]; }); poly(f, C(0x2c3035)); const h2 = f.map(([X, Y, Z]) => [X + q * 0.0001, y + (Y - y) * 0.42, 0.0385 + (Z - 0.0385) * 0.42]); poly(h2, C(0x0e0f11)); }
        });
        break;
      case 'arcs': { // (a raised bow each side of the flap lever's slot, the positions printed on them)
        const top = arch(y - 0.041, y + 0.041, T_, 0.015, 120), at = (yy) => top.reduce((m, p) => (Math.abs(p[0] - yy) < Math.abs(m[0] - yy) ? p : m), top[0]);
        for (const q of [-1, 1]) {
          across(arch(y - 0.041, y + 0.041, T_, 0.015, 22), x + q * 0.0175 - 0.0090, x + q * 0.0175 + 0.0090, face);
          for (let i = 0; i < 5; i++) { const Y0 = 14 + i * 16, p = at(py(Y0 - 2.6)), t = at(py(Y0 + 2.6)), X = x + q * 0.0165, e = 0.0005; decal([[X - 0.006, t[0], t[1] + e], [X + 0.006, t[0], t[1] + e], [X + 0.006, p[0], p[1] + e], [X - 0.006, p[0], p[1] + e]], c.x + q * 14 - 6, Y0 - 2.6, 12, 5.2); }
        }
        across(arch(y - 0.0405, y + 0.0405, T_, 0.0115, 22), x - 0.0085, x + 0.0085, C(0x0d0e10));
        break;
      }
      case 'stub': turned(x, y, T_, [[0.0082, 0], [0.0080, 0.0016], [0.0068, 0.0024]], 20, C(0x45576b)); break; // (a place with no breaker in it)
      case 'hoop': for (const q of [-1, 1]) block(x, y + q * 0.0095, 0.0055, 0.004, T_, T_ + 0.014, 0.0004, C(0x9aa4ad)); block(x, y, 0.0055, 0.023, T_ + 0.0125, T_ + 0.0165, 0.0008, C(0x9aa4ad)); break;
      case 'handset':
        block(x, y, w * 0.94, h + 0.004, T_, T_ + 0.007, 0.002, C(0x23262a));
        part(c, 'cap', null, () => { lump(x, y, T_ + 0.017, w / 2, h / 2, 0.0095, 0.32, C(0x17191c), 36, 12); for (const q of [-1, 1]) drum(x + q * w * 0.36, y, 0.0125, 0.0115, T_ + 0.024, T_ + 0.0275, 22, C(0x24272b)); block(x - w * 0.10, y, 0.030, 0.012, T_ + 0.0255, T_ + 0.0272, 0.0008, C(0x2b2f34)); });
        break;
      case 'cord': { // (its coiled lead: a spring along a loop, its ends tucked under the handset)
        const N_ = 260, loops = 24, r = 0.0062, t = 0.0016;
        const mid = (u) => { const a = -0.35 + u * 5.6; return [x - 0.002 + Math.cos(a) * 0.044, y - 0.001 - Math.sin(a) * 0.015, T_ + 0.0075]; };
        const P_ = (u) => { const m = mid(u), m2 = mid(u + 1e-3), d = [m2[0] - m[0], m2[1] - m[1]], l = Math.hypot(...d), a = u * loops * 2 * Math.PI, n = [-d[1] / l, d[0] / l]; return new THREE.Vector3(m[0] + n[0] * r * Math.cos(a), m[1] + n[1] * r * Math.cos(a), m[2] + r * Math.sin(a)); };
        skin(N_, 5, (u, v) => { const p = P_(u), T = P_(u + 2e-4).sub(p).normalize(), n = new THREE.Vector3(0, 0, 1).cross(T).normalize(), b2 = T.clone().cross(n), a = -v * 2 * Math.PI; return p.addScaledVector(n, t * Math.cos(a)).addScaledVector(b2, t * Math.sin(a)).toArray(); }, C(0x15171a),
          (u, v) => { const p = P_(u), T = P_(u + 2e-4).sub(p).normalize(), n = new THREE.Vector3(0, 0, 1).cross(T).normalize(), b2 = T.clone().cross(n), a = -v * 2 * Math.PI; return n.multiplyScalar(Math.cos(a)).addScaledVector(b2, Math.sin(a)).toArray(); });
        break;
      }
      default:
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx);
  geo.computeBoundingSphere(); geo.boundingSphere.radius += 0.06;
  return { geo, parts, own, rest: Float32Array.from(pos), restN: Float32Array.from(nor) };
}

// Where a lever is (forward: more): thrust (idle back, TOGA forward, reverse further back), speed brake, flaps
function leverAt(c) {
  const st = FG.pilot.state || {};
  if (c.lever === 'thrust') { const v = st.lever ?? 0; return v < 0 ? -0.35 - 0.3 * Math.min(1, -v) : -0.35 + 1.1 * v; }
  if (c.lever === 'gear') return st.gearDown === false ? 0.42 : -0.42;
  if (c.lever === 'sb') return 0.42 - 0.84 * Math.max(st.sb || 0, st.gs || 0);
  const n = Math.max(1, st.spec && st.spec.conf ? st.spec.conf.length - 1 : 4);
  return 0.48 - 0.96 * Math.min(1, (st.conf || 0) / n);
}

// A plate ready to mount: { mesh, panel (paint, controls), hit(what the ray met), tick(dt) → is anything moving }.
export function makePlate(plate, nEng, find) {
  const k = plate.bare && !plate.items.some((q) => q.k === 'text') ? 0.2 : (matchMedia('(pointer: coarse)').matches ? 2 : 3.4) * (plate.surf === 'ovh' ? 1 : 1.25) * (FG.panelScale || 1); // (pixels a millimetre; hardly any for a body without a picture)
  const W = Math.round(plate.w * k), H = Math.round((plate.h + (plate.extra || 0)) * k) + 8;
  const base = canvas(W, H), glow = canvas(W, H), b = base.getContext('2d'), g = glow.getContext('2d');
  const map = texture(base), glow3 = texture(glow);
  const cs = plate.items.map((it) => control(it, plate, find));
  const S = shape(plate, cs, W, H, k), face = ground(plate, cs, k, W, H);
  const mat = new THREE.MeshStandardMaterial({ map, emissiveMap: glow3, emissive: 0x000000, vertexColors: true, roughness: 0.62, metalness: 0.05 });
  const mesh = new THREE.Mesh(S.geo, mat);
  const panel = { controls: cs.filter((c) => c.can), all: cs, id: plate.id, base, glow, k, sig: null,
    paint(force) {
      const sig = cs.map((c) => c.sig()).join('|') + (annTest() ? 'T' : annDim() ? 'D' : '');
      if (!force && sig === panel.sig) return false;
      panel.sig = sig; paint(plate, cs, b, g, k, W, H, face); map.needsUpdate = glow3.needsUpdate = true; return true;
    } };
  panel.paint(true);
  const P = S.geo.attributes.position, N = S.geo.attributes.normal;
  const target = (p, c) => (p.name === 'cap' ? -PRESS * (c.k === 'key' ? 0.55 : c.k === 'fire' ? 1.6 : 1) * (c.press0 > 0 ? 1 : c.isOn() && !c.u ? 0.35 : 0)
    : p.name === 'guard' ? (c.openT > 0 ? 1.95 : 0) : p.name === 'gate' ? (c.openT > 0 ? 1.7 : 0) : p.name === 'roll' ? c.value() * -0.45 : p.name === 'lever' ? leverAt(c)
    : p.name === 'turn' ? (c.angs ? c.angs[c.value()] : c.k === 'dim' ? -(-2.3 + 4.6 * c.level()) : c.k === 'knob' ? -0.2618 * c.value() : -selAng(c.value(), c.opts.length))
    : (() => { const n = c.opts.length; return n > 1 ? 0.42 - (0.84 * c.value()) / (n - 1) : 0; })());
  // (a: z for a cap; an angle otherwise: a guard about its hinge, a toggle across, a knob about its axis)
  const pose = (p, a) => {
    for (let i = p.a; i < p.b; i++) {
      const j = i * 3; let x = S.rest[j], y = S.rest[j + 1], z = S.rest[j + 2], nx = S.restN[j], ny = S.restN[j + 1], nz = S.restN[j + 2];
      if (p.name === 'cap') z += a;
      else { const c = Math.cos(a), s = Math.sin(a);
        if (p.name === 'turn') { const dx = x - p.pivot[0], dy = y - p.pivot[1]; x = p.pivot[0] + c * dx - s * dy; y = p.pivot[1] + s * dx + c * dy; [nx, ny] = [c * nx - s * ny, s * nx + c * ny]; }
        else if (p.name === 'gate') { const dx = x - p.pivot[0], dz = z - p.pivot[1]; x = p.pivot[0] + c * dx - s * dz; z = p.pivot[1] + s * dx + c * dz; [nx, nz] = [c * nx - s * nz, s * nx + c * nz]; }
        else { const q = s, dy = y - p.pivot[0], dz = z - p.pivot[1]; z = p.pivot[1] - q * dy + c * dz; y = p.pivot[0] + c * dy + q * dz; [ny, nz] = [c * ny + q * nz, -q * ny + c * nz]; } }
      P.array[j] = x; P.array[j + 1] = y; P.array[j + 2] = z; N.array[j] = nx; N.array[j + 1] = ny; N.array[j + 2] = nz;
    }
  };
  const tick = (dt) => {
    let moved = false, busy = false;
    for (const c of cs) { if (c.press0 > 0) { c.press0 -= dt; busy = true; } if (c.openT > 0) { c.openT -= dt; busy = true; } }
    for (const p of S.parts) {
      const to = target(p, p.c);
      if (p.at === to) continue;
      const rate = p.name === 'cap' ? 0.022 : 0.055, eps = p.name === 'cap' ? 2e-5 : 2e-3;
      p.at = Number.isNaN(p.at) || Math.abs(to - p.at) < eps ? to : p.at + (to - p.at) * (1 - Math.exp(-dt / rate));
      pose(p, p.at); moved = true; if (p.at !== to) busy = true;
    }
    if (moved) { P.needsUpdate = true; N.needsUpdate = true; }
    return busy;
  };
  tick(1);
  const inv = new THREE.Matrix4(), q = new THREE.Vector3();
  const hit = (h) => {
    q.copy(h.point).applyMatrix4(inv.copy(mesh.matrixWorld).invert());
    // (the gear lever's slot, up and down of it, counts as the lever)
    const mx = q.x * 1000 + plate.w / 2, my = plate.h / 2 - q.y * 1000;
    const c = cs[S.own[h.face.a]] || cs.find((o) => o.lever === 'gear' && Math.abs(mx - o.x) < o.w / 2 && Math.abs(my - o.y) < o.h / 2);
    if (!c) return null;
    const cl = (v) => Math.max(-1, Math.min(1, v));
    return { c, fx: cl((mx - c.x) / (c.w / 2)), fy: cl((my - c.y) / (c.h / 2)), panel };
  };
  return { plate, mesh, mat, panel, hit, tick, shape: S };
}
// The light where a plate is (7 x 7 from its top left corner, worked out by tools/build_a350_cabin.py), on its corners.
function shade(plate, S, L) {
  const P = S.geo.attributes.position, C = S.geo.attributes.color, at = (i, j) => L[Math.max(0, Math.min(6, j)) * 7 + Math.max(0, Math.min(6, i))];
  for (let i = 0; i < P.count; i++) {
    const x = (P.getX(i) * 1000 / plate.w + 0.5) * 7 - 0.5, y = (0.5 - P.getY(i) * 1000 / plate.h) * 7 - 0.5, a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b;
    const l = (at(a, b) * (1 - u) + at(a + 1, b) * u) * (1 - v) + (at(a, b + 1) * (1 - u) + at(a + 1, b + 1) * u) * v;
    C.setXYZ(i, C.getX(i) * l, C.getY(i) * l, C.getZ(i) * l);
  }
}
export function makePlates(nEng, light) { const find = finder(nEng); return plates(nEng).map((p) => { const q = makePlate(p, nEng, find); if (light && light[p.id]) shade(p, q.shape, light[p.id]); return q; }); }

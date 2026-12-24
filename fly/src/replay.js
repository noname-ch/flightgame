// Replays (FG.replay): every flight is recorded while it is flown, and can be watched again: from any camera, paused,
// slower or faster, moved to any moment on the timeline at the bottom, which has what happened on it.
//
// The recording (rec, called by src/pilot.js step after each frame of flying) has
//   - curves: what moves all the time (COLS: where the plane is, its attitude, the levers, the control surfaces, the
//     engines …), twelve times a second near the ground and in manoeuvres, twice a second in a steady cruise;
//   - what changes now and then (the "tree": flaps, gear lever, warnings, damage, the switches of src/systems.js, the
//     autopilot and its flight plan, the wind and weather placed): what changed, twice a second, and all of it once a
//     minute so that any moment is quickly put together again;
//   - the events for the timeline, the parts that broke off and their fall, the fires, the messages and callouts.
// Playing it (open), it takes the flight's state over (src/pilot.js replayEnter) and fills it in each frame (place):
// the plane, the cameras, the instruments, the 3D cockpit and the sounds then do just what they did. The sun and the
// weather are those of the flight (FG.game.replayTime). js/view3d.js runs its looks by the replay's clock.
//
// Kept in IndexedDB (js/idb.js, keys 'replay:…'), listed by src/flights.js. The last KEEP flights stay by themselves, those
// saved stay until they are deleted.
(function () {
  'use strict';
  const G = FG.game, P = FG.pilot, s = P.state, A = P.api;
  const { FT, DEG } = A;
  const FORMAT = 1;    // (what a recording looks like: another number and older ones are not played)
  const KEEP = 12;     // flights kept without being saved
  const LEAST = 8;     // s: a shorter flight is not kept
  const FULL = 60;     // s between two whole trees
  const AFTER = 40;    // s recorded after a crash (the wreck slides, burns)
  const STILL = 12;    // s recorded standing still
  const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const wrap180 = (d) => ((((d % 360) + 540) % 360) - 180);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clock = (sec) => { const t = Math.max(0, Math.floor(sec)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(t % 60).padStart(2, '0')}`; };
  const FM = () => (FG.fmgc && FG.fmgc.F ? FG.fmgc.F : null);
  const SY = () => (FG.systems && FG.systems.ready && FG.systems.ready() ? FG.systems : null);

  // ---------- the curves ----------
  // Straight into and out of the flight's state (s[name]), and those read from somewhere else.
  const OWN = ['lat', 'lon', 'h', 'groundH', 'V', 'gamma', 'psi', 'theta', 'phi', 'alpha', 'load', 'lever', 'rev', 'gear', 'flapPos', 'sb', 'gs', 'brake',
    'stick', 'roll', 'rud', 'stallAmt', 'buffet', 'psiRate', 'TmD', 'thrFrac', 'gsMs', 'track', 'iasAcc', 'trend', 'aProt', 'aStall', 'beta', 'slip', 'mass'];
  const MORE = {
    clk: () => (FG.ui && FG.ui.time != null ? FG.ui.time : G.state.time),
    swP: () => s.sway && s.sway.p, swR: () => s.sway && s.sway.r,
    n1a: () => s.n1[0], n1b: () => s.n1[1], n1c: () => s.n1[2], n1d: () => s.n1[3],
    tHdg: () => s.tumble && s.tumble.hdg, tPitch: () => s.tumble && s.tumble.pitch, tBank: () => s.tumble && s.tumble.bank,
    wHdg: () => s.wreck && s.wreck.hdg, wPitch: () => s.wreck && s.wreck.pitch, wBank: () => s.wreck && s.wreck.bank, wV: () => s.wreck && s.wreck.v,
    cBank: () => FM() && FM().cmd && FM().cmd.bank, cGamma: () => FM() && FM().cmd && FM().cmd.gamma,
  };
  const COLS = ['t', ...OWN, ...Object.keys(MORE)];
  const WIDE = new Set(['t', 'lat', 'lon', 'clk']); // (64 bits: a place on the Earth to the millimetre)
  const TURN = new Set(['psi', 'track', 'phi', 'tHdg', 'tBank', 'wHdg']); // (the short way round)
  const ROUND = new Set(['lat', 'lon', 'h', 'psi', 'theta', 'phi']); // (a smooth curve through the samples, not a straight line)
  const room = (k, n) => (WIDE.has(k) ? new Float64Array(n) : new Float32Array(n));

  // ---------- what changes now and then ----------
  const NOW = ['onGround', 'landed', 'gearDown', 'conf', 'armed', 'parking', 'afloor', 'tail', 'stalled', 'limiter', 'athr', 'spdSel', 'machSel', 'athrMode',
    'lvrClb', 'deep', 'belly', 'gone', 'crashed', 'impact', 'mode', 'dive', 'wingSt', 'ailAuth'];
  const copy = (x) => (x && typeof x === 'object' ? structuredClone(x) : x);
  // What changed from a to b (undefined: nothing): { $: value } in its place, else an object of what changed inside it.
  function diff(a, b) {
    if (a === b) return undefined;
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= Math.max(1e-3, Math.abs(a) * 2e-5) || (a !== a && b !== b) ? undefined : { $: b };
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b) || (Array.isArray(a) && a.length !== b.length)) return { $: copy(b) };
    let out;
    for (const k of Object.keys(b)) { if (typeof b[k] === 'function') continue; const d = diff(a[k], b[k]); if (d) (out = out || {})[k] = d; }
    for (const k of Object.keys(a)) if (!(k in b)) (out = out || {})[k] = { $x: 1 };
    return out;
  }
  function patch(a, d) {
    if ('$' in d) return d.$;
    const o = Array.isArray(a) ? a.slice() : { ...a };
    for (const k of Object.keys(d)) if (d[k].$x) delete o[k]; else o[k] = patch(o[k], d[k]);
    return o;
  }

  // ---------- recording ----------
  let live = null; // the flight being flown
  const ms = (r) => r.time * 1000;
  function begin(opts) {
    const own = opts.plane ? G.plane(opts.plane.id) : null, l = FG.livery(own);
    const F = FM();
    live = {
      v: FORMAT, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), type: s.type, mode: s.mode, hideId: s.hideId,
      from: opts.mode === 'runway' && opts.end ? opts.end.code : null, rw: opts.end ? opts.end.name : null, to: opts.mode === 'final' && opts.end ? opts.end.code : opts.to || null,
      livery: l ? { ...l } : null, mission: null, time: 0, n: 0, cols: {}, cap: 1024, brk: new Uint8Array(1024),
      slow: [], events: [], pieces: [], blasts: [], debris: [], msgs: [], says: [],
      // (while recording)
      tree: null, slowAt: -9, sysAt: -9, fullAt: -99, was: null, warnT: {}, seen: new WeakSet(), after: 0, still: 0, moved: false, marks: { lat: F && F.latAt, vert: F && F.vertAt, latT: 0, vertT: 0 },
    };
    for (const k of COLS) live.cols[k] = room(k, live.cap);
  }
  // Every frame of flying (src/pilot.js step), dt seconds of it.
  function rec(dt) {
    const r = live;
    if (!r) return;
    if (s.crashed) { r.after += dt; if (r.after > AFTER) return; }
    // (standing still with the levers back: a while of it is enough)
    if (s.onGround && !s.crashed && s.V < 0.3 && s.lever < 0.05 && !s.pieces.length) { r.still += dt; if (r.still > STILL) return; } else r.still = 0;
    if (s.V > 12) r.moved = true;
    r.time += dt;
    const brk = edges(r), last = r.n ? r.cols.t[r.n - 1] : -9;
    if (brk || r.time - last >= rate()) sample(r, brk);
    if (brk || r.time - r.slowAt >= 0.5) slowly(r);
    // (over: kept now, whatever happens to the page)
    if (!r.keptEnd && (r.after > 6 || (s.landed && r.still > 3))) { r.keptEnd = true; keep(r); }
  }
  function rate() {
    if (s.crashed || s.tumble || s.pieces.length || s.stalled || s.rough > 0) return 1 / 12;
    if (s.onGround) return s.V > 1 ? 1 / 12 : 1 / 3;
    const a = A.agl();
    if (a < 500 || Math.abs(s.p || 0) > 1.5 || Math.abs(s.psiRate || 0) > 2 || Math.abs((s.load || 1) - 1 / Math.max(0.2, Math.cos(s.phi * DEG))) > 0.12) return 1 / 12;
    return a < 3000 ? 1 / 6 : 1 / 2;
  }
  function sample(r, brk) {
    if (r.n >= r.cap) {
      r.cap *= 2;
      for (const k of COLS) { const c = room(k, r.cap); c.set(r.cols[k]); r.cols[k] = c; }
      const b = new Uint8Array(r.cap); b.set(r.brk); r.brk = b;
    }
    const i = r.n++, num = (x) => (typeof x === 'number' ? x : x === true ? 1 : NaN);
    r.cols.t[i] = r.time;
    r.brk[i] = brk ? 1 : 0;
    for (const k of OWN) r.cols[k][i] = num(s[k]);
    for (const k of Object.keys(MORE)) r.cols[k][i] = num(MORE[k]());
    // the parts falling away
    for (const q of s.pieces) {
      let p = r.pieces.find((x) => x.id === q.id);
      if (!p) {
        const at = P.pose();
        p = { id: q.id, part: copy(q.part), h0: q.h0, g0: q.g0, t0: r.time, age0: q.age, at: { lat: at.lat, lon: at.lon, altMSL: at.altMSL, heading: at.heading, pitch: at.pitch, bank: at.bank, belly: at.belly }, rows: [], rest: false };
        r.pieces.push(p);
      }
      if (p.rest) continue;
      p.rows.push(r.time, ...q.d, ...q.rot, q.burn || 0, q.fire || 0);
      p.rest = !!q.rest && !(q.fire > 0);
    }
    // the fires and the fragments of a crash
    for (const [list, into] of [[G.blasts, r.blasts], [G.debris, r.debris]]) {
      for (const b of list || []) if (b.id === 'fly' && !r.seen.has(b)) { r.seen.add(b); into.push({ t: r.time, b: copy(b) }); }
    }
  }
  function slowly(r) {
    r.slowAt = r.time;
    const n = {}, d = s.dmg, F = FM(), sys = SY(), m = r.marks;
    if (!r.mission && FG.missions && FG.missions.run && FG.missions.run.startAt === s.startAt) r.mission = missionOf();
    for (const k of NOW) n[k] = s[k] === undefined ? null : s[k];
    n.dmg = { cut: d.cut, elev: d.elev, elevOff: d.elevOff, rud: d.rud, engOut: d.engOut, body: d.body, pod: d.pod, leak: d.leak };
    n.warn = s.warn || [];
    n.wind = s.wind ? { from: s.wind.from, kt: s.wind.kt, gusty: !!s.wind.gusty } : null;
    // (the moments that are kept by the browser's clock: by the recording's)
    if (s.touch && r.touchAt !== s.touch.at) { r.touchAt = s.touch.at; r.touchT = ms(r); }
    n.touch = s.touch ? { fpm: s.touch.fpm, rating: s.touch.rating, on: s.touch.on, kt: s.touch.kt, crab: s.touch.crab, at: r.touchT } : null;
    if (s.burnAt && r.burnT == null) r.burnT = ms(r);
    n.burnAt = s.burnAt ? r.burnT : null;
    n.fire = s.wreck ? s.wreck.fire : 0;
    n.winds = G.state.winds || []; n.areas = G.state.wxAreas || [];
    const now = { n, S: r.tree ? r.tree.S : null, F: null };
    if (sys && (r.time - r.sysAt >= 1 || !now.S)) { r.sysAt = r.time; now.S = sys.S; }
    if (F) {
      const { msgs, cmd, ...f } = F;
      if (F.latAt !== m.lat) { m.lat = F.latAt; m.latT = ms(r); }
      if (F.vertAt !== m.vert) { m.vert = F.vertAt; m.vertT = ms(r); }
      now.F = { ...f, latAt: m.latT, vertAt: m.vertT };
    }
    const c = r.tree ? diff(r.tree, now) : { $: copy(now) };
    if (c) r.tree = patch(r.tree, c);
    if (r.time - r.fullAt >= FULL || !r.slow.length) { r.fullAt = r.time; r.slow.push({ t: r.time, full: r.tree }); } else if (c) r.slow.push({ t: r.time, c });
  }

  // ---------- what happened ----------
  // An event for the timeline: its kind (ICON), what it says; o.minor: a small mark only.
  function event(k, text, o = {}) {
    if (!live || s.rp) return;
    live.events.push({ t: live.time, k, text, ...o });
    if (k === 'done' || k === 'fail') { live.keptEnd = true; keep(live); }
  }
  const tidy = (w) => { const t = w.split(/ — |: | \(/)[0].replace(/ [\d.]+ g$/, '').replace(/^ENG /, 'ENGINE ').replace(/[^\w' /.]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
  // Compares the flight with the frame before. True where it broke with it: no smooth curve across that.
  function edges(r) {
    const F = FM(), d = s.dmg, b = r.was;
    const n = { air: !s.onGround, crashed: !!s.crashed, touch: s.touch ? s.touch.at : 0, gear: !!s.gearDown, conf: s.conf, rev: s.lever < 0, sb: s.sb > 0, ap: !!(F && F.on && (F.ap1 || F.ap2)), tumble: !!s.tumble,
      cut0: d.cut[0], cut1: d.cut[1], elev: d.elev, rud: d.rud, lim: s.limiter, stop: s.onGround && s.landed && s.V < 1 };
    r.was = n;
    if (!b && r.again) { r.again = false; return true; }
    if (!b) { event('start', { runway: 'On the runway', final: 'On final' }[s.mode] || 'In the air'); return true; }
    const lately = (k, sec) => r.events.some((e) => e.k === k && r.time - e.t < sec);
    if (n.crashed && !b.crashed) { const why = String(s.crashed).split(': ')[0]; event('crash', `Crash: ${why.charAt(0).toLowerCase()}${why.slice(1)}`); }
    else if (n.touch !== b.touch && s.touch) {
      if (lately('touch', 6)) event('touch', `Bounced, ${Math.abs(s.touch.fpm)} ft/min`, { minor: true, bounce: true });
      else event('touch', `Touchdown, ${Math.abs(s.touch.fpm)} ft/min`, { fpm: s.touch.fpm, rating: s.touch.rating, kt: s.touch.kt });
    } else if (n.air && !b.air && !n.crashed && !n.tumble && !lately('touch', 6)) event('lift', `Lift-off, ${Math.round(A.ias())} kt`);
    if (!n.crashed) {
      if (n.gear !== b.gear && s.spec.gear !== 'fixed') event('gear', n.gear ? 'Gear down' : 'Gear up');
      if (n.conf !== b.conf) event('flaps', `Flaps ${P.confs()[n.conf].name}`, { minor: true });
      if (n.ap !== b.ap) event('ap', n.ap ? 'Autopilot on' : 'Autopilot off', { minor: !n.ap });
      if (n.rev && !b.rev) event('rev', 'Reverse thrust', { minor: true });
      if (n.sb && !b.sb && n.air && !lately('brake', 20)) event('brake', 'Speed brakes', { minor: true });
      if (n.lim !== b.lim && s.spec.prot) event('law', n.lim ? 'Limiter on' : 'Limiter off', { minor: true });
      if (n.stop && !b.stop) event('stop', 'Stopped', { minor: true });
      if (n.tumble && !b.tumble) event('damage', 'Out of control');
    }
    if (!n.crashed || !b.crashed) for (const [k, i] of [['cut0', 'left'], ['cut1', 'right']]) if (n[k] && n[k] !== b[k] && !n.crashed) event('damage', n[k] <= 0.55 ? `The ${i} wing broke off` : `The ${i} wing tip broke off`);
    if (!n.crashed && n.elev !== b.elev && n.elev) event('damage', n.elev === 2 ? 'The elevators broke off' : 'The elevator jammed');
    if (!n.crashed && n.rud && !b.rud) event('damage', 'The rudder broke off');
    for (const [w, lvl] of n.crashed ? [] : s.warn || []) {
      if (/LOST|F\/CTL|OUT OF CONTROL|TRANSIT/.test(w) || !(lvl === 'red' || /^ENG \d.* FAIL/.test(w))) continue;
      const t = tidy(w), at = r.warnT[t];
      if (at == null || r.time - at > 25) event('warn', t);
      r.warnT[t] = r.time;
    }
    return n.crashed !== b.crashed || n.air !== b.air || n.tumble !== b.tumble;
  }
  function said(text, level, len) { if (live && !s.rp && s.active) live.msgs.push({ t: live.time, text, level, ms: len }); }
  function spoke(text) { if (live && !s.rp && s.active) live.says.push({ t: live.time, text }); }

  // Back to a checkpoint: this try is kept on its own where it came to something, and the recording goes on from there.
  function back(t) {
    const r = live;
    if (!r || t == null) return;
    if (r.events.some((e) => e.t > t && (e.k === 'crash' || e.k === 'touch'))) keep(r);
    r.id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; r.at = Date.now();
    let n = 0;
    while (n < r.n && r.cols.t[n] <= t) n++;
    r.n = Math.max(1, n);
    r.time = Math.min(r.time, t);
    r.slow = r.slow.filter((x, i) => !i || x.t <= t);
    r.tree = treeAt(r, t); r.slowAt = r.sysAt = -9; r.fullAt = Math.max(...r.slow.filter((x) => x.full).map((x) => x.t));
    for (const k of ['events', 'blasts', 'debris', 'msgs', 'says']) r[k] = r[k].filter((x) => x.t <= t);
    r.pieces = r.pieces.filter((p) => p.t0 <= t);
    for (const p of r.pieces) { let k = p.rows.length; while (k > ROW && p.rows[k - ROW] > t) k -= ROW; p.rows.length = k; p.rest = false; }
    Object.assign(r, { was: null, again: true, warnT: {}, after: 0, still: 0, burnT: null, keptEnd: false });
  }

  // ---------- keeping them ----------
  // 'replay:data:<id>' the recording, 'replay:about:<id>' what the list says of it, 'replay:mark:<id>' what the player did
  // with it (saved, its own name). Nothing has to be read before a flight is written, so it is safe at once.
  const DATA = 'replay:data:', ABOUT = 'replay:about:', MARK = 'replay:mark:';
  const changed = (ok) => { window.dispatchEvent(new Event('fg-flights')); return ok; };
  const list = () => Promise.all([FG.idb.all(ABOUT), FG.idb.all(MARK)]).then(([a, m]) => Object.values(a).map((x) => ({ ...x, ...m[MARK + x.id] })).sort((x, y) => y.at - x.at));
  const mark = (id, o) => FG.idb.get(MARK + id).then((m) => FG.idb.setAll({ [MARK + id]: { ...m, ...o } })).then(changed);
  // (the oldest that nobody saved make room)
  const prune = () => list().then((l) => { const old = l.filter((x) => !x.saved).slice(KEEP); return old.length ? FG.idb.setAll({}, old.flatMap((x) => [DATA + x.id, ABOUT + x.id, MARK + x.id])).then(changed) : null; });
  const city = (code) => { const a = G.airportByCode[code]; return a ? a.city || a.name : code; };
  function nearest(lat, lon) {
    let best = null, d0 = 6;
    for (const a of Object.values(G.airportByCode)) {
      if (Math.abs(a.lat - lat) > 0.08 || Math.abs(wrap180(a.lon - lon)) > 0.3) continue;
      const d = G.distanceKm(a, { lat, lon }) - (a.size || 0) * 0.3;
      if (d < d0) { d0 = d; best = a; }
    }
    return best;
  }
  // What the list says about a flight.
  function describe(r) {
    const c = r.cols, n = r.n, td = r.events.filter((e) => e.k === 'touch' && !e.minor).pop(), crash = r.events.find((e) => e.k === 'crash');
    let top = 0, low = Infinity, high = -Infinity, km = 0;
    for (let i = 0; i < n; i++) { const a = c.h[i]; top = Math.max(top, a); high = Math.max(high, a); low = Math.min(low, c.groundH[i], a); if (i && i % 4 === 0) km += G.distanceKm({ lat: c.lat[i - 4], lon: c.lon[i - 4] }, { lat: c.lat[i], lon: c.lon[i] }); }
    let to = null;
    if (td && !crash) { const i = find(r, td.t); to = nearest(c.lat[i], c.lon[i]); }
    const m = r.mission && FG.missions && (r.mission.job || FG.missions.find(r.mission.id));
    const name = m ? m.name : r.mode === 'final' ? `Approach to ${city(r.to)}` : r.from ? (to ? (to.code === r.from ? `Round trip from ${city(r.from)}` : `${city(r.from)} to ${city(to.code)}`) : r.to && r.to !== r.from ? `${city(r.from)} towards ${city(r.to)}` : `From ${city(r.from)}`)
      : to ? `In the air to ${city(to.code)}` : 'From the air';
    const line = [];
    for (let k = 0; k < 60; k++) line.push(Math.round(((c.h[find(r, (k / 59) * r.time)] - low) / Math.max(150, high - low)) * 100) / 100);
    const md = r.events.find((e) => e.k === 'done');
    return { id: r.id, v: r.v, at: r.at, type: r.type, name, mission: r.mission ? r.mission.id : null, stars: md ? md.stars : null, dur: Math.round(r.time), topFt: Math.round(top / FT), km: Math.round(km), line,
      livery: r.livery ? r.livery.id : null, touch: td ? { fpm: Math.abs(td.fpm), rating: td.rating } : null, crash: crash ? crash.text : null };
  }
  function pack(r) {
    const cols = {};
    for (const k of COLS) cols[k] = r.cols[k].slice(0, r.n);
    const { id, v, at, type, mode, hideId, from, rw, to, livery, mission, time, n } = r;
    return { id, v, at, type, mode, hideId, from, rw, to, livery, mission, time, n, cols, brk: r.brk.slice(0, r.n), slow: r.slow.slice(), events: r.events.slice(), pieces: copy(r.pieces), blasts: r.blasts.slice(), debris: r.debris.slice(), msgs: r.msgs.slice(), says: r.says.slice() };
  }
  // Keep a flight (again, when it has gone on since). saved: for good. Resolves to whether the browser took it.
  function keep(r, saved) {
    if (!saved && (r.time < LEAST || !r.moved)) return Promise.resolve(false);
    if (r.mission && r.mission.endH == null && FG.missions.run && FG.missions.run.end) r.mission.endH = FG.missions.run.end.h;
    const id = r.id;
    return FG.idb.setAll({ [DATA + id]: pack(r), [ABOUT + id]: describe(r) }).then((ok) => (ok && saved ? mark(id, { saved: true }) : ok)).then((ok) => { changed(ok); prune(); return ok; });
  }
  const save = (id, on) => { if (on && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); return mark(id, { saved: !!on }); };
  const rename = (id, name) => (name.trim() ? mark(id, { name: name.trim().slice(0, 60), own: true }) : Promise.resolve(false));
  const remove = (id) => FG.idb.setAll({}, [DATA + id, ABOUT + id, MARK + id]).then(changed);
  // The flight is over (src/pilot.js: left, or another begins).
  function end() { if (R) close(true); if (live) keep(live); live = null; }
  // (the page goes away in the middle of one: what there is of it)
  let keptAt = 0;
  document.addEventListener('visibilitychange', () => { if (document.hidden && live && !R && live.time - keptAt > 5) { keptAt = live.time; keep(live); } });

  // ---------- any moment of it ----------
  // The sample at or before t.
  function find(r, t) {
    const c = r.cols.t;
    let a = 0, b = r.n - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (c[m] <= t) a = m; else b = m - 1; }
    return a;
  }
  // A curve between samples i and i + 1 (u 0…1): smooth through its neighbours, or straight.
  function value(r, k, i, u) {
    const c = r.cols[k], a = c[i], last = r.n - 1;
    if (i >= last) return a;
    let b = c[i + 1];
    if (a !== a || b !== b) return u < 0.5 || b !== b ? a : b;
    const near = TURN.has(k) || k === 'lon' ? (x) => a + wrap180(x - a) : (x) => x;
    b = near(b);
    if (!ROUND.has(k) || r.brk[i] || r.brk[i + 1]) return a + (b - a) * u;
    const t = r.cols.t, h = t[i + 1] - t[i];
    if (!(h > 0)) return b;
    const p = i > 0 ? near(c[i - 1]) : a, q = i + 2 <= last ? near(c[i + 2]) : b;
    const ma = i > 0 ? (b - p) / (t[i + 1] - t[i - 1]) : (b - a) / h, mb = i + 2 <= last ? (q - a) / (t[i + 2] - t[i]) : (b - a) / h;
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * h * ma + (3 * u2 - 2 * u3) * b + (u3 - u2) * h * mb;
  }
  function treeAt(r, t, from) {
    const l = r.slow;
    let i = from ? from.i : -1, tree = from ? from.tree : null;
    if (!from || i < 0 || l[i].t > t) { i = 0; for (let k = 0; k < l.length && l[k].t <= t; k++) if (l[k].full) i = k; tree = l[i].full; }
    while (i + 1 < l.length && l[i + 1].t <= t) { i++; tree = l[i].full || patch(tree, l[i].c); }
    if (from) { from.i = i; from.tree = tree; }
    return tree;
  }
  const ROW = 9; // (a piece's row: t, d × 3, rot × 3, burn, fire)
  function pieceAt(p, t) {
    const w = p.rows, n = w.length / ROW;
    if (t < p.t0 || !n) return null;
    let k = 0, b = n - 1;
    while (k < b) { const m = (k + b + 1) >> 1; if (w[m * ROW] <= t) k = m; else b = m - 1; }
    const i = k * ROW, j = Math.min(n - 1, k + 1) * ROW, u = j > i ? clamp((t - w[i]) / Math.max(1e-6, w[j] - w[i]), 0, 1) : 0, g = (o) => w[i + o] + (w[j + o] - w[i + o]) * u;
    return { id: `r${p.id}`, part: p.part, at: p.at, h0: p.h0, g0: p.g0, d: [g(1), g(2), g(3)], rot: [g(4), g(5), g(6)], burn: g(7), fire: k === n - 1 ? 0 : g(8), age: p.age0 + t - p.t0 };
  }

  // ---------- playing ----------
  let R = null; // the replay being watched (src/pilot.js has it as s.rp)
  const SEEN = ['chase', 'cockpit', 'wing', 'flyby', 'spot', 'auto'];

  // The flight under way, watched again from the start or its last seconds.
  function watch(o = {}) {
    if (R || !live || live.n < 2 || !s.active || s.loading) return false;
    return open(live, { ...o, t: o.t != null ? o.t : s.crashed ? Math.max(0, live.time - Math.min(live.time, live.after + 20)) : 0 });
  }
  // A kept one.
  async function play(id) {
    const r = await FG.idb.get(DATA + id);
    if (!r || r.v !== FORMAT || !P.types[r.type] || !(r.n > 1)) { if (FG.ui && FG.ui.toast) FG.ui.toast(r ? 'This flight was recorded by another version of the game and cannot be played.' : 'This flight is not there any more.', true); return false; }
    if (P.active) return false;
    return open(r, { t: 0 });
  }
  function open(r, o) {
    const v = FG.view3d;
    if (!v) return false;
    const plane = r.hideId != null ? G.plane(r.hideId) : null;
    R = { r, t: clamp(o.t || 0, 0, r.time), playing: true, speed: 1, cam: 'chase', auto: false, inst: false, held: false, drag: false, at: performance.now(), saidT: o.t || 0, quietTill: 0, cutAt: 0,
      seek: { i: -1, tree: null }, tree: null, step, clock: () => R.t * 1000, hold, inset, ahead, spot, blasts: r.blasts.map((x) => ({ t: x.t, b: { ...x.b } })), debris: r.debris.map((x) => ({ t: x.t, b: { ...x.b } })), saved: null };
    R.back = { winds: G.state.winds, areas: G.state.wxAreas, blasts: G.blasts.filter((b) => b.id === 'fly'), debris: G.debris, livery: FG.flySelect ? FG.flySelect.wears : null };
    R.was = P.replayEnter(R, r.type, { plane: plane && plane.type === r.type ? plane : null });
    if (FG.flySelect && !s.hideId) FG.flySelect.livery((r.livery && FG.liveries.find(r.livery.id)) || r.livery);
    if (FG.missions && FG.missions.show) R.back.mission = FG.missions.show(r.mission) || null;
    if (!v.on) v.setOn(true);
    R.spots = spots(r);
    R.cuts = cuts(r);
    document.body.classList.add('replaying');
    build();
    camera('chase');
    if (v.orbit) { v.orbit.yaw = 25; v.orbit.pitch = 74; }
    v.followStart = true; // (as close as at the start of a flight)
    place(R.t, true);
    list().then((l) => { const x = l.find((y) => y.id === r.id); if (R && R.r === r) { R.saved = !!(x && x.saved); R.title = x && x.own ? x.name : null; paint(); } });
    return true;
  }
  // (the mission being flown, for the recording: its gates as they stand in the world)
  const missionOf = () => { const m = FG.missions.run; return { id: m.m.id, job: FG.missions.list.includes(m.m) ? null : JSON.parse(JSON.stringify(m.m)), endH: m.end && m.end.h, gates: m.gates.map((g) => ({ ...g, hit: false, gone: false })) }; };
  // Out of it: the flight under way as it was (its menu open, so that it waits), or the list again.
  function close(quiet) {
    const x = R;
    if (!x) return;
    R = null;
    G.replayTime = null;
    G.state.winds = x.back.winds; G.state.wxAreas = x.back.areas;
    fires([]); G.blasts.push(...x.back.blasts); G.debris = x.back.debris;
    if (FG.missions && FG.missions.show) FG.missions.show(null, x.back.mission);
    if (FG.flySelect) FG.flySelect.livery(x.back.livery);
    document.body.classList.remove('replaying');
    if (ui) { ui.remove(); ui = null; }
    window.removeEventListener('resize', layout);
    P.replayLeave(x.was);
    FG.view3d.pilotJump();
    if (quiet) return;
    if (!x.was) { if (FG.flights) FG.flights.open({ id: x.r.id }); }
    else if (!s.crashed && !s.paused) P.menu(true);
  }
  const drop = () => close(true);
  const fires = (l) => { for (let i = G.blasts.length - 1; i >= 0; i--) if (G.blasts[i].id === 'fly') G.blasts.splice(i, 1); G.blasts.push(...l); };

  // Each frame (src/pilot.js step).
  function step() {
    const now = performance.now(), dt = R.held || R.drag ? 0 : Math.min(0.25, (now - R.at) / 1000);
    R.at = now;
    if (R.playing && dt > 0) {
      R.t += dt * R.speed;
      if (R.t >= R.r.time) { R.t = R.r.time; R.playing = false; paint(); }
    }
    place(R.t);
    if (R.auto) direct(now);
    tick(now);
  }
  function hold(on) { if (!R) return; R.held = on; R.at = performance.now(); s.paused = on || !R.playing; }
  // The flight as it was at t seconds.
  function place(t, jumped) {
    const r = R.r, i = find(r, t), c = r.cols.t, u = i + 1 < r.n ? clamp((t - c[i]) / Math.max(1e-6, c[i + 1] - c[i]), 0, 1) : 0;
    const get = (k) => { const x = value(r, k, i, u); return x === x ? x : null; };
    for (const k of OWN) s[k] = get(k);
    s.lon = wrap180(s.lon); s.psi = ((s.psi % 360) + 360) % 360;
    const tree = treeAt(r, t, R.seek), n = tree.n;
    if (tree !== R.tree) { R.tree = tree; branch(tree, t); }
    // (the curve through a touchdown may dip a hand's breadth into the runway)
    if (n.onGround && !n.crashed) s.h = Math.max(s.h, s.groundH); else if (!n.crashed && s.h < s.groundH && s.h > s.groundH - 3) s.h = s.groundH;
    s.sway = { p: get('swP') || 0, pv: 0, r: get('swR') || 0, rv: 0 };
    s.n1 = ['n1a', 'n1b', 'n1c', 'n1d'].slice(0, s.spec.engines).map((k) => get(k) || 0);
    const th = get('tHdg'), wh = get('wHdg');
    s.tumble = th != null && !n.crashed ? { hdg: th, pitch: get('tPitch'), bank: get('tBank') } : null;
    s.wreck = wh != null && n.crashed ? { hdg: wh, pitch: get('wPitch'), bank: get('wBank'), v: get('wV'), fire: n.fire || 0, side: 1 } : null;
    s.touch = n.touch && n.touch.at <= t * 1000 + 500 ? { ...n.touch, charmAge: Math.max(0, t - n.touch.at / 1000) } : null;
    s.burnAt = n.burnAt;
    const F = FM();
    if (F && n) F.cmd = { bank: get('cBank'), gamma: get('cGamma') };
    s.pieces = r.pieces.map((p) => pieceAt(p, t)).filter(Boolean);
    fires(R.blasts.filter((x) => t >= x.t && t < x.t + (x.b.secs || 24)).slice(-8).map((x) => { x.b.clock = t - x.t; return x.b; }));
    G.debris = (G.debris || []).filter((b) => b.id !== 'fly').concat(R.debris.filter((x) => t >= x.t).map((x) => { x.b.clock = t - x.t; return x.b; }));
    s.msgs = r.msgs.filter((m) => m.t <= t && t < m.t + m.ms / 1000).slice(-4).map((m) => ({ text: m.text, level: m.level, until: (m.t + m.ms / 1000) * 1000 }));
    G.replayTime = get('clk');
    // the gates flown through by then
    const run = FG.missions && FG.missions.run;
    if (run && run.replay) { const by = r.events.filter((e) => e.k === 'gate' && e.t <= t); run.next = by.length; run.gates.forEach((g, k) => { const e = by.find((x) => x.gate === k); g.gone = !!e; g.hit = !!e && !e.minor; }); }
    // the sounds: about at the speed they were made; none while it jumps about
    const now = performance.now();
    if (jumped || Math.abs(t - R.lastT) > Math.max(1, R.speed * 0.6)) { R.quietTill = now + 300; R.saidT = t; FG.view3d.pilotJump(); FG.view3d.flyby = null; }
    R.lastT = t;
    s.paused = !R.playing || R.held;
    s.quiet = R.speed < 0.5 || R.speed > 2 || now < R.quietTill || R.drag;
    if (!s.paused && !s.quiet) for (const x of r.says) if (x.t > R.saidT && x.t <= t) A.speak(x.text);
    R.saidT = t;
  }
  function branch(tree, t) {
    const n = tree.n;
    for (const k of NOW) s[k] = n[k];
    s.dmg = { ...s.dmg, ...n.dmg };
    s.warn = n.warn; s.wind = n.wind;
    G.state.winds = n.winds; G.state.wxAreas = n.areas;
    if (tree.S && tree.S !== R.S && FG.systems && FG.systems.restore) { R.S = tree.S; FG.systems.restore({ ...tree.S, startAt: s.startAt }); }
    const F = FM();
    if (F && tree.F && tree.F !== R.F) {
      R.F = tree.F;
      const { plan, ...f } = tree.F, ago = (x) => performance.now() - Math.max(0, t * 1000 - (x || 0));
      F.plan = plan ? copy(plan) : null;
      FG.fmgc.restore({ ...f, latAt: ago(f.latAt), vertAt: ago(f.vertAt), planActive: null });
    }
  }

  // ---------- the cameras ----------
  // Where the plane will be `km` on (js/view3d.js: the fly-by camera waits there), or at the end.
  function ahead(km) {
    const r = R.r, c = r.cols;
    let i = find(r, R.t), from = { lat: s.lat, lon: s.lon }, d = 0;
    while (i < r.n - 1 && d < km) { i++; const p = { lat: c.lat[i], lon: c.lon[i] }; d += G.distanceKm(from, p); from = p; }
    return { lat: c.lat[i], lon: c.lon[i], altMSL: c.h[i], altM: Math.max(0, c.h[i] - c.groundH[i]), heading: c.psi[i] };
  }
  // The places to watch from beside the runway: a little on from each lift-off and touchdown, and beside a crash.
  function spots(r) {
    return r.events.filter((e) => e.k === 'lift' || (e.k === 'touch' && !e.minor) || e.k === 'crash').map((e) => {
      const i = find(r, e.t), c = r.cols, len = 40;
      const [on, off] = e.k === 'crash' ? [60, 230] : e.k === 'lift' ? [260, 150 + len] : [320, 130 + len];
      const [a, b] = A.offset(c.lat[i], c.lon[i], c.psi[i], on), [lat, lon] = A.offset(a, b, c.psi[i] + 90, off);
      return { t: e.t, k: e.k, lat, lon, up: 9 };
    });
  }
  function spot() {
    let best = null;
    for (const p of R.spots) if (!best || Math.abs(p.t - R.t) < Math.abs(best.t - R.t)) best = p;
    return best && Math.abs(best.t - R.t) < 150 && G.distanceKm(best, s) < 13 ? best : null;
  }
  // The cameras "Auto" picks: each lift-off and landing from beside the runway, a landing's last miles from the cockpit,
  // a crash from behind, and in between one after the other.
  function cuts(r) {
    const out = [], fixed = [];
    for (const e of r.events) {
      if (e.k === 'lift') fixed.push([e.t - 9, e.t + 9, 'spot'], [e.t + 9, e.t + 24, 'chase']);
      if (e.k === 'touch' && !e.minor) fixed.push([e.t - 34, e.t - 13, 'cockpit'], [e.t - 13, e.t + 8, 'spot'], [e.t + 8, e.t + 24, 'chase']);
      if (e.k === 'crash') fixed.push([e.t - 14, e.t + 9, 'chase'], [e.t + 9, r.time + 1, 'spot']);
    }
    const turn = ['chase', 'wing', 'flyby', 'cockpit', 'wing2', 'flyby'];
    let t = 0, k = 0;
    while (t < r.time) {
      const f = fixed.filter((x) => x[0] <= t && t < x[1]).pop();
      if (f) { const over = fixed.filter((x) => x[0] > t && x[0] < f[1] && fixed.indexOf(x) > fixed.indexOf(f)).map((x) => x[0]); const to = Math.min(f[1], ...over); out.push({ t, cam: f[2] }); t = to; continue; }
      const next = Math.min(r.time, ...fixed.map((x) => x[0]).filter((x) => x > t));
      const len = next - t < 26 ? next - t : 17;
      out.push({ t, cam: turn[k++ % turn.length] });
      t += len;
    }
    return out;
  }
  function direct(now) {
    let cut = R.cuts[0];
    for (const x of R.cuts) if (x.t <= R.t) cut = x; else break;
    if (!cut || cut === R.cut || (now - R.cutAt < 3500 && R.cut && !R.drag)) return;
    R.cut = cut; R.cutAt = now;
    look(cut.cam);
  }
  function look(cam) {
    s.cam = cam === 'wing2' ? 'wing' : cam;
    FG.view3d.pilotCam(cam);
  }
  // One of SEEN; the wing again: the other wing.
  function camera(cam) {
    R.auto = cam === 'auto';
    R.cut = null; R.cutAt = 0;
    if (cam === 'auto') direct(performance.now()); else look(cam === 'wing' && R.cam === 'wing' && s.cam === 'wing' ? 'wing2' : cam);
    R.cam = cam;
    paint();
  }

  // ---------- the timeline ----------
  const NAMES = { chase: 'Chase', cockpit: 'Cockpit', wing: 'Wing', flyby: 'Fly-by', spot: 'Runway', auto: 'Auto' };
  const TIPS = { chase: 'Behind the plane: drag to turn round it, scroll to zoom (V)', cockpit: 'From the captain\'s seat (O)', wing: 'From the wing; again: the other wing (N)', flyby: 'It flies past (B)', spot: 'From beside the runway with a long lens; away from one, the fly-by (T)', auto: 'Changes the camera by itself (A)' };
  // (drawn 16 × 16)
  const plane = 'M8 1.2c.7 0 1 .9 1 2v2.7l5.3 3.2v1.5L9 9.100v3l1.700 1.200v1L8 13.600l-2.700.700v-1L7 12.100v-3L1.700 10.600V9.100L7 5.900V3.200c0-1.100.300-2 1-2z';
  const ICON = {
    lift: `<path transform="rotate(48 8 8)" d="${plane}"/>`,
    touch: `<path transform="translate(0 -1.200) rotate(112 8 8)" d="${plane}"/><path d="M2 14.200h12v1.300H2z"/>`,
    gear: '<path d="M7.300 1h1.400v7.200H7.300z"/><path fill-rule="evenodd" d="M8 7.300a3.700 3.700 0 1 1 0 7.400 3.700 3.700 0 0 1 0-7.400zm0 2.300a1.400 1.400 0 1 0 0 2.800 1.400 1.400 0 0 0 0-2.800z"/>',
    ap: '<path fill-rule="evenodd" d="M8 1.500a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13zm0 1.600a4.900 4.900 0 1 0 0 9.800 4.900 4.900 0 0 0 0-9.800z"/><path d="M7.200 4.500h1.600v3.200l2.500 1.500-.8 1.300-3.300-2z"/>',
    warn: '<path fill-rule="evenodd" d="M8 1.500 15 14H1zM7.200 6v4h1.600V6zm0 5v1.600h1.600V11z"/>',
    damage: '<path d="M1.500 9.500 6.300 6l1.200 1.700-1 1.300.800 1.200-5.200 1.300zM14.500 4.500 9.400 5.300l-.9 1.500 1.100 1-.7 1.700 5.600-3z"/>',
    crash: '<path d="m8 .800 1.600 3.900L13.200 2.500l-1 4 3.700 1.100-3.500 2 2.200 3.500-4-.9L9.500 16 7.700 12.500 4 15l.700-4.300L.500 10l3.700-2-2.700-3.500 4.300.6z"/>',
    gate: '<path fill-rule="evenodd" d="M8 1.500a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13zm0 2.200a4.300 4.300 0 1 0 0 8.600 4.300 4.300 0 0 0 0-8.600z"/>',
    done: '<path d="m8 1.200 2.100 4.300 4.700.7-3.400 3.300.8 4.700L8 12l-4.200 2.200.8-4.700L1.200 6.200l4.700-.7z"/>',
    fail: '<path d="m3.500 2 4.500 4.500L12.500 2 14 3.500 9.500 8l4.500 4.500-1.500 1.500L8 9.500 3.500 14 2 12.500 6.500 8 2 3.500z"/>',
  };
  const FIRST = ['crash', 'touch', 'lift', 'damage', 'done', 'fail', 'warn', 'gate', 'gear', 'ap']; // (which of them gets the room)
  const svg = (d) => `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">${d}</svg>`;
  const UI = {
    play: '<path d="M4 2.200v11.600L13.500 8z"/>', pause: '<path d="M3.500 2.500h3v11h-3zM9.500 2.500h3v11h-3z"/>', prev: '<path d="M2.500 2.500h2v11h-2zM13.500 2.500v11L5.500 8z"/>', next: '<path d="M11.500 2.500h2v11h-2zM2.500 2.500v11l8-5.500z"/>',
  };
  let ui = null, tickAt = 0, wide = 0;
  const $ = (q) => ui.querySelector(q);
  const inset = () => (ui && !ui.classList.contains('bare') ? ui.querySelector('.rp-bar').offsetHeight + 8 : 0);
  const big = () => R.r.events.filter((e) => !e.minor);
  function build() {
    const r = R.r;
    ui = document.createElement('div');
    ui.id = 'replay';
    const about = describe(r);
    ui.innerHTML = `
      <div class="rp-top"><div class="rp-what"><b></b><span></span></div><div class="rp-figs"></div></div>
      <button class="rp-close" data-rp="close">${R.was ? 'Back to the flight' : 'My flights'}</button>
      <div class="rp-now" aria-live="polite"></div>
      <div class="rp-bar">
        <div class="rp-line" role="slider" tabindex="0" aria-label="Moment of the flight" aria-valuemin="0" aria-valuemax="${Math.round(r.time)}">
          <div class="rp-evs"></div><div class="rp-track"><canvas></canvas><div class="rp-done"><canvas></canvas></div></div><div class="rp-head"></div><div class="rp-tip" hidden></div>
        </div>
        <div class="rp-row">
          <div class="rp-go"><button data-rp="prev" title="The event before ([)">${svg(UI.prev)}</button><button data-rp="back" class="rp-ten" title="10 seconds back (Shift ←)">−10</button>
            <button data-rp="play" class="rp-play" title="Play, pause (Space)"></button><button data-rp="fwd" class="rp-ten" title="10 seconds on (Shift →)">+10</button><button data-rp="next" title="The next event (])">${svg(UI.next)}</button>
            <span class="rp-time"><b></b> / ${clock(r.time)}</span></div>
          <div class="rp-seg rp-speeds" role="group" aria-label="Speed">${SPEEDS.map((x) => `<button data-speed="${x}" title="${x < 1 ? 'Slow motion' : 'Speed'} (↑ ↓)">${{ 0.25: '¼', 0.5: '½' }[x] || x}×</button>`).join('')}</div>
          <div class="rp-seg rp-cams" role="group" aria-label="Camera">${SEEN.map((x) => `<button data-cam="${x}" title="${TIPS[x]}">${NAMES[x]}</button>`).join('')}</div>
          <div class="rp-more"><button data-rp="one-speed" class="rp-one" title="Speed"></button><button data-rp="one-cam" class="rp-one" title="Camera"></button>
            <button data-rp="inst" title="Instruments (I)">Instruments</button><button data-rp="photo" title="Photo mode (F9)">Photo</button><button data-rp="save" title="Keep this flight for good (S)"></button></div>
        </div>
      </div>`;
    document.body.appendChild(ui);
    $('.rp-what b').textContent = about.name;
    $('.rp-what span').textContent = P.types[r.type].name;
    ui.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.ev) go(R.r.events[Number(b.dataset.ev)].t - 3, true);
      else if (b.dataset.speed) speed(Number(b.dataset.speed));
      else if (b.dataset.cam) camera(b.dataset.cam);
      else if (b.dataset.rp) press(b.dataset.rp);
      if (e.detail) b.blur(); // (clicked, not picked with the keyboard: Space is play and pause again)
    });
    // drag along the line
    const line = $('.rp-line');
    const at = (e) => { const q = $('.rp-track').getBoundingClientRect(); return clamp((e.clientX - q.left) / q.width, 0, 1) * R.r.time; };
    line.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || e.button) return;
      line.setPointerCapture(e.pointerId); R.drag = true; line.classList.add('drag'); R.t = at(e); tip(at(e)); e.preventDefault();
    });
    line.addEventListener('pointermove', (e) => {
      const b = e.target.closest('[data-ev]');
      if (R.drag) { R.t = at(e); tip(R.t); } else if (e.pointerType === 'mouse') tip(b ? R.r.events[Number(b.dataset.ev)].t : at(e), b && R.r.events[Number(b.dataset.ev)]);
    });
    const up = () => { if (!R || !R.drag) return; R.drag = false; line.classList.remove('drag'); R.quietTill = performance.now() + 300; tip(null); };
    line.addEventListener('pointerup', up); line.addEventListener('pointercancel', up);
    line.addEventListener('pointerleave', () => { if (!R || !R.drag) tip(null); });
    window.addEventListener('resize', layout);
    layout(); paint();
  }
  // The height flown along the line, over the ground; the marks of what happened, those too close together one above the other.
  function layout() {
    if (!ui || !R) return;
    const r = R.r, track = $('.rp-track'), w = track.clientWidth, h = track.clientHeight, dpr = window.devicePixelRatio || 1;
    wide = w;
    let low = Infinity, high = -Infinity;
    const top = [], bot = [];
    for (let x = 0; x <= w; x += 2) { const i = find(r, (x / w) * r.time); top.push(r.cols.h[i]); bot.push(r.cols.groundH[i]); low = Math.min(low, bot[bot.length - 1]); high = Math.max(high, top[top.length - 1]); }
    const y = (m) => h - 3 - ((m - low) / Math.max(120, high - low)) * (h - 9);
    const css = getComputedStyle(ui);
    ui.querySelectorAll('canvas').forEach((cv, done) => {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = `${w}px`; cv.style.height = `${h}px`;
      const c = cv.getContext('2d');
      c.scale(dpr, dpr);
      const area = (l) => { c.beginPath(); c.moveTo(0, h); l.forEach((m, i) => c.lineTo(i * 2, y(m))); c.lineTo(w, h); c.closePath(); };
      area(top); c.globalAlpha = done ? 0.62 : 0.2; c.fillStyle = done ? css.getPropertyValue('--accent') : '#fff'; c.fill();
      c.globalAlpha = 1;
      area(bot); c.fillStyle = done ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.3)'; c.fill();
      c.beginPath(); top.forEach((m, i) => (i ? c.lineTo(i * 2, y(m)) : c.moveTo(0, y(m)))); c.strokeStyle = done ? '#fff' : 'rgba(255,255,255,0.55)'; c.lineWidth = 1.5; c.stroke();
    });
    // (the ones that matter most first, on two rows; what finds no room there any more is a small mark too)
    const rows = [[], []], marks = [];
    r.events.map((e, k) => ({ e, k, x: (e.t / Math.max(0.01, r.time)) * w, first: e.minor || !ICON[e.k] ? 99 : FIRST.indexOf(e.k) })).filter((m) => m.e.k !== 'start').sort((a, b) => a.first - b.first || a.x - b.x).forEach((m) => {
      const l = m.first === 99 ? -1 : rows.findIndex((row) => row.every((x) => Math.abs(x - m.x) >= 24));
      const says = `data-ev="${m.k}" aria-label="${esc(m.e.text)}, ${clock(m.e.t)}"`;
      if (l < 0) { marks.push([m.x, `<button class="rp-tick" ${says} style="left:${m.x.toFixed(1)}px" tabindex="-1"></button>`]); return; }
      rows[l].push(m.x);
      marks.push([m.x, `<button class="rp-ev ${m.e.k}" ${says} style="left:${m.x.toFixed(1)}px;bottom:${l * 24}px">${svg(ICON[m.e.k])}</button>`]);
    });
    $('.rp-evs').innerHTML = marks.sort((a, b) => a[0] - b[0]).map((m) => m[1]).join('');
    $('.rp-evs').style.height = `${rows[1].length ? 50 : 26}px`;
    document.documentElement.style.setProperty('--rp-h', `${inset()}px`);
    if (FG.view3d && FG.view3d.map) FG.view3d.map.triggerRepaint();
  }
  function tip(t, e) {
    const el = $('.rp-tip');
    el.hidden = t == null;
    if (t == null) return;
    const i = find(R.r, t), c = R.r.cols, near = e || R.r.events.filter((x) => Math.abs(x.t - t) / R.r.time * wide < 5).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    el.innerHTML = `<b>${clock(t)}</b>${near ? ` ${esc(near.text)}` : ` ${(Math.round(c.h[i] / FT / 10) * 10).toLocaleString('en')} ft`}`;
    const x = (t / Math.max(0.01, R.r.time)) * wide, half = el.offsetWidth / 2;
    el.style.left = `${clamp(x, half - 4, wide - half + 4)}px`;
  }
  // What the buttons show.
  function paint() {
    if (!ui || !R) return;
    if (R.title) $('.rp-what b').textContent = R.title;
    const p = $('[data-rp=play]');
    p.innerHTML = svg(R.playing ? UI.pause : UI.play); p.setAttribute('aria-label', R.playing ? 'Pause' : 'Play');
    ui.querySelectorAll('[data-speed]').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === R.speed));
    ui.querySelectorAll('[data-cam]').forEach((b) => b.classList.toggle('on', b.dataset.cam === R.cam));
    $('[data-rp=one-speed]').textContent = `${{ 0.25: '¼', 0.5: '½' }[R.speed] || R.speed}×`;
    $('[data-rp=one-cam]').textContent = NAMES[R.cam];
    $('[data-rp=inst]').classList.toggle('on', R.inst);
    const sv = $('[data-rp=save]');
    sv.textContent = R.saved ? 'Saved' : 'Save'; sv.classList.toggle('on', !!R.saved);
  }
  function tick(now) {
    if (!ui) return;
    const f = R.t / Math.max(0.01, R.r.time);
    $('.rp-head').style.transform = $('.rp-done').style.width = '';
    $('.rp-head').style.left = `${f * wide}px`;
    $('.rp-done').style.width = `${f * wide}px`;
    if (now - tickAt < 100) return;
    tickAt = now;
    $('.rp-time b').textContent = clock(R.t);
    const line = $('.rp-line');
    line.setAttribute('aria-valuenow', Math.round(R.t)); line.setAttribute('aria-valuetext', clock(R.t));
    const n0 = (x) => Math.round(x).toLocaleString('en');
    const figs = [[n0(s.crashed ? 0 : A.ias()), 'kt'], [n0(Math.round(s.h / FT / 10) * 10), 'ft'], [`${A.vsFpm() >= 50 && !s.onGround ? '+' : ''}${s.onGround ? 0 : n0(Math.round(A.vsFpm() / 50) * 50)}`, 'ft/min'], [`${(s.onGround ? 1 : s.load || 1).toFixed(1)}`, 'g']];
    $('.rp-figs').innerHTML = figs.map(([a, b]) => `<span><b>${a}</b> ${b}</span>`).join('');
    // what happened just now, over the line
    const e = R.r.events.filter((x) => x.t <= R.t && R.t - x.t < Math.max(3, R.speed * 2.5) && !(x.k === 'start')).pop(), el = $('.rp-now');
    if (R.said !== e) { R.said = e; el.textContent = e ? e.text : ''; el.className = `rp-now${e ? ` on ${e.minor ? '' : e.k}` : ''}`; }
  }

  // ---------- the buttons and the keys ----------
  function go(t, on) { R.t = clamp(t, 0, R.r.time); if (on) R.playing = true; paint(); }
  function speed(x) { R.speed = x; if (!R.playing) toggle(); paint(); }
  function toggle() { if (!R.playing && R.t >= R.r.time - 0.05) R.t = 0; R.playing = !R.playing; R.at = performance.now(); paint(); }
  function jump(way) {
    const l = big().map((e) => e.t - 3);
    const t = way > 0 ? l.find((x) => x > R.t + 0.5) : l.filter((x) => x < R.t - 2.5).pop();
    go(t != null ? t : way > 0 ? R.r.time : 0);
  }
  function keepIt() {
    const r = R.r, on = !R.saved;
    R.saved = on; paint();
    const done = r === live ? (on ? keep(r, true) : save(r.id, false)) : save(r.id, on);
    done.then((ok) => { if (on && !ok) { if (R && R.r === r) { R.saved = false; paint(); } if (FG.ui && FG.ui.toast) FG.ui.toast('The browser did not keep this flight: no room left, or a private window.', true); } });
  }
  function press(what) {
    if (what === 'play') toggle();
    else if (what === 'back') go(R.t - 10);
    else if (what === 'fwd') go(R.t + 10);
    else if (what === 'prev') jump(-1);
    else if (what === 'next') jump(1);
    else if (what === 'inst') { R.inst = !R.inst; paint(); }
    else if (what === 'photo') { if (FG.photo) FG.photo.open(); }
    else if (what === 'save') keepIt();
    else if (what === 'one-speed') speed(SPEEDS[(SPEEDS.indexOf(R.speed) + 1) % SPEEDS.length]);
    else if (what === 'one-cam') camera(SEEN[(SEEN.indexOf(R.cam) + 1) % SEEN.length]);
    else if (what === 'close') close();
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F10' && !e.ctrlKey && !e.altKey && !e.metaKey && P.active && !(FG.photo && FG.photo.active)) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) { if (R) close(); else watch(); }
      return;
    }
    if (!R || (FG.photo && FG.photo.active) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.matches && e.target.matches('input, select, textarea')) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === 'm' || /^F\d+$/.test(k) || k === 'Tab') return; // (the sound, the browser's and the game's)
    e.stopImmediatePropagation();
    if ((k === ' ' || k === 'Enter') && e.target.matches && e.target.matches('button')) return;
    e.preventDefault();
    const sp = SPEEDS.indexOf(R.speed);
    switch (k) {
      case ' ': case 'p': case 'k': if (!e.repeat) toggle(); break;
      case 'ArrowLeft': go(R.t - (e.shiftKey ? 10 : 5)); break;
      case 'ArrowRight': go(R.t + (e.shiftKey ? 10 : 5)); break;
      case 'ArrowUp': speed(SPEEDS[Math.min(SPEEDS.length - 1, sp + 1)]); break;
      case 'ArrowDown': speed(SPEEDS[Math.max(0, sp - 1)]); break;
      case '>': speed(SPEEDS[Math.min(SPEEDS.length - 1, sp + 1)]); break; // (as in flight)
      case '<': speed(SPEEDS[Math.max(0, sp - 1)]); break;
      case ',': R.playing = false; go(R.t - 1 / 25); break; // (picture by picture)
      case '.': R.playing = false; go(R.t + 1 / 25); break;
      case '[': case 'PageUp': jump(-1); break;
      case ']': case 'PageDown': jump(1); break;
      case 'Home': go(0); break;
      case 'End': go(R.r.time); break;
      case 'c': if (!e.repeat) camera(SEEN[(SEEN.indexOf(R.cam) + 1) % SEEN.length]); break;
      case 'v': camera('chase'); break;
      case 'o': camera('cockpit'); break;
      case 'n': camera('wing'); break;
      case 'b': camera('flyby'); break;
      case 't': camera('spot'); break;
      case 'a': camera('auto'); break;
      case 'i': press('inst'); break;
      case 's': if (!e.repeat) keepIt(); break;
      case 'h': ui.classList.toggle('bare'); layout(); break; // (only the picture)
      case 'Escape': if (ui.classList.contains('bare')) { ui.classList.remove('bare'); layout(); } else close(); break;
      default:
    }
  }, true);

  FG.replay = {
    begin, rec, end, drop, back, event, said, spoke, watch, play, close: () => close(), list, save, rename, remove, SPEEDS, clock,
    get now() { return live ? live.time : 0; }, // s: how much of the flight under way is recorded
    get on() { return R; }, get live() { return live; }, go, camera, speed, press, // (tests)
  };
})();

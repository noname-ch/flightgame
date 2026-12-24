// A test pilot for the missions (missions.html): flies each by hand (stick, levers, rudder) in fast steps over the real
// ground, without drawing, and writes what came of it. It is no ace: what it lands, you can. In the fire mission it
// fights the fire and flies the circuit (HOW.fire.round).
/* global FG */
window.testPilot = async function (id, o = {}) {
  const P = FG.pilot, A = P.api, s = P.state, DEG = Math.PI / 180, FT = 0.3048, KT = 0.514444, G = FG.game;
  const w180 = (d) => ((((d % 360) + 540) % 360) - 180), cl = (x, a, b) => Math.max(a, Math.min(b, x));
  await FG.missions.start(id);
  const M = FG.missions.run; if (!M) return { err: 'no run' };
  for (let i = 0; i < 80 && s.loading; i++) { P.step(0.02); await new Promise((r) => setTimeout(r, 100)); }
  FG.view3d.on = false; // (no drawing)
  const inp = { pitch: 0, roll: 0, rud: 0, brake: false };
  FG.touch.input = () => inp;
  Object.defineProperty(FG.touch, 'on', { get: () => true, set() {}, configurable: true });
  const field = M.end ? await FG.flat.heightsAt([[M.end.lat, M.end.lon]], 12) : [0];
  const from = `${Math.round(s.h / FT)} ft${M.end ? `, ${(G.distanceKm(M.end, s) / 1.852).toFixed(1)} NM out, field ${Math.round(field[0] / FT)} ft` : ''}, ground ${Math.round(s.groundH / FT)} ft`;
  s.paused = false; await new Promise((r) => setTimeout(r, 250));
  const m = M.m, sp = s.spec, log = []; let aB = null, gP = null, gS = 0, iS = 0, n = 0, flared = false, tookOff = !s.onGround, phase = 'app';
  const vref = sp.finalKt + (o.add || 0);
  let lastLog = 0;
  // (a circuit back to the runway: metres along it and to its right, at `round.ft` over it)
  const way = (o.round ? o.round.at : []).map(([al, ac]) => { const a = P.api.offset(M.end.lat, M.end.lon, M.end.course, al), b = P.api.offset(a[0], a[1], M.end.course + 90, ac); return { lat: b[0], lon: b[1], h: field[0] + o.round.ft * FT, r: 900 }; });
  let fireAt = null; const did = {};
  while (n++ < 60000 && !M.over && !s.crashed) {
    while (way[0] && G.distanceKm(way[0], s) < 1.2) way.shift();
    if (m.id === 'fire' && M.fired[0] && FG.systems) {
      fireAt ??= s.airT; const t = s.airT - fireAt, on = (k, at, f) => { if (t > at && !did[k]) { did[k] = 1; f(); } };
      on('pb', 6, () => FG.systems.set('firePb', undefined, 0)); on('a1', 16, () => FG.systems.set('agent', 0, 0)); on('a2', 46, () => FG.systems.S.eng[0].fire && FG.systems.set('agent', 1, 0));
    }
    const e = M.end, dt = 0.04, g = M.gates[M.next] || way[0];
    if (s.onGround && !s.landed) { s.lever = 1; inp.brake = false; inp.roll = 0; inp.pitch = A.ias() > sp.vr ? 0.8 : 0; if (s.airT - lastLog > 8) { lastLog = s.airT; log.push(`TO ${s.airT.toFixed(0)}s ias${A.ias().toFixed(0)}`); } }
    else if (g || (o.climb && !s.landed)) {
      const fast = sp.fighter, d = g ? G.distanceKm(g, s) * 1000 : 0;
      const most = o.bank || (fast ? 72 : 42), nx = M.gates[M.next] ? M.gates[M.next + 1] : way[1];
      let err = g ? w180(G.bearing({ lat: s.lat, lon: s.lon }, g) - (s.track ?? s.psi)) : 0;
      // (a turn takes room: it begins before the gate, as long as the gate is still gone through)
      if (g && nx) { const trk = s.track ?? s.psi, turn = w180(G.bearing(g, nx) - trk), R = s.V * s.V / (9.81 * Math.tan(most * DEG)), lead = Math.min(g.r * 1.8, R * Math.tan(Math.min(80, Math.abs(turn)) / 2 * DEG)); if (d < lead) err = w180(G.bearing({ lat: s.lat, lon: s.lon }, nx) - trk); }
      const bank = cl(err * (fast ? 2.2 : 1.4), -most, most);
      inp.roll = cl((bank - s.phi) * (fast ? 0.02 : 0.07) - s.p * (fast ? 0.004 : 0.02), -1, 1);
      if (A.agl() > 60 && !o.keep) { s.gearDown = sp.gear === 'fixed'; if (A.ias() > sp.vr + 20) s.conf = 0; } // (keep: the flaps and the gear as they are)
      const hD = g ? g.h : s.groundH + (o.climb || 900);
      const gDes = cl((hD - s.h) / Math.max(400, Math.min(d || 2500, 2500)) * 57, -12, A.ias() > sp.vr + 5 && !o.keep ? (fast ? 15 : 6) : 2);
      const ge = gDes - s.gamma / DEG;
      if (sp.law === 'airbus') inp.pitch = cl((gDes - (s.gref ?? s.gamma) / DEG) * 0.6, -1, 1);
      else {
        if (aB == null) aB = s.alpha;
        aB = cl(aB + ge * dt * 0.1, -3, (s.aProt || 12) - 2);
        const gd = gP == null ? 0 : (s.gamma / DEG - gP) / dt; gP = s.gamma / DEG; gS += (gd - gS) * 0.1;
        const turnA = (1 / Math.max(0.35, Math.cos(s.phi * DEG)) - 1) * (fast ? 5 : 4);
        inp.pitch = cl((cl(aB + turnA + 0.45 * ge - 0.5 * gS, -4, (s.aProt || 12) - 1) - (s.aCmd ?? s.alpha)) * 0.7, -1, 1);
      }
      const es = (o.kt || (fast ? 300 : 120)) - A.ias(); iS = cl(iS + es * dt * 0.006, 0, 0.9); s.lever = g || A.agl() > 600 ? cl(0.25 + iS + es * 0.02, 0, 1) : 1;
      if (s.airT - lastLog > (o.log || 20)) { lastLog = s.airT; log.push(`${s.airT.toFixed(0)}s gate${M.next}/${M.gates.length} d${d.toFixed(0)} dh${(hD - s.h).toFixed(0)} agl${A.agl().toFixed(0)} ias${A.ias().toFixed(0)} g${(s.gamma / DEG).toFixed(1)} phi${s.phi.toFixed(0)} hit${M.gates.filter((x) => x.hit).length} fired${JSON.stringify(M.fired)}`); }
      if (o.until && s.airT > o.until) return { id, stop: true, log, msgs: s.msgs.map((x) => x.text), warn: s.warn, n1: s.n1 };
    }
    // (the autoland, with the keys the mission's tips name: U, J and 2, then 1 at "retard")
    else if (o.auto && !s.onGround) {
      const press = (key) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      if (!did.keys) { did.keys = 1; press('u'); press('j'); press('2'); log.push(`U J 2: ${FG.fmgc.F.ap1 || FG.fmgc.F.ap2 ? 'autopilot on' : 'NO AUTOPILOT'}, approach ${FG.fmgc.F.appr}, lever ${s.lever.toFixed(2)}`); }
      s.gearDown = A.agl() < 2500; s.conf = Math.min(sp.finalConf, A.agl() > 3000 ? 1 : A.agl() > 2300 ? 2 : A.agl() > 1700 ? 3 : 9);
      if (A.agl() < 20 && !did.idle) { did.idle = 1; press('1'); }
      if (s.airT - lastLog > (o.log || 20)) { lastLog = s.airT; log.push(`${s.airT.toFixed(0)}s agl${A.agl().toFixed(0)} ias${A.ias().toFixed(0)} ${FG.fmgc.F.lat} ${FG.fmgc.F.vert} ap${FG.fmgc.apOn()} lv${s.lever.toFixed(2)}`); }
    }
    else if (e) {
      const d = G.distanceKm(e, s) * 1000, a = (G.bearing(e, { lat: s.lat, lon: s.lon }) - e.course) * DEG;
      const along = d * Math.cos(a), across = d * Math.sin(a), thr = along < 0 ? field[0] : s.groundH;
      const agl = A.agl(), ias = A.ias();
      if (!s.onGround) {
        const far = -along;
        const trkDes = e.course - cl(across * (o.kx || 0.06), -35, 35), err = w180(trkDes - (s.track ?? s.psi));
        const bank = cl(err * 1.4, agl < 60 ? -6 : -24, agl < 60 ? 6 : 24);
        inp.roll = cl((bank - s.phi) * 0.07 - s.p * 0.02, -1, 1);
        const flare = agl < (o.flare || 28) && far < 400;
        const gs = o.gs || 3, hDes = thr + (o.aim || 12) + Math.tan(gs * DEG) * Math.max(0, far + (o.past || 0));
        let gDes = flare ? (o.fg ?? -0.9) : cl(-gs + (hDes - s.h) * (o.kh || 0.05), -gs - 5, 3);
        if (m.id === 'glider') { const need = Math.atan2(s.h - thr - 10, Math.max(200, far + 250)) / DEG; gDes = flare ? -1 : cl(-Math.max(1.5, Math.min(need, 7)), -8, 0); }
        const ge = gDes - s.gamma / DEG;
        if (sp.law === 'airbus' && !s.altLaw) inp.pitch = cl((gDes - (s.gref ?? s.gamma) / DEG) * 0.6, -1, 1);
        else {
          if (aB == null) aB = s.alpha;
          aB = cl(aB + ge * dt * 0.1, -3, (s.aProt || 12) - 2);
          const gd = gP == null ? 0 : (s.gamma / DEG - gP) / dt; gP = s.gamma / DEG; gS += (gd - gS) * 0.1;
          const aD = cl(aB + 0.45 * ge - 0.5 * gS, -4, (s.aProt || 12) - 1);
          inp.pitch = cl((aD - (s.aCmd ?? s.alpha)) * 0.7, -1, 1);
        }
        s.gearDown = true; s.conf = Math.min(P.confs().length - 1, o.conf ?? sp.finalConf);
        if (sp.athr && m.id !== 'glider' && !o.round) s.lever = flare ? 0 : 0.86;
        else if (m.id !== 'glider') { const es = vref + (m.wx.gust || 0) * 0.4 - ias; iS = cl(iS + es * dt * 0.012, 0, 0.9); s.lever = flare && !o.power ? 0 : cl(0.25 + iS + es * 0.03, 0, 1); }
        else if (m.id === 'glider') { s.sb = ias > 190 && far < 9000 ? 1 : 0; }
        const crab = w180(s.psi - (s.track ?? s.psi)); inp.rud = agl < 22 && far < 300 && !o.noRud ? cl(-crab * 0.2, -1, 1) : 0;
        if (along > 0 && phase === 'app' && agl > 100 && along > e.len) return { err: 'overflew', agl };
      } else {
        inp.pitch = 0; inp.rud = 0; inp.brake = s.landed; s.lever = s.landed && sp.rev && s.V > 30 ? -1 : 0;
        inp.roll = cl(w180(e.course - cl(across * 0.6, -12, 12) - s.psi) * 0.12, -1, 1);
      }
      if (s.airT - lastLog > (o.log || 20)) { lastLog = s.airT; log.push(`${s.airT.toFixed(0)}s al${along.toFixed(0)} x${across.toFixed(0)} agl${agl.toFixed(0)} ias${ias.toFixed(0)} g${(s.gamma / DEG).toFixed(1)} trk${(s.track || 0).toFixed(0)} psi${s.psi.toFixed(0)} phi${s.phi.toFixed(0)} st${s.stick.toFixed(2)} a${s.alpha.toFixed(1)} ac${(s.aCmd||0).toFixed(1)} lv${s.lever.toFixed(2)} cf${s.conf} wr${(s.wingAmt||[0])[0].toFixed(1)}`); }
    }
    P.step(dt);
    if (n % 4 === 0) await new Promise((r) => setTimeout(r, 0)); // (the ground's heights come in between: not too rarely, a cliff's slope is carried on until then)
  }
  await new Promise((r) => setTimeout(r, s.crashed ? 4400 : 500));
  const R = M.over || {};
  FG.view3d.on = true;
  return { id, ok: R.ok, stars: R.stars, got: R.got, why: R.why || s.crashed, touch: M.touch, left: M.left && Math.round(M.left), t: Math.round(M.t), log: o.v ? log : log.slice(-2), end: M.end && [M.end.name, Math.round(M.end.course), Math.round(M.end.len)], start: from,
    gates: M.gates.map((g, i) => `gate ${i + 1}: ${g.lat.toFixed(3)}, ${g.lon.toFixed(3)} ground ${Math.round(g.ground)} m, ${Math.round(g.h - g.ground)} m over it, course ${Math.round(g.course)}, ${g.hit ? 'hit' : 'missed'}`) };
};

// how each is flown: gs glide path °, aim m over the threshold, past m it aims beyond it, flare ft, fg the path held in it
const HOW = {
  gale: { flare: 95, fg: -0.7, gs: 2.8, past: 120, add: 8 }, windy: { add: 5 }, beach: { gs: 4.5, past: 60, aim: 6 }, altiport: { gs: 3.5, flare: 60, fg: 6.5, power: 1, past: 40 },
  fire: { kt: 200, bank: 25, round: { ft: 2000, at: [[6500, 0], [7500, 5000], [-9000, 5000], [-13500, 2500]] } }, fog: { auto: 1 }, supplies: { gs: 3.9 },
  lukla: { gs: 3.5, flare: 60, fg: 6.5, power: 1, past: 40 }, maho: { flare: 75, fg: -0.9 }, jfk: { kh: 0.015, flare: 18, fg: -1.6 }, typhoon: { flare: 55, fg: -0.9, past: 250, add: 4 },
  machloop: { kt: 320 }, paro: { keep: 1, kt: 145, bank: 33, kx: 0.07 },
};
(async () => {
  const q = new URLSearchParams(location.search), $ = document;
  const rep = $.createElement('div');
  rep.id = 'report'; rep.style.cssText = 'position:fixed;inset:0;z-index:99999;overflow:auto;background:#fff;color:#000;font:13px/1.35 monospace;padding:8px';
  $.body.appendChild(rep);
  const put = (t) => { const p = $.createElement('div'); p.textContent = t; rep.appendChild(p); return p; };
  window.addEventListener('error', (e) => put(`ERROR ${e.message} ${e.filename}:${e.lineno}`));
  for (let i = 0; i < 100 && !(FG.game.state && FG.ui && FG.missions && FG.mission3d); i++) await new Promise((r) => setTimeout(r, 100));
  const ids = q.get('m') ? q.get('m').split(',') : FG.missions.list.map((m) => m.id);
  for (const id of ids) {
    const m = FG.missions.list.find((x) => x.id === id), wait = put(`${id} …`);
    try {
      if (q.get('route')) { await planRoute(m, put); wait.remove(); continue; }
      if (q.get('map')) { await drawMap(m, rep); wait.remove(); continue; }
      const r = await window.testPilot(id, { ...(HOW[id] || {}), v: !!q.get('v'), log: Number(q.get('log')) || 20 }), t = r.touch;
      wait.textContent = `${id}: ${r.stop ? `stopped, events ${JSON.stringify(FG.missions.run && FG.missions.run.fired)}` : r.ok ? `ok ${r.stars}★ [${r.got}]` : `NOT ${r.why || r.err}`} ${t ? `| ${t.fpm} ft/min ${t.kt} kt crab ${t.crab.toFixed(1)} along ${t.along == null ? '-' : t.along.toFixed(0)} across ${t.across == null ? '-' : t.across.toFixed(1)} left ${r.left}` : ''} | ${r.t} s | start ${r.start}`;
      for (const l of r.gates || []) put(`      ${l}`);
      for (const l of q.get('v') ? r.log : r.ok ? [] : r.log) put(`      ${l}`);
    } catch (e) { wait.textContent = `${id}: ERROR ${e.stack}`; }
  }
  put('DONE');
})();

// The satellite picture round the airport or the gates: trees as green dots, the runways, the gates with their heights, and
// the ground's height (m) in a grid (?km=8: that far each way; ?at=lat,lon: round there; ?rgb=1: the picture's colours
// instead of the heights; ?plain=1: only the picture, with a cross every 100 px;
// ?small=1: small ones side by side, without the numbers).
async function drawMap(m, into) {
  const G = FG.game, q = new URLSearchParams(location.search), gates = await FG.missions.makeGates(m), c0 = q.get('at') && q.get('at').split(',').map(Number), a = c0 ? { lat: c0[0], lon: c0[1] } : m.at ? G.airportByCode[m.at] : gates[Math.floor(gates.length / 2)];
  const km = Number(q.get('km')), R = km ? km * 1000 : m.via && !m.trees ? 30000 : 2800, N = 700, cv = document.createElement('canvas'), c = cv.getContext('2d');
  cv.width = cv.height = N; into.appendChild(cv);
  if (q.get('small')) cv.style.cssText = 'width:380px;margin:2px';
  const ky = 111320, kx = ky * Math.cos(a.lat * Math.PI / 180), X = (lon) => N / 2 + ((lon - a.lon) * kx) / R * N / 2, Y = (lat) => N / 2 - ((lat - a.lat) * ky) / R * N / 2;
  const photo = await FG.taxiFit.photo([[a.lat, a.lon]], R, R > 20000 ? 11 : R > 9000 ? 12 : R > 3000 ? 13 : R > 1000 || q.get('rgb') ? 14 : R > 500 ? 15 : 16), im = c.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const p = photo.at(a.lat - ((y - N / 2) / (N / 2)) * R / ky, a.lon + ((x - N / 2) / (N / 2)) * R / kx) || [0, 0, 0]; im.data.set([...p, 255], (y * N + x) * 4); }
  c.putImageData(im, 0, 0);
  if (q.get('plain')) {
    c.fillStyle = '#ff0'; c.font = '10px monospace';
    for (let y = 50; y < N; y += 100) for (let x = 50; x < N; x += 100) { c.fillRect(x - 3, y, 7, 1); c.fillRect(x, y - 3, 1, 7); c.fillText(`${(a.lat - ((y - N / 2) / (N / 2)) * R / ky).toFixed(5)}`, x + 5, y - 2); c.fillText(`${(a.lon + ((x - N / 2) / (N / 2)) * R / kx).toFixed(5)}`, x + 5, y + 9); }
    return;
  }
  if (m.trees && !q.get('rgb')) { const f = await FG.mission3d.forest(m.at, m.trees); c.fillStyle = '#7dff5a'; for (const t of f.list) c.fillRect(X(t.lon) - 0.5, Y(t.lat) - 0.5, 1.2, 1.2); into.insertBefore(Object.assign(document.createElement(q.get('small') ? 'span' : 'div'), { textContent: `${m.id}: ${f.list.length} trees at ${m.at}` }), cv); }
  const pts = [];
  if (!q.get('small')) for (let y = 25; y < N; y += 50) for (let x = 25; x < N; x += 50) pts.push([a.lat - ((y - N / 2) / (N / 2)) * R / ky, a.lon + ((x - N / 2) / (N / 2)) * R / kx, x, y]);
  const hs = await FG.flat.heightsAt(pts, 12);
  c.font = '10px monospace'; c.textAlign = 'center';
  pts.forEach((p, i) => { const t = q.get('rgb') ? (photo.at(p[0], p[1]) || []).map(Math.round).join(' ') : String(Math.round(hs[i])), w = t.length * 6 + 2; c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(p[2] - w / 2, p[3] - 9, w, 12); c.fillStyle = '#fff'; c.fillText(t, p[2], p[3]); });
  c.textAlign = 'left';
  c.strokeStyle = '#ff3030'; c.lineWidth = 2;
  if (m.at) for (const r of G.airportRunways(m.at)) { c.beginPath(); c.moveTo(X(r[1]), Y(r[0])); c.lineTo(X(r[3]), Y(r[2])); c.stroke(); }
  c.fillStyle = '#ffd000'; c.font = '11px monospace';
  gates.forEach((g, i) => { c.beginPath(); c.arc(X(g.lon), Y(g.lat), 4, 0, 7); c.fill(); c.fillText(`${i + 1}: ${Math.round(g.ground)} m`, X(g.lon) + 6, Y(g.lat)); });
}

// ?route=1: gates for a mission's `via` that follow the valley: the cheapest way over a 120 m grid of the real ground from
// one point to the next (low is cheap), rounded off so it can be flown, then as few gates as let you fly straight from
// each to the next, `agl` over the floor, 100 m clear of the ground 130 m to either side. Paste the list into missions.js.
async function planRoute(m, put) {
  const G = FG.game, CELL = 120, via = m.via.slice(), q = new URLSearchParams(location.search);
  if (q.get('pts')) via.splice(0, via.length, ...q.get('pts').split(';').map((p) => p.split(',').map(Number)));
  else if (m.start.air) via.unshift(m.start.air);
  const la0 = via.reduce((x, p) => x + p[0], 0) / via.length, ky = 111320, kx = ky * Math.cos(la0 * Math.PI / 180), pad = 3500;
  const X = via.map((p) => p[1] * kx), Y = via.map((p) => p[0] * ky), x0 = Math.min(...X) - pad, y0 = Math.min(...Y) - pad;
  const W = Math.ceil((Math.max(...X) + pad - x0) / CELL), H = Math.ceil((Math.max(...Y) + pad - y0) / CELL);
  const pts = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) pts.push([(y0 + (j + 0.5) * CELL) / ky, (x0 + (i + 0.5) * CELL) / kx]);
  const h = Float32Array.from((await FG.flat.heightsAt(pts, 12)).map((v) => v ?? 0));
  const at = (x, y) => h[Math.max(0, Math.min(H - 1, Math.floor((y - y0) / CELL))) * W + Math.max(0, Math.min(W - 1, Math.floor((x - x0) / CELL)))];
  const low = (x, y, r) => { let b = [x, y, Infinity]; for (let v = -r; v <= r; v += CELL) for (let u = -r; u <= r; u += CELL) { const z = at(x + u, y + v); if (z < b[2]) b = [x + u, y + v, z]; } return b; };
  let path = [];
  for (let k = 0; k + 1 < via.length; k++) {
    const a = low(X[k], Y[k], 1200), b = low(X[k + 1], Y[k + 1], 1200), cell = (p) => Math.floor((p[1] - y0) / CELL) * W + Math.floor((p[0] - x0) / CELL);
    const from = cell(a), to = cell(b), floor = Math.min(a[2], b[2]), dist = new Float64Array(W * H).fill(Infinity), prev = new Int32Array(W * H).fill(-1), heap = [[0, from]];
    dist[from] = 0;
    const up = (i) => { while (i && heap[i][0] < heap[(i - 1) >> 1][0]) { [heap[i], heap[(i - 1) >> 1]] = [heap[(i - 1) >> 1], heap[i]]; i = (i - 1) >> 1; } };
    const down = () => { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) return; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) return; [heap[i], heap[c]] = [heap[c], heap[i]]; i = c; } };
    while (heap.length) {
      const [d, n] = heap[0], e = heap.pop(); if (heap.length) { heap[0] = e; down(); }
      if (d > dist[n]) continue;
      if (n === to) break;
      const cx = n % W, cy = (n - cx) / W;
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
        const i = cx + u, j = cy + v; if ((!u && !v) || i < 0 || j < 0 || i >= W || j >= H) continue;
        const o = j * W + i, c = d + Math.hypot(u, v) * (1 + Math.max(0, h[o] - floor) ** 2 / 9000);
        if (c < dist[o]) { dist[o] = c; prev[o] = n; heap.push([c, o]); up(heap.length - 1); }
      }
    }
    const leg = []; for (let n = to; n >= 0; n = prev[n]) leg.push([x0 + (n % W + 0.5) * CELL, y0 + (Math.floor(n / W) + 0.5) * CELL]);
    path = path.concat(leg.reverse().slice(k ? 1 : 0));
  }
  // rounded off
  const wide = Math.round((Number(q.get('round')) || 900) / CELL), soft = path.map((_, i) => { let x = 0, y = 0, w = 0; for (let k = -2 * wide; k <= 2 * wide; k++) { const p = path[Math.max(0, Math.min(path.length - 1, i + k))], g = Math.exp(-((k / wide) ** 2)); x += p[0] * g; y += p[1] * g; w += g; } return [x / w, y / w]; });
  const SIDE = Number(q.get('side')) || 200, TURN = Number(q.get('turn')) || 32;
  const way = (i) => { const a = soft[Math.max(0, i - 3)], b = soft[Math.min(soft.length - 1, i + 3)]; return Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI; }, off = (i, j) => Math.abs((((way(j) - way(i)) % 360) + 540) % 360 - 180);
  const agl = Number(q.get('agl')) || m.agl, hAt = soft.map((p) => low(p[0], p[1], 240)[2] + agl);
  const gap = (i, j) => { const a = soft[i], b = soft[j], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l; let least = Infinity;
    for (let d = 0; d <= l; d += 60) { const t = d / l, z = hAt[i] + (hAt[j] - hAt[i]) * t; for (const o of [-SIDE, -SIDE / 2, 0, SIDE / 2, SIDE]) least = Math.min(least, z - at(a[0] + (b[0] - a[0]) * t + nx * o, a[1] + (b[1] - a[1]) * t + ny * o)); } return least; };
  const len = (i, j) => { let d = 0; for (let k = i; k < j; k++) d += Math.hypot(soft[k + 1][0] - soft[k][0], soft[k + 1][1] - soft[k][1]); return d; };
  const gates = [0]; let worst = Infinity;
  while (gates[gates.length - 1] < soft.length - 1) {
    const i = gates[gates.length - 1]; let best = Math.min(soft.length - 1, i + 8);
    for (let j = i + 8; j < soft.length && len(i, j) < (Number(q.get('far')) || 5500); j += 2) if (gap(i, j) > 100 && off(i, j) < TURN) best = j;
    if (len(best, soft.length - 1) < 1200) best = soft.length - 1;
    worst = Math.min(worst, gap(i, best)); gates.push(best);
  }
  let own = Infinity, ownAt = 0; for (let i = 0; i + 3 < soft.length; i += 3) { const g = gap(i, i + 3); if (g < own) { own = g; ownAt = i; } }
  put(`the way itself: least clearance ${Math.round(own)} m at ${(soft[ownAt][1] / ky).toFixed(4)}, ${(soft[ownAt][0] / kx).toFixed(4)}`);
  put(`${m.id}: ${(len(0, soft.length - 1) / 1000).toFixed(1)} km, ${gates.length} gates, least clearance ${Math.round(worst)} m, grid ${W}x${H}`);
  put(`via: [${gates.map((i) => `[${(soft[i][1] / ky).toFixed(4)}, ${(soft[i][0] / kx).toFixed(4)}]`).join(', ')}]`);
  put(gates.map((i, k) => `${k + 1}: floor ${Math.round(hAt[i] - agl)} gap ${k ? Math.round(gap(gates[k - 1], i)) : '-'} len ${k ? Math.round(len(gates[k - 1], i)) : '-'}`).join(' | '));
  for (let i = 1; i + 1 < gates.length; i++) { const [a, b, c] = [soft[gates[i - 1]], soft[gates[i]], soft[gates[i + 1]]], t = (Math.atan2(c[0] - b[0], c[1] - b[1]) - Math.atan2(b[0] - a[0], b[1] - a[1])) * 180 / Math.PI, turn = ((t + 540) % 360) - 180; if (Math.abs(turn) > 45) put(`turn at ${i + 1}: ${Math.round(turn)}°`); }
}

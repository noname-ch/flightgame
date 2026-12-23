// A test pilot for the missions (missions.html): flies each by hand (stick, levers, rudder) in fast steps over the real
// ground, without drawing, and writes what came of it. It is no ace: what it lands, you can. It does not fly the fire
// mission's circuit (it only checks that the engine catches fire).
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
  const t0 = s.airT; let lastLog = 0;
  while (n++ < 60000 && !M.over && !s.crashed) {
    const e = M.end, dt = 0.04, g = M.gates[M.next];
    if (s.onGround && !s.landed) { s.lever = 1; inp.brake = false; inp.roll = 0; inp.pitch = A.ias() > sp.vr ? 0.8 : 0; if (s.airT - lastLog > 8) { lastLog = s.airT; log.push(`TO ${s.airT.toFixed(0)}s ias${A.ias().toFixed(0)}`); } }
    else if (g || (o.climb && !s.landed)) {
      const fast = sp.fighter, d = g ? G.distanceKm(g, s) * 1000 : 0;
      const err = g ? w180(G.bearing({ lat: s.lat, lon: s.lon }, g) - (s.track ?? s.psi)) : 0, most = fast ? 65 : 28;
      const bank = cl(err * (fast ? 2.2 : 1.4), -most, most);
      inp.roll = cl((bank - s.phi) * (fast ? 0.02 : 0.07) - s.p * (fast ? 0.004 : 0.02), -1, 1);
      if (A.agl() > 60) { s.gearDown = sp.gear === 'fixed'; if (A.ias() > sp.vr + 20) s.conf = 0; }
      const hD = g ? g.h : s.groundH + (o.climb || 900);
      const gDes = cl((hD - s.h) / Math.max(400, Math.min(d || 2500, 2500)) * 57, -12, A.ias() > sp.vr + 5 ? (fast ? 15 : 6) : 2);
      const ge = gDes - s.gamma / DEG;
      if (sp.law === 'airbus') inp.pitch = cl((gDes - (s.gref ?? s.gamma) / DEG) * 0.6, -1, 1);
      else {
        if (aB == null) aB = s.alpha;
        aB = cl(aB + ge * dt * 0.1, -3, (s.aProt || 12) - 2);
        const gd = gP == null ? 0 : (s.gamma / DEG - gP) / dt; gP = s.gamma / DEG; gS += (gd - gS) * 0.1;
        const turnA = (1 / Math.max(0.35, Math.cos(s.phi * DEG)) - 1) * (fast ? 5 : 4);
        inp.pitch = cl((cl(aB + turnA + 0.45 * ge - 0.5 * gS, -4, (s.aProt || 12) - 1) - (s.aCmd ?? s.alpha)) * 0.7, -1, 1);
      }
      const es = (o.kt || (fast ? 340 : 125)) - A.ias(); iS = cl(iS + es * dt * 0.006, 0, 0.9); s.lever = g || A.agl() > 600 ? cl(0.25 + iS + es * 0.02, 0, 1) : 1;
      if (s.airT - lastLog > (o.log || 20)) { lastLog = s.airT; log.push(`${s.airT.toFixed(0)}s gate${M.next}/${M.gates.length} d${d.toFixed(0)} dh${(hD - s.h).toFixed(0)} agl${A.agl().toFixed(0)} ias${A.ias().toFixed(0)} g${(s.gamma / DEG).toFixed(1)} phi${s.phi.toFixed(0)} hit${M.gates.filter((x) => x.hit).length} fired${JSON.stringify(M.fired)}`); }
      if (o.until && s.airT > o.until) return { id, stop: true, log, msgs: s.msgs.map((x) => x.text), warn: s.warn, n1: s.n1 };
    }
    else if (e) {
      const d = G.distanceKm(e, s) * 1000, a = (G.bearing(e, { lat: s.lat, lon: s.lon }) - e.course) * DEG;
      const along = d * Math.cos(a), across = d * Math.sin(a), thr = e.h != null ? e.h : (o.thr ?? s.groundH);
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
        if (sp.athr && m.id !== 'glider') s.lever = flare ? 0 : 0.86;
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
    gates: M.gates.map((g, i) => `gate ${i + 1}: ${g.lat.toFixed(3)}, ${g.lon.toFixed(3)} ground ${Math.round(g.ground)} m, course ${Math.round(g.course)}, ${g.hit ? 'hit' : 'missed'}`) };
};

// how each is flown: gs glide path °, aim m over the threshold, past m it aims beyond it, flare ft, fg the path held in it
const HOW = {
  gale: { flare: 55, fg: -0.6 }, windy: { add: 5 }, beach: { gs: 4.5, past: 60, aim: 6 }, altiport: { gs: 3.5, flare: 60, fg: 6.5, power: 1, past: 40 },
  fire: { climb: 600, until: 75, kt: 200 }, fog: {},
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
// the ground's height (m) in a grid (?km=8: that far each way).
async function drawMap(m, into) {
  const G = FG.game, gates = await FG.missions.makeGates(m), a = m.at ? G.airportByCode[m.at] : gates[Math.floor(gates.length / 2)];
  const km = Number(new URLSearchParams(location.search).get('km')), R = km ? km * 1000 : m.via && !m.trees ? 30000 : 2800, N = 700, cv = document.createElement('canvas'), c = cv.getContext('2d');
  cv.width = cv.height = N; into.appendChild(cv);
  const ky = 111320, kx = ky * Math.cos(a.lat * Math.PI / 180), X = (lon) => N / 2 + ((lon - a.lon) * kx) / R * N / 2, Y = (lat) => N / 2 - ((lat - a.lat) * ky) / R * N / 2;
  const photo = await FG.taxiFit.photo([[a.lat, a.lon]], R, R > 20000 ? 11 : R > 9000 ? 12 : R > 3000 ? 13 : 14), im = c.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const p = photo.at(a.lat - ((y - N / 2) / (N / 2)) * R / ky, a.lon + ((x - N / 2) / (N / 2)) * R / kx) || [0, 0, 0]; im.data.set([...p, 255], (y * N + x) * 4); }
  c.putImageData(im, 0, 0);
  if (m.trees) { const f = await FG.mission3d.forest(m.at, m.trees); c.fillStyle = '#7dff5a'; for (const t of f.list) c.fillRect(X(t.lon) - 0.5, Y(t.lat) - 0.5, 1.2, 1.2); into.insertBefore(Object.assign(document.createElement('div'), { textContent: `${m.id}: ${f.list.length} trees at ${m.at}` }), cv); }
  const pts = [];
  for (let y = 25; y < N; y += 50) for (let x = 25; x < N; x += 50) pts.push([a.lat - ((y - N / 2) / (N / 2)) * R / ky, a.lon + ((x - N / 2) / (N / 2)) * R / kx, x, y]);
  const hs = await FG.flat.heightsAt(pts, 12);
  c.font = '10px monospace'; c.textAlign = 'center';
  pts.forEach((p, i) => { c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(p[2] - 13, p[3] - 9, 26, 12); c.fillStyle = '#fff'; c.fillText(Math.round(hs[i]), p[2], p[3]); });
  c.textAlign = 'left';
  c.strokeStyle = '#ff3030'; c.lineWidth = 2;
  if (m.at) for (const r of G.airportRunways(m.at)) { c.beginPath(); c.moveTo(X(r[1]), Y(r[0])); c.lineTo(X(r[3]), Y(r[2])); c.stroke(); }
  c.fillStyle = '#ffd000'; c.font = '11px monospace';
  gates.forEach((g, i) => { c.beginPath(); c.arc(X(g.lon), Y(g.lat), 4, 0, 7); c.fill(); c.fillText(`${i + 1}: ${Math.round(g.ground)} m`, X(g.lon) + 6, Y(g.lat)); });
}

// Missions (?play=missions, FG.missions): flights with a goal, from src/data/missions.js. This file
//   - shows the missions and what each is about (open), and remembers the best result (localStorage flightgame.missions),
//   - sets the scene: the time of day, the weather, the gates' heights over the real ground, the aircraft (start),
//   - watches the flight (tick, ten times a second): gates, events, the touchdown, where it stops,
//   - draws the goal line over the flight and the result with its stars (panel, finish).
// The flying itself is src/pilot.js, as in Fly it yourself. src/mission3d.js draws the gates, the beam over the runway
// and the forest from FG.missions.run. Three stars each: down in one piece, and two of the mission's own (BONUS); a
// flight that went back to a checkpoint counts for the first star only.
(function () {
  'use strict';
  const G = FG.game;
  const KT = 0.514444, FT = 0.3048, DEG = Math.PI / 180, NM = 1852, DAY = 1440;
  const LIST = FG.data.missions;
  const LEVELS = ['', 'Easy', 'Medium', 'Hard', 'Extreme'];
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const wrap360 = (d) => ((d % 360) + 360) % 360;
  const wrap180 = (d) => ((((d % 360) + 540) % 360) - 180);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const P = () => FG.pilot;
  const S = () => FG.pilot.state;
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const n0 = (x) => Math.round(x).toLocaleString('en');
  // (or a flight made up elsewhere: the career's jobs, src/career.js, come as such an object themselves)
  const find = (id) => (id && typeof id === 'object' ? id : LIST.find((m) => m.id === id));
  const career = () => FG.modes.current === 'career';

  // ---------- the second and third star ----------
  // text: what to do; got(run): did the flight do it; say(run): the figure for the result.
  const BONUS = {
    fpm: { text: (b) => `Touch down softer than ${b.max} ft/min`, got: (b, r) => r.touch && Math.abs(r.touch.fpm) <= b.max, say: (b, r) => r.touch && `${Math.abs(r.touch.fpm)} ft/min` },
    zone: { text: (b) => `Touch down in the first ${b.max} m of the runway`, got: (b, r) => r.touch && r.touch.along != null && r.touch.along <= b.max, say: (b, r) => r.touch && r.touch.along != null && `${n0(Math.max(0, r.touch.along))} m` },
    centre: { text: (b) => `Touch down within ${b.max} m of the centre line`, got: (b, r) => r.touch && r.touch.across != null && Math.abs(r.touch.across) <= b.max, say: (b, r) => r.touch && r.touch.across != null && `${Math.abs(r.touch.across).toFixed(1)} m` },
    crab: { text: (b) => `Nose straight at touchdown: under ${b.max}° of crab`, got: (b, r) => r.touch && Math.abs(r.touch.crab) < b.max, say: (b, r) => r.touch && `${Math.abs(r.touch.crab).toFixed(1)}°` },
    left: { text: (b) => `Stop with ${b.min} m of runway left`, got: (b, r) => r.left != null && r.left >= b.min, say: (b, r) => r.left != null && `${n0(Math.max(0, r.left))} m` },
    time: { text: (b) => `Done within ${clock(b.max)}`, got: (b, r) => r.t <= b.max, say: (b, r) => clock(r.t) },
    gates: { text: () => 'Fly through every gate', got: (b, r) => r.gates.every((g) => g.hit), say: (b, r) => `${r.gates.filter((g) => g.hit).length} of ${r.gates.length}` },
    auto: { text: () => 'Let the autopilot land it', got: (b, r) => r.touch && r.touch.ap, say: (b, r) => r.touch && (r.touch.ap ? 'autopilot' : 'by hand') },
  };
  const first = (m) => (m.at ? `Land at ${G.airportByCode[m.at].city || m.at} in one piece and stop on the runway` : 'Reach the last gate, through most of the others');

  // ---------- the best results ----------
  const KEY = 'flightgame.missions';
  let book = { stars: 0, max: 0, m: {} };
  try { book = { ...book, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch (e) { /* none yet */ }
  const best = (id) => (book.m && book.m[id]) || { stars: 0, tries: 0 };
  function keep() {
    book.max = 3 * LIST.length;
    book.stars = LIST.reduce((n, m) => n + best(m.id).stars, 0);
    try { localStorage.setItem(KEY, JSON.stringify(book)); } catch (e) { /* full or private: only for this visit */ }
  }
  const short = (id) => { const t = P().types[id]; return t.maker === 'ATR' ? t.name : t.name.replace(`${t.maker} `, ''); }; // (the list: without the maker)
  const starRow = (n) => `<span class="ms-stars" aria-label="${n} of 3 stars">${[1, 2, 3].map((i) => `<i class="${i <= n ? 'on' : ''}">★</i>`).join('')}</span>`;

  // ---------- the missions' screen ----------
  let el = null;
  const last = { id: null };
  const LAST = 'flightgame.missions.last';
  try { last.id = localStorage.getItem(LAST); } catch (e) { /* */ }
  // (taken in the game with the mission's aircraft, light and weather: tools/pictures.mjs)
  const picture = (m, small) => FG.modes.pic(m.pic || `${small ? 's' : 'm'}-${m.id}`);
  function windText(m) {
    const w = m.wx, kt = Math.round(Math.hypot(w.head || 0, w.cross || 0));
    if (!m.at) return 'calm';
    const cross = Math.abs(w.cross || 0);
    return `${kt} kt${w.gust ? `, gusts ${kt + w.gust}` : ''}${cross >= 5 ? ` · ${cross} kt across` : ''}`;
  }
  const skyText = (w) => (w.fog ? `fog, ${w.vis * 1000} m` : w.snow ? 'snow' : w.storm ? 'thunderstorms' : w.rain > 0.3 ? 'rain' : w.rain ? 'showers' : w.cover > 0.6 ? 'cloudy' : w.cover > 0.25 ? 'some clouds' : 'clear');
  const TIMES = { dawn: 'sunrise', day: 'midday', dusk: 'sunset', night: 'night' };
  function open(o = {}) {
    if (P().active || busy) return;
    close();
    const m = find(o.id) || find(last.id) || LIST[0];
    el = document.createElement('div');
    el.id = 'mission-screen';
    el.innerHTML = `<div class="ms-card" role="dialog" aria-modal="true" aria-label="Missions">
      <header class="ms-head">${career() ? '<button class="st-back" data-home="1">‹ Career</button>' : `<a class="st-back" href="${esc(FG.modes.url('menu'))}">‹ Menu</a>`}<h2>Missions</h2><span class="ms-total">★ ${book.stars || 0} of ${3 * LIST.length}</span>${FG.flights ? '<button data-flights="1">My flights</button>' : ''}</header>
      <div class="ms-body"><div class="ms-list">${FG.data.missionGroups.map(([g, icon, name, sub]) => `<section><h3>${name} <small>${sub}</small></h3>
        ${LIST.filter((x) => x.group === g).map((x) => `<button class="ms-item" data-m="${x.id}"><img class="ms-thumb" src="${esc(picture(x, true))}" alt="" loading="lazy" decoding="async"><span class="ms-name"><b>${esc(x.name)}</b>
          <small><em class="ms-lv lv${x.level}">${LEVELS[x.level]}</em>${esc(short(x.type))}, ${x.mins}&nbsp;min</small></span>${starRow(best(x.id).stars)}</button>`).join('')}</section>`).join('')}</div>
        <div class="ms-detail" id="ms-detail"></div></div></div>`;
    document.body.appendChild(el);
    FG.modes.sky(el, 'missions'); // (the menu's film stays behind it)
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.m) detail(b.dataset.m, true);
      else if (b.dataset.flights) { close(); FG.flights.open(); }
      else if (b.dataset.go) start(b.dataset.go);
      else if (b.dataset.back) el.classList.remove('picked');
      else if (b.dataset.home) { close(); FG.career.open(); }
    });
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') el.classList.remove('picked'); });
    detail(m.id, false);
    const on = el.querySelector('.ms-item.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function detail(id, picked) {
    const m = find(id), b = best(id), a = m.at && G.airportByCode[m.at];
    last.id = id;
    el.classList.toggle('picked', !!picked); // (on a phone the mission covers the list)
    el.querySelectorAll('.ms-item').forEach((x) => x.classList.toggle('on', x.dataset.m === id));
    const fact = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    const len = a ? Math.round((endOf(m) || { len: 0 }).len / 10) * 10 : 0;
    const stars = [first(m), ...m.bonus.map((x) => BONUS[x.k].text(x))];
    el.querySelector('#ms-detail').innerHTML = `<button class="ms-back" data-back="1">← All missions</button>
      <div class="ms-hero"><img src="${esc(picture(m))}" alt="" decoding="async"><div><h2>${esc(m.name)}</h2>
        <p><em class="ms-lv lv${m.level}">${LEVELS[m.level]}</em> ${esc(P().types[m.type].name)}, about ${m.mins}&nbsp;min</p></div></div>
      <p class="ms-brief">${esc(m.brief)}</p>
      <dl class="ms-facts">${a ? fact('Airport', `${esc(a.city || a.name)} (${m.at})`) + fact('Runway', `${n0(len)} m`) : fact('Where', esc(m.where))}${fact('Wind', windText(m))}${fact('Sky', `${skyText(m.wx)}, ${TIMES[m.time] || 'day'}`)}</dl>
      ${career() ? `<p class="ms-pay">${FG.career.missionPay(m)}</p>` : ''}<h4>Stars</h4><ol class="ms-goals">${stars.map((t, i) => `<li class="${b.got && b.got[i] ? 'got' : ''}"><i>★</i>${esc(t)}</li>`).join('')}</ol>
      <h4>Good to know</h4><ul class="ms-tips">${m.tips.map((t) => `<li>${tip(t)}</li>`).join('')}</ul>
      <div class="ms-foot">${b.tries ? `<span>${b.tries} ${b.tries === 1 ? 'try' : 'tries'}${b.fpm ? ` · best touchdown ${b.fpm} ft/min` : ''}</span>` : '<span></span>'}<button class="primary big" data-go="${m.id}">Fly this mission</button></div>`;
    el.querySelector('#ms-detail').scrollTop = 0;
  }
  function close() { if (el) { el.remove(); el = null; } }

  // ---------- setting the scene ----------
  const endAt = (code, course) => (P().ends(code) || []).slice().sort((a, b) => Math.abs(wrap180(a.course - course)) - Math.abs(wrap180(b.course - course)) || b.len - a.len)[0] || null;
  const endOf = (m) => (m.at ? endAt(m.at, m.rw) : null);
  const away = (lat, lon, brg, metres) => P().api.offset(lat, lon, brg, metres);
  const metres = (a, b) => G.distanceKm({ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] }) * 1000;
  const heights = (pts) => (FG.flat && pts.length ? FG.flat.heightsAt(pts, 12).catch(() => pts.map(() => null)) : Promise.resolve(pts.map(() => null)));
  const nowT = () => (FG.ui && FG.ui.time != null ? FG.ui.time : G.state.time);

  function applyTime(code, when) {
    const mins = (s, dflt) => { const x = /^(\d+):(\d+)/.exec(s || ''); return x ? Number(x[1]) * 60 + Number(x[2]) : dflt; };
    const sun = G.sunTimes(code, nowT()) || {};
    const want = when === 'dawn' ? mins(sun.rise, 360) + 25 : when === 'dusk' ? mins(sun.set, 1080) - 35 : when === 'night' ? Math.min(1410, mins(sun.set, 1080) + 120) : 720;
    const local = ((Math.floor(G.localTime(code, nowT())) % DAY) + DAY) % DAY;
    const ahead = ((want - local) % DAY + DAY) % DAY;
    if (ahead >= 1) G.advance(Math.round(ahead)); // (the world goes on to then; nothing is saved while flying)
    G.dirty = true;
  }
  function clearSky() {
    if (Array.isArray(G.state.winds) && G.state.winds.length) G.clearWinds();
    if (G.clearWeather && Array.isArray(G.state.wxAreas) && G.state.wxAreas.length) G.clearWeather();
  }
  // The mission's weather round (lat, lon); the wind from what it is along and across the landing runway.
  function applyWeather(m, lat, lon, course) {
    clearSky();
    const w = m.wx, head = w.head || 0, cross = w.cross || 0;
    const kt = Math.hypot(head, cross), from = wrap360(course + Math.atan2(cross, head) / DEG);
    const km = m.via ? 260 : 160;
    if (G.placeWeather) {
      G.placeWeather(lat, lon, { kind: 'mission', km, cover: w.cover || 0, rain: w.rain || 0, storm: w.storm || 0, fog: w.fog || 0, vis: w.vis || 0, base: w.base || 0, temp: w.temp || 0,
        precip: w.snow ? 'snow' : w.rain ? 'rain' : 'auto', patchy: 0.15, wind: { from, kt, gust: w.gust || 0 } });
    }
    G.placeWind(lat, lon, from, kt, km + 100); // (the same wind at every height)
  }
  // The gates: between the points given (step), moved to the valley floor (snap), `agl` over the ground there.
  async function makeGates(m) {
    if (!m.via) return [];
    let pts = m.via.map((p) => p.slice());
    if (m.step) {
      const out = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const n = Math.max(1, Math.round(metres(pts[i - 1], pts[i]) / 1000 / m.step));
        for (let k = 1; k <= n; k++) out.push([pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / n, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / n]);
      }
      pts = out;
    }
    const brg = (i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; return G.bearing({ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] }); };
    // across the way, every 200 m as far as `snap`: the lowest ground (a little nearer to the point given wins)
    const n = Math.round((m.snap || 0) * 5), tries = [];
    pts.forEach((p, i) => { const b = brg(i) + 90; for (let k = -n; k <= n; k++) tries.push(away(p[0], p[1], b, k * 200)); });
    const h = await heights(tries);
    const per = 2 * n + 1;
    const gates = pts.map((p, i) => {
      let at = i * per + n, low = Infinity;
      for (let k = 0; k < per; k++) { const y = h[i * per + k]; if (y != null && y + Math.abs(k - n) * 2 < low) { low = y + Math.abs(k - n) * 2; at = i * per + k; } }
      const ground = h[at] ?? 0;
      return { lat: tries[at][0], lon: tries[at][1], ground, h: ground + (p[2] ?? m.agl), r: p[3] || m.r || 250, hit: false, gone: false };
    });
    gates.forEach((g, i) => { const a = gates[Math.max(0, i - 1)], b = gates[Math.min(gates.length - 1, i + 1)]; g.course = a === b ? 0 : G.bearing(a, b); });
    await clearWay(gates, m);
    return gates;
  }
  // Where the straight way from one gate to the next comes too near the ground (`clear` m, up to `side` m beside it), both go
  // up as far as it takes; then none is higher than the aircraft can climb to (`climb`) or lower than it can go down to.
  async function clearWay(gates, m) {
    const clear = m.clear || 170, side = m.side || 250, up = m.climb || 0.045, down = m.sink || 0.08, pts = [], at = [], len = [];
    for (let i = 0; i + 1 < gates.length; i++) {
      const a = gates[i], b = gates[i + 1], d = len[i] = metres([a.lat, a.lon], [b.lat, b.lon]), brg = G.bearing(a, b), n = Math.ceil(d / 120);
      for (let k = 0; k <= n; k++) for (const o of [-side, 0, side]) {
        const t = k / n, p = away(a.lat, a.lon, brg, d * t);
        pts.push(o ? away(p[0], p[1], brg + 90, o) : p); at.push([i, t]);
      }
    }
    const h = await heights(pts);
    for (let round = 0; round < 12; round++) {
      let worst = 0;
      at.forEach(([i, t], k) => {
        const need = (h[k] ?? -Infinity) + clear - (gates[i].h * (1 - t) + gates[i + 1].h * t);
        if (need <= 1) return;
        const w = (1 - t) ** 2 + t ** 2;
        gates[i].h += (need * (1 - t)) / w; gates[i + 1].h += (need * t) / w;
        worst = Math.max(worst, need);
      });
      for (let i = gates.length - 2; i >= 0; i--) gates[i].h = Math.max(gates[i].h, gates[i + 1].h - up * len[i]);
      for (let i = 0; i + 1 < gates.length; i++) gates[i + 1].h = Math.max(gates[i + 1].h, gates[i].h - down * len[i]);
      if (!worst) break;
    }
  }

  let run = null, busy = false;
  async function start(id) {
    const m = find(id) || LIST[0];
    if (busy) return;
    busy = true;
    close(); closeResult();
    if (LIST.includes(m)) {
      last.id = m.id;
      try { localStorage.setItem(LAST, m.id); } catch (e) { /* */ }
    }
    if (P().active) S().paused = true;
    run = null; ready(false);
    if (line) line.hidden = true;
    const wait = document.createElement('div');
    wait.id = 'mission-wait'; wait.style.backgroundImage = `url("${picture(m)}")`; wait.innerHTML = `<div><b>${esc(m.name)}</b><span>Loading the ground</span></div>`;
    document.body.appendChild(wait);
    try {
      const e = endOf(m);
      const a = m.at ? G.airportByCode[m.at] : { lat: m.via[0][0], lon: m.via[0][1] };
      // (the sun and the clocks of the nearest airport, where there is none to land at)
      const code = m.at || Object.values(G.airportByCode).reduce((x, y) => (Math.abs(y.lat - a.lat) + Math.abs(y.lon - a.lon) < Math.abs(x.lat - a.lat) + Math.abs(x.lon - a.lon) ? y : x)).code;
      applyTime(code, m.time);
      applyWeather(m, a.lat, a.lon, e ? e.course : 0);
      const gates = await makeGates(m);
      const from = m.start;
      const opts = { type: m.type, mission: m.id, to: from.from && from.from !== m.at ? m.at : null, toEnd: e, crz: m.crz || 100, air: { turb: 0, surface: 0.8, crab: 18, ...m.air, gust: m.wx.gust || 0 } };
      if (from.nm && from.brg == null) Object.assign(opts, { mode: 'final', end: e, finalNm: from.nm });
      else if (from.from) Object.assign(opts, { mode: 'runway', end: endAt(from.from, from.rw) });
      else {
        const [lat, lon] = from.air || away(e.lat, e.lon, from.brg, from.nm * NM);
        const [here, field] = await heights([[lat, lon], e ? [e.lat, e.lon] : [lat, lon]]);
        const altM = from.air && gates[0] ? Math.max(gates[0].h, (here || 0) + (from.agl || 0) * FT) : from.agl != null ? (here || 0) + from.agl * FT : (field || 0) + from.alt * FT;
        const altFt = Math.max(altM, (here || 0) + 250) / FT;
        // (the speed given is what the airspeed indicator shows: faster through the thin air up there)
        const tas = from.kt / Math.sqrt(P().api.atmo(altFt * FT).rho / 1.225);
        opts.mode = 'takeover';
        opts.state = { lat, lon, heading: from.hdg, altFt, fieldFt: (here || 0) / FT, speedKmh: tas * 1.852, phase: from.phase || (from.air ? 'cruise' : 'descent'), lever: from.air ? 0.6 : 0.5 };
      }
      if (FG.flySelect) FG.flySelect.livery(m.livery || null);
      // (a mission that breaks an engine needs the aircraft's systems, src/systems.js, which come with the 3D deck)
      for (let i = 0; m.events && i < 60 && !FG.systems; i++) await new Promise((r) => setTimeout(r, 100));
      run = { m, opts, end: e, gates };
      P().start(opts);
      fresh();
    } catch (err) {
      console.error('mission', err);
      run = null;
      if (P().active) P().stop();
      if (FG.ui && FG.ui.toast) FG.ui.toast(`This mission did not start: ${err.message}`, true);
    }
    wait.remove();
    busy = false;
    if (!run) { if (LIST.includes(m)) open({ id: m.id }); else FG.career.open(); }
  }
  // A flight begins, also when the pilot's own menu starts it again: everything back to the start, and it waits for you.
  function fresh() {
    const s = S();
    Object.assign(run, { startAt: s.startAt, touch: null, touchAt: null, left: null, t: 0, next: 0, fired: {}, over: null, stopped: 0, ready: false, crashAt: 0, said: false, low: false });
    for (const g of run.gates) { g.hit = false; g.gone = false; }
    // (in free flying the autopilot is in and the approach armed: a mission starts in your hands)
    const F = FG.fmgc && FG.fmgc.F;
    if (F && F.on) { F.ap1 = F.ap2 = false; if (run.m.start.nm) { F.appr = false; F.latArm = F.vertArm = null; } }
    // (the glareshield only where the mission is about the autopilot: O brings it)
    if (F && F.on && F.fcu.visible !== !!(run.m.fcu && !touchy())) FG.fmgc.fcuToggle();
    document.body.classList.toggle('mission-haze', !!(run.m.wx.vis && run.m.wx.vis < 8)); // (src/mission3d.js draws the haze, not the weather's veil over the whole screen)
    // (the chase camera low behind the tail, so the gates and the runway ahead are in the picture)
    if (FG.view3d.orbit) FG.view3d.orbit.pitch = 79;
    s.paused = true;
    ready(true);
    panel();
  }

  // ---------- the flight ----------
  const onRw = (e, lat, lon) => { // how far along it from its threshold, how far right of its centre line (m)
    const d = metres([e.lat, e.lon], [lat, lon]), a = (G.bearing(e, { lat, lon }) - e.course) * DEG;
    return { along: d < 0.5 ? 0 : d * Math.cos(a), across: d < 0.5 ? 0 : d * Math.sin(a) };
  };
  // the runway (and the way along it) a point is on at the mission's airport: { e, along, across } or null
  function whichRw(lat, lon, course) {
    let got = null;
    for (const e of P().ends(run.m.at)) {
      const p = onRw(e, lat, lon);
      if (p.along < -60 || p.along > e.len + 60 || Math.abs(p.across) > e.width / 2 + 12) continue;
      const off = Math.abs(wrap180(e.course - course));
      if (!got || off < got.off) got = { e, off, ...p };
    }
    return got;
  }
  const apNow = () => !!(FG.fmgc && FG.fmgc.apOn && FG.fmgc.apOn());
  // More wind than the autopilot may land in: from 800 ft down it is yours.
  const windy = (m) => m.at && (Math.abs(m.wx.cross || 0) > 20 || ((m.air && m.air.turb) || 0) > 0.4);
  function fire(ev, i) {
    run.fired[i] = true;
    if (FG.systems && FG.systems.ready && !FG.systems.ready()) { run.fired[i] = false; return; } // (next time round)
    P().event(ev.do);
    if (ev.say) P().api.say(ev.say, 'red', 9000);
  }
  function tick() {
    if (!run) return;
    const s = S();
    if (!s.active || s.rp) return; // (s.rp: a replay, src/replay.js)
    if (s.startAt !== run.startAt) { closeResult(); fresh(); return; } // (started again from the menu, or Enter after a crash)
    if (!run.ready) {
      const b = box && box.querySelector('button');
      if (b && b.disabled && !s.loading) { b.disabled = false; b.textContent = run.m.start.from ? 'Take off' : 'Take the controls'; }
      if (!s.paused && !s.loading) { run.ready = true; ready(false); } // (P does it too)
      return;
    }
    if (run.over || s.loading) return;
    if (s.crashed) {
      if (!run.crashAt) run.crashAt = performance.now();
      if (performance.now() - run.crashAt > 3800) finish(false, s.crashed);
      else panel();
      return;
    }
    run.crashAt = 0;
    run.t = s.airT;
    if (s.paused || s.menu) return;
    const agl = P().api.agl(), m = run.m;
    (m.events || []).forEach((ev, i) => {
      if (run.fired[i]) return;
      const w = ev.when;
      if (w === 'start' || (w.agl && !s.onGround && agl > w.agl) || (w.nm && metres([run.end.lat, run.end.lon], [s.lat, s.lon]) < w.nm * NM)) fire(ev, i);
    });
    gate(s);
    if (!s.onGround && agl < 800 && windy(m) && apNow()) { FG.fmgc.disconnect('wind'); P().api.say('Too much wind for the autopilot: land it by hand', 'amber', 5000); }
    if (m.at) {
      if (s.touch && s.touch.at !== run.touchAt) touched(s);
      if (s.onGround && s.landed && s.gsMs != null && s.V < 1.2) run.stopped += 0.1; else run.stopped = 0;
      if (run.stopped > 0.8) stopped(s);
      else if (s.onGround && !s.landed && run.t > 30 && s.V < 1 && !m.start.from) finish(false, 'You stopped before the runway');
    } else if (run.next >= run.gates.length) {
      const hit = run.gates.filter((g) => g.hit).length;
      if (hit >= Math.ceil(run.gates.length * 0.7)) finish(true);
      else finish(false, `Only ${hit} of ${run.gates.length} gates: it takes ${Math.ceil(run.gates.length * 0.7)}`);
    }
    if (run && !run.over) panel();
  }
  function gate(s) {
    const g = run.gates[run.next];
    if (!g) return;
    const d = metres([g.lat, g.lon], [s.lat, s.lon]);
    const along = d * Math.cos((G.bearing(g, { lat: s.lat, lon: s.lon }) - g.course) * DEG);
    const off = Math.hypot(Math.sqrt(Math.max(0, d * d - along * along)), s.h - g.h);
    if (d < g.r * 6 && along > 0 && run.lastAlong != null && run.lastAlong <= 0) pass(g, off < g.r);
    // (well past it on another way: on to the next one)
    else if (along > g.r * 1.5 && d < 9000 && run.gates[run.next + 1]) pass(g, false);
    run.lastAlong = run.gates[run.next] === g ? along : null;
  }
  function pass(g, hit) {
    g.hit = hit; g.gone = true;
    run.next++;
    if (FG.replay) FG.replay.event('gate', hit ? `Gate ${run.next}` : `Missed gate ${run.next}`, { gate: run.next - 1, minor: !hit });
    P().api.say(hit ? `Gate ${run.next} of ${run.gates.length}` : `Missed gate ${run.next}`, hit ? 'info' : 'amber', 1600);
    if (hit && navigator.vibrate) try { navigator.vibrate(12); } catch (e) { /* */ }
  }
  function touched(s) {
    const t = s.touch;
    run.touchAt = t.at;
    const at = whichRw(t.lat, t.lon, s.track ?? s.psi);
    run.touch = { fpm: t.fpm, kt: t.kt, crab: t.crab || 0, along: at ? at.along : null, across: at ? at.across : null, ap: !!t.ap, on: !!at };
  }
  function stopped(s) {
    const at = whichRw(s.lat, s.lon, s.psi);
    if (!at) {
      const km = G.distanceKm({ lat: s.lat, lon: s.lon }, G.airportByCode[run.m.at]);
      finish(false, km > 8 ? 'Down in one piece, but not at the airport' : 'You came to a stop off the runway');
      return;
    }
    run.left = at.e.len - at.along;
    finish(true);
  }
  function finish(ok, why) {
    const s = S(), m = run.m, listed = LIST.includes(m), b = { ...best(m.id) };
    const got = [ok, ...m.bonus.map((x) => ok && !s.cks && !!BONUS[x.k].got(x, run))];
    run.over = { ok, why, got, ck: ok && s.cks > 0, stars: got.filter(Boolean).length };
    b.tries = (b.tries || 0) + 1;
    b.got = got.map((g, i) => g || !!(b.got && b.got[i]));
    b.stars = b.got.filter(Boolean).length;
    if (ok && run.touch && (!b.fpm || Math.abs(run.touch.fpm) < b.fpm)) b.fpm = Math.abs(run.touch.fpm);
    if (ok && (!b.time || run.t < b.time)) b.time = Math.round(run.t);
    if (listed) { book.m = { ...book.m, [m.id]: b }; keep(); }
    window.dispatchEvent(new CustomEvent('fg-mission-over', { detail: run })); // (the career pays: src/career.js; it may add run.over.extra and .once)
    s.paused = true;
    if (FG.replay) FG.replay.event(ok ? 'done' : 'fail', ok ? `Mission flown, ${run.over.stars} of 3 stars` : `${why}`, ok ? { stars: run.over.stars } : {});
    panel();
    result();
  }
  // A mission's flight watched again (src/replay.js): what is drawn into the world is as it was, from what was recorded.
  // Gives back what was there, for show(null, was).
  function show(rec, was) {
    if (!rec) { run = was ? was.run : null; document.body.classList.toggle('mission-haze', !!(was && was.haze)); return null; }
    const now = { run, haze: document.body.classList.contains('mission-haze') }, m = rec.job || find(rec.id); // (job: made up for the career)
    if (!m) { run = null; return now; }
    run = { m, end: endOf(m), gates: rec.gates.map((g) => ({ ...g })), next: 0, over: null, ready: true, replay: true };
    if (run.end && run.end.h == null && rec.endH != null) run.end.h = rec.endH;
    document.body.classList.toggle('mission-haze', !!(m.wx.vis && m.wx.vis < 8));
    return now;
  }

  // ---------- over the flight: "take the controls", the goal line, the result ----------
  let box = null, line = null, card = null;
  const touchy = () => !!(FG.touch && FG.touch.on);
  // a tip without its keys where there is no keyboard
  const tip = (t) => esc(matchMedia('(pointer: coarse)').matches ? t.replace(/ \((?:[A-Z0-9]|Shift \+ X)\)/g, '') : t);
  function ready(on) {
    if (box) { box.remove(); box = null; }
    if (!on) return;
    const m = run.m;
    box = document.createElement('div');
    box.id = 'mission-ready';
    box.innerHTML = `<div><h2>${esc(m.name)}</h2><p>${tip(m.tips[0])}</p><button class="primary big" disabled>Loading the ground…</button><small>${touchy() ? '&nbsp;' : 'or press Space'}</small></div>`;
    document.body.appendChild(box);
    box.querySelector('button').onclick = begin;
  }
  function begin() {
    if (!run || run.ready || S().loading) return;
    S().paused = false; S().last = null;
    S().keys.clear();
    run.ready = true;
    ready(false);
  }
  // ahead of the pilot's own keys: Space or Enter begins; Enter flies it again, Escape goes back to the missions
  window.addEventListener('keydown', (e) => {
    if (!run || !P().active || S().rp || (e.target.matches && e.target.matches('input, select, textarea'))) return;
    const go = e.key === 'Enter' || e.key === ' ';
    if (!run.ready && go) { e.preventDefault(); e.stopImmediatePropagation(); begin(); }
    else if (run.over && !e.repeat && (go || e.key === 'Escape')) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key === 'Escape') leave(); else if (e.key === 'Enter') { if (run.over.once) leave(); else start(run.m); }
    }
  }, true);

  // The goal line: where to (an arrow against the nose, the distance), the height against the gate or the glide path, the time.
  function panel() {
    if (!line) { line = document.createElement('div'); line.id = 'mission-line'; document.body.appendChild(line); }
    line.hidden = !run || !!run.over;
    if (!run || run.over) return;
    const s = S(), m = run.m, g = run.gates[run.next], e = run.end;
    const to = g || e;
    let html = '';
    if (to && !(s.onGround && s.landed)) {
      const d = metres([to.lat, to.lon], [s.lat, s.lon]);
      const turn = wrap180(G.bearing({ lat: s.lat, lon: s.lon }, to) - (s.track ?? s.psi));
      html = `<i class="ml-arrow" style="transform:rotate(${Math.round(turn)}deg)">➤</i><b>${g ? `Gate ${run.next + 1}/${run.gates.length}` : `Runway ${e.name}`}</b><span>${d > 1852 ? `${(d / NM).toFixed(1)} NM` : `${n0(d / 10) * 10 || 0} m`}</span>`;
      if (g) { const dh = (g.h - s.h) / FT; html += Math.abs(dh) < g.r / FT * 0.7 ? '<span class="ok">height good</span>' : `<span>${dh > 0 ? '▲' : '▼'} ${n0(Math.abs(dh) / 50) * 50} ft</span>`; }
      else if (Math.abs(turn) < 40 && d < 12 * NM && d > 400 && e.h != null) {
        const dh = (s.h - (e.h + 15 + Math.tan(3 * DEG) * d)) / FT, room = 60 + d * 0.012;
        html += Math.abs(dh) < room ? '<span class="ok">on the glide path</span>' : `<span class="${dh < -2 * room ? 'bad' : ''}">${n0(Math.abs(dh) / 10) * 10} ft ${dh > 0 ? 'high' : 'low'}</span>`;
      }
    } else if (s.onGround && s.landed) html = `<b>Down</b><span>${run.touch ? `${Math.abs(run.touch.fpm)} ft/min · ` : ''}brake to a stop</span>`;
    const limit = m.bonus.find((x) => x.k === 'time');
    if (limit || run.gates.length) html += `<span class="${limit && run.t > limit.max ? 'bad' : ''}">⏱ ${clock(run.t)}${limit ? ` / ${clock(limit.max)}` : ''}</span>`;
    if (html !== line.last) { line.innerHTML = html; line.last = html; }
    const fcu = !touchy() && document.getElementById('fcu'), top = fcu && !fcu.hidden ? `${Math.round(fcu.getBoundingClientRect().bottom) + 8}px` : ''; // (under the glareshield, where it is out)
    if (line.style.top !== top) line.style.top = top;
  }
  function result() {
    closeResult();
    const m = run.m, o = run.over, t = run.touch, i = LIST.indexOf(m), next = i < 0 ? null : LIST[i + 1];
    const goals = [[first(m), o.ok ? '' : ''], ...m.bonus.map((x) => [BONUS[x.k].text(x), (o.ok && BONUS[x.k].say(x, run)) || ''])];
    const rate = t ? (Math.abs(t.fpm) < 120 ? 'like butter' : Math.abs(t.fpm) < 300 ? 'smooth' : Math.abs(t.fpm) < 600 ? 'firm' : 'hard') : '';
    const facts = !o.ok ? [] : [t && ['Touchdown', `${Math.abs(t.fpm)} ft/min, ${rate}`], t && ['Speed', `${t.kt} kt`], t && t.across != null && ['Off the centre line', `${Math.abs(t.across).toFixed(1)} m`],
      t && Math.abs(t.crab) >= 1 && ['Crab', `${Math.abs(t.crab).toFixed(0)}°`], run.left != null && ['Runway left', `${n0(Math.max(0, run.left))} m`], ['Time', clock(run.t)]].filter(Boolean);
    card = document.createElement('div');
    card.id = 'mission-result';
    card.innerHTML = `<div class="mr-card ${o.ok ? 'ok' : 'no'}" role="dialog" aria-modal="true">
      <h2>${o.ok ? ['', 'You made it', 'Well flown', 'Perfect'][o.stars] : 'Not this time'}</h2>
      ${o.ok ? `<div class="mr-stars">${[1, 2, 3].map((k) => `<i class="${k <= o.stars ? 'on' : ''}" style="animation-delay:${k * 0.22}s">★</i>`).join('')}</div>` : `<p class="mr-why">${esc(o.why)}.</p>`}
      <ol class="ms-goals">${goals.map(([text, say], k) => `<li class="${o.got[k] ? 'got' : ''}"><i>★</i><span>${esc(text)}</span>${say ? `<b>${esc(say)}</b>` : ''}</li>`).join('')}</ol>
      ${o.ck ? '<p class="mr-ck">With a checkpoint only the first star counts.</p>' : ''}
      ${facts.length ? `<dl class="ms-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      ${o.extra || ''}
      <div class="mr-row"><button data-r="list"${o.once ? ' class="primary"' : ''}>${career() ? 'Career' : 'Missions'}</button>${FG.replay && FG.replay.now > 2 ? '<button data-r="replay">Watch it again</button>' : ''}${!o.ok && S().ck ? '<button data-r="ck">⟲ Checkpoint</button>' : ''}${o.once ? '' : `<button data-r="again"${o.ok && next ? '' : ' class="primary"'}>${o.ok ? 'Fly it again' : 'Try again'}</button>`}${o.ok && next ? `<button class="primary" data-r="next">Next: ${esc(next.name)}</button>` : ''}</div></div>`;
    document.body.appendChild(card);
    card.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (!b) return;
      if (b.dataset.r === 'again') start(m);
      else if (b.dataset.r === 'replay') FG.replay.watch();
      else if (b.dataset.r === 'next') start(next.id);
      else if (b.dataset.r === 'ck') { closeResult(); run.over = null; run.crashAt = 0; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })); }
      else leave();
    });
  }
  function closeResult() { if (card) { card.remove(); card = null; } }
  function leave() { closeResult(); if (P().active) P().stop(); else if (career()) FG.career.open(); else open(); }

  // left the cockpit (also from the pilot's own menu): src/boot.js opens the missions again
  window.addEventListener('fg-pilot-stop', () => {
    ready(false); closeResult();
    if (line) line.hidden = true;
    if (!busy) { run = null; clearSky(); document.body.classList.remove('mission-haze'); }
  });
  setInterval(tick, 100);
  if (FG.modes.current !== 'fly') keep();

  FG.missions = { open, close, start, show, find, list: LIST, best, BONUS, makeGates, applyTime, get run() { return run; }, get screen() { return el; } };
})();

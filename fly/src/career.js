// The career (?play=career, FG.career): fly jobs for money and research points, research and buy the aircraft of src/data/career.js,
// win the special ones, and find what lies on the map. This file
//   - keeps the career (localStorage flightgame.career; nothing of the airline is touched),
//   - shows its screen (open): Flights, Aircraft, Explore, Special,
//   - makes the jobs up: each is a mission (src/missions.js flies it, with its goal line and stars) and pays when it is over
//     (the fg-mission-over event); the missions themselves pay here too, once for each star,
//   - watches every flight (tick): the places to find, the day's balloon, first landings, crashes on a free flight.
// src/career3d.js draws the beams over the places and the balloon.
(function () {
  'use strict';
  const G = FG.game, D = FG.data.career, P = () => FG.pilot, S = () => FG.pilot.state;
  const FT = 0.3048, DEG = Math.PI / 180;
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const money = (n) => G.fmtMoney(n);
  const n0 = (x) => Math.round(x).toLocaleString('en');
  const round = (x, to = 100) => Math.round(x / to) * to;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const wrap180 = (d) => ((((d % 360) + 540) % 360) - 180);
  const ap = (code) => G.airportByCode[code];
  const city = (code) => { const a = ap(code); return a ? a.city || a.name : code; };
  const typeName = (t) => P().types[t].name;
  const short = (t) => { const x = P().types[t]; return x.maker === 'ATR' || t === 'CONCORDE' ? x.name : x.name.replace(`${x.maker} `, ''); };
  const find = (id) => D.finds.find((f) => f.id === id);
  // a die that always falls the same for the same seed
  const dice = (seed) => { let a = 0; for (const c of String(seed)) a = Math.imul(a ^ c.charCodeAt(0), 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

  // ---------- what is kept ----------
  const KEY = 'flightgame.career';
  let c = null;
  try { c = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { /* none yet */ }
  if (c && (!Array.isArray(c.planes) || !ap(c.at))) c = null;
  const fresh = (at) => ({ v: 1, money: D.start.money, points: D.start.points, at, planes: [D.start.type], known: [D.start.type], plane: D.start.type, livery: 'polished', seed: Math.floor(Math.random() * 1e9),
    finds: {}, photos: {}, sets: {}, airports: { [at]: 1 }, missions: {}, vip: 0, presents: [], cargo: 0, balloon: null, target: null, news: [], flights: 0, crashes: 0, earned: 0 });
  if (c) c = { ...fresh(c.at), ...c };
  function keep() { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) { /* full or private: only for this visit */ } }
  const today = () => (api.today ? new Date(api.today) : new Date());
  const day = () => { const d = today(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  const christmas = () => { const d = today(), m = d.getMonth(); return m === 11 || (m === 0 && d.getDate() <= 6); };
  const owns = (t) => c.planes.includes(t);
  const wide = (t) => /^(A3[3-8]|B7[78])/.test(t);
  // (what is found late is worth more: the aircraft have become dearer)
  const scale = () => 1 + 0.25 * (c.planes.length - 1);
  function earn(n, points = 0) { c.money = Math.max(0, Math.round(c.money + n)); if (n > 0) c.earned += Math.round(n); c.points += points; }
  function win(type, why) {
    if (owns(type)) return false;
    c.planes.push(type); c.known.push(type);
    c.news.push(`${typeName(type)} is yours. ${why}`);
    return true;
  }

  // ---------- airports ----------
  const ends = (code, plane) => (P().ends(code) || []).filter((e) => e.len >= plane.runway && e.width >= (plane.rough ? 15 : 28));
  const paved = (code) => (G.airportRunways(code) || []).some((r) => r[5] !== 0);
  const fits = (a, plane) => (a.size || 0) >= (plane.rough ? 1 : plane.runway >= 2500 ? 3 : 2) && (plane.rough || paved(a.code)) && ends(a.code, plane).length > 0;
  function near(lat, lon, plane, kmMax = 20000) {
    const cosLat = Math.max(0.1, Math.cos(lat * DEG)), all = Object.values(G.airportByCode).map((a) => { const x = Math.abs(wrap180(a.lon - lon)) * cosLat, y = a.lat - lat; return [x * x + y * y, a]; }).sort((p, q) => p[0] - q[0]);
    for (let i = 0; i < all.length && i < 1500; i++) if (fits(all[i][1], plane)) { const km = G.distanceKm({ lat, lon }, all[i][1]); return km <= kmMax ? { a: all[i][1], km } : null; }
    return null;
  }
  // where a flight with this aircraft starts: here, or at the nearest airport it can use
  function from(type = c.plane) {
    const a = ap(c.at), plane = D.planes[type];
    if (fits(a, plane)) return c.at;
    const n = near(a.lat, a.lon, plane);
    return n ? n.a.code : null;
  }
  const longest = (code, plane) => ends(code, plane).slice().sort((a, b) => b.len - a.len);

  // ---------- jobs ----------
  const board = { key: '', list: [] };
  function jobs() {
    const start = from(), key = `${c.plane}|${start}|${c.seed}`;
    if (board.key === key) return board.list;
    board.key = key; board.list = [];
    if (!start) return board.list;
    const type = c.plane, plane = D.planes[type], here = ap(start), r = dice(key), pick = (l) => l[Math.floor(r() * l.length)];
    const [lo, hi] = plane.km, dLat = hi / 111;
    let to = Object.values(G.airportByCode).filter((a) => Math.abs(a.lat - here.lat) <= dLat && a.code !== start && fits(a, plane)).map((a) => ({ a, km: G.distanceKm(here, a) }));
    // (an island far out: whatever is nearest)
    const inside = to.filter((x) => x.km >= lo && x.km <= hi);
    to = inside.length >= 3 ? inside : Object.values(G.airportByCode).filter((a) => a.code !== start && fits(a, plane)).map((a) => ({ a, km: G.distanceKm(here, a) })).filter((x) => x.km >= lo * 0.5).sort((p, q) => p.km - q.km).slice(0, 8);
    // (bigger places come up more often)
    const kinds = ['cargo', 'pax', 'vip', 'medical', 'cargo', 'pax'];
    for (let i = 0; i < 6 && to.length; i++) {
      const total = to.reduce((n, x) => n + 1 + (x.a.size || 0), 0);
      let roll = r() * total, k = 0;
      while (k < to.length - 1 && (roll -= 1 + (to[k].a.size || 0)) > 0) k++;
      const { a, km } = to.splice(k, 1)[0];
      const kind = kinds[i], job = D.jobs[kind], hard = i < 2 ? 0 : i < 4 ? 1 : r() < 0.6 ? 2 : 1;
      const e = pick(longest(a.code, plane).slice(0, 2)), side = r() < 0.5 ? -1 : 1, x = [0.2 + 0.2 * r(), 0.45 + 0.25 * r(), 0.75 + 0.25 * r()][hard] * plane.cross;
      const cold = Math.abs(a.lat) > 58 && r() < 0.6;
      const wx = [{ cover: 0.1 + 0.4 * r(), vis: 30 }, { cover: 0.5 + 0.4 * r(), rain: r() < 0.5 ? 0.3 : 0, vis: 12 }, { cover: 1, rain: 0.6, storm: cold ? 0 : 0.35, base: 1800, vis: 6 }][hard];
      Object.assign(wx, { head: Math.round(4 + r() * 6 + hard * 3), cross: side * Math.round(x), gust: Math.round(hard * plane.cross * 0.2) });
      if (cold && wx.rain) Object.assign(wx, { snow: true, temp: -6 });
      const W = D.weather[hard], far = clamp((km - lo) / (hi - lo), 0, 1);
      const kt = P().types[type].clbKt * (plane.km[1] > 500 ? 1.45 : plane.km[1] > 250 ? 1.1 : 1);
      const pay = round(plane.earn * job.pay * W.pay * (0.7 + 0.6 * far));
      board.list.push({ id: `${key}|${i}`, kind, icon: job.icon, what: pick(job.what), from: start, to: a.code, km, hard, wx, rw: Math.round(e.course), len: e.len,
        time: pick(hard === 2 ? ['day', 'dusk', 'night'] : ['dawn', 'day', 'day', 'dusk', 'night']), sec: Math.round((km / 1.852 / kt * 3600 * 1.25 + 420) / 30) * 30, pay, points: Math.round((D.points.flight + W.points) * (plane.know || 1)) });
    }
    return board.list;
  }
  const crosswind = (j) => Math.abs(j.wx.cross) >= 15 || Math.abs(j.wx.cross) >= 0.7 * D.planes[c.plane].cross;
  const shortRunway = (j) => j.len < D.planes[c.plane].runway * 1.15;
  // the highest ground on the way (m), as far as its tiles are there (js/ground.js; asked for when the board is drawn)
  function top(j) {
    const a = ap(j.from), b = ap(j.to), n = Math.ceil(j.km / 6);
    let h = 0;
    if (FG.ground) for (let i = 0; i <= n; i++) h = Math.max(h, FG.ground.at(a.lat + ((b.lat - a.lat) * i) / n, a.lon + (wrap180(b.lon - a.lon) * i) / n) || 0);
    return h;
  }
  // a job as a mission (src/data/missions.js says what is in one)
  function mission(j, half) {
    const job = D.jobs[j.kind], plane = D.planes[c.plane], sp = P().types[c.plane], sec = half ? 420 : j.sec;
    const e = longest(j.from, plane)[0];
    const hill = half ? 0 : top(j), clear = Math.ceil((hill / FT + 2500) / 1000) * 10; // (over the mountains)
    const level = Math.max(100, clear, Math.min(sp.engine === 'prop' ? 180 : 360, round(j.km * (sp.engine === 'prop' ? 0.7 : 0.55), 10)));
    return { id: j.id, job: j, half, name: `${j.what} to ${city(j.to)}`, type: c.plane, livery: c.livery, at: j.to, rw: j.rw, pic: 'career', icon: j.icon, level: j.hard + 1, mins: 5, crz: level,
      start: half ? { nm: Math.max(4, sp.finalNm - 2) } : { from: j.from, rw: e.course }, time: j.time, wx: j.wx, air: { turb: [0.05, 0.25, 0.45][j.hard] }, bonus: job.bonus(sec),
      tips: [half ? `Runway ${P().ends(j.to).find((x) => Math.abs(wrap180(x.course - j.rw)) < 2)?.name || ''}, ${n0(j.len)} m. About ${sp.finalKt} kt on final.` : `${n0(j.km / 1.852)} NM. The arrow at the top shows the way${sp.law === 'classic' ? '' : ', the autopilot (U) follows the flight plan'}. ⏩ speeds the flight up.${hill > 1200 ? ` Mountains up to ${n0(round(hill))} m on the way.` : ''}`] };
  }
  const missionBase = (m) => D.missions[m.level] || D.missions[1];
  function missionPay(m) {
    const got = c.missions[m.id] || 0, base = missionBase(m);
    if (got >= 3) return `All three stars paid. Flying it again pays ${money(base * 0.2)}.`;
    const left = [1, 1 + D.star, 1 + 2 * D.star].reduce((n, x, i) => (i >= got ? n + (i ? D.star : 1) : n), 0);
    return `Pays up to ${money(base * left)}${got ? ' for the stars still missing' : ''}. The aircraft is borrowed.`;
  }

  // ---------- a job or a mission is over ----------
  window.addEventListener('fg-mission-over', (ev) => {
    if (!c) return;
    const run = ev.detail, m = run.m, o = run.over, rows = [], add = (what, n) => { rows.push([what, n]); };
    const t = run.touch, fpm = t ? Math.abs(t.fpm) : null, before = c.points;
    if (m.job) {
      const j = m.job, plane = D.planes[m.type];
      if (o.ok) {
        const pay = j.pay * (m.half ? D.half : 1);
        add(m.half ? 'The landing' : 'The flight', pay);
        if (o.stars > 1) add(`${o.stars} stars`, pay * D.star * (o.stars - 1));
        if (fpm != null && fpm <= 150) add('Soft landing', pay * D.extra);
        if (crosswind(j)) add('Strong crosswind', pay * D.extra);
        if (shortRunway(j)) add('Short runway', pay * D.extra);
        if (!c.airports[j.to]) { c.airports[j.to] = 1; add(`First landing in ${city(j.to)}`, plane.earn * D.first); }
        c.points += Math.round((j.points + D.points.star * o.stars * (plane.know || 1)) * (m.half ? 0.5 : 1));
        c.at = j.to; c.flights++; c.seed = (c.seed + 1) % 1e9;
        o.once = true;
      }
      if (j.kind === 'vip') {
        if (o.ok && fpm <= D.hardVip) c.vip++; else c.vip = 0;
        if (c.vip >= 10 && win('GLOBAL7500', 'Ten quiet guests in a row.')) o.won = 'GLOBAL7500';
      }
      if (S().crashed) { c.crashes++; add('Repair', -Math.min(c.money, plane.earn * D.repair)); }
    } else if (D.presents.includes(m) || D.cargo.includes(m)) {
      const gift = D.presents.includes(m);
      if (o.ok) {
        const pay = gift ? 14000 : m.pay, again = gift ? c.presents.includes(m.id) : D.cargo.indexOf(m) < c.cargo;
        add(gift ? 'Presents delivered' : 'Cargo delivered', pay * (again ? 0.2 : 1) * (1 + D.star * (o.stars - 1)));
        if (!again) c.points += D.points.mission + D.points.star * o.stars;
        if (gift && !again) c.presents.push(m.id);
        if (!gift && !again) c.cargo++;
        c.flights++;
        o.once = !again;
        if (gift && c.presents.length >= D.presents.length && win('JU52', 'All five presents delivered. Merry Christmas!')) o.won = 'JU52';
        if (!gift && c.cargo >= D.cargo.length && win('B747-400', 'You flew all five, and she wants to stay.')) o.won = 'B747-400';
      }
      if (gift && S().crashed) { c.crashes++; add('Repair', -Math.min(c.money, D.planes['DC-3'].earn * D.repair)); }
    } else if (o.ok) {
      const had = c.missions[m.id] || 0, base = missionBase(m), now = o.stars;
      if (now > had) {
        add(had ? `Star ${had + 1}${now > had + 1 ? ` and ${now}` : ''}` : `${now} star${now > 1 ? 's' : ''}`, base * ((had ? 0 : 1) + D.star * (now - Math.max(1, had))));
        c.points += D.points.mission * (now - had);
        c.missions[m.id] = now;
      } else add('Flown again', base * 0.2);
      c.flights++;
      if (m.id === 'canyon' && o.got[1 + m.bonus.findIndex((b) => b.k === 'time')] && win('F-15C', 'Nobody has taken the canyon like that.')) o.won = 'F-15C';
    }
    const sum = rows.reduce((n, r) => n + r[1], 0);
    earn(sum);
    keep();
    if (!rows.length) return;
    o.extra = `<dl class="ca-pay">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd class="${v < 0 ? 'neg' : ''}">${money(round(v, 10))}</dd></div>`).join('')}
      <div class="sum"><dt>${c.points > before ? `+${c.points - before} research points` : 'Together'}</dt><dd class="${sum < 0 ? 'neg' : ''}">${money(round(sum, 10))}</dd></div></dl>
      ${o.won ? `<p class="ca-won">✈ ${esc(typeName(o.won))} is yours!</p>` : ''}`;
  });

  // ---------- on every flight: what there is to find ----------
  const seen = { last: null, startAt: 0, crashed: false, landed: false, warm: null };
  const metres = (a, b) => { const k = Math.cos(((a.lat + b.lat) / 2) * DEG); return [wrap180(b.lon - a.lon) * 111320 * k, (b.lat - a.lat) * 111320]; };
  // how near the way from p to q came to a place (m)
  function passed(p, q, at) {
    const [x, y] = metres(p, at), [dx, dy] = metres(p, q), l = dx * dx + dy * dy, t = l ? clamp((x * dx + y * dy) / l, 0, 1) : 0;
    return Math.hypot(x - dx * t, y - dy * t);
  }
  const free = () => !!(P().active && S().startOpts && S().startOpts.career);
  function balloon() { // one a day, a short flight from where you are
    if (!c.balloon || c.balloon.day !== day()) {
      const r = dice(`${day()}|${c.at}`), a = ap(c.at), [lat, lon] = P().api.offset(a.lat, a.lon, r() * 360, 14000 + 14000 * r());
      c.balloon = { day: day(), lat, lon, up: 500 + Math.round(400 * r()), h: null, got: false, at: c.at };
      keep();
    }
    const b = c.balloon;
    if (b.h == null && !b.asked && FG.flat) { Object.defineProperty(b, 'asked', { value: true, configurable: true, writable: true }); FG.flat.heightsAt([[b.lat, b.lon]], 11).then(([h]) => { b.h = (h || 0) + b.up; }, () => { b.asked = false; }); }
    return b;
  }
  function found(f) {
    const pay = round(f.pay * scale());
    c.finds[f.id] = day();
    earn(pay, D.points.find);
    pop(f.set === 'museum' ? '🏛' : f.set === 'volcanoes' ? '🌋' : f.set === 'hidden' ? '🕵️' : f.set === 'mountains' ? '🏔' : '🗽', f.name, f.say, pay);
    const set = D.sets.find((s) => s.id === f.set), all = D.finds.filter((x) => x.set === f.set);
    if (set && !c.sets[set.id] && all.every((x) => c.finds[x.id])) {
      c.sets[set.id] = 1; earn(set.prize, 50);
      if (set.livery) FG.liveries.keep(D.livery);
      pop(set.icon, `${set.name}: all ${all.length}`, set.livery ? `The ${D.livery.name} livery is yours, in every mode` : 'The whole collection', set.prize);
      c.news.push(`${set.name} complete: ${money(set.prize)}${set.livery ? ` and the ${D.livery.name} livery` : ''}.`);
    }
    if (f.set === 'museum' && D.museum.filter((x) => c.finds[x.id]).length >= 5 && win('CONCORDE', 'You found five of her sisters.')) pop('✈', 'Concorde is yours!', 'Five found. One of them wants to fly again', 0);
    if (c.target === f.id) c.target = null;
    keep();
  }
  function tick() {
    if (!c || !P() || !P().active || P().replaying) { if (line) line.hidden = true; seen.last = null; return; } // (a replay earns nothing)
    const s = S();
    if (s.loading || s.menu) return;
    if (s.startAt !== seen.startAt) Object.assign(seen, { startAt: s.startAt, last: null, crashed: false, landed: false, warm: null, touch: null });
    if (!s.paused && !s.crashed) {
      const now = { lat: s.lat, lon: s.lon }, was = seen.last || now, agl = P().api.agl();
      if (!s.onGround) {
        for (const f of D.finds) {
          if (c.finds[f.id] || Math.abs(f.lat - s.lat) > 0.5) continue;
          const d = passed(was, now, f) / 1000;
          if (d <= f.r && agl <= f.below) found(f);
          else if (f.set === 'hidden' && d < 14 && seen.warm !== f.id) { seen.warm = f.id; P().api.say(agl > f.below ? 'Something is down there. Go lower and look around' : 'Something is close. Look around', 'info', 5000); }
        }
        const b = balloon();
        if (!b.got && b.h != null && passed(was, now, b) < 130 && Math.abs(s.h - b.h) < 130) { b.got = true; const pay = round(D.balloon * scale()); earn(pay, 5); pop('🎈', 'Today\'s balloon', 'Another one comes tomorrow', pay); keep(); }
      }
      seen.last = now;
    }
    if (free()) freeFlight(s);
    panel(s);
  }
  // A free flight: the first landing at an airport pays, a crash costs, and where you stop is where you are.
  function freeFlight(s) {
    const type = s.type, plane = D.planes[type];
    if (s.crashed && !seen.crashed) { seen.crashed = true; c.crashes++; const cost = Math.min(c.money, plane.earn * D.repair); earn(-cost); keep(); pop('🔧', 'Repair', 'The aircraft will fly again', -cost); }
    if (!s.landed || !s.onGround || s.crashed || seen.landed === s.touch || !s.touch || s.V > 3) return;
    seen.landed = s.touch;
    let best = null;
    for (const a of Object.values(G.airportByCode)) if (Math.abs(a.lat - s.lat) < 0.1) { const km = G.distanceKm(a, s); if (km < 6 && (!best || km < best.km)) best = { a, km }; }
    if (!best || !s.touch.on) return;
    const code = best.a.code;
    if (code !== c.at) c.seed = (c.seed + 1) % 1e9;
    c.at = code; c.flights++;
    if (!c.airports[code]) { c.airports[code] = 1; const pay = round(plane.earn * D.first); earn(pay, 5); pop('🛬', `First landing in ${city(code)}`, `${Math.abs(s.touch.fpm)} ft/min, ${s.touch.rating}`, pay); } else pop('🛬', `Landed in ${city(code)}`, `${Math.abs(s.touch.fpm)} ft/min, ${s.touch.rating}`, 0);
    keep();
  }
  // a picture in photo mode of something found (within 12 km of it): half its reward once more
  window.addEventListener('fg-photo', () => {
    if (!c || !P().active || P().replaying) return;
    const s = S(), f = D.finds.filter((x) => c.finds[x.id] && !c.photos[x.id]).map((x) => ({ x, km: G.distanceKm(x, s) })).filter((x) => x.km < 12).sort((a, b) => a.km - b.km)[0];
    if (!f) return;
    c.photos[f.x.id] = 1;
    const pay = round(f.x.pay * D.photo * scale());
    earn(pay, 5); keep();
    pop('📷', `Picture of ${f.x.name}`, 'Sold to a magazine', pay);
  });

  // ---------- over the flight: what was found, and the way to the next place ----------
  let pops = null, line = null;
  function pop(icon, title, text, pay) {
    if (!pops) { pops = document.createElement('div'); pops.id = 'career-pops'; pops.setAttribute('aria-live', 'polite'); document.body.appendChild(pops); }
    const el = document.createElement('div');
    el.innerHTML = `<i>${icon}</i><div><b>${esc(title)}</b><span>${esc(text)}</span></div>${pay ? `<strong class="${pay < 0 ? 'neg' : ''}">${pay > 0 ? '+' : ''}${money(pay)}</strong>` : ''}`;
    pops.appendChild(el);
    setTimeout(() => el.classList.add('out'), 6500);
    setTimeout(() => el.remove(), 7100);
    if (navigator.vibrate) try { navigator.vibrate(20); } catch (e) { /* */ }
  }
  // the place picked in Explore, else the nearest one not found yet, or the balloon
  function next(s) {
    const t = c.target && !c.finds[c.target] && find(c.target);
    if (t && t.set !== 'hidden') return { ...t, icon: '📍' };
    let best = null;
    for (const f of D.finds) if (f.set !== 'hidden' && !c.finds[f.id] && Math.abs(f.lat - s.lat) < 2) { const km = G.distanceKm(f, s); if (km < 150 && (!best || km < best.km)) best = { ...f, km, icon: '📍' }; }
    const b = c.balloon;
    if (b && !b.got && b.h != null) { const km = G.distanceKm(b, s); if (km < 60 && (!best || km < best.km)) best = { name: 'Balloon', lat: b.lat, lon: b.lon, h: b.h, km, icon: '🎈' }; }
    return best;
  }
  function panel(s) {
    const show = free() && !s.crashed;
    if (!line) { if (!show) return; line = document.createElement('div'); line.id = 'career-line'; document.body.appendChild(line); }
    line.hidden = !show;
    if (!show) return;
    const t = next(s);
    let html = `<b>${money(c.money)}</b>`;
    if (t) {
      const km = G.distanceKm(t, s), turn = wrap180(G.bearing(s, t) - (s.track ?? s.psi));
      html += `<i class="ml-arrow" style="transform:rotate(${Math.round(turn)}deg)">➤</i><span>${t.icon} ${esc(t.name)}</span><span>${km < 10 ? km.toFixed(1) : n0(km)} km</span>`;
      if (t.h != null && km < 12) { const dh = (t.h - s.h) / FT; html += Math.abs(dh) < 250 ? '<span class="ok">height good</span>' : `<span>${dh > 0 ? '▲' : '▼'} ${n0(Math.abs(dh) / 100) * 100} ft</span>`; }
    } else html += '<span>Free flight: land anywhere</span>';
    if (html !== line.last) { line.innerHTML = html; line.last = html; }
  }

  // ---------- the screen ----------
  let el = null, tab = 'flights', map = null, layer = null, busy = false;
  const TABS = [['flights', 'Flights'], ['planes', 'Aircraft'], ['explore', 'Explore'], ['special', 'Special']];
  const SKY = ['calm', 'windy', 'rough weather'], TIMES = { dawn: 'sunrise', day: 'midday', dusk: 'sunset', night: 'night' };
  function open(o = {}) {
    if (P().active || busy) return;
    close(); FG.missions.close();
    if (o.tab) tab = o.tab;
    el = document.createElement('div');
    el.id = 'career-screen';
    document.body.appendChild(el);
    el.addEventListener('click', click);
    el.addEventListener('change', change);
    el.addEventListener('keydown', (e) => e.stopPropagation());
    FG.modes.sky(el, 'career');
    draw();
  }
  // (a picture in a livery is rendered in the background: shown when it comes, as in src/select.js)
  const plane = (t, livery) => `<img src="${esc(FG.flySelect.picture(t, livery))}" data-shot="${esc(t)}|${esc(livery)}" alt="" loading="lazy">`;
  setInterval(() => { if (el) el.querySelectorAll('[data-shot]').forEach((i) => { const u = FG.flySelect.picture(...i.dataset.shot.split('|')); if (i.getAttribute('src') !== u) i.src = u; }); }, 1500);
  function close() { if (map) { map.remove(); map = layer = null; } if (el) { el.remove(); el = null; } }
  function draw() {
    if (!el) return;
    if (map) { map.remove(); map = layer = null; }
    let card = el.querySelector('.ca-card');
    if (!card) { card = document.createElement('div'); el.appendChild(card); }
    card.className = `ms-card ca-card${c ? '' : ' ca-first'}`;
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Career');
    if (!c) { card.innerHTML = welcome(); return; }
    const left = TABS.map(([id, name]) => `<button role="tab" aria-selected="${id === tab}" class="${id === tab ? 'on' : ''}" data-tab="${id}">${name}</button>`).join('');
    card.innerHTML = `<header class="ms-head"><a class="st-back" href="${esc(FG.modes.url('menu'))}">‹ Menu</a><h2>Career</h2>
        <span class="ca-purse"><b>${money(c.money)}</b><span title="Research points">🔬 ${n0(c.points)}</span></span></header>
      <nav class="ca-tabs" role="tablist">${left}</nav>
      ${c.news.length ? `<div class="ca-news">${c.news.map((n) => `<p>🎉 ${esc(n)}</p>`).join('')}<button data-do="news">OK</button></div>` : ''}
      <div class="ca-body ca-p-${tab}" role="tabpanel">${{ flights, planes, explore, special }[tab]()}</div>`;
    if (tab === 'explore') makeMap();
  }
  const welcome = () => `<header class="ms-head"><a class="st-back" href="${esc(FG.modes.url('menu'))}">‹ Menu</a><h2>Career</h2></header>
    <div class="ca-welcome">${plane('DC-3', 'polished')}
      <h3>An old DC-3 and ${money(D.start.money)}</h3>
      <p>Fly cargo, guests and patients for money and research points. Research new aircraft and buy them. A few are not for sale: you have to earn them another way. And look out of the window, there is money out there too.</p>
      <label>Start in <select id="ca-home">${D.homes.filter(ap).map((h) => `<option value="${h}">${esc(city(h))}</option>`).join('')}</select></label>
      <button class="primary big" data-do="begin">Start my career</button></div>`;

  function flights() {
    const start = from(), list = jobs();
    const chooser = `<label class="ca-with"><span>Flying</span><select id="ca-plane">${c.planes.map((t) => `<option value="${esc(t)}"${t === c.plane ? ' selected' : ''}>${esc(short(t))}</option>`).join('')}</select></label>`;
    const rows = list.map((j, i) => {
      top(j); // (its mountains, fetched ahead)
      const extras = [crosswind(j) && 'strong crosswind', shortRunway(j) && 'short runway'].filter(Boolean);
      return `<article class="ca-job"><i>${j.icon}</i><div class="ca-what"><h4>${esc(j.what)} to ${esc(city(j.to))}</h4>
          <p>${n0(j.km)} km · <em class="ms-lv lv${j.hard + 1}">${SKY[j.hard]}</em> ${TIMES[j.time]}${c.airports[j.to] ? '' : ' · <span class="new">new airport</span>'}</p>
          ${extras.length ? `<p class="ca-plus">Bonus: ${extras.join(', ')}</p>` : ''}</div>
        <div class="ca-go"><button class="primary" data-job="${i}"><b>${money(j.pay)}</b><span>Whole flight</span></button><button data-job="${i}" data-half="1"><b>${money(round(j.pay * D.half))}</b><span>Only the landing</span></button></div></article>`;
    }).join('');
    return `<div class="ca-here"><div><b>${esc(city(c.at))}</b><span>${esc(ap(c.at).name || '')}, ${esc(c.at)}</span></div>${chooser}
        <div class="ca-acts"><button data-do="free">Free flight</button>${FG.flights ? '<button data-do="flights">My flights</button>' : ''}<button data-do="missions">Missions <span class="ca-n">★ ${Object.values(c.missions).reduce((a, b) => a + b, 0)}/${3 * FG.missions.list.length}</span></button></div></div>
      ${start && start !== c.at ? `<p class="ca-note">The ${esc(short(c.plane))} needs ${n0(D.planes[c.plane].runway)} m of runway: it waits for you in ${esc(city(start))}.</p>` : ''}
      <div class="ca-jobs">${rows || '<p class="ca-note">No airport in reach takes this aircraft. Pick another one, or buy a ticket under Explore.</p>'}</div>
      <p class="ca-foot">Three stars pay half as much again. A landing under 150 ft/min, a strong crosswind and a short runway pay 10 % more each. A crash costs a repair, ${money(D.planes[c.plane].earn * D.repair)} for the ${esc(short(c.plane))}. <button class="link" data-do="new">Other jobs</button></p>`;
  }

  function planes() {
    const node = (t) => {
      const p = D.planes[t], own = owns(t), known = c.known.includes(t), open = !p.after || owns(p.after);
      const state = own ? 'own' : known ? 'known' : open ? 'open' : 'shut';
      const act = own ? (t === c.plane ? '<span class="ca-tag on">Flying this one</span>' : `<button data-use="${esc(t)}">Fly this one</button>`)
        : known ? `<button class="primary" data-buy="${esc(t)}"${c.money < p.price ? ' disabled' : ''}>Buy · ${money(p.price)}</button>`
          : open ? `<button class="primary" data-learn="${esc(t)}"${c.points < p.points ? ' disabled' : ''}>Research · 🔬 ${p.points}</button><span class="ca-tag">then ${money(p.price)}</span>`
            : `<span class="ca-tag">🔒 after the ${esc(short(p.after))}</span><span class="ca-tag">🔬 ${p.points} · ${money(p.price)}</span>`;
      return `<div class="ca-node ${state}" title="${esc(P().types[t].blurb || '')}">${plane(t, own ? c.livery : 'white')}<h4>${esc(short(t))}</h4><p>Jobs pay about ${money(round(p.earn * 1.5, 1000))}</p>${act}</div>`;
    };
    const line = ([id, name, sub]) => `<section class="ca-line"><h3>${name} <small>${sub}</small></h3><div class="ca-row">${Object.keys(D.planes).filter((t) => D.planes[t].line === id).map(node).join('')}</div></section>`;
    const won = D.special.filter((s) => owns(s.type)).map((s) => node(s.type)).join('');
    return `<label class="ca-with ca-paint"><span>Livery</span><select id="ca-livery">${FG.liveries.all().map((l) => `<option value="${esc(l.id)}"${l.id === c.livery ? ' selected' : ''}>${esc(l.name || l.id)}</option>`).join('')}</select></label>
      ${D.lines.map(line).join('')}${won ? `<section class="ca-line"><h3>Special <small>Won, not bought</small></h3><div class="ca-row">${won}</div></section>` : ''}`;
  }

  function explore() {
    const b = balloon();
    const set = (s) => {
      const all = D.finds.filter((f) => f.set === s.id), n = all.filter((f) => c.finds[f.id]).length;
      return `<details class="ca-set"${s.id === openSet ? ' open' : ''} data-set="${s.id}"><summary><i>${s.icon}</i><b>${s.name}</b><span>${n} of ${all.length}</span></summary>
        <p>${s.text ? `${esc(s.text)}. ` : ''}${c.sets[s.id] ? 'Collection complete.' : `All of them: ${money(s.prize)}.`}</p>
        <ul>${all.map((f) => { const got = c.finds[f.id], dark = f.set === 'hidden' && !got;
          return `<li class="${got ? 'got' : ''}">${dark ? `<span>${esc(f.hint)}</span><button data-ticket="${f.id}">Go there</button>` : `<button class="link" data-show="${f.id}">${esc(f.name)}</button>${got ? `<small>${esc(f.say)}${c.photos[f.id] ? ' 📷' : ''}</small>` : `<button data-ticket="${f.id}">Go there</button>`}`}</li>`; }).join('')}</ul></details>`;
    };
    return `<div class="ca-map" id="ca-map"></div><div class="ca-finds">
        <p class="ca-note">${b.got ? '🎈 You got today\'s balloon. Another one comes tomorrow.' : `🎈 Today's balloon is ${n0(G.distanceKm(ap(b.at) || ap(c.at), b))} km from ${esc(city(b.at || c.at))}. Fly through it: ${money(round(D.balloon * scale()))}.`}</p>
        <button class="primary" data-do="free">Free flight from ${esc(city(from() || c.at))}</button>
        ${D.sets.map(set).join('')}
        <p class="ca-note">Fly close to a place to find it. A picture of it in photo mode (F9) pays half as much again. ${Object.keys(c.airports).length} airport${Object.keys(c.airports).length === 1 ? '' : 's'} visited.</p></div>`;
  }
  let openSet = 'mountains', shown = null;
  function makeMap() {
    const box = el.querySelector('#ca-map');
    if (!window.L) { box.hidden = true; return; }
    const a = ap(c.at), at = shown && find(shown) ? find(shown) : a;
    map = L.map(box, { zoomControl: true, attributionControl: false, worldCopyJump: true }).setView([at.lat, at.lon], shown ? 7 : 5);
    const esri = (svc) => `https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`;
    L.tileLayer(esri('World_Physical_Map'), { maxZoom: 12, maxNativeZoom: 8 }).addTo(map);
    L.tileLayer(esri('Reference/World_Boundaries_and_Places'), { maxZoom: 12 }).addTo(map);
    layer = L.layerGroup().addTo(map);
    const icon = (html, cls = '') => L.divIcon({ className: `ca-pin ${cls}`, html, iconSize: [26, 26], iconAnchor: [13, 13] });
    for (const code of Object.keys(c.airports)) if (ap(code) && code !== c.at) L.circleMarker([ap(code).lat, ap(code).lon], { radius: 4, weight: 1, color: '#fff', fillColor: '#2b6cb0', fillOpacity: 1 }).bindTooltip(esc(city(code))).addTo(layer);
    for (const f of D.finds) {
      const got = c.finds[f.id];
      if (f.set === 'hidden' && !got) continue;
      L.marker([f.lat, f.lon], { icon: icon(D.sets.find((s) => s.id === f.set).icon, `${got ? 'got' : ''}${c.target === f.id ? ' to' : ''}`) }).bindTooltip(`${esc(f.name)}${got ? ', found' : ''}`).on('click', () => { openSet = f.set; shown = f.id; draw(); }).addTo(layer);
    }
    const b = c.balloon;
    if (b && !b.got) L.marker([b.lat, b.lon], { icon: icon('🎈') }).bindTooltip('Today\'s balloon').addTo(layer);
    L.marker([a.lat, a.lon], { icon: icon('✈', 'me'), zIndexOffset: 1000 }).bindTooltip(`You are in ${esc(city(c.at))}`).addTo(layer);
    setTimeout(() => { if (map) map.invalidateSize(); }, 60);
  }

  function special() {
    const bar = (n, of) => `<div class="ca-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${of}" aria-valuenow="${n}">${Array.from({ length: of }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</div><small>${n} of ${of}</small>`;
    const body = {
      presents: () => {
        const on = christmas();
        return bar(c.presents.length, 5) + (on ? `<div class="ca-list">${D.presents.map((m) => `<button data-fly="${m.id}"${c.presents.includes(m.id) ? ' class="got"' : ''}>${c.presents.includes(m.id) ? '✓' : '🎁'} ${esc(m.name)}</button>`).join('')}</div>` : '<p class="ca-note">It starts again on 1 December.</p>');
      },
      canyon: () => `<div class="ca-list"><button data-mission="canyon">🏜 Canyon run</button></div>`,
      vip: () => bar(c.vip, 10) + '<p class="ca-note">VIP jobs (🥂) are on the board under Flights.</p>',
      cargo: () => (c.planes.some(wide) || c.cargo ? bar(c.cargo, 5) + `<div class="ca-list">${D.cargo.map((m, i) => `<button data-fly="${m.id}"${i > c.cargo ? ' disabled' : ''}${i < c.cargo ? ' class="got"' : ''}>${i < c.cargo ? '✓' : i > c.cargo ? '🔒' : '📦'} ${esc(m.name)}</button>`).join('')}</div>` : `<p class="ca-note">🔒 ${esc(D.special.find((s) => s.id === 'cargo').needs)}.</p>`),
      museum: () => bar(Math.min(5, D.museum.filter((f) => c.finds[f.id]).length), 5) + '<div class="ca-list"><button data-do="museum">Show them on the map</button></div>',
    };
    return D.special.map((s) => `<article class="ca-special${owns(s.type) ? ' own' : ''}">${plane(s.type, owns(s.type) ? c.livery : 'white')}
        <div><h3>${esc(typeName(s.type))}</h3><h4>${s.icon} ${esc(s.name)}</h4><p>${esc(s.text)}</p>${owns(s.type) ? '<p class="ca-tag on">Yours</p>' : ''}${body[s.id]()}</div></article>`).join('');
  }

  // ---------- what the buttons do ----------
  const go = (m) => { close(); return FG.missions.start(m); };
  function startFree() {
    const code = from();
    if (!code) return;
    const plane = D.planes[c.plane], list = ends(code, plane), e = P().bestEnd(list, code);
    keep(); close();
    FG.missions.applyTime(code, 'day');
    FG.flySelect.livery(c.livery);
    // (a fine day to look round: the game's own weather may be a gale; src/missions.js takes it away again when you leave)
    const wind = { from: ((e.course + 25) % 360 + 360) % 360, kt: 6, gust: 0 };
    if (G.placeWeather) G.placeWeather(e.lat, e.lon, { kind: 'mission', km: 350, cover: 0.25, rain: 0, storm: 0, fog: 0, vis: 45, base: 0, temp: 0, precip: 'auto', patchy: 0.2, wind });
    G.placeWind(e.lat, e.lon, wind.from, wind.kt, 450);
    P().start({ type: c.plane, mode: 'runway', end: e, to: null, crz: 100, career: true });
    if (FG.view3d.orbit) FG.view3d.orbit.pitch = 79; // (low behind the tail: the beams and the balloon are ahead, not below)
    balloon();
  }
  const fare = (km) => round(D.ticket[0] + D.ticket[1] * km, 50);
  // As a passenger to the airport nearest to a place (that takes the aircraft picked).
  function ticket(id) {
    const f = find(id), n = near(f.lat, f.lon, D.planes[c.plane]);
    if (!n) return;
    const code = n.a.code, cost = code === c.at ? 0 : fare(G.distanceKm(ap(c.at), n.a)), hidden = f.set === 'hidden' && !c.finds[f.id];
    ask(code === c.at ? `You are already in ${city(code)}, the nearest airport for the ${short(c.plane)}: ${hidden ? 'it is somewhere round here' : `${n0(n.km)} km from ${f.name}`}.`
      : `${city(code)} is the nearest airport for the ${short(c.plane)}${hidden ? '' : `, ${n0(n.km)} km from ${f.name}`}. A ticket there costs ${money(cost)}. Your aircraft come along.`,
    c.money < cost ? null : code === c.at ? 'Free flight' : 'Buy the ticket', () => {
      if (!hidden) c.target = id;
      if (code === c.at) { startFree(); return; }
      earn(-cost); c.at = code; c.seed = (c.seed + 1) % 1e9;
      if (!c.balloon.got) c.balloon = null; // (it comes along: always a short flight from where you are)
      shown = hidden ? null : id;
      keep(); draw();
    }, c.money < cost ? `You have ${money(c.money)}.` : '');
  }
  function ask(text, yes, then, no) {
    const d = document.createElement('div');
    d.className = 'ca-ask';
    d.innerHTML = `<div role="alertdialog" aria-modal="true"><p>${esc(text)}${no ? ` ${esc(no)}` : ''}</p><div class="row"><button data-ask="no">${yes ? 'Cancel' : 'Close'}</button>${yes ? `<button class="primary" data-ask="yes">${esc(yes)}</button>` : ''}</div></div>`;
    el.appendChild(d);
    d.querySelector(yes ? '.primary' : 'button').focus();
    d.addEventListener('click', (e) => { const b = e.target.closest('[data-ask]'); if (!b && e.target !== d) return; e.stopPropagation(); d.remove(); if (b && b.dataset.ask === 'yes') then(); });
    d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); d.remove(); } });
  }
  function click(e) {
    const sum = e.target.closest('summary');
    if (sum) { openSet = sum.parentElement.open ? null : sum.parentElement.dataset.set; return; }
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.tab) { tab = d.tab; shown = null; draw(); }
    else if (d.job) go(mission(jobs()[Number(d.job)], !!d.half));
    else if (d.use) { c.plane = d.use; keep(); draw(); }
    else if (d.learn) { const p = D.planes[d.learn]; if (c.points >= p.points) { c.points -= p.points; c.known.push(d.learn); keep(); draw(); } }
    else if (d.buy) { const p = D.planes[d.buy]; if (c.money >= p.price && c.known.includes(d.buy)) { c.money -= p.price; c.planes.push(d.buy); c.plane = d.buy; keep(); draw(); } }
    else if (d.fly) go([...D.presents, ...D.cargo].find((m) => m.id === d.fly));
    else if (d.mission) { close(); FG.missions.open({ id: d.mission }); }
    else if (d.ticket) ticket(d.ticket);
    else if (d.show) { shown = d.show; const f = find(d.show); if (!c.finds[f.id]) c.target = f.id; keep(); if (map) map.setView([f.lat, f.lon], 8); }
    else if (d.do === 'begin') { c = fresh(el.querySelector('#ca-home').value); tab = 'flights'; keep(); draw(); }
    else if (d.do === 'news') { c.news = []; keep(); draw(); }
    else if (d.do === 'new') { c.seed = (c.seed + 1) % 1e9; keep(); draw(); }
    else if (d.do === 'free') startFree();
    else if (d.do === 'missions') { close(); FG.missions.open(); }
    else if (d.do === 'flights') { close(); FG.flights.open(); }
    else if (d.do === 'museum') { tab = 'explore'; openSet = 'museum'; draw(); }
  }
  function change(e) {
    if (e.target.id === 'ca-plane') { c.plane = e.target.value; keep(); draw(); }
    else if (e.target.id === 'ca-livery') { c.livery = e.target.value; keep(); draw(); }
  }

  setInterval(tick, 100);
  window.addEventListener('fg-pilot-stop', () => { if (line) line.hidden = true; keep(); });
  const api = FG.career = { open, close, missionPay, jobs, mission, found, tick, from, near, startFree, today: null,
    get c() { return c; }, set c(x) { c = x ? { ...fresh(x.at || 'INN'), ...x } : null; board.key = ''; }, get free() { return free(); }, get screen() { return el; }, go, // (the tests, src/career3d.js)
    get next() { return next(S()); } };
})();

// The Weather window (F4, ☁ in the 3D view, the menu, a click on the weather chip): open any time, on the 2D map, in
// the 3D view, while the game runs. It says the weather where you look, switches the weather everywhere (made up or
// real), and sets the weather by hand for one area: a thunderstorm round Zurich, fog over London, a gale at an
// airport, for good or for some hours. Outside the areas the weather is the game's own (local, js/wxmodel.js).
// The areas are state.wxAreas (G.placeWeather / setWeather / removeWeather; what they hold: js/wxmodel.js areaAt),
// kept in the save game (also in the Rust app). The one picked last is edited live by the sliders.
(function () {
  'use strict';
  const G = FG.game;
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pad3 = (n) => String(n).padStart(3, '0');
  const pct = (x) => `${Math.round(x * 100)}%`;

  // The kinds to pick from: the area's settings (the rest as BLANK). `wind: true`: a wind of `kt` from where it blows now.
  const BLANK = { cover: 0.5, rain: 0, storm: 0, fog: 0, precip: 'auto', vis: 0, base: 0, temp: 0, wind: null, patchy: 0.7 };
  const KINDS = {
    clear: ['☀️', 'Clear', { cover: 0, patchy: 0.4 }],
    fair: ['⛅', 'Some clouds', { cover: 0.35 }],
    cloudy: ['🌥', 'Cloudy', { cover: 0.68 }],
    overcast: ['☁️', 'Overcast', { cover: 0.97, patchy: 0.3, base: 1500 }],
    showers: ['🌦', 'Showers', { cover: 0.5, rain: 0.08, storm: 0.38 }],
    rain: ['🌧', 'Rain', { cover: 0.96, rain: 0.75, patchy: 0.5, base: 1200 }],
    storm: ['⛈', 'Thunderstorms', { cover: 0.45, rain: 0.1, storm: 0.95 }],
    snow: ['🌨', 'Snow', { cover: 0.96, rain: 0.6, precip: 'snow', temp: -8, patchy: 0.5 }],
    blizzard: ['❄️', 'Blizzard', { cover: 1, rain: 0.95, precip: 'snow', temp: -12, storm: 0.6, vis: 0.4, wind: { kt: 40, gust: 20 }, patchy: 0.3 }],
    fog: ['🌫', 'Fog', { cover: 0.1, fog: 0.85, patchy: 0.4, wind: { kt: 3, gust: 0 } }],
    gale: ['🌬', 'Gale', { cover: 0.8, rain: 0.35, wind: { kt: 50, gust: 25 } }],
    custom: ['🎛', 'Own', null],
  };
  const LASTS = [['0', 'For good'], ['60', '1 h'], ['180', '3 h'], ['360', '6 h'], ['720', '12 h'], ['1440', '1 day']];
  // name -> [label, min, max, step, text(x)]; the area's value (wind ones in .wind)
  const SLIDERS = {
    km: ['Size (radius)', 10, 1000, 5, (x) => `${x} km`],
    cover: ['Clouds', 0, 1, 0.01, pct],
    rain: ['Rain or snow', 0, 1, 0.01, (x) => (x ? pct(x) : 'none')],
    storm: ['Showers and thunderstorms', 0, 1, 0.01, (x) => (x < 0.02 ? 'none' : x < 0.45 ? `showers ${pct(x)}` : `thunder ${pct(x)}`)],
    fog: ['Fog', 0, 1, 0.01, (x) => (x ? pct(x) : 'none')],
    patchy: ['Even ↔ in patches', 0, 1, 0.05, pct],
    vis: ['Visibility', 0, 50, 0.1, (x) => (x ? (x < 1 ? `${Math.round(x * 1000)} m` : `${x} km`) : 'as it comes')],
    base: ['Cloud base', 0, 15000, 100, (x) => (x ? `${x} ft` : 'as it comes')],
    temp: ['Temperature', -30, 30, 1, (x) => (x ? `${x > 0 ? '+' : ''}${x} °C` : 'as it is')],
    'wind.from': ['Wind from', 0, 355, 5, (x) => `${pad3(x)}°`],
    'wind.kt': ['Wind speed', 0, 150, 1, (x) => `${x} kt`],
    'wind.gust': ['Gusts on top', 0, 60, 1, (x) => (x ? `+${x} kt` : 'none')],
  };

  const st = {
    win: null,
    pick: null,   // the area the sliders change (id), null: the next one placed
    draft: { kind: 'storm', km: 150, ...BLANK, ...KINDS.storm[2], until: 0 }, // (until: minutes it lasts, 0 for good)
    picking: null, // the map click handler while placing on the map
    group: null, sig: null, els: [], m3: null,
  };
  const area = () => (st.pick != null && G.state ? G.state.wxAreas.find((a) => a.id === st.pick) : null);
  const now = () => G.state.time;

  // ---------- where ----------
  function lookAt() { // where you look: the plane followed in 3D, else the map's centre
    const v = FG.view3d;
    const m3 = v && v.on && v.map;
    const c = m3 ? m3.getCenter() : FG.ui.map.getCenter();
    return [c.lat, c.lng];
  }
  const selectedAirport = () => FG.ui && FG.ui.selectedAirport;

  // ---------- setting it ----------
  // A kind picked: its settings over the blank ones (a wind from where it blows there now).
  function kindSettings(kind, lat, lon) {
    const k = KINDS[kind] && KINDS[kind][2];
    if (!k) return null;
    const o = { ...BLANK, ...k, kind };
    if (k.wind) {
      const w = G.weatherAt(lat, lon, now());
      o.wind = { from: Math.round(w.windFrom / 5) * 5 % 360, ...k.wind };
    }
    return o;
  }
  function place(lat, lon) {
    const d = st.draft;
    const o = { ...d, wind: d.wind && { ...d.wind }, until: d.until ? now() + d.until : null };
    if (o.wind && o.wind.from == null) o.wind.from = Math.round(G.weatherAt(lat, lon, now()).windFrom / 5) * 5 % 360;
    const err = G.placeWeather(lat, lon, o);
    if (err) { toast(err, true); return; }
    st.pick = G.state.wxAreas[G.state.wxAreas.length - 1].id;
    toast(`${KINDS[d.kind] ? KINDS[d.kind][1] : 'Weather'} set ${d.km} km round ${G.nearestPlace(lat, lon)}.`);
    changed();
  }
  function changed() {
    if (FG.weather) FG.weather.redraw();
    if (FG.view3d && FG.view3d.on && FG.view3d.map) FG.view3d.map.triggerRepaint();
    sync(true);
    render();
  }
  function toast(msg, bad) { if (FG.ui && FG.ui.toast) FG.ui.toast(msg, bad); }
  // A setting changed: the area picked at once, else the one placed next.
  function set(name, x) {
    const a = area();
    if (name.startsWith('wind.')) {
      const k = name.slice(5);
      if (a) G.setWeather(a.id, { wind: { [k]: x }, kind: 'custom' });
      else { st.draft.wind = { from: 270, kt: 15, gust: 0, ...st.draft.wind, [k]: x }; st.draft.kind = 'custom'; }
    } else if (a) G.setWeather(a.id, { [name]: x, ...(name === 'km' ? null : { kind: 'custom' }) });
    else { st.draft[name] = x; if (name !== 'km') st.draft.kind = 'custom'; }
    if (FG.weather) FG.weather.redraw();
    sync(true);
  }
  function setKind(kind) {
    const a = area();
    const [lat, lon] = a ? [a.lat, a.lon] : lookAt();
    const o = kindSettings(kind, lat, lon);
    if (!o) return;
    if (a) G.setWeather(a.id, o);
    else Object.assign(st.draft, o);
    changed();
  }
  function setLasts(min) {
    const a = area();
    if (a) G.setWeather(a.id, { until: min ? now() + min : null });
    else st.draft.until = min;
    changed();
  }
  function setWind(on) {
    const a = area();
    const [lat, lon] = a ? [a.lat, a.lon] : lookAt();
    const w = on ? { from: Math.round(G.weatherAt(lat, lon, now()).windFrom / 5) * 5 % 360, kt: 20, gust: 0 } : null;
    if (a) G.setWeather(a.id, { wind: w, kind: 'custom' });
    else { st.draft.wind = w; st.draft.kind = 'custom'; }
    changed();
  }
  // Click on the map (2D or 3D) to place it there; again stops.
  function pickOnMap() {
    const stop = () => {
      if (!st.picking) return;
      st.picking.map.off('click', st.picking.fn);
      st.picking = null;
      document.getElementById('map').classList.remove('wind-pick');
    };
    if (st.picking) { stop(); render(); return; }
    const m3 = FG.view3d && FG.view3d.on && FG.view3d.map;
    const map = m3 || FG.ui.map;
    const fn = (e) => { const ll = e.lngLat || e.latlng; stop(); place(ll.lat, ll.lng); };
    map.on('click', fn);
    st.picking = { map, fn };
    document.getElementById('map').classList.add('wind-pick');
    render();
  }

  // ---------- the window ----------
  const valueOf = (o, name) => (name.startsWith('wind.') ? (o.wind ? o.wind[name.slice(5)] : 0) : o[name]);
  function slider(o, name) {
    const [l, a, b, step, text] = SLIDERS[name];
    const x = valueOf(o, name) ?? 0;
    return `<label class="wxw-row"><span>${l}</span><output data-out="${name}">${esc(text(x))}</output>
      <input type="range" data-wx="${name}" min="${a}" max="${b}" step="${step}" value="${x}" aria-label="${l}"></label>`;
  }
  const chips = (group, list, on) => `<div class="chips wxw-chips" data-group="${group}">${list.map(([id, name, title]) =>
    `<button data-v="${id}"${title ? ` title="${esc(title)}"` : ''} class="${id === on ? 'on' : ''}" aria-pressed="${id === on}">${name}</button>`).join('')}</div>`;
  function left(a) {
    if (a.until == null) return 'for good';
    const m = a.until - now();
    if (m <= 0) return 'over';
    return m >= 120 ? `${Math.round(m / 60)} h more` : `${Math.max(1, Math.round(m))} min more`;
  }
  function render() {
    if (!st.win || !st.win.shown || !G.state) return;
    const body = st.win.body;
    const top = body.scrollTop;
    const a = area();
    const o = a || st.draft;
    const lasts = a ? (a.until == null ? '0' : null) : String(st.draft.until || 0);
    const ap = selectedAirport();
    const list = G.state.wxAreas;
    body.innerHTML = `
      <div class="wxw-here" data-here></div>
      <h4>Everywhere</h4>
      ${chips('mode', [['sim', '🌍 Realistic', 'Made up from the real climate: seasons, fronts, hurricanes, showers in patches. Works offline'],
        ['live', '📡 Live', 'The real weather now, from Open-Meteo (needs the internet)']], FG.weather ? FG.weather.mode : 'sim')}
      ${FG.weather && FG.weather.mode === 'live' ? `<p class="muted small">${esc(FG.weather.liveStatus || 'waiting for the real weather…')}</p>` : ''}
      <label class="wxw-check"><input type="checkbox" data-check="show"${FG.weather && FG.weather.enabled() ? ' checked' : ''}> Show clouds, rain and snow on the maps</label>
      <h4>${a ? `Editing: ${KINDS[a.kind] ? KINDS[a.kind][0] : '🎛'} near ${esc(G.nearestPlace(a.lat, a.lon))} <button class="mini" data-do="new" title="Stop editing it: the settings are for the next one">New</button>` : 'Set the weather in one area'}</h4>
      ${chips('kind', Object.entries(KINDS).filter(([k]) => k !== 'custom' || o.kind === 'custom').map(([k, d]) => [k, `${d[0]} ${d[1]}`]), o.kind)}
      ${slider(o, 'km')}
      <div class="wxw-pair"><span>Lasts</span>${chips('lasts', LASTS, lasts)}</div>
      ${a ? `<p class="muted small">${left(a)}</p>` : ''}
      ${a ? '' : `<div class="wxw-place">
        <button class="primary" data-do="here" title="Where you look: the plane you follow, or the middle of the map">📍 Here</button>
        <button class="${st.picking ? 'on' : ''}" data-do="map" title="Then click on the map (2D or 3D)">${st.picking ? 'Click on the map… (stop)' : '🗺 On the map'}</button>
        ${ap ? `<button data-do="airport">At ${esc(ap)}</button>` : ''}</div>`}
      <details class="wxw-more" open><summary>Clouds, rain, fog</summary>
        ${['cover', 'base', 'rain', 'storm', 'fog', 'vis', 'patchy'].map((n) => slider(o, n)).join('')}
        <div class="wxw-pair"><span>Falls as</span>${chips('precip', [['auto', 'By the temperature'], ['rain', 'Rain'], ['snow', 'Snow']], o.precip || 'auto')}</div>
        ${slider(o, 'temp')}
      </details>
      <details class="wxw-more"${o.wind ? ' open' : ''}><summary>Wind</summary>
        <label class="wxw-check"><input type="checkbox" data-check="wind"${o.wind ? ' checked' : ''}> Set the wind (else the weather's own)</label>
        ${o.wind ? ['wind.from', 'wind.kt', 'wind.gust'].map((n) => slider(o, n)).join('') : ''}
        <p class="muted small">Planes crab into it and the runways there turn into it (from the next flights on).</p>
      </details>
      <h4>Set by hand <span class="muted">${list.length || 'none'}</span></h4>
      ${list.map((x) => `<div class="wxw-item${x.id === st.pick ? ' on' : ''}">
        <button class="wxw-go" data-pick="${x.id}" title="Edit it and look at it">${KINDS[x.kind] ? KINDS[x.kind][0] : '🎛'} ${esc(KINDS[x.kind] ? KINDS[x.kind][1] : 'Own')} · ${esc(G.nearestPlace(x.lat, x.lon))} · ${x.km} km · ${left(x)}</button>
        <button class="mini" data-del="${x.id}" title="Take it away">✕</button></div>`).join('')}
      ${list.length > 1 ? '<button data-do="clear">Take all away</button>' : ''}
      <p class="muted small">Outside these the weather is the game's own, different from place to place. F4 opens and closes this.</p>`;
    body.scrollTop = top;
    here();
  }
  function here() {
    const el = st.win && st.win.shown && st.win.body.querySelector('[data-here]');
    if (!el || !G.state) return;
    const [lat, lon] = lookAt();
    el.innerHTML = `<b>Here</b> <span class="muted">(${esc(G.nearestPlace(lat, lon))})</span><br>${esc(FG.weather ? FG.weather.text(G.weatherAt(lat, lon, now())) : '')}`;
  }
  function onInput(e) {
    const t = e.target;
    const name = t.dataset.wx;
    if (!name) return;
    const x = Number(t.value);
    set(name, x);
    const out = st.win.body.querySelector(`[data-out="${name}"]`);
    if (out) out.textContent = SLIDERS[name][4](x);
    if (name !== 'km') st.win.body.querySelectorAll('[data-group="kind"] button').forEach((b) => b.classList.toggle('on', b.dataset.v === 'custom'));
  }
  function onClick(e) {
    const t = e.target.closest('button, input');
    if (!t) return;
    const g = t.closest('[data-group]');
    if (g && t.dataset.v != null) {
      const v = t.dataset.v;
      if (g.dataset.group === 'kind') setKind(v);
      else if (g.dataset.group === 'lasts') setLasts(Number(v));
      else if (g.dataset.group === 'precip') { set('precip', v); render(); }
      else if (g.dataset.group === 'mode' && FG.weather) { FG.weather.setMode(v); render(); }
      return;
    }
    if (t.dataset.check === 'show') {
      const L2 = FG.ui && FG.ui.overlays && FG.ui.overlays['Clouds and weather'];
      if (L2) { if (t.checked) FG.ui.map.addLayer(L2); else FG.ui.map.removeLayer(L2); }
      return;
    }
    if (t.dataset.check === 'wind') { setWind(t.checked); return; }
    if (t.dataset.pick) {
      st.pick = Number(t.dataset.pick);
      const a = area();
      if (a) goTo(a);
      render();
      return;
    }
    if (t.dataset.del) {
      G.removeWeather(Number(t.dataset.del));
      if (st.pick === Number(t.dataset.del)) st.pick = null;
      changed();
      return;
    }
    switch (t.dataset.do) {
      case 'new': st.pick = null; render(); break;
      case 'here': { const [lat, lon] = lookAt(); place(lat, lon); break; }
      case 'map': pickOnMap(); break;
      case 'airport': { const ap = G.airportByCode[selectedAirport()]; if (ap) place(ap.lat, ap.lon); break; }
      case 'clear': G.clearWeather(); st.pick = null; changed(); break;
      default:
    }
  }
  // Look at an area (unless a plane is followed in 3D: then it stays on the plane).
  function goTo(a) {
    const v = FG.view3d;
    if (v && v.on && v.map) { if (!v.follow) v.map.easeTo({ center: [a.lon, a.lat] }); return; }
    FG.ui.map.panTo([a.lat, a.lon]);
  }

  function open() {
    if (st.win && st.win.shown) return;
    st.win = FG.win.open('weather', { title: '🌦 Weather <span class="muted">F4</span>', at: [Math.max(20, window.innerWidth - 400), 70], width: 340, className: 'wxw-win', onClose: closed });
    if (!st.win.body.dataset.wired) {
      st.win.body.dataset.wired = '1';
      st.win.body.addEventListener('input', onInput);
      st.win.body.addEventListener('click', onClick);
    }
    render();
    sync(true);
  }
  function closed() {
    if (st.picking) pickOnMap(); // (stops it)
    sync(true);
  }
  function toggle() { if (st.win && st.win.shown) st.win.close(); else open(); }

  // ---------- the areas on the maps (while the window is open) ----------
  // 2D: a dashed circle and a badge; 3D: the badge over the canvas.
  function badge(a) {
    const k = KINDS[a.kind] || KINDS.custom;
    return `<div class="wx-wind-in wx-area-in${a.id === st.pick ? ' on' : ''}">${k[0]} ${esc(k[1])}${a.wind ? ` · ${pad3(a.wind.from)}° ${a.wind.kt} kt` : ''}</div>`;
  }
  function sync(force) {
    const map2 = FG.ui && FG.ui.map;
    if (!map2 || !G.state) return;
    const show = !!(st.win && st.win.shown);
    const list = show ? G.state.wxAreas : [];
    const sig = `${st.pick}|${list.map((a) => `${a.id}:${a.lat}:${a.lon}:${a.km}:${a.kind}:${a.wind ? `${a.wind.from}/${a.wind.kt}` : ''}`).join(',')}`;
    if (sig !== st.sig || force) {
      st.sig = sig;
      if (!st.group) st.group = L.layerGroup().addTo(map2);
      st.group.clearLayers();
      for (const a of list) {
        L.circle([a.lat, a.lon], { radius: a.km * 1000, pane: 'clouds', color: a.id === st.pick ? '#fbbf24' : '#a5b4fc', weight: 1.5, dashArray: '6 6', fill: false, interactive: false }).addTo(st.group);
        L.marker([a.lat, a.lon], { interactive: false, icon: L.divIcon({ className: 'wx-wind', html: badge(a), iconSize: null }) }).addTo(st.group);
      }
      const fx = document.getElementById('wx-fx');
      for (const { e } of st.els) e.remove();
      st.els = fx ? list.map((a) => {
        const e = document.createElement('div');
        e.className = 'wx-wind wx-wind-3d';
        e.innerHTML = badge(a);
        fx.appendChild(e);
        return { e, a };
      }) : [];
    }
    const m3 = FG.view3d && FG.view3d.on && FG.view3d.map;
    if (m3 && st.m3 !== m3) { st.m3 = m3; m3.on('move', place3d); }
    place3d();
  }
  function place3d() {
    const m3 = FG.view3d && FG.view3d.on && FG.view3d.map;
    for (const { e, a } of st.els) {
      e.hidden = !m3;
      if (!m3) continue;
      const p = m3.project([a.lon, a.lat]);
      e.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
    }
  }

  // Once a second: the areas that are over go, the window's "here" line follows.
  let lastRender = 0;
  setInterval(() => {
    if (document.hidden || !G.state) return;
    const over = (G.state.wxAreas || []).filter((a) => a.until != null && a.until <= now());
    for (const a of over) { G.removeWeather(a.id); if (st.pick === a.id) st.pick = null; }
    if (over.length) changed();
    sync(false);
    if (st.win && st.win.shown) {
      here();
      if (Date.now() - lastRender > 30000 && !st.win.el.contains(document.activeElement)) { lastRender = Date.now(); render(); } // (the time left)
    }
  }, 1000);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'F4' || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target && e.target.closest && e.target.closest('input, textarea, select')) return;
    toggle();
    e.preventDefault();
  });
  window.addEventListener('DOMContentLoaded', () => {
    const b = document.getElementById('weather-toggle');
    if (b) b.addEventListener('click', () => { document.getElementById('menu').hidden = true; toggle(); });
  });

  FG.wxWin = { open, toggle, get shown() { return !!(st.win && st.win.shown); }, KINDS };
})();

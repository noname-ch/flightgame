// Photo mode (📷 in the 3D view, the menu, F9): the game stands still and everything round the planes can be set for a
// picture: the camera (round the plane or free, lens, tilt, focus), the time of day and year (the sun, through
// G.sunTime), the weather (G.photoWx: looks only, the flights never see it), the render quality and the look of the
// picture. js/photo3d.js draws it (High and Ultra: real cloud volumes with the light through them, shadows, haze,
// light rays; the picture gets finer while the camera rests). Leaving puts everything back as it was.
// FG.photo: { active, open(), close(), s (settings), scene() what the renderer needs, click(point), shoot() }.
(function () {
  'use strict';
  const G = FG.game;
  const KEY = 'flightgame.photo';
  const DAY = 1440;
  const DEG = Math.PI / 180;
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // The weathers to pick from; a slider moved makes it 'custom'.
  // cover, cirrus, storm, rain, snow, fog, soft (0 heaped … 1 a layer) 0 … 1; base and thick in metres; haze × clean air
  const CLEAR = { cover: 0, base: 1300, thick: 1200, density: 1, soft: 0, cirrus: 0, storm: 0, haze: 1, fog: 0, rain: 0, snow: 0 };
  const WEATHER = {
    game: ['As in the game', null],
    clear: ['Clear', {}],
    fair: ['Fair', { cover: 0.36, base: 1400, thick: 1100, cirrus: 0.2 }],
    broken: ['Broken', { cover: 0.58, base: 1300, thick: 1700, cirrus: 0.25 }],
    high: ['High ice', { cirrus: 0.8 }],
    sea: ['Sea of clouds', { cover: 0.94, base: 500, thick: 480, soft: 0.8 }],
    overcast: ['Overcast', { cover: 0.97, base: 1100, thick: 900, soft: 1, haze: 1.6 }],
    storm: ['Thunderstorm', { cover: 0.42, base: 1200, thick: 1500, density: 1.2, cirrus: 0.25, storm: 0.8, haze: 1.6 }],
    rain: ['Rain', { cover: 0.95, base: 1300, thick: 1800, soft: 0.6, rain: 0.7, haze: 3.5 }],
    snow: ['Snow', { cover: 0.96, base: 1300, thick: 1500, soft: 0.8, snow: 0.6, haze: 3 }],
    fog: ['Morning fog', { fog: 0.5, haze: 1.6, cirrus: 0.2 }],
  };
  const LIGHT = [ // the sun's height to look for, before noon (-1) or after (1)
    ['Sunrise', 1.5, -1], ['Morning', 22, -1], ['Noon', 90, 0], ['Golden hour', 7, 1], ['Sunset', 0.6, 1], ['Blue hour', -5, 1], ['Night', -90, 0],
  ];
  const NONE = { exposure: 0, contrast: 0, saturation: 1, warmth: 0, tint: 0, fade: 0, mono: 0, grain: 0, vignette: 0.15, low: [0, 0, 0], high: [0, 0, 0] };
  const LOOKS = {
    natural: ['Natural', {}],
    vivid: ['Vivid', { contrast: 0.3, saturation: 1.28 }],
    film: ['Film', { contrast: 0.22, saturation: 0.95, warmth: 0.12, fade: 0.45, grain: 0.35, vignette: 0.3, low: [0.0, 0.012, 0.02], high: [0.02, 0.01, -0.015] }],
    warm: ['Warm', { contrast: 0.15, saturation: 1.1, warmth: 0.4 }],
    cold: ['Cold', { contrast: 0.2, saturation: 0.88, warmth: -0.35 }],
    cinema: ['Cinema', { contrast: 0.35, saturation: 1.05, vignette: 0.35, low: [-0.02, 0.012, 0.035], high: [0.04, 0.012, -0.03] }],
    faded: ['70s', { contrast: -0.1, saturation: 0.82, warmth: 0.3, fade: 1, grain: 0.3, vignette: 0.35, tint: 0.15 }],
    noir: ['Black & white', { contrast: 0.45, mono: 1, grain: 0.35, vignette: 0.35 }],
  };
  const QUALITIES = {
    game: ['Game', 'As the game draws it, with the look, focus and frame below.'],
    high: ['High', 'Clouds as real volumes: sunlight through them, their shadows, haze and light rays. Gets finer for some seconds while the camera rests.'],
    ultra: ['Ultra', 'The same with finer clouds and three times as many samples. Takes longer; for fast graphics chips.'],
  };
  const FRAMES = { full: ['Full', 0], '16:9': ['16:9', 16 / 9], '21:9': ['21:9', 21 / 9], '3:2': ['3:2', 1.5], '1:1': ['1:1', 1], '4:5': ['4:5', 0.8], '9:16': ['9:16', 9 / 16] };
  const SIZES = { screen: ['Screen', 0], '4k': ['4K', 3840], '6k': ['6K', 5760] };

  // Kept between visits: the quality, look and frame (not the time and weather).
  const s = { quality: touch || FG.lite ? 'game' : 'high', look: 'natural', ...NONE, glow: 0.35, rays: 1, shade: 0, realSize: true, labels: false, frame: 'full', grid: false, size: 'screen', format: 'jpg' };
  const KEEP = Object.keys(s);
  try { const k = JSON.parse(localStorage.getItem(KEY)) || {}; for (const n of KEEP) if (k[n] !== undefined && typeof k[n] === typeof s[n]) s[n] = k[n]; } catch (e) { /* private mode */ }
  // A picture's own: the weather, time, camera
  const own = { weather: 'game', wx: { ...CLEAR }, minutes: null, season: null, lens: 36, roll: 0, aperture: 0, focusAt: null };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ ...Object.fromEntries(KEEP.map((n) => [n, s[n]])), ...(ph.failed ? { quality: ph.failed } : null) })); } catch (e) { /* private mode */ } };

  const ph = { active: false, version: 0, panel: null, was: null, hidden: [], keys: new Set(), shooting: false, home: null };
  const v3 = () => FG.view3d;
  const map = () => v3() && v3().map;
  const photo = () => v3() && v3().photo;
  const $ = (q) => ph.panel && ph.panel.querySelector(q);

  // ---------- what the renderer draws ----------
  // (called every frame) Everything js/photo3d.js reads; `sceneKey` changes when the picture has to be made again,
  // the rest (exposure, focus, look) only acts on the finished one.
  function scene() {
    const w = own.wx;
    const c = map().getCenter();
    const gk = `${c.lat.toFixed(3)},${c.lng.toFixed(3)}`;
    if (ph.groundKey !== gk) { ph.groundKey = gk; ph.ground = map().queryTerrainElevation(c) || 0; }
    const ground = ph.ground;
    const own2 = own.weather !== 'game';
    const live = FG.ui.speed > 0 || (FG.mp && FG.mp.guest) ? G.state.time : '';
    const o = {
      quality: s.quality, wxKey: own2 ? `own${ph.version}` : `game${live}`,
      cover: w.cover, base: Math.max(w.base, 150) + (own2 ? ground * 0.6 : ground * 0.4), thick: w.thick, density: w.density, soft: w.soft, cirrus: w.cirrus,
      haze: w.haze, fog: w.fog, fogZ: ground, rays: s.rays, shade: s.shade, rain: w.rain, snow: w.snow,
      glow: s.glow, aperture: own.aperture, focusAt: own.focusAt,
      exposure: s.exposure, contrast: s.contrast, saturation: s.saturation, warmth: s.warmth, tint: s.tint, fade: s.fade, mono: s.mono, grain: s.grain, vignette: s.vignette, low: s.low, high: s.high,
    };
    // (in steps: the ground's height changes a little with every move)
    o.base = Math.round(o.base / 50) * 50;
    o.cloudKey = `${o.base},${o.thick},${o.density},${o.soft},${o.cirrus}`;
    o.sceneKey = `${ph.version}|${live}|${o.base}`;
    return o;
  }

  // Something changed: `scene` the light or weather (the picture again), else only its look.
  function changed(again) {
    if (!ph.active || !map()) return;
    if (again) {
      ph.version++;
      const sp = own.weather !== 'game' ? own.wx : null;
      G.photoWx = sp ? { at: around(sp), cells: cellsOf(sp.storm) } : null;
      G.sunTime = sunTime();
      // (the map's own sky, lights and night follow a few times a second: some more frames for them)
      clearTimeout(ph.after);
      const left = [80, 200, 420];
      const more = () => { if (ph.active && map()) map().triggerRepaint(); if (left.length) ph.after = setTimeout(more, left.shift()); };
      ph.after = setTimeout(more, left.shift());
    }
    map().triggerRepaint();
    save();
  }

  // ---------- time ----------
  // The nearest airport's clock is the local time.
  function nearest() {
    const c = map().getCenter();
    const key = `${c.lat.toFixed(1)},${c.lng.toFixed(1)}`;
    if (ph.nearKey === key) return ph.near;
    let best = null, d0 = Infinity;
    const k = Math.cos(c.lat * DEG);
    for (const a of Object.values(G.airportByCode)) {
      const d = (a.lat - c.lat) ** 2 + (((((a.lon - c.lng) + 540) % 360) - 180) * k) ** 2;
      if (d < d0) { d0 = d; best = a; }
    }
    ph.nearKey = key;
    return (ph.near = best);
  }
  const gameTime = () => (G.replayTime != null ? G.replayTime : FG.ui.time != null ? FG.ui.time : G.state.time);
  const localNow = () => { const t = gameTime(); return ((G.localTime(nearest().code, t) % DAY) + DAY) % DAY; };
  const doyNow = () => G.dayOfYear(gameTime()); // (0 = 1 January)
  function sunTime() {
    if (own.minutes == null && own.season == null) return null;
    const t = gameTime();
    return t + (own.minutes == null ? 0 : own.minutes - localNow()) + (own.season == null ? 0 : (own.season - doyNow()) * DAY);
  }
  function sunNow() {
    const c = map().getCenter();
    return G.sunAt(c.lat, c.lng, gameTime());
  }
  function toLight([, want, half]) {
    const c = map().getCenter();
    const keep = own.minutes;
    let best = 720, d0 = Infinity, top = 720, hi = -99;
    const at = (m) => { own.minutes = m; G.sunTime = sunTime(); return G.sunAt(c.lat, c.lng, gameTime()).elev; };
    for (let m = 0; m < DAY; m += 4) { const e = at(m); if (e > hi) { hi = e; top = m; } }
    for (let m = 0; m < DAY; m += 2) {
      const side = ((m - top + DAY * 1.5) % DAY) - DAY / 2; // minutes after the sun's highest
      if (half && side * half < 0) continue;
      const d = Math.abs(at(m) - want);
      if (d < d0) { d0 = d; best = m; }
    }
    own.minutes = keep;
    return best;
  }

  // ---------- weather ----------
  // The weather picked, as it is round the place where it was: so here, and as in real life other weather some 20 to
  // 100 km away (more and less cloud, the rain in patches), and the storms single big clouds.
  function around(w) {
    const M = FG.wxModel, h = own.home || (own.home = { ...homeNow() }), sd = own.seed || 0;
    const cells = cellsOf(w.storm), cos = Math.cos(h.lat * Math.PI / 180);
    const amp = w.cover > 0.02 ? 0.42 - 0.14 * w.soft : 0, wet = Math.max(w.rain, w.snow);
    return (lat, lon) => {
      const x = (((lon - h.lon + 540) % 360) - 180) * 111.32 * cos, y = (lat - h.lat) * 111.32;
      const far = M.smooth(6, 45, Math.hypot(x, y));
      const me = (0.6 * M.noise((0.8 * x + 0.6 * y) / 62, (0.8 * y - 0.6 * x) / 62, sd + 0.5, 21) + 0.4 * M.noise((0.9 * x - 0.4 * y) / 24, (0.9 * y + 0.4 * x) / 24, sd + 0.5, 22) - 0.5) / 0.132;
      let cover = Math.min(1, Math.max(0, w.cover + amp * me * far));
      let rain = wet * (1 + far * (1.3 * M.smooth(-0.9, 0.9, me) - 1)), storm = false;
      for (const o of cells) {
        const u = M.under(o, Math.hypot((lat - o.lat) * 111, (((lon - o.lon + 540) % 360) - 180) * 111 * cos));
        if (u) { cover = Math.max(cover, u.cover); rain = Math.max(rain, u.rain); storm = storm || u.storm; }
      }
      return { cover, rain: Math.min(1, rain), storm, fog: w.fog > 0.3 && me > -0.8 * far - 4 * (1 - far), snow: w.snow > 0.05 };
    };
  }
  const homeNow = () => { const m = map(), c = m.getCenter(); return { lat: c.lat, lon: c.lng, dir: m.getBearing() }; };
  // The storms picked: a big one ahead of the camera, the more the slider says the more others further away.
  function cellsOf(storm) {
    if (!(storm > 0.02)) return [];
    const h = own.home || (own.home = homeNow()), hash = FG.wxModel.hash, sd = own.seed || 0;
    const out = [];
    for (let i = 0; i <= Math.round(storm * 6); i++) {
      const r1 = hash(i, sd, 1, 51), r2 = hash(i, sd, 2, 51), s = i ? Math.max(0.35, storm * (0.5 + 0.55 * r1)) : 0.6 + 0.4 * storm;
      const a = (h.dir + (i ? (i % 2 ? 1 : -1) * (24 + 32 * ((i - 1) >> 1)) + 12 * (r2 - 0.5) : 8 * (r2 - 0.5))) * Math.PI / 180, d = i ? 55 + 60 * r1 : 30;
      out.push({ lat: h.lat + d * Math.cos(a) / 111.32, lon: h.lon + d * Math.sin(a) / (111.32 * Math.cos(h.lat * Math.PI / 180)), r: 4 + 8 * s * s, s, k: 1, top: 6000 + 6500 * s });
    }
    return out;
  }
  function weatherNow() { // the game's own weather here, as the sliders show it
    const c = map().getCenter();
    const keep = G.photoWx;
    G.photoWx = null;
    const w = G.weatherAt(c.lat, c.lng, G.state.time);
    G.photoWx = keep;
    const vis = w.visKm != null ? w.visKm : 30;
    return { ...CLEAR, cover: w.cover, base: Math.round(Math.max(400, Math.min(2600, (w.baseFt || 4000) * 0.3048)) / 50) * 50, thick: w.storm ? 1500 : Math.round((700 + 1100 * w.cover + 600 * w.rain) / 50) * 50,
      soft: w.rain > 0.2 && !w.storm ? 0.6 : w.cover > 0.85 ? 0.7 : 0, cirrus: 0.2, storm: w.storm ? 0.8 : 0, haze: Math.min(6, Math.max(1, 14 / Math.max(2, vis))), fog: w.fog ? 0.5 : 0,
      rain: w.snow ? 0 : w.rain > 0.15 ? w.rain * 0.8 : 0, snow: w.snow ? Math.max(0.3, w.rain) * 0.8 : 0 };
  }
  // A weather's low clouds moved so that the camera isn't in them: over a sea of clouds, else under them while it is
  // low enough (over them otherwise).
  function fit(w) {
    const h = photo() && photo().st.camH - (ph.ground || 0) * 0.6; // (over where scene() puts the base from)
    if (!(w.cover > 0.05) || !Number.isFinite(h)) return w;
    if (w.base <= 500) {
      if (h > 350) { w.base = Math.max(200, Math.min(w.base, h - 150 - w.thick)); w.thick = Math.max(150, Math.min(w.thick, h - 150 - w.base)); }
    } else if (h > w.base - 250 && h < w.base + w.thick + 100) {
      if (h < 2600) w.base = Math.ceil((h + 250) / 50) * 50;
      else w.thick = Math.max(300, h - 200 - w.base);
    }
    return w;
  }
  function setWeather(kind) {
    own.weather = kind;
    own.home = homeNow(); // (round here; picked again, the surroundings are others)
    own.seed = (own.seed || 0) + 1;
    own.wx = kind === 'game' ? weatherNow() : fit({ ...CLEAR, ...WEATHER[kind][1] });
    changed(true);
    render();
  }

  // ---------- camera ----------
  function setCamera(mode) {
    const v = v3(), m = map();
    if (mode === 'free') {
      const el = m.getCenterElevation ? m.getCenterElevation() : 0;
      const z = m.getZoom(), pitch = m.getPitch();
      v.setFollow(false);
      freeCamera();
      m.jumpTo({ elevation: el, zoom: z, pitch: Math.min(pitch, m.getMaxPitch()) });
    } else {
      if (!FG.ui.selectedPlane && !pilot()) {
        const p = G.state.planes.find((x) => x.status === 'flying') || G.state.planes[0];
        if (p) FG.ui.selectPlane(p.id);
      }
      if (pilot()) {
        const fov = m.getVerticalFieldOfView();
        v.pilotCam(mode === 'wing' && v.follow && v.cam === 'wing' ? 'wing2' : mode);
        if (m.getVerticalFieldOfView() !== fov) own.lens = Math.round(12 / Math.tan(m.getVerticalFieldOfView() * DEG / 2)); // (the cockpit's own wide view)
      } else v.camera(mode);
      if (mode === 'chase') { own.roll = 0; m.setRoll(0); }
    }
    own.focusAt = null;
    m.triggerRepaint();
    setTimeout(render, 60);
  }
  const camMode = () => (v3().follow ? v3().cam : 'free');
  const pilot = () => (FG.pilot && FG.pilot.active ? FG.pilot : null); // (flying it yourself, the flightgame-fly page)
  // The free camera: its centre may float above the ground, and it may look up past the horizon, never from under it.
  function freeCamera() {
    const m = map();
    if (m.setCenterClampedToGround) m.setCenterClampedToGround(false);
    keepAbove();
  }
  function keepAbove() {
    const m = map();
    if (!ph.active || !m || v3().follow || ph.lifting) return;
    const c = m.getCenter();
    const mpp = 40075016 * Math.cos(c.lat * DEG) / (512 * 2 ** m.getZoom());
    const dist = (m.transform && m.transform.cameraToCenterDistance || m.getCanvas().clientHeight * 1.5) * mpp;
    const pitch = m.getPitch() * DEG, b = m.getBearing() * DEG;
    const back = dist * Math.sin(pitch);
    const at = [c.lng - back * Math.sin(b) / (111320 * Math.cos(c.lat * DEG)), c.lat - back * Math.cos(b) / 111320];
    const ground = Math.max(m.queryTerrainElevation(at) || 0, 0) + 2.5;
    const el = m.getCenterElevation();
    const alt = el + dist * Math.cos(pitch);
    const under = Math.acos(Math.max(-1, Math.min(1, (ground - el) / Math.max(1, dist)))) / DEG;
    const most = Math.max(80, Math.min(150, under));
    ph.lifting = true;
    if (Math.abs(m.getMaxPitch() - most) > 0.5) m.setMaxPitch(most);
    if (alt < ground - 0.1) m.jumpTo({ elevation: el + ground - alt });
    ph.lifting = false;
  }
  // W A S D, Q E: the free camera flies (Shift: faster).
  function fly(at) {
    if (!ph.active || !ph.keys.size) { ph.flying = 0; return; }
    const dt = Math.min(0.1, (at - (ph.flyAt || at)) / 1000);
    ph.flyAt = at;
    const m = map();
    if (v3().follow) setCamera('free');
    const k = (a, b) => (ph.keys.has(a) ? 1 : 0) - (ph.keys.has(b) ? 1 : 0);
    const c = m.getCenter();
    const mpp = 40075016 * Math.cos(c.lat * DEG) / (512 * 2 ** m.getZoom());
    const step = mpp * 700 * dt * (ph.keys.has('shift') ? 4 : 1);
    const b = m.getBearing() * DEG;
    const f = k('w', 's') * step, r = k('d', 'a') * step, u = k('e', 'q') * step * 0.6;
    if (f || r || u) {
      const n = f * Math.cos(b) - r * Math.sin(b), e = f * Math.sin(b) + r * Math.cos(b);
      m.jumpTo({ center: [c.lng + e / (111320 * Math.cos(c.lat * DEG)), Math.max(-84, Math.min(84, c.lat + n / 111320))], elevation: Math.max(-50, m.getCenterElevation() + u) });
    }
    ph.flying = requestAnimationFrame(fly);
  }
  // A click on the picture: what is there is in focus.
  function click(point) {
    const c = map().getCanvas();
    own.focusAt = [point.x / c.clientWidth, point.y / c.clientHeight];
    if (!own.aperture) { own.aperture = 0.35; render(); }
    const r = document.createElement('i');
    r.className = 'ph-focus';
    r.style.left = `${point.x}px`;
    r.style.top = `${point.y}px`;
    document.getElementById('ph-over').appendChild(r);
    setTimeout(() => r.remove(), 900);
    changed(false);
    label();
  }

  // ---------- the map's names, rings and lines ----------
  function setLabels(show) {
    const m = map();
    if (!m || !m.getStyle()) return;
    if (show) {
      for (const [id, vis] of ph.hidden) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', vis);
      ph.hidden = [];
    } else if (!ph.hidden.length) {
      for (const l of m.getStyle().layers) {
        if ((l.type !== 'symbol' && l.type !== 'circle' && l.id !== 'fg-routes' && !/^fg-preview/.test(l.id)) || l.id === 'fg-runway-numbers') continue;
        const vis = (l.layout && l.layout.visibility) || 'visible';
        if (vis === 'none') continue;
        ph.hidden.push([l.id, vis]);
        m.setLayoutProperty(l.id, 'visibility', 'none');
      }
    }
    if (photo()) photo().touch();
  }

  // ---------- the panel ----------
  const pct = (x) => `${Math.round(x * 100)}%`;
  const clock = (m) => { const q = Math.round(((m % DAY) + DAY) % DAY) % DAY; return `${String(Math.floor(q / 60)).padStart(2, '0')}:${String(q % 60).padStart(2, '0')}`; };
  const dateText = (d) => new Date(Date.UTC(2025, 0, 1 + Math.round(d))).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  // name -> [label, min, max, step, text(x), get, set(x), again (the picture has to be made again)]
  const wx = (name, l, a, b, st, text) => [l, a, b, st, text, () => own.wx[name], (x) => { own.weather = 'custom'; own.wx[name] = x; }, true];
  const lk = (name, l, a, b, text) => [l, a, b, 0.01, text, () => s[name], (x) => { s[name] = x; if (name !== 'exposure' && name !== 'glow') s.look = 'own'; }, false];
  const signed = (x) => `${x > 0 ? '+' : ''}${Math.round(x * 100)}`;
  const SLIDERS = {
    time: ['Time of day', 0, 1439, 1, clock, () => (own.minutes == null ? Math.round(localNow()) : own.minutes), (x) => { own.minutes = x; }, true],
    season: ['Day of the year', 0, 364, 1, dateText, () => (own.season == null ? doyNow() : own.season), (x) => { own.season = x; }, true],
    lens: ['Lens', 14, 200, 1, (x) => `${Math.round(x)} mm`, () => own.lens, (x) => { own.lens = x; map().setVerticalFieldOfView(2 * Math.atan(12 / x) / DEG); }, false],
    roll: ['Tilt sideways', -45, 45, 0.5, (x) => `${x}°`, () => own.roll, (x) => { own.roll = x; map().setRoll(x); }, false],
    aperture: ['Background blur', 0, 1, 0.01, (x) => (x ? `f/${(16 * (1 - x) ** 2 + 1.2).toFixed(1)}` : 'off'), () => own.aperture, (x) => { own.aperture = x; }, false],
    cover: wx('cover', 'Clouds', 0, 1, 0.01, pct),
    base: wx('base', 'Cloud height', 200, 5000, 50, (x) => `${x} m`),
    thick: wx('thick', 'Cloud depth', 200, 4000, 50, (x) => `${x} m`),
    density: wx('density', 'Density', 0.2, 3, 0.05, pct),
    soft: wx('soft', 'Heaped ↔ layer', 0, 1, 0.05, pct),
    cirrus: wx('cirrus', 'High ice clouds', 0, 1, 0.01, pct),
    storm: wx('storm', 'Storm towers', 0, 1, 0.01, pct),
    haze: wx('haze', 'Haze', 0.2, 12, 0.1, (x) => `×${x.toFixed(1)}`),
    fog: wx('fog', 'Ground fog', 0, 1, 0.01, pct),
    rain: wx('rain', 'Rain', 0, 1, 0.01, pct),
    snow: wx('snow', 'Snow', 0, 1, 0.01, pct),
    rays: ['Light rays', 0, 1, 0.01, pct, () => s.rays, (x) => { s.rays = x; }, true],
    shade: ['Shadow strength', -1, 1, 0.05, signed, () => s.shade, (x) => { s.shade = x; }, true],
    glow: ['Glow', 0, 1, 0.01, pct, () => s.glow, (x) => { s.glow = x; }, false],
    exposure: lk('exposure', 'Exposure', -3, 3, (x) => `${x > 0 ? '+' : ''}${x.toFixed(1)} EV`),
    contrast: lk('contrast', 'Contrast', -1, 1, signed),
    saturation: lk('saturation', 'Colour', 0, 2, pct),
    warmth: lk('warmth', 'Warmth', -1, 1, signed),
    vignette: lk('vignette', 'Dark corners', 0, 1, pct),
    grain: lk('grain', 'Film grain', 0, 1, pct),
  };
  const slider = (n) => {
    const [l, a, b, st, text, get] = SLIDERS[n];
    const x = get();
    return `<label class="ph-row"><span>${l}</span><output data-out="${n}">${esc(text(x))}</output><input type="range" data-ph="${n}" min="${a}" max="${b}" step="${st}" value="${x}" aria-label="${l}"></label>`;
  };
  const chips = (group, list, on) => `<div class="ph-chips" data-group="${group}">${list.map(([id, name, title]) => `<button data-v="${id}"${title ? ` title="${esc(title)}"` : ''} class="${id === on ? 'on' : ''}" aria-pressed="${id === on}">${name}</button>`).join('')}</div>`;
  const check = (id, name, on) => `<label class="ph-check"><input type="checkbox" data-check="${id}"${on ? ' checked' : ''}> ${name}</label>`;
  const part = (id, title, html) => `<details class="ph-part" data-part="${id}"${ph.openParts.has(id) ? ' open' : ''}><summary>${title}</summary><div>${html}</div></details>`;
  ph.openParts = new Set(['quality', 'time', 'weather', 'camera']);

  function render() {
    if (!ph.panel) return;
    const body = $('.ph-body');
    const top = body.scrollTop;
    const far = map() && map().getZoom() < 7;
    body.innerHTML = [
      part('quality', 'Render quality', `${chips('quality', Object.entries(QUALITIES).map(([k, q]) => [k, q[0], q[1]]), s.quality)}
        <p class="ph-note">${QUALITIES[s.quality][1]}</p>${far && s.quality !== 'game' ? '<p class="ph-note warn">From this far out the clouds stay as the game draws them: zoom in.</p>' : ''}
        ${s.quality !== 'game' ? slider('shade') + slider('rays') : ''}${slider('glow')}`),
      part('time', 'Time and light', `${chips('light', LIGHT.map((l, i) => [String(i), l[0]]), null)}${slider('time')}${slider('season')}
        <p class="ph-note" data-sun></p><button class="ph-link" data-do="gametime">Back to the game's time</button>`),
      part('weather', 'Weather', `${chips('weather', Object.entries(WEATHER).map(([k, w]) => [k, w[0]]), own.weather)}
        ${['cover', 'base', 'thick', 'density', 'soft', 'cirrus', 'storm', 'haze', 'fog', 'rain', 'snow'].map(slider).join('')}`),
      part('camera', 'Camera', `${chips('camera', [['free', 'Free', 'Drag moves, right-drag turns, W A S D Q E fly'], ['chase', 'Round the plane', 'Drag turns round it'], ['flyby', 'Fly-by'], ['wing', 'Wing', 'Again for the other wing'], ...(v3().deck() ? [['cockpit', 'Cockpit', 'Drag looks round']] : [])], camMode())}
        ${slider('lens')}${slider('roll')}${slider('aperture')}<p class="ph-note">Click in the picture to focus there.</p>
        ${check('realSize', 'Planes at their real size', s.realSize)}${check('labels', 'Names, rings and routes', s.labels)}`),
      part('look', 'Look', `${chips('look', Object.entries(LOOKS).map(([k, l]) => [k, l[0]]), s.look)}
        ${['exposure', 'contrast', 'saturation', 'warmth', 'vignette', 'grain'].map(slider).join('')}`),
      part('frame', 'Frame and file', `${chips('frame', Object.entries(FRAMES).map(([k, f]) => [k, f[0]]), s.frame)}
        ${check('grid', 'Thirds grid', s.grid)}
        <div class="ph-pair"><span>Picture size</span>${chips('size', Object.entries(SIZES).filter(([k]) => !touch || k === 'screen').map(([k, z]) => [k, z[0]]), s.size)}</div>
        <div class="ph-pair"><span>File</span>${chips('format', [['jpg', 'JPG'], ['png', 'PNG']], s.format)}</div>`),
    ].join('');
    body.scrollTop = top;
    label();
    overlay();
  }
  function label() { // the sliders' numbers and the sun, without drawing the panel anew
    if (!ph.panel || !map()) return;
    for (const out of ph.panel.querySelectorAll('[data-out]')) { const d = SLIDERS[out.dataset.out]; out.textContent = d[4](d[5]()); }
    const sun = $('[data-sun]');
    if (sun) {
      const at = sunNow(), a = nearest();
      sun.textContent = `Local time near ${a.city || a.name || a.code}. Sun ${at.elev >= 0 ? `${at.elev.toFixed(0)}° above` : `${(-at.elev).toFixed(0)}° below`} the horizon.`;
    }
    for (const g of ph.panel.querySelectorAll('[data-group]')) {
      const on = { weather: own.weather, look: s.look, camera: camMode() }[g.dataset.group];
      if (on === undefined) continue;
      for (const b of g.children) { b.classList.toggle('on', b.dataset.v === on); b.setAttribute('aria-pressed', b.dataset.v === on); }
    }
  }
  // The frame's borders and the grid over the picture.
  function frameRect(w, h) {
    const r = FRAMES[s.frame][1];
    if (!r) return [0, 0, w, h];
    const fw = Math.min(w, h * r), fh = Math.min(h, w / r);
    return [(w - fw) / 2, (h - fh) / 2, fw, fh];
  }
  function overlay() {
    const el = document.getElementById('ph-over');
    if (!el || !map()) return;
    const c = map().getCanvas();
    const [x, y, w, h] = frameRect(c.clientWidth, c.clientHeight);
    const f = el.querySelector('.ph-frame');
    f.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
    f.classList.toggle('cut', s.frame !== 'full');
    f.classList.toggle('grid', s.grid);
  }

  function onInput(e) {
    const n = e.target.dataset.ph;
    if (!n) return;
    const d = SLIDERS[n];
    d[6](Number(e.target.value));
    changed(d[7]);
    label();
  }
  function onClick(e) {
    const act = e.target.closest('[data-do]');
    if (act) {
      const a = act.dataset.do;
      if (a === 'close') close();
      if (a === 'hide') setUi(false);
      if (a === 'shoot') shoot();
      if (a === 'gametime') { own.minutes = own.season = null; changed(true); render(); }
      return;
    }
    const b = e.target.closest('[data-group] button');
    if (!b) return;
    const g = b.parentElement.dataset.group, x = b.dataset.v;
    if (g === 'quality') { s.quality = x; ph.failed = null; if (photo()) photo().st.error = null; changed(true); render(); }
    if (g === 'light') { own.minutes = toLight(LIGHT[Number(x)]); changed(true); render(); }
    if (g === 'weather') setWeather(x);
    if (g === 'camera') setCamera(x);
    if (g === 'look') { Object.assign(s, NONE, { exposure: s.exposure }, LOOKS[x][1], { look: x }); changed(false); render(); }
    if (g === 'frame' || g === 'size' || g === 'format') { s[g] = x; save(); render(); }
  }
  function onChange(e) {
    const c = e.target.dataset.check;
    if (!c) return;
    s[c] = e.target.checked;
    if (c === 'labels') setLabels(s.labels);
    if (c === 'grid') overlay();
    changed(c === 'realSize');
  }
  function setUi(show) {
    ph.panel.hidden = !show;
    document.getElementById('ph-back').hidden = show;
  }

  function build() {
    if (ph.panel) return;
    const el = document.createElement('aside');
    el.id = 'photo';
    el.setAttribute('aria-label', 'Photo mode');
    el.innerHTML = `<header><b>Photo mode</b><button data-do="hide" title="Hide this panel (H)">Hide</button><button data-do="close" title="Back to the game (Esc)">Done</button></header>
      <div class="ph-body"></div>
      <footer><div class="ph-state"><i></i></div><p class="ph-status" role="status"></p><button class="primary ph-shoot" data-do="shoot" title="Enter">Take picture</button></footer>`;
    const over = document.createElement('div');
    over.id = 'ph-over';
    over.innerHTML = '<div class="ph-frame"><i></i><i></i><i></i><i></i></div>';
    const back = document.createElement('button');
    back.id = 'ph-back';
    back.hidden = true;
    back.textContent = 'Show panel (H)';
    back.onclick = () => setUi(true);
    document.getElementById('view3d').appendChild(over);
    document.body.append(el, back);
    ph.panel = el;
    el.addEventListener('input', onInput);
    el.addEventListener('click', onClick);
    el.addEventListener('change', onChange);
    el.addEventListener('toggle', (e) => { const p = e.target.dataset.part; if (p) { if (e.target.open) ph.openParts.add(p); else ph.openParts.delete(p); } }, true);
    window.addEventListener('resize', () => { if (ph.active) overlay(); });
  }
  // Progress and errors, a few times a second.
  function tick() {
    if (!ph.active || !photo()) return;
    const st = photo().st;
    const p = s.quality === 'game' ? 1 : st.progress;
    $('.ph-state i').style.width = `${Math.round(p * 100)}%`;
    $('.ph-state').classList.toggle('done', p >= 1);
    const text = st.error ? `High quality does not work here: ${st.error}. Shown as the game draws it.`
      : ph.shooting ? `Rendering the picture… ${pct(p)}` : p >= 1 ? (s.quality === 'game' ? 'Ready' : 'Finished: as fine as it gets') : `Getting finer… ${pct(p)}`;
    if ($('.ph-status').textContent !== text) $('.ph-status').textContent = text;
    if (st.error && s.quality !== 'game') { ph.failed = s.quality; s.quality = 'game'; // (for now: kept as picked for the next visit)
      changed(true); render(); }
    if (own.weather === 'game') { // (flown somewhere else: the weather there)
      const c = map().getCenter(), at = `${c.lat.toFixed(1)},${c.lng.toFixed(1)}`;
      if (at !== ph.wxAt) {
        const first = ph.wxAt == null, now = weatherNow();
        ph.wxAt = at;
        if (!first && JSON.stringify(now) !== JSON.stringify(own.wx)) { own.wx = now; changed(true); if (!ph.keys.size) render(); }
      }
    } else ph.wxAt = null;
    if (camMode() !== ph.shownCam) { ph.shownCam = camMode(); label(); }
  }

  // ---------- taking the picture ----------
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function shoot() {
    if (!ph.active || ph.shooting) return null;
    const m = map();
    ph.shooting = true;
    ph.panel.classList.add('busy');
    const was = m.getPixelRatio();
    const want = SIZES[s.size][1];
    const c = m.getCanvas();
    let blob = null, w = 0, h = 0;
    try {
      const k = want ? want / c.clientWidth : was;
      if (k > was) {
        const max = m.painter.context.gl.getParameter(m.painter.context.gl.MAX_RENDERBUFFER_SIZE);
        ph.maxCanvas = m._maxCanvasSize;
        m._maxCanvasSize = [max, max]; // (MapLibre's own limit is 4096)
        m.setPixelRatio(Math.min(k, max / c.clientWidth, max / c.clientHeight));
        await wait(250);
      }
      // the ground there and the picture finished (at most two minutes)
      const end = performance.now() + (ph.noSave ? 10000 : 120000);
      m.triggerRepaint();
      while (ph.active && performance.now() < end && !(m.areTilesLoaded() && (photo().st.error || photo().st.done))) { await wait(120); if (s.quality === 'game') m.triggerRepaint(); }
      if (!ph.active) return null;
      // (the canvas can only be read in the same moment it was drawn)
      const out = await new Promise((r) => { m.once('render', () => r(copy(c))); m.triggerRepaint(); });
      w = out.width; h = out.height;
      blob = await new Promise((r) => out.toBlob(r, s.format === 'png' ? 'image/png' : 'image/jpeg', 0.95));
    } finally {
      if (m.getPixelRatio() !== was) { m._maxCanvasSize = ph.maxCanvas; m.setPixelRatio(was); }
      ph.shooting = false;
      if (ph.panel) ph.panel.classList.remove('busy');
    }
    if (!blob) { FG.ui.toast('The picture could not be saved.', 'bad'); return null; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `flightgame-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${s.format}`;
    if (!ph.noSave) a.click(); // (the smoke test looks at the picture instead)
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    const flash = document.createElement('i');
    flash.className = 'ph-flash';
    document.getElementById('ph-over').appendChild(flash);
    setTimeout(() => flash.remove(), 500);
    FG.ui.toast(`Picture saved: ${w} × ${h}`);
    window.dispatchEvent(new CustomEvent('fg-photo', { detail: { w, h } })); // (the career pays for some: fly/src/career.js)
    return { blob, w, h, name: a.download };
  }
  // The canvas inside the frame, with the credits the map data asks for.
  function copy(c) {
    const [x, y, w, h] = frameRect(c.width, c.height).map(Math.round);
    const o = document.createElement('canvas');
    o.width = w; o.height = h;
    const g = o.getContext('2d');
    g.drawImage(c, x, y, w, h, 0, 0, w, h);
    const size = Math.max(9, Math.round(h / 90));
    g.font = `${size}px system-ui, sans-serif`;
    g.textAlign = 'right';
    g.fillStyle = 'rgba(255, 255, 255, 0.6)';
    g.shadowColor = 'rgba(0, 0, 0, 0.6)';
    g.shadowBlur = size / 3;
    g.fillText(`Flightgame · ${v3().satellite ? 'Imagery © Esri, Maxar · ' : ''}© OpenStreetMap`, w - size, h - size);
    return o;
  }

  // ---------- in and out ----------
  function open() {
    if (ph.active) return;
    const startScreen = document.getElementById('start-screen');
    if ((startScreen && !startScreen.hidden) || document.getElementById('pilot-start')) return;
    if (!v3()) { FG.ui.toast('The 3D view has not loaded yet: photo mode needs it.', 'bad'); return; }
    v3().open3d(() => {
      if (v3().ready) enter();
      else { const t = setInterval(() => { if (!v3().on) clearInterval(t); else if (v3().ready) { clearInterval(t); enter(); } }, 150); }
    });
  }
  function enter() {
    if (ph.active) return;
    const m = map();
    build();
    ph.frozenAt = performance.now();
    if (pilot()) pilot().hold(true); // (before the world stops: the flight waits with it)
    ph.was = { paused: false, fov0: v3().fov0, fov: m.getVerticalFieldOfView(), roll: m.getRoll ? m.getRoll() : 0 };
    if (FG.ui.speed > 0 && !(FG.mp && FG.mp.guest)) { document.getElementById('pause').click(); ph.was.paused = true; }
    ph.active = true;
    Object.assign(own, { weather: 'game', wx: weatherNow(), minutes: null, season: null, lens: Math.round(12 / Math.tan(ph.was.fov * DEG / 2)), roll: Math.round(ph.was.roll * 2) / 2, aperture: 0, focusAt: null });
    document.body.classList.add('photo-mode');
    document.getElementById('settings').hidden = true;
    document.getElementById('menu').hidden = true;
    if (!v3().follow) freeCamera();
    m.on('move', keepAbove);
    setLabels(s.labels);
    setUi(true);
    changed(true);
    render();
    m.resize();
    ph.timer = setInterval(tick, 200);
    setTimeout(() => { if (ph.active) { overlay(); m.triggerRepaint(); } }, 300);
  }
  function close() {
    if (!ph.active) return;
    const m = map();
    clearInterval(ph.timer);
    clearTimeout(ph.after);
    ph.active = false;
    ph.keys.clear();
    G.sunTime = null;
    G.photoWx = null;
    document.body.classList.remove('photo-mode');
    ph.panel.hidden = true;
    document.getElementById('ph-back').hidden = true;
    if (m) {
      m.off('move', keepAbove);
      setLabels(true);
      const P = pilot();
      if (P && (!v3().follow || v3().cam !== P.cam)) v3().pilotCam(P.cam);
      if (P) v3().fov0 = ph.was.fov0;
      m.setVerticalFieldOfView(ph.was.fov);
      if (m.setRoll) m.setRoll(v3().follow ? m.getRoll() : 0);
      if (!v3().follow) { const p = Math.min(80, m.getPitch()); v3().setFollow(false); m.jumpTo({ pitch: p }); }
      if (m.fgDay) { m.fgDay.key = null; m.fgDay.at = 0; } // (the sky and night as the game has them)
      photo().release();
      m.resize();
      m.triggerRepaint();
    }
    if (ph.was.paused && FG.ui.speed === 0) document.getElementById('pause').click();
    if (pilot()) pilot().hold(false);
  }
  const toggle = () => (ph.active ? close() : open());

  // While it is open the game's own keys do nothing (Space would let the game run on, V leave the 3D view, and the
  // flying page's keys fly the plane: they listen at the window too).
  const FLY = new Set(['w', 'a', 's', 'd', 'q', 'e']);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F9' && !e.ctrlKey && !e.altKey && !e.metaKey) { toggle(); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (!ph.active || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const slide = e.target.matches && e.target.matches('input[type=range]') && /^(arrow|home|end|page)/.test(k);
    if (slide || k === 'tab') { e.stopImmediatePropagation(); return; }
    if ((k === 'enter' || k === ' ') && e.target.matches && e.target.matches('button, summary, input')) { e.stopImmediatePropagation(); return; }
    e.stopImmediatePropagation();
    if (/^f\d+$/.test(k)) { if (k !== 'f11' && k !== 'f12') e.preventDefault(); return; }
    if (k === 'escape') { if (ph.panel.hidden) setUi(true); else close(); }
    if (k === 'h') setUi(ph.panel.hidden);
    if (k === 'enter') shoot();
    if (k === 'shift') ph.keys.add('shift');
    if (FLY.has(k)) { ph.keys.add(k); if (!ph.flying) { ph.flyAt = null; ph.flying = requestAnimationFrame(fly); } }
    if (!/^arrow/.test(k)) e.preventDefault();
  }, true);
  window.addEventListener('keyup', (e) => { ph.keys.delete(e.key.toLowerCase()); if (ph.keys.size === 1 && ph.keys.has('shift')) ph.keys.clear(); }, true);
  window.addEventListener('blur', () => ph.keys.clear());
  window.addEventListener('DOMContentLoaded', () => {
    const b = document.getElementById('photo-toggle');
    if (b) b.addEventListener('click', () => { document.getElementById('menu').hidden = true; open(); });
  });

  FG.photo = {
    open, close, toggle, scene, click, shoot, setWeather, setCamera, s, own,
    set(name, x) { if (SLIDERS[name]) { SLIDERS[name][6](x); changed(SLIDERS[name][7]); } else { s[name] = x; changed(true); } render(); }, // (tests)
    light(name) { if (!ph.active) return; own.minutes = toLight(LIGHT.find((l) => l[0] === name)); changed(true); render(); },
    get active() { return ph.active; },
    get version() { return ph.version; },
    get frozenAt() { return ph.frozenAt; },
    set noSave(x) { ph.noSave = x; },
  };
})();

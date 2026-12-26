// Map + sidebar rendering and input handling.
(function () {
  const G = FG.game;
  const C = FG.config;
  const D = FG.data;

  const TICK_MS = 100;
  // A tick moves the game on by the real time since the last one, but by no more than this: after a
  // longer stall (busy page, laptop asleep) the game slows down instead of jumping ahead.
  const MAX_STEP_MS = 250;
  // Speed is a multiple of real time: 1 = one game minute per real minute.
  // The slider is logarithmic, from real time up to twice the old top speed
  // (30 game minutes per tick).
  const MAX_SPEED = 2 * 30 * (60000 / TICK_MS);
  const SLIDER_MAX = 1000;
  const sliderToSpeed = (v) => Math.round(Math.pow(MAX_SPEED, v / SLIDER_MAX));
  const speedToSlider = (x) => Math.round((Math.log(x) / Math.log(MAX_SPEED)) * SLIDER_MAX);
  const fmtSpeed = (x) => (x >= 1000 ? `${(x / 1000).toFixed(x >= 10000 ? 0 : 1)}k×` : `${x}×`);

  const ui = {
    charts: {}, // chart id -> data for hover tooltips
    areas: {}, // what was last drawn where, see drawnArea
    map: null,
    airportMarkers: {},
    planeMarkers: {},
    townMarkers: [], // { t, m }
    townLayer: null,
    runwayLayer: null,
    buildMode: false, // next map click picks the site of a new airport
    catchmentLayer: null,
    routeLayer: null,
    selectRing: null,
    shownAirport: null, // airport the catchment overlay is currently drawn for
    hoverAirport: null,
    tab: null, // open sidebar section, null = closed
    follow: null, // plane the 2D map follows
    hoverCard: null, // plane under the mouse in the bottom strip
    speed: 1, // multiple of real time
    paused: false,
    pendingMinutes: 0, // fractional game minutes carried between ticks
    lastTick: 0, // performance.now() of the last game tick
    selectedAirport: null,
    selectedPlane: null,
    newsPaused: false, // game paused because a newspaper is open
    wasPaused: false, // pause state before the newspaper opened
    confirmDispose: null, // planeId waiting for a second click on Sell/Return
    pointerDown: false,
    selectOpen: false,
    selectValues: {}, // dropdown id -> chosen value, survives re-renders
  };

  const $ = (id) => document.getElementById(id);
  const in3d = () => !!(FG.view3d && FG.view3d.on);
  const fmtPop = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

  function toast(msg, bad) {
    const el = $('toast');
    el.textContent = msg;
    el.className = `show${bad ? ' bad' : ''}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.className = ''; }, 3000);
  }

  function act(err) {
    if (err) toast(err, true);
    G.dirty = true;
  }

  // ---------- map ----------
  // Apple-Maps-like look: recoloured Esri canvas tiles plus the iOS system colours (mirrored in style.css).
  const COLORS = {
    blue: '#007aff', blueDark: '#0058d0', green: '#34c759', orange: '#ff9500',
    purple: '#af52de', gray: '#8e8e93', grayDark: '#6d6d72',
  };
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
  const tileUrl = (service) => `${ESRI}/${service}/MapServer/tile/{z}/{y}/{x}`;
  // Esri's canvas tiles stop at zoom 16; beyond that Leaflet scales them up.
  const TILE_OPTS = {
    attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
    maxZoom: C.map.maxZoom, maxNativeZoom: 16,
  };
  const tiles = (service, opts) => L.tileLayer(tileUrl(service), Object.assign({}, TILE_OPTS, opts));
  const BASEMAP_KEY = 'flightgame.basemap';
  const NAME_TILES = {
    Standard: 'Canvas/World_Light_Gray_Reference',
    Dark: 'Canvas/World_Dark_Gray_Reference',
    Satellite: 'Canvas/World_Dark_Gray_Reference',
  };

  // Esri's light grey tiles, repainted once per tile: the neutral greys (land = 239) become warm
  // land with darker borders and labels, the faintly bluish water (208, B > G) becomes flat blue.
  const LAND = [246, 243, 236];
  const SEA = [166, 208, 245];
  function tint(px) {
    for (let i = 0; i < px.length; i += 4) {
      const g = px[i + 1];
      const water = Math.min(1, Math.max(0, (px[i + 2] - g) / 4));
      const land = (g - 239) * 1.5; // contrast for borders and labels
      const sea = (g - 208) * 1.2;
      for (let c = 0; c < 3; c++) px[i + c] = (LAND[c] + land) * (1 - water) + (SEA[c] + sea) * water;
    }
  }
  const TintedTiles = L.TileLayer.extend({
    createTile(coords, done) {
      const canvas = document.createElement('canvas');
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        tint(data.data);
        ctx.putImageData(data, 0, 0);
        canvas.complete = true; // Leaflet drops tiles it thinks are still loading
        done(null, canvas);
      };
      img.onerror = () => done(new Error('Tile failed to load'), canvas);
      img.src = this.getTileUrl(coords);
      return canvas;
    },
  });

  // Top-down aircraft pointing north (Material Icons "flight").
  const PLANE_SVG = '<svg viewBox="0 0 24 24"><path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/></svg>';

  // The aircraft type seen from above, pointing north, for a line of text: its own shape (models/icons/,
  // made by tools/hangar_shots.html from the 3D model) or the generic one. The shape is a mask that takes
  // the text colour. (The map markers are pictures of the 3D model, see js/icons3d.js.)
  function planeGlyph(type) {
    const file = D.models && D.models[type];
    if (!file) return PLANE_SVG;
    const url = `url(models/icons/${D.typeSlug(type)}.webp)`;
    return `<span class="plane-shape"><i style="-webkit-mask-image:${url};mask-image:${url}"></i></span>`;
  }

  const TOWN_STYLE = { color: '#fff', weight: 1, fillColor: COLORS.gray, fillOpacity: 0.75 };
  const TOWN_IN_CATCHMENT = { color: '#fff', weight: 1, fillColor: COLORS.orange, fillOpacity: 1 };

  // The four airport categories with their sizes, for the legend.
  const LEGEND_CATEGORIES = C.airports.categories.map((c, i, all) => {
    const from = i ? all[i - 1].upTo + 1 : 0;
    const sizes = !i ? `up to ${c.upTo}` : from === c.upTo ? from : `${from}–${c.upTo}`;
    return `<div><span class="tag ap-cat cat-${c.id}">${c.name}</span> size ${sizes}</div>`;
  }).join('\n    ');
  const LEGEND = `<details class="map-legend leaflet-bar"><summary>Legend</summary>
    <div><i class="dot own"></i>Your slot (★ home base)</div>
    <div><i class="dot stake"></i>You own shares (no slot)</div>
    <div><i class="dot ap"></i>Airport · bigger = larger hub</div>
    ${LEGEND_CATEGORIES}
    <div><i class="dot town"></i>Town · bigger = more people</div>
    <div><i class="dot catch"></i>Town feeding the selected airport</div>
    <div><i class="line active"></i>Schedule running</div>
    <div><i class="line paused"></i>Schedule paused</div>
    <div><i class="line draft"></i>Schedule being edited</div>
    <div><i class="line ferry"></i>Ferry flight</div>
    <div><i class="alt-scale"></i>Selected flight's track: ground → FL400</div>
    <div><i class="rw"></i>Runway (zoom in) · <i class="rw build"></i>under construction</div>
  </details>`;

  // Markers shrink when zoomed out so Europe doesn't turn into one blob.
  const zoomScale = () => Math.min(1.5, Math.max(0.6, 0.6 + (ui.map.getZoom() - 3) * 0.2));
  const airportRadius = (a) => (a.extra ? 2 + G.airportSize(a.code) - (a.minor ? 1 : 0) : 4 + G.airportSize(a.code)) * zoomScale();
  const townRadius = (t) => Math.max(2.5, Math.sqrt(t.pop) / 450) * zoomScale();

  // With thousands of airports and towns only the ones that matter at this zoom are on the map.
  // Hand-made airports (airports.js) always show; generated ones appear as you zoom in, big hubs
  // earlier outside Europe, where there are no hand-made ones.
  const inEurope = (a) => a.lat >= 25 && a.lat <= 75 && a.lon >= -40 && a.lon <= 50;
  function airportMinZoom(a) {
    if (!a.extra) return 0;
    if (a.minor) return 9;
    return (inEurope(a) ? [9, 8, 7, 7, 6, 5] : [9, 8, 7, 6, 4, 2])[G.airportSize(a.code)];
  }
  const townMinPop = (z) => (z <= 3 ? 1000000 : z === 4 ? 400000 : z === 5 ? 150000 : z === 6 ? 60000 : z === 7 ? 30000 : 0);

  // Great-circle path between two airports as a list of [lat, lon]. Longitudes are unwrapped
  // so a Pacific crossing runs past ±180° instead of jumping across the whole map.
  // Track points [lat, lon] with longitudes unwrapped at ±180°.
  function unwrapped(pts) {
    const out = [];
    for (const q of pts) {
      const p = [q[0], q[1]];
      if (out.length) {
        const prev = out[out.length - 1][1];
        while (p[1] - prev > 180) p[1] -= 360;
        while (p[1] - prev < -180) p[1] += 360;
      }
      out.push(p);
    }
    return out;
  }
  // An unwrapped line for L.polyline (as a multi-line): with a copy one world over where it runs past ±180°, as
  // the map shows longitudes -220…220, so a Pacific crossing is there on both sides of the map.
  function worldCopies(pts) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of pts) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
    const out = [pts];
    if (lo < -180) out.push(pts.map((p) => [p[0], p[1] + 360]));
    if (hi > 180) out.push(pts.map((p) => [p[0], p[1] - 360]));
    return out;
  }
  // A point in the copy of the world nearest the map's centre (planes over the Pacific, beyond ±180°).
  function nearView(latlng) {
    const c = ui.map.getCenter().lng;
    return [latlng[0], latlng[1] + 360 * Math.round((c - latlng[1]) / 360)];
  }
  const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

  function arc(a, b) {
    const n = Math.max(2, Math.ceil(G.distanceKm(a, b) / 150));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const p = G.interpolate(a, b, i / n);
      if (pts.length) {
        const prev = pts[pts.length - 1][1];
        while (p[1] - prev > 180) p[1] -= 360;
        while (p[1] - prev < -180) p[1] += 360;
      }
      pts.push(p);
    }
    return pts;
  }

  function addControl(position, build) {
    const c = L.control({ position });
    c.onAdd = () => {
      const el = build();
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
      return el;
    };
    c.addTo(ui.map);
  }

  // A plane clicked: its window (js/planewin.js; on a phone, its card in Fleet).
  function selectPlane(id) {
    ui.selectedPlane = id;
    if (FG.planeWin && id && !phone.matches) FG.planeWin.open(id);
    else ui.tab = 'fleet';
    G.dirty = true;
  }

  // 2D follow: the map stays centred on the plane until you drag it.
  function setFollow2d(id) {
    if (ui.follow === id) return;
    ui.follow = id;
    const badge = $('follow-badge');
    if (badge) badge.remove();
    if (ui.ring) { ui.ring.remove(); ui.ring = null; }
    if (!id) return;
    const p = G.plane(id);
    const pos = planePosition(p);
    // (in the air close enough to see the plane: at 8 it was a speck among the others)
    ui.map.setView(pos.latlng, Math.max(ui.map.getZoom(), pos.ground ? 14 : 11));
    ui.ring = FG.trackRing.make($('map'));
    const el = document.createElement('div');
    el.id = 'follow-badge';
    el.innerHTML = `🎥 Following <b>${id}</b> <button class="mini" title="Stop following">✕</button>`;
    el.querySelector('button').onclick = () => setFollow2d(null);
    $('map').appendChild(el);
  }

  // Follow a plane in whichever view is open.
  function follow(id) {
    ui.selectedPlane = id;
    G.dirty = true;
    if (FG.view3d && FG.view3d.on && FG.view3d.setFollow) { FG.view3d.setFollow(true); return; }
    setFollow2d(id);
  }

  function initMap() {
    const map = ui.map = L.map('map', {
      minZoom: C.map.minZoom,
      maxZoom: C.map.maxZoom,
      maxBounds: C.map.bounds,
      maxBoundsViscosity: 0.8,
    }).setView(C.map.center, C.map.zoom);

    // Stacking: tiles < towns + catchment < routes < airports < planes.
    const night = map.createPane('night'); // (js/daynight.js: over the map, under everything of the game's)
    night.style.zIndex = 300;
    night.style.pointerEvents = 'none';
    map.createPane('towns').style.zIndex = 350;
    // (runways over the aprons and taxiways: where a taxiway meets or crosses a runway, the runway and its
    // paint lie on top, as in 3D)
    map.createPane('gates').style.zIndex = 370;
    map.createPane('runways').style.zIndex = 375;
    map.createPane('rivals').style.zIndex = 380;
    map.createPane('routes').style.zIndex = 390;
    map.createPane('clouds').style.zIndex = 395; // (js/weather.js: over the routes, under the airports and planes)

    const base = {
      Standard: new TintedTiles(tileUrl('Canvas/World_Light_Gray_Base'), TILE_OPTS),
      Dark: tiles('Canvas/World_Dark_Gray_Base'),
      Satellite: tiles('World_Imagery', { maxNativeZoom: 18 }),
    };
    // Satellite unless the player picked another base map before.
    let baseName = 'Satellite';
    try { baseName = localStorage.getItem(BASEMAP_KEY) || baseName; } catch (e) { /* private mode */ }
    if (!base[baseName]) baseName = 'Satellite';
    base[baseName].addTo(map);
    map.getContainer().classList.toggle('map-dark', baseName !== 'Standard');
    // City names; off by default because they collide with the airport dots.
    const names = tiles(NAME_TILES[baseName], { zIndex: 2 });
    map.on('baselayerchange', (e) => {
      names.setUrl(tileUrl(NAME_TILES[e.name]));
      map.getContainer().classList.toggle('map-dark', e.name !== 'Standard');
      try { localStorage.setItem(BASEMAP_KEY, e.name); } catch (err) { /* private mode */ }
    });

    ui.townLayer = L.layerGroup().addTo(map);
    ui.catchmentLayer = L.layerGroup().addTo(map);
    ui.routeLayer = L.layerGroup().addTo(map);

    ui.runwayLayer = L.layerGroup().addTo(map);
    ui.gateLayer = L.layerGroup().addTo(map);
    ui.rivalRenderer = L.canvas({ pane: 'rivals', padding: 0.2 });
    ui.rivalRoutes = L.layerGroup();
    ui.rivalPlanes = L.layerGroup();
    ui.rivalLayer = L.layerGroup([ui.rivalRoutes, ui.rivalPlanes]).addTo(map);
    ui.rivalDots = [];
    const townRenderer = L.canvas({ pane: 'towns' });
    for (const t of D.towns) {
      const m = L.circleMarker([t.lat, t.lon], Object.assign({ pane: 'towns', renderer: townRenderer }, TOWN_STYLE))
        .bindTooltip(`${t.name} · ${fmtPop(t.pop)}`);
      ui.townMarkers.push({ t, m });
    }

    for (const f of D.factories) {
      L.marker([f.lat, f.lon], {
        icon: L.divIcon({ className: 'factory-icon', html: '🏭', iconSize: [18, 18], iconAnchor: [9, 9] }),
      }).bindTooltip(`<b>${f.code}</b> · ${f.name}`)
        .addTo(map);
    }


    L.control.scale({ imperial: false }).addTo(map);
    // Base map and layers are switched in Settings (menu ⋯).
    ui.base = base;
    ui.baseName = baseName;
    ui.overlays = { Towns: ui.townLayer, Routes: ui.routeLayer, 'Rival airlines': ui.rivalLayer, 'Place names': names };
    if (FG.weather) ui.overlays['Clouds and weather'] = FG.weather.layer2d(); // (also the 3D clouds, rain and snow)
    if (FG.daynight) ui.overlays['Day and night'] = FG.daynight.layer2d(); // (also the 3D night)
    ui.names = names;
    addControl('topleft', () => {
      const bar = L.DomUtil.create('div', 'leaflet-bar');
      const btn = L.DomUtil.create('a', 'fit-network', bar);
      btn.href = '#';
      btn.title = 'Show my network';
      btn.textContent = '⌂';
      L.DomEvent.on(btn, 'click', (e) => { L.DomEvent.preventDefault(e); fitNetwork(); });
      return bar;
    });
    addControl('bottomleft', () => {
      const box = L.DomUtil.create('div');
      box.innerHTML = LEGEND;
      ui.legend = box.firstChild;
      return box.firstChild;
    });

    map.on('zoomend', () => { resizeMarkers(); drawRoutes(); });
    map.on('moveend', viewChanged);
    map.on('dragstart', () => setFollow2d(null));
    map.on('click', (e) => {
      if (FG.airportEdit && FG.airportEdit.on) return; // the airport editor has the clicks (js/airportedit.js)
      if (ui.buildMode) { buildAt(e.latlng); return; }
      if (!ui.selectedAirport && !ui.selectedPlane) return;
      ui.selectedAirport = null;
      ui.selectedPlane = null;
      G.dirty = true;
    });
    updateVisible();
    resizeMarkers();
  }

  // Airports, towns and runways for the new view; at most four times a second, as following a plane
  // moves the map every frame.
  function viewChanged() {
    if (ui.viewTimer) { ui.viewAgain = true; return; }
    updateVisible();
    drawRunways();
    ui.viewTimer = setTimeout(() => {
      ui.viewTimer = null;
      if (ui.viewAgain) { ui.viewAgain = false; viewChanged(); }
    }, 250);
  }

  // Airport labels. Leaflet measures a label each time it places it (and on every zoom it places them all),
  // which makes the browser lay out the page again for each one: hundreds in a row, and the map froze.
  // These sit right of the dot without measuring; CSS centres them on it (.ap-label in style.css).
  const AirportLabel = L.Tooltip.extend({
    _setPosition(pos) {
      L.DomUtil.setPosition(this._container, pos.add(L.point(this.options.offset)).add(this._getAnchor()));
    },
  });

  function createAirportMarker(a) {
    const m = L.circleMarker([a.lat, a.lon], {
      color: '#fff', weight: 2, fillOpacity: 1, className: 'ap-dot', bubblingMouseEvents: false,
    });
    m.bindTooltip(new AirportLabel({
      permanent: true, direction: 'right', className: 'ap-label leaflet-tooltip-right',
    }).setContent(`<b>${a.code}</b><span class="city"> · ${a.city}</span>`));
    m.on('click', () => {
      if (ui.buildMode) return;
      ui.selectedAirport = a.code;
      if (phone.matches) panIntoView(m.getLatLng()); // or the sheet that opens would cover it
      G.dirty = true;
    });
    m.on('mouseover', () => { ui.hoverAirport = a.code; m.setRadius(airportRadius(a) + 2); updateLabel(a); });
    m.on('mouseout', () => { ui.hoverAirport = null; m.setRadius(airportRadius(a)); updateLabel(a); });
    ui.airportMarkers[a.code] = m;
    return m;
  }

  // Add/remove airport and town markers for the current view.
  // The area last drawn for `key` (markers, runways, gates) still covers the view at the same zoom and
  // `sig`: then a small pan, or following a plane, needs nothing new. Else it becomes the view padded by `pad`.
  function drawnArea(key, sig, pad) {
    const bounds = ui.map.getBounds();
    const a = ui.areas[key];
    if (a && a.sig === sig && a.box.contains(bounds)) return null;
    const box = bounds.pad(pad);
    ui.areas[key] = { sig, box };
    return box;
  }

  function updateVisible() {
    const map = ui.map;
    const z = map.getZoom();
    const s = G.state;
    const important = new Set(Object.keys(s.slots));
    for (const [code, inf] of Object.entries(s.infra)) if (inf.stake > 0) important.add(code);
    if (ui.selectedAirport) important.add(ui.selectedAirport);
    const view = drawnArea('airports', `${z}|${[...important].join()}|${D.airports.length}|${s.projects.length}`, 0.3);
    if (!view) return;
    for (const code of Object.keys(ui.airportMarkers)) {
      if (!G.airportByCode[code]) { // gone after a new game
        ui.airportMarkers[code].remove();
        delete ui.airportMarkers[code];
      }
    }
    for (const a of D.airports) {
      const show = important.has(a.code) || a.built || (view.contains([a.lat, a.lon]) && z >= airportMinZoom(a));
      let m = ui.airportMarkers[a.code];
      if (show && !m) m = createAirportMarker(a);
      if (!m) continue;
      const on = map.hasLayer(m);
      if (show && !on) {
        m.addTo(map);
        styleAirport(a);
        sizeAirport(a);
      } else if (!show && on) m.remove();
    }
    const minPop = townMinPop(z);
    for (const { t, m } of ui.townMarkers) {
      const show = t.pop >= minPop && view.contains([t.lat, t.lon]);
      const on = ui.townLayer.hasLayer(m);
      if (show && !on) ui.townLayer.addLayer(m.setRadius(townRadius(t)));
      else if (!show && on) ui.townLayer.removeLayer(m);
    }
  }

  // ---------- runways ----------
  // The airports for the runways and gates in `view`, padded by ~8 km (as in 3D): zoomed in on a far corner of
  // a big airport, its reference point is off screen, but its runways and aprons must stay.
  function airportsNear(view) {
    const pad = 0.075;
    const s = view.getSouth() - pad, n = view.getNorth() + pad;
    const kLon = pad / Math.max(0.2, Math.cos((Math.max(Math.abs(s), Math.abs(n)) * Math.PI) / 180));
    const w = view.getWest() - kLon, e = view.getEast() + kLon;
    return D.airports.filter((a) => a.lat >= s && a.lat <= n && a.lon >= w && a.lon <= e);
  }

  // Metres per screen pixel at a latitude, so thin runways stay visible.
  const metresPerPixel = (lat) => (40075016 * Math.cos((lat * Math.PI) / 180)) / 2 ** (ui.map.getZoom() + 8);

  function runwayCorners(r, minPx) {
    const lat = (r[0] + r[2]) / 2;
    const half = Math.max(r[4], minPx * metresPerPixel(lat)) / 2;
    const h = G.bearing({ lat: r[0], lon: r[1] }, { lat: r[2], lon: r[3] });
    const side = ((h + 90) * Math.PI) / 180;
    const dLat = (half * Math.cos(side)) / 111320;
    const dLon = (half * Math.sin(side)) / (111320 * Math.cos((lat * Math.PI) / 180));
    return [[r[0] + dLat, r[1] + dLon], [r[2] + dLat, r[3] + dLon], [r[2] - dLat, r[3] - dLon], [r[0] - dLat, r[1] - dLon]];
  }

  // Runway number seen when landing on heading h (e.g. 265° → "27").
  const designator = (h) => String(Math.round(((h % 360) + 360) % 360 / 10) || 36).padStart(2, '0');

  // `others`: the airport's runways. Where it crosses one, neither is painted over the other: its edges, centre
  // line and numbers stop there (G.runwayCover).
  function drawRunway(code, r, building, others = []) {
    const z = ui.map.getZoom();
    const pick = () => { ui.selectedAirport = code; G.dirty = true; };
    const corners = runwayCorners(r, 3);
    const poly = L.polygon(corners, building
      ? { pane: 'runways', color: COLORS.orange, weight: 2, dashArray: '6 5', fillColor: COLORS.orange, fillOpacity: 0.25, bubblingMouseEvents: false }
      : { pane: 'runways', stroke: false, fillColor: r[5] ? '#4b5563' : '#7fae5f', fillOpacity: 1, bubblingMouseEvents: false });
    const len = Math.round(G.runwayLength(r));
    poly.bindTooltip(`${code} · ${len.toLocaleString('de-CH')} m ${r[5] ? 'paved' : 'grass'}${building ? ' · under construction' : ''}`, { sticky: true })
      .on('click', pick).addTo(ui.runwayLayer);
    if (building) return;
    const cv = G.runwayCover(r, others);
    const half = G.distanceKm({ lat: corners[0][0], lon: corners[0][1] }, { lat: corners[3][0], lon: corners[3][1] }) * 500;
    const line = { pane: 'runways', interactive: false, color: '#fff' };
    for (const s of [-1, 1]) {
      for (const [a0, a1] of cv.open(0, cv.len, s * half)) {
        L.polyline([cv.at(a0, s * half), cv.at(a1, s * half)], { ...line, weight: z >= 14 ? 1.5 : 1 }).addTo(ui.runwayLayer);
      }
    }
    if (z < 14 || G.runwayLength(r) < 800) return;
    if (r[5]) {
      for (const [a0, a1] of cv.open(0, cv.len, -2, 2)) {
        L.polyline([cv.at(a0, 0), cv.at(a1, 0)], { ...line, weight: 1, dashArray: '10 10' }).addTo(ui.runwayLayer);
      }
    }
    const h = G.bearing({ lat: r[0], lon: r[1] }, { lat: r[2], lon: r[3] });
    const ends = [[0.06, designator(h)], [0.94, designator(h + 180)]];
    const covered = cv.cover(-r[4] / 2, r[4] / 2);
    for (const [f, label] of ends) {
      if (covered.some(([c0, c1]) => f * cv.len > c0 - 30 && f * cv.len < c1 + 30)) continue; // (on the other runway)
      L.marker(cv.at(f * cv.len, 0), {
        pane: 'runways', interactive: false,
        icon: L.divIcon({ className: 'rw-num', html: label, iconSize: [22, 14], iconAnchor: [11, 7] }),
      }).addTo(ui.runwayLayer);
    }
  }

  // ---------- gates ----------
  // Holding positions (as in view3d.js): where the taxiway stretch p -> q comes up to runway r, two yellow bars
  // across it, `width` metres long, 40-90 m from the runway's centre line by its width.
  function holdBars(r, p, q, width) {
    const W = Math.max(18, r[4] || 30);
    const hold = W >= 45 ? 90 : W >= 30 ? 60 : 40;
    const kx = 111320 * Math.cos((r[0] * Math.PI) / 180);
    const dx = (r[3] - r[1]) * kx, dy = (r[2] - r[0]) * 111320;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const of = (pt) => { const x = (pt[1] - r[1]) * kx, y = (pt[0] - r[0]) * 111320; return [x * ux + y * uy, x * uy - y * ux]; };
    const c = of(p), d = of(q);
    const bars = [];
    for (const s of [-1, 1]) {
      if ((c[1] - s * hold) * (d[1] - s * hold) >= 0) continue; // does not cross the line
      const t = (s * hold - c[1]) / (d[1] - c[1]);
      const along = c[0] + t * (d[0] - c[0]);
      if (along < -30 || along > len + 30) continue;
      const m = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
      const away = c[1] * s > d[1] * s ? p : q; // the end of the stretch that is further from the runway
      const mx = 111320 * Math.cos((m[0] * Math.PI) / 180);
      const ax = (away[1] - m[1]) * mx, ay = (away[0] - m[0]) * 111320;
      const dist = Math.hypot(ax, ay) || 1;
      const vx = ax / dist, vy = ay / dist; // metres, east and north, away from the runway
      const at = (along2, across) => [m[0] + (vy * along2 + vx * across) / 111320, m[1] + (vx * along2 - vy * across) / mx];
      for (const [k0, k1] of [[0, 0.9], [2.2, 3.1]]) bars.push([at(k0, -width / 2), at(k1, -width / 2), at(k1, width / 2), at(k0, width / 2)]);
    }
    return bars;
  }

  // Aprons: terminal, jet bridges, stand lead-in lines and stop bars (planes park and push back here).
  const GATE_ZOOM = 14;
  // Each airport's apron is drawn once (ui.gates[code]) and drawn again only when that airport changes. A zoom
  // only sets the taxiway widths and shows or hides the hold bars and stand names: drawing thousands of shapes
  // anew on every zoom step froze the map. They go on one canvas, as thousands of SVG elements to move on each
  // zoom were slow too.
  function drawGates() {
    const z = ui.map.getZoom();
    if (z < GATE_ZOOM) {
      // (taken off the map but kept: zooming back in shows them without working them out again)
      if (ui.map.hasLayer(ui.gateLayer)) ui.gateLayer.remove();
      return;
    }
    if (!ui.map.hasLayer(ui.gateLayer)) ui.gateLayer.addTo(ui.map);
    const gates = ui.gates || (ui.gates = {});
    const looks = `${FG.layouts ? `${FG.layouts.version}.${FG.layouts.looked}` : 0}|${FG.devPreview ? ui.selectedAirport : ''}`;
    // (padded a lot: an apron can lie up to 3 km from the airport's reference point)
    const view = drawnArea('gates', `${z}|${looks}|${D.airports.length}|${G.state.projects.length}`, 1);
    if (view) {
      const shown = new Set();
      for (const a of airportsNear(view)) {
        if (a.factory) continue;
        // (asking for the apron starts the lookup of its real layout; a layout arriving for another airport
        // leaves this one's apron object as it was, see flightTrack)
        const ap = G.apronOf(a.code);
        // Its real layout is on the way: not the one the game makes up meanwhile (it would stand somewhere else).
        if (FG.layouts && FG.layouts.pending(a.code)) continue;
        shown.add(a.code);
        const sig = `${FG.devPreview && ui.selectedAirport === a.code}|${G.airportSize(a.code)}:${G.airportRunways(a.code).length}`;
        if (gates[a.code] && gates[a.code].sig === sig && gates[a.code].ap === ap) continue;
        if (gates[a.code]) ui.gateLayer.removeLayer(gates[a.code].group);
        gates[a.code] = drawApron(a);
        Object.assign(gates[a.code], { sig, ap });
        ui.gateLayer.addLayer(gates[a.code].group);
      }
      for (const code of Object.keys(gates)) {
        if (!shown.has(code)) { ui.gateLayer.removeLayer(gates[code].group); delete gates[code]; }
      }
    }
    const pane = ui.map.getPane('gates');
    pane.classList.toggle('z16', z >= 16);
    for (const g of Object.values(gates)) zoomApron(g, z);
  }

  // What changes with the zoom: taxiways as wide as they are, hold bars from 15, and stand names from 16
  // (shown by the pane's class, see .gate-label in style.css).
  function zoomApron(g, z) {
    if (g.z === z) return;
    g.z = z;
    const mpp = metresPerPixel(g.lat);
    // (on the canvas, setStyle only asks for a repaint: one for them all, in the next frame)
    for (const [line, w] of g.taxi) line.setStyle({ weight: Math.max(2, w / mpp) });
    for (const line of g.centre) line.setStyle({ weight: z >= 18 ? 2 : 1 });
    if (z >= 15 && !g.group.hasLayer(g.hold)) g.group.addLayer(g.hold);
    else if (z < 15 && g.group.hasLayer(g.hold)) g.group.removeLayer(g.hold);
  }

  function drawApron(a) {
    const group = L.layerGroup();
    const taxi = []; // [taxiway, its width in metres]
    const centre = [];
    // (one canvas for all but the terminals, which have a tooltip: the canvas lets the mouse through to the
    // runways under it, see .leaflet-gates-pane in style.css)
    const renderer = ui.gateCanvas || (ui.gateCanvas = L.canvas({ pane: 'gates' }));
    const quiet = { pane: 'gates', interactive: false, renderer };
    const hold = L.layerGroup(); // hold bars
    const ap = G.apronOf(a.code);
    // taxiways, aprons and buildings (the real ones where the airport has a layout from OpenStreetMap)
    const taxiways = G.drawnTaxiways(a.code); // (not across the aprons and pads)
    // as wide as they are (`w`: fitted to the satellite picture, else 23 m at big airports and 15 m at small ones)
    const twWidth = G.airportSize(a.code) >= 3 ? 23 : 15;
    for (const tw of taxiways) taxi.push([L.polyline(tw, { ...quiet, color: '#4a515c', opacity: 1 }).addTo(group), tw.w || twWidth]);
    // (solid: the satellite's own planes and paint must not show through)
    for (const r of ap.aprons || [ap.apron]) L.polygon(r, { ...quiet, stroke: false, fillColor: '#3a4049', fillOpacity: 1 }).addTo(group);
    // pads (airport fixes): open concrete, planes go straight across them to their stands
    for (const r of ap.pads || []) L.polygon(r, { ...quiet, color: '#cbd5e1', weight: 1, dashArray: '5 4', fillColor: '#6b7280', fillOpacity: 1 }).addTo(group);
    // yellow centre lines, and the holding positions where a taxiway comes up to a paved runway
    const paved = G.airportRunways(a.code).filter((r) => r[5]);
    for (const tw of taxiways) {
      centre.push(L.polyline(tw, { ...quiet, color: '#e3b70f', opacity: 1 }).addTo(group));
      for (const r of paved) {
        for (let i = 1; i < tw.length; i++) {
          for (const bar of holdBars(r, tw[i - 1], tw[i], (tw.w || twWidth) * 0.85)) L.polygon(bar, { ...quiet, stroke: false, fillColor: '#f2c40f', fillOpacity: 1 }).addTo(hold);
        }
      }
    }
    for (const b of ap.buildings) {
      const fill = { terminal: '#64748b', hall: '#6b7a90', roof: '#94a3b8', tower: '#cbd5e1', bridge: '#cbd5e1', road: '#3b4048', carpark: '#57606c', hangar: '#57606c', other: '#5b6470' }[b.kind];
      if (!fill) continue; // glazing, roof plant, masts and the like are too small to show from above
      L.polygon(b.ring, { ...quiet, color: '#e2e8f0', weight: b.kind === 'road' ? 0 : 1, fillColor: fill, fillOpacity: 1 }).addTo(group);
    }
    // developer tools: where construction at the selected airport would go
    if (FG.devPreview && ui.selectedAirport === a.code) {
      const pv = G.expansionPreview(a.code);
      const plan = { ...quiet, color: '#22d3ee', weight: 2, dashArray: '6 5', fillColor: '#22d3ee', fillOpacity: 0.2 };
      for (const { r } of pv.runways) L.polyline([[r[0], r[1]], [r[2], r[3]]], { ...plan, weight: 7, opacity: 0.75 }).addTo(group);
      for (const tw of pv.taxiways) L.polyline(tw, { ...plan, weight: 3 }).addTo(group);
      for (const r of pv.aprons) L.polygon(r, plan).addTo(group);
      for (const b of pv.buildings) L.polygon(b.ring, plan).addTo(group);
      for (const st of pv.stands) L.polyline(st.lead, { ...plan, weight: 1.5 }).addTo(group);
    }
    // (a real layout without a terminal has none: not the square game.js puts in for it)
    if (!ap.real || ap.real.terminals.length) {
      L.polygon(ap.terminal, { pane: 'gates', color: '#e2e8f0', weight: 1, fillColor: '#64748b', fillOpacity: 1, bubblingMouseEvents: false })
        .bindTooltip(`${a.code} terminal · ${ap.gates.length} gates with jet bridges · ${ap.stands.length - ap.gates.length} remote stands`, { sticky: true })
        .addTo(group);
    }
    for (const mk of ap.markings || []) {
      L.polyline(mk.line, { ...quiet, color: mk.kind === 'w' ? '#e5e7eb' : '#facc15', weight: 1, opacity: 0.8 }).addTo(group);
    }
    for (const st of ap.stands) {
      L.polyline(st.lead, { ...quiet, color: '#facc15', weight: 1.2, opacity: 0.85 }).addTo(group);
      L.polyline(st.stopBar, { ...quiet, color: '#facc15', weight: 2.5 }).addTo(group);
      if (st.bridgePoly) {
        L.polygon(st.bridgePoly, { ...quiet, color: '#e2e8f0', weight: 1, fillColor: '#94a3b8', fillOpacity: 1 }).addTo(group);
      }
      L.marker(st.lead[0], {
        ...quiet, icon: L.divIcon({ className: 'gate-label', html: st.name, iconSize: [26, 12], iconAnchor: [13, 6] }),
      }).addTo(group);
    }
    return { group, hold, taxi, centre, lat: a.lat, z: null };
  }

  // Real runways (OurAirports) plus whatever the player built, from C.map.runwayZoom on.
  function drawRunways() {
    drawGates();
    const z = ui.map.getZoom();
    // (finished construction too: the airports' runways the player built)
    const projects = G.state.projects.map((p) => p.code + p.kind).join() + Object.entries(G.state.infra).map(([c, i]) => (i.runways ? c + i.runways.length : '')).join('');
    // (drawRunway only changes at zoom 14)
    const band = z < C.map.runwayZoom ? 0 : z < 14 ? 1 : 2;
    const view = drawnArea('runways', `${band}|${projects}|${D.airports.length}`, 0.4);
    if (!view) return;
    const list = z < C.map.runwayZoom ? [] : airportsNear(view);
    // Redrawn only when the zoom, the airports in view or a construction site changes.
    const sig = `${band}|${list.map((a) => `${a.code}:${G.airportRunways(a.code).length}`).join()}|${projects}`;
    if (sig === ui.runwaySig) return;
    ui.runwaySig = sig;
    ui.runwayLayer.clearLayers();
    if (z < C.map.runwayZoom) return;
    for (const a of list) {
      // (grass under paved, where they cross)
      const rws = G.airportRunways(a.code);
      for (const r of rws.slice().sort((x, y) => (x[5] ? 1 : 0) - (y[5] ? 1 : 0))) drawRunway(a.code, r, false, rws);
    }
    for (const p of G.state.projects) {
      const a = G.airportByCode[p.code];
      if (!view.contains([a.lat, a.lon])) continue;
      const planned = p.kind === 'airport'
        ? G.plannedRunway({ code: p.code, kind: 'runway', len: C.airports.newAirportRunway })
        : G.plannedRunway(p);
      if (planned) drawRunway(p.code, planned.runway, true);
      // a terminal placed in build mode: what it adds, dashed until it is built
      if (p.kind === 'build') {
        const dash = { pane: 'runways', interactive: false, color: COLORS.orange, weight: 1.5, dashArray: '5 4', fillColor: COLORS.orange, fillOpacity: 0.15 };
        for (const op of p.geo.ops) {
          if (op.kind === 'stand') L.circleMarker([op.geom[0], op.geom[1]], { ...dash, radius: 4 }).addTo(ui.runwayLayer);
          else if (op.kind === 'taxiway') L.polyline(op.geom, dash).addTo(ui.runwayLayer);
          else L.polygon(op.geom, dash).addTo(ui.runwayLayer);
        }
      }
      if (p.kind === 'terminal' || p.kind === 'airport') {
        L.marker([a.lat, a.lon], {
          pane: 'runways', interactive: false,
          icon: L.divIcon({ className: 'build-icon', html: '🏗', iconSize: [20, 20], iconAnchor: [-6, 22] }),
        }).addTo(ui.runwayLayer);
      }
    }
  }

  function buildAt(latlng) {
    ui.buildMode = false;
    ui.map.getContainer().classList.remove('build-mode');
    $('view3d').classList.remove('build-mode');
    const build = () => {
      const res = G.buildAirport(latlng.lat, latlng.lng);
      if (res && res.length !== 3) { toast(res, true); G.dirty = true; return; }
      ui.selectedAirport = res;
      toast(`Site of ${G.airportByCode[res].name} bought: build it (the checklist says what it needs), then open it.`);
      G.dirty = true;
      if (FG.airportEdit) FG.airportEdit.build(res);
    };
    // Only where the terrain is fit for an airport: level, dry, not built on (FG.terrain in js/view3d.js;
    // without that module, or if the terrain cannot be looked up, anywhere).
    if (!FG.terrain) { build(); return; }
    toast('Checking the terrain there…');
    FG.terrain.check(latlng.lat, latlng.lng).then((reason) => {
      if (reason) { toast(reason, true); G.dirty = true; } else build();
    }, build);
  }

  function setBuildMode(on) {
    ui.buildMode = on;
    ui.map.getContainer().classList.toggle('build-mode', on);
    $('view3d').classList.toggle('build-mode', on);
    if (on) toast('Click on the map where the new airport should go (Esc to cancel).');
    G.dirty = true;
  }

  function fitNetwork() {
    const pts = Object.keys(G.state.slots).map((c) => [G.airportByCode[c].lat, G.airportByCode[c].lon]);
    ui.map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 6 });
  }

  function resizeMarkers() {
    for (const { t, m } of ui.townMarkers) m.setRadius(townRadius(t));
    for (const code of Object.keys(ui.airportMarkers)) {
      if (ui.map.hasLayer(ui.airportMarkers[code])) sizeAirport(G.airportByCode[code]); // (the others when shown again)
    }
    if (ui.selectRing) ui.selectRing.setRadius(airportRadius(G.airportByCode[ui.selectedAirport]) + 5);
  }

  function sizeAirport(a) {
    const m = ui.airportMarkers[a.code];
    const r = airportRadius(a);
    if (m.getRadius() !== r) m.setRadius(r);
    const tip = m.getTooltip();
    if (tip.options.offset.x !== r - 2) {
      tip.options.offset = L.point(r - 2, 0); // keep the label clear of the dot
      tip.update();
    }
    updateLabel(a);
  }

  function styleAirport(a) {
    const color = G.ownsSlot(a.code) ? COLORS.green : G.stake(a.code) > 0 ? COLORS.purple
      : a.built && !a.open ? COLORS.orange : a.minor ? COLORS.gray : COLORS.blue;
    const m = ui.airportMarkers[a.code];
    if (m.options.fillColor !== color) m.setStyle({ fillColor: color });
    updateLabel(a);
  }

  // Codes of small airports only appear when zoomed in; own, selected and hovered ones always show.
  function updateLabel(a) {
    const el = ui.airportMarkers[a.code].getTooltip().getElement();
    if (!el) return;
    const owned = G.ownsSlot(a.code);
    const selected = ui.selectedAirport === a.code;
    const hover = ui.hoverAirport === a.code;
    el.classList.toggle('owned', owned);
    el.classList.toggle('home', a.code === G.home());
    el.classList.toggle('selected', selected);
    el.classList.toggle('hover', hover);
    el.classList.toggle('hidden', !(owned || selected || hover ||
      ui.map.getZoom() >= C.map.labelZoom - G.airportSize(a.code) + (a.minor ? 1 : 0)));
  }

  function refreshAirports() {
    updateVisible();
    for (const code of Object.keys(ui.airportMarkers)) {
      if (ui.map.hasLayer(ui.airportMarkers[code])) styleAirport(G.airportByCode[code]);
    }
    drawCatchment();
    drawRunways();
  }

  // Ring around the selected airport plus the towns that feed it.
  function drawCatchment() {
    if (ui.shownAirport === ui.selectedAirport) return;
    ui.shownAirport = ui.selectedAirport;
    ui.catchmentLayer.clearLayers();
    ui.selectRing = null;
    const a = G.airportByCode[ui.selectedAirport];
    for (const { t, m } of ui.townMarkers) {
      m.setStyle(a && G.distanceKm(a, t) < C.catchmentRadiusKm ? TOWN_IN_CATCHMENT : TOWN_STYLE);
    }
    if (!a) return;
    L.circle([a.lat, a.lon], {
      radius: C.catchmentRadiusKm * 1000, pane: 'towns', interactive: false,
      color: COLORS.blue, weight: 1, opacity: 0.5, fillOpacity: 0.12,
    }).addTo(ui.catchmentLayer).bringToBack();
    ui.selectRing = L.circleMarker([a.lat, a.lon], {
      radius: airportRadius(a) + 5, interactive: false, color: COLORS.blue, weight: 3, fill: false,
    }).addTo(ui.catchmentLayer);
  }

  function drawRoutes() {
    // Redrawn only when something on it changes: a schedule, the selection, a ferry or delivery flight,
    // the day (today's runways), or near the runways the zoom and the taxiways.
    const z = ui.map.getZoom();
    const sig = `${z >= 13 ? `${FG.layouts ? FG.layouts.version : 0}` : 'far'}|${Math.floor(G.state.time / 1440)}|${ui.selectedPlane}|${G.windRev}|` +
      G.state.planes.map((p) => {
        const f = p.status === 'flying' && (p.id === ui.selectedPlane || p.flight.kind !== 'scheduled') ? p.flight : null;
        const draft = FG.planner.draftStops(p.id);
        return `${p.id}${p.type}:${(draft || p.schedule.stops).join('-')}${draft ? 'd' : ''}${p.schedule.active ? 1 : 0}` +
          `${f ? `${f.kind}${f.from}${f.to}${f.dep}${f.rw ? f.rw.from + f.rw.to : ''}` : ''}${p.pendingFerry ? p.pendingFerry + p.location : ''}` +
          `${p.runways ? JSON.stringify(p.runways) : ''}`;
      }).join(',');
    if (sig === ui.routeSig) return;
    ui.routeSig = sig;
    ui.routeLayer.clearLayers();
    const ap = (c) => G.airportByCode[c];
    // Selected plane last so its route ends up on top.
    const planes = G.state.planes.slice().sort((p, q) => (p.id === ui.selectedPlane) - (q.id === ui.selectedPlane));
    for (const p of planes) {
      const draft = FG.planner.draftStops(p.id);
      const stops = draft || p.schedule.stops;
      const selected = ui.selectedPlane === p.id;
      if (stops.length >= 2) {
        // Each leg as today's real track: the runways it takes (into the wind, or the ones chosen for it), climb,
        // cruise, approach. (Unwrapped as one line: each leg starts where the one before ended, even after a
        // Pacific crossing, instead of jumping back across the whole map.)
        const pts = worldCopies(unwrapped(stops.flatMap((c, i) => {
          const to = stops[(i + 1) % stops.length];
          return c === to ? [] : G.legTrack(p.type, c, to, G.legRunways(p, c, to)).pts;
        })));
        const weight = (selected ? 5 : 3) * (ui.map.getZoom() >= 13 ? 0.5 : 1); // thin near runways
        const active = p.schedule.active;
        // Solid routes get a darker casing, drafts are a row of dots.
        if (!draft) {
          L.polyline(pts, {
            pane: 'routes', interactive: false,
            color: active ? COLORS.blueDark : COLORS.grayDark, weight: weight + 2,
          }).addTo(ui.routeLayer);
        }
        L.polyline(pts, {
          pane: 'routes', bubblingMouseEvents: false,
          color: draft ? COLORS.orange : active ? COLORS.blue : COLORS.gray,
          weight: draft ? weight + 1 : weight, opacity: 1,
          dashArray: draft ? '0.1 9' : null,
        }).bindTooltip(`${G.planeLabel(p)}: ${stops.join(' → ')} ↺`, { sticky: true })
          .on('click', () => selectPlane(p.id)).addTo(ui.routeLayer);
      }
      if (selected && p.status === 'flying') drawTrack(p);
      if (p.flight && p.flight.kind === 'delivery') {
        L.polyline(worldCopies(unwrapped(G.flightTrack(p).pts)), { pane: 'routes', interactive: false, color: '#16a34a', weight: 2.5, dashArray: '2 7' })
          .addTo(ui.routeLayer);
      }
      const ferryTo = p.pendingFerry || (p.flight && p.flight.kind === 'ferry' ? p.flight.to : null);
      if (ferryTo) {
        const ferryPts = p.flight && p.flight.kind === 'ferry' ? unwrapped(G.flightTrack(p).pts)
          : arc(ap(p.flight ? p.flight.from : p.location), ap(ferryTo));
        L.polyline(worldCopies(ferryPts), {
          pane: 'routes', bubblingMouseEvents: false,
          color: COLORS.purple, weight: selected ? 4 : 2.5, opacity: 1, dashArray: '7 7',
        }).bindTooltip(`${G.planeLabel(p)}: ferry to ${ferryTo}`, { sticky: true })
          .on('click', () => selectPlane(p.id)).addTo(ui.routeLayer);
      }
    }
  }

  // Game time with the fraction since the last tick, so planes move smoothly even at real time
  // (where a whole game minute takes 600 ticks). The tick adds exactly this much (see loop), so the
  // time runs on evenly across ticks instead of stalling or jumping when a tick comes late or early.
  // Game time at the moment `at` (performance.now() scale; a frame's timestamp may lie just before the last tick).
  const nowMinutes = (at = performance.now()) => {
    const t = G.state.time + ui.pendingMinutes;
    const speed = runSpeed();
    if (!speed) return t;
    return t + Math.min(at - ui.lastTick, MAX_STEP_MS) * speed / 60000;
  };
  // How fast the game runs now (a multiple of real time, 0 = stands still). A guest in a multiplayer room runs
  // at the host's speed (js/multiplayer.js keeps its clock with the host's).
  const mpGuest = () => !!(FG.mp && FG.mp.guest);
  function runSpeed() {
    if (st.open) return 0;
    if (mpGuest()) return FG.mp.clockSpeed();
    return ui.paused ? 0 : ui.speed;
  }
  // A guest's speed controls only say who sets the speed.
  function hostSetsSpeed() {
    if (!mpGuest()) return false;
    toast('In a multiplayer game the host sets the speed and pauses.');
    return true;
  }

  // Flying planes follow their track (runway, climb, cruise, approach); parked ones sit at the airport.
  function planePosition(p, t = nowMinutes()) {
    if (p.status === 'flying') {
      const st = G.flightState(p, t);
      return { latlng: [st.lat, st.lon], heading: st.heading + (st.crab || 0), alt: st.altFt - (st.fieldFt || 0), ground: st.ground, st }; // (nose into a crosswind)
    }
    const g = G.gateOf(p.location, p.id);
    return { latlng: [g.lat, g.lon], heading: g.heading, alt: 0, ground: true, gate: g.name };
  }

  // Icon scale that draws a plane on the ground at its real length when zoomed in on an airport.
  // iconPx: length of the aircraft in the 28 px glyph (23 for the flat shape, less for a 3D picture).
  function groundScale(p, lat, iconPx = 23) {
    const len = (D.looks[p.type] && D.looks[p.type].len) || 35;
    return Math.max(0.3, Math.min(3.5, len / metresPerPixel(lat) / iconPx));
  }

  const PHASES = {
    boarding: 'boarding', pushback: 'pushing back', 'taxi-out': 'taxiing to runway', takeoff: 'taking off', climb: 'climbing', cruise: 'cruising',
    descent: 'descending', approach: 'on final', landing: 'landing', 'taxi-in': 'taxiing to the gate',
  };
  const fmtAlt = (ft) => (ft >= 10000 ? `FL${Math.round(ft / 100)}` : `${Math.round(ft / 100) * 100} ft`);

  // "FL370 · 830 km/h · cruising" for a flying plane.
  function flightText(p) {
    const st = G.flightState(p, nowMinutes());
    if (!st) return '';
    if (st.phase === 'boarding') return `boarding · runway ${st.depRunway}`;
    if (st.phase === 'pushback') return `pushing back · runway ${st.depRunway}`;
    if (st.phase === 'taxi-out') return `taxiing to runway ${st.depRunway}`;
    if (st.phase === 'taxi-in' || st.phase === 'landing') return `${PHASES[st.phase]} · runway ${st.arrRunway}`;
    if (st.phase === 'takeoff') return `taking off from runway ${st.depRunway} · ${st.speedKmh} km/h`;
    const where = st.phase === 'approach' ? ` runway ${st.arrRunway}` : '';
    return `${fmtAlt(st.altFt)} · ${st.speedKmh} km/h · ${PHASES[st.phase]}${where}`;
  }

  const planeTip = (p) => `<b>${G.planeLabel(p)}</b> · ${planeStatus(p)}`;

  // Altitude colour for tracks: orange near the ground, green mid-level, teal/violet at cruise.
  const ALT_STOPS = [[0, [255, 149, 0]], [10000, [255, 204, 0]], [22000, [52, 199, 89]], [34000, [48, 176, 199]], [42000, [88, 86, 214]], [60000, [175, 82, 222]]];
  function altColor(ft) {
    let i = 1;
    while (i < ALT_STOPS.length - 1 && ft > ALT_STOPS[i][0]) i++;
    const [a0, c0] = ALT_STOPS[i - 1];
    const [a1, c1] = ALT_STOPS[i];
    const f = Math.min(1, Math.max(0, (ft - a0) / (a1 - a0)));
    return `rgb(${c0.map((c, k) => Math.round(c + (c1[k] - c) * f)).join(',')})`;
  }

  // Full track of the selected plane's current flight, coloured by altitude.
  function drawTrack(p) {
    const tr = G.flightTrack(p);
    if (!tr) return;
    const band = (ft) => Math.round(ft / 2000);
    let run = [];
    let runBand = null;
    const flush = () => {
      if (run.length > 1) {
        L.polyline(worldCopies(run), { pane: 'routes', interactive: false, color: altColor(runBand * 2000), weight: ui.map.getZoom() >= 13 ? 2.5 : 3.5, opacity: 0.95 })
          .addTo(ui.routeLayer);
      }
    };
    const pts = unwrapped(tr.pts);
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const b = band(tr.altAt(tr.cum[i]));
      if (runBand !== null && b !== runBand) {
        run.push(pt);
        flush();
        run = [run[run.length - 1]];
      } else run.push(pt);
      runBand = b;
    }
    flush();
  }

  function refreshPlanes() {
    for (const p of G.state.planes) {
      const m = ui.planeMarkers[p.id];
      if (m) m.setTooltipContent(planeTip(p));
    }
  }

  // Leaflet puts markers on whole pixels, so a plane that moves less than a pixel per frame stepped
  // instead of gliding. Plane markers go to the exact spot (z-index still a whole number).
  const PlaneMarker = L.Marker.extend({
    update() {
      if (this._icon && this._map) this._setPos(this._map.latLngToLayerPoint(this._latlng));
      return this;
    },
    _updateZIndex(offset) {
      if (this._icon) this._icon.style.zIndex = Math.round(this._zIndex + offset);
    },
  });

  // Plane markers. Every animation frame moves the flying ones (smooth at any game speed); a `tick`
  // (every 100 ms) also handles the parked ones, adds and removes markers, and updates tooltips.
  // Planes outside the view are taken off the map, so they cost nothing until they come back into it.
  function updatePlanes(tick) {
    const map = ui.map;
    if (tick) {
      for (const id of Object.keys(ui.planeMarkers)) {
        if (!G.plane(id)) {
          ui.planeMarkers[id].remove();
          delete ui.planeMarkers[id];
        }
      }
    }
    if (map._animatingZoom) return; // Leaflet places the markers itself during a zoom animation
    if (tick) updateBlasts();
    const t = nowMinutes(tick || ui.frameAt == null ? undefined : ui.frameAt); // (in a frame: at its timestamp)
    const z = map.getZoom();
    const view = map.getBounds().pad(0.15);
    const parked = {}; // airport code -> planes on the ground there so far
    let followAt = null; // where the followed plane is (its ring goes there)
    for (const p of G.state.planes) {
      const flying = p.status === 'flying';
      if (!flying && !tick) continue;
      const pos = planePosition(p, t);
      // (followed over the Pacific, the view jumps a world over at ±180°, where the map looks the same: else it
      // would run into the map's edge)
      if (ui.follow === p.id && !(map._panAnim && map._panAnim._inProgress)) map.panTo([pos.latlng[0], wrapLon(pos.latlng[1])], { animate: false });
      pos.latlng = nearView(pos.latlng);
      if (ui.follow === p.id) followAt = pos.latlng;
      // Zoomed in on an airport, planes on the ground are drawn at their gate at real size;
      // further out, parked planes line up above their airport so it stays clickable.
      const close = pos.ground && z >= GATE_ZOOM;
      const n = flying || close ? 0 : (parked[p.location] = (parked[p.location] || 0) + 1) - 1;
      let m = ui.planeMarkers[p.id];
      if (!view.contains(pos.latlng)) {
        if (m && map.hasLayer(m)) m.remove();
        continue;
      }
      if (!m) {
        m = new PlaneMarker(pos.latlng, {
          icon: L.divIcon({ className: 'plane-icon', html: `<div class="plane">${PLANE_SVG}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
          zIndexOffset: 1000,
        }).bindTooltip(planeTip(p), { direction: 'top', offset: [0, -14] });
        m.on('click', () => selectPlane(p.id));
        ui.planeMarkers[p.id] = m;
      }
      if (!map.hasLayer(m)) m.setLatLng(pos.latlng).addTo(map);
      else if (flying || tick) m.setLatLng(pos.latlng);
      if (tick && flying && m.isTooltipOpen()) m.setTooltipContent(planeTip(p));
      const el = m.getElement();
      if (!el) continue;
      const glyph = el.firstElementChild; // a marker put back on the map gets a new element
      // The type's 3D model seen from above (js/icons3d.js) replaces the flat shape once it is rendered.
      const icon = FG.planeIcons && FG.planeIcons.get(p.type, FG.livery(p));
      if (icon && glyph.dataset.icon !== icon.url) {
        glyph.dataset.icon = icon.url;
        glyph.innerHTML = `<img src="${icon.url}" alt="" draggable="false">`;
      }
      // Higher planes look a little bigger and cast their shadow further away (in steps, as the
      // shadow filter is costly to change every frame).
      const h = Math.round(Math.min(1, pos.alt / 38000) * 20) / 20;
      const transform = close
        ? `rotate(${(pos.heading || 0).toFixed(1)}deg) scale(${groundScale(p, pos.latlng[0], icon ? 28 * icon.len : 23).toFixed(3)})`
        : flying
          ? `rotate(${(pos.heading || 0).toFixed(1)}deg) scale(${pos.ground ? 0.7 : 0.8 + 0.25 * h})`
          : `translate(${n * 13}px, -15px) scale(0.75)`;
      if (glyph.fgTransform !== transform) { glyph.fgTransform = transform; glyph.style.transform = transform; }
      const sh = flying && !pos.ground ? 1 + 7 * h : 1;
      const shadow = `drop-shadow(${sh * 0.7}px ${sh}px ${1 + sh * 0.4}px rgba(0, 0, 0, ${0.4 - 0.2 * h}))`;
      if (glyph.fgShadow !== shadow) { glyph.fgShadow = shadow; glyph.style.setProperty('--shadow', shadow); }
      glyph.classList.toggle('pushback', !!(pos.st && pos.st.phase === 'pushback'));
      glyph.classList.toggle('grounded', !flying || pos.ground);
      glyph.classList.toggle('selected', ui.selectedPlane === p.id);
    }
    if (ui.ring && (tick || followAt)) FG.trackRing.place(ui.ring, followAt && map.latLngToContainerPoint(followAt), map.getSize().x, map.getSize().y);
  }

  // Crashes (G.blasts): a fireball and flares at the crash site, a marker of fixed size on the map so it shows from far
  // away. It burns for BLAST_SECS, and stops while the game is paused.
  const BLAST_SECS = 24;
  const blastMarkers = new Map(); // blast -> { marker, age, last }
  function updateBlasts() {
    const now = performance.now();
    for (const b of G.blasts) {
      if (blastMarkers.has(b)) continue;
      const marker = L.marker([b.lat, b.lon], {
        icon: L.divIcon({ className: 'blast-icon', html: '<div class="blast"><i></i></div>', iconSize: [96, 96], iconAnchor: [48, 48] }),
        interactive: false, keyboard: false, zIndexOffset: 1500,
      }).addTo(ui.map);
      blastMarkers.set(b, { marker, age: 0, last: now });
    }
    for (const [b, bm] of blastMarkers) {
      bm.age += ((now - bm.last) / 1000) * (FG.ui.speed > 0 ? 1 : 0);
      bm.last = now;
      if (bm.age > BLAST_SECS) { bm.marker.remove(); blastMarkers.delete(b); continue; }
      const el = bm.marker.getElement();
      if (el) el.classList.toggle('late', bm.age > BLAST_SECS - 6);
    }
  }

  // ---------- header ----------
  function renderHeader() {
    const s = G.state;
    $('company').textContent = s.company;
    const badge = $('mode-badge');
    badge.textContent = `${G.mode().name} · ${G.difficulty().name}`;
    badge.className = s.mode;
    const money = $('money');
    money.textContent = G.fmtMoney(s.money);
    money.classList.toggle('negative', s.money < 0);
    const day = Math.floor(s.time / 1440);
    $('clock-time').textContent = G.fmtClock(s.time);
    const home = G.airportByCode[G.home()];
    $('clock-day').textContent = `${G.fmtTime(s.time).replace(/ \d\d:\d\d$/, '')} ${home ? lightIcon(home.lat, home.lon, s.time) : ''}`;
    if (home && Math.floor(s.time / 60) !== ui.clockHour) {
      ui.clockHour = Math.floor(s.time / 60);
      $('clock-time').parentElement.title = `The time at ${home.code} (${G.fmtZone(home.code, s.time)}), your home base: every airport has its own local time. ${sunText(home.code, s.time)}`;
    }
    const guest = mpGuest();
    const paused = guest ? !FG.mp.hostSpeed() : ui.paused;
    const speed = guest ? FG.mp.hostSpeed() : ui.speed;
    $('pause').classList.toggle('active', paused);
    $('speed-btn').classList.toggle('paused', paused);
    $('speed-label').textContent = (guest ? 'Host: ' : '') + (paused ? 'Paused' : speed === 1 ? 'Real time' : fmtSpeed(speed));
    $('gameover').hidden = !s.gameOver;
    if (day !== ui.shownDay) { ui.shownDay = day; G.dirty = true; } // the day plan's "now" line
  }

  // ---------- sidebar ----------
  // Ticket price of a route with − / + to change it (applies to both directions).
  function fareCell(a, b) {
    const f = G.fareFactor(a, b);
    const btn = (dir, label, off) => `<button class="mini" data-action="fare" data-from="${a}" data-to="${b}"
      data-dir="${dir}" ${off ? 'disabled' : ''}>${label}</button>`;
    return `<td class="fare">${btn(-1, '−', f <= C.ticket.minFactor)} ${G.fmtMoney(G.fare(a, b))}
      ${btn(1, '+', f >= C.ticket.maxFactor)} <span class="muted">${Math.round(f * 100)}%</span></td>`;
  }

  // Prices for every route a schedule flies.
  function fareTable(stops) {
    const seen = new Set();
    let h = `<table class="small"><tr><th>Route</th><th>pax/day</th><th>ticket</th></tr>`;
    stops.forEach((a, i) => {
      const b = stops[(i + 1) % stops.length];
      if (a === b || seen.has(G.routeKey(a, b))) return;
      seen.add(G.routeKey(a, b));
      h += `<tr><td>${a} ↔ ${b}</td><td>${G.paxDemand(a, b, PROBE_SEATS)}${rivalBadge(a, b)}</td>${fareCell(a, b)}</tr>`;
    });
    return h + `</table>`;
  }

  function airportPanel(code) {
    const a = G.airportByCode[code];
    const s = G.state;
    const owned = G.ownsSlot(code);
    let h = `<div class="panel airport">
      <button class="close" data-action="closeAirport" title="Close">×</button>
      <h3>${a.code} · ${a.name}</h3>
      <div class="muted">${a.city}, ${a.country} · ${categoryTag(code)} · size ${sizeDots(G.airportSize(code))}${a.minor ? ' · airfield' : ''}</div>
      <div>Catchment: <b>${fmtPop(G.catchment(code))}</b> people · landing fee ${G.fmtMoney(G.landingFee(code))}</div>
      <div>${runwayText(code)}</div>
      <div title="The local time there (the clock at the top is the time at your home base)">🕗 ${G.fmtLocal(code, s.time)} local (${G.fmtZone(code, s.time)}) · ${lightIcon(a.lat, a.lon, s.time)} ${lightName(a.lat, a.lon, s.time)} · ${sunText(code, s.time)}</div>
      ${FG.weather ? `<div title="Weather now (Settings → Weather: made up from the real climate, or the real weather)">${FG.weather.text(G.airportWeather(code))}</div>` : ''}${rivalsAt(code)}`;
    if (a.built && !a.open) {
      h += a.site ? '<div class="warn">🏗 Being built: open it once its checklist (Construction, below) is done.</div>'
        : `<div class="warn">🏗 Under construction – opens ${openDate(code)}.</div>`;
    }

    if (!a.built || a.open) h += `<h4>Slots</h4>${FG.planner.slotMarket(code)}`;

    if (owned) {
      for (const p of s.planes) {
        if ((p.location !== code || p.status === 'flying') && G.fitsAirport(p.type, code)) {
          h += ` <button data-action="sendPlane" data-plane="${p.id}" data-code="${code}">Send ${p.id} here</button>`;
        }
      }
      const ed = FG.planner.editing();
      if (ed) h += ` <button class="primary" data-action="planAdd" data-code="${code}">Add ${code} to ${ed}'s timetable</button>`;
    }

    const others = Object.keys(s.slots).filter((c) => c !== code);
    if (others.length) {
      h += `<table class="small"><tr><th>From your slot</th><th>km</th><th>pax/day</th><th>ticket</th></tr>`;
      for (const o of others) {
        const d = G.dist(o, code);
        h += `<tr><td>${o} → ${code}</td><td>${Math.round(d)}</td><td>${G.paxDemand(o, code, PROBE_SEATS)}${rivalBadge(o, code)}</td>
          ${fareCell(o, code)}</tr>`;
      }
      h += `</table>`;
    }
    return h + sharesSection(code) + constructionSection(code) + `</div>`;
  }

  function runwayText(code) {
    const rws = G.airportRunways(code).slice().sort((x, y) => G.runwayLength(y) - G.runwayLength(x));
    if (!rws.length) return '<span class="muted">No runway data</span>';
    const list = rws.slice(0, 4).map((r) => `${Math.round(G.runwayLength(r)).toLocaleString('de-CH')} m${r[5] ? '' : ' grass'}`);
    return `Runway${rws.length > 1 ? 's' : ''}: ${list.join(' · ')}${rws.length > 4 ? ` · +${rws.length - 4}` : ''}
      <a href="#" data-action="zoomRunways" data-code="${code}" class="muted">zoom in</a>`;
  }

  function openDate(code) {
    const p = G.state.projects.find((x) => x.code === code);
    return p ? G.fmtTime(p.done).replace(/ \d\d:\d\d$/, '') : 'soon';
  }

  // Buy/sell airport shares, with value and dividend estimate.
  function sharesSection(code) {
    const a = G.airportByCode[code];
    if (a.factory) return '';
    const A = C.airports;
    const st = G.stake(code);
    const value = G.airportValue(code);
    const weekly = G.airportProfit(code);
    const step = Math.min(A.shareStep, 100 - st);
    let h = `<h4>Shares</h4>
      <div>Value ${G.fmtMoney(value)} · profit ≈ ${G.fmtMoney(weekly)}/week · ${fmtPop(G.airportPaxYear(code))} pax/year</div>`;
    if (st) {
      h += `<div>You own <b>${st}%</b> (worth ${G.fmtMoney(G.shareSale(code, st))}) · dividend ≈
        <b class="pos">${G.fmtMoney(weekly * A.payout * st / 100)}</b>/week</div>`;
    }
    h += `<div class="row">`;
    if (step > 0) {
      const cost = G.sharePrice(code, step);
      h += `<button class="primary" data-action="buyShares" data-code="${code}" ${G.state.money < cost ? 'disabled' : ''}>
        Buy ${step}% · ${G.fmtMoney(cost)}</button>`;
    }
    if (st) h += `<button data-action="sellShares" data-code="${code}">Sell ${Math.min(A.shareStep, st)}% · ${G.fmtMoney(G.shareSale(code, Math.min(A.shareStep, st)))}</button>`;
    h += `</div><div class="hint">${A.boardStake}%: order runways and terminals · ${A.majorityStake}%: no weekly slot fee here.</div>`;
    return h;
  }

  // What a new airport still needs, and opening it.
  function siteChecklist(code) {
    const list = G.siteChecklist(code);
    const ready = list.every((x) => x.done);
    return `<ul class="site-check">${list.map((x) => `<li class="${x.done ? 'pos' : ''}">${x.done ? '✔' : '○'} ${x.label}${x.note ? ` <span class="muted">(${x.note})</span>` : ''}</li>`).join('')}</ul>
      <div class="row"><button class="${ready ? 'primary' : ''}" data-action="openAirport" data-code="${code}" ${ready ? '' : 'disabled'}>✈ Open the airport</button></div>`;
  }

  function constructionSection(code) {
    let h = `<h4>Construction</h4>`;
    const site = G.airportByCode[code];
    if (site.built && !site.open) h += `<div class="label">Before it opens</div>${siteChecklist(code)}`;
    // building by hand: runways and terminals placed on the map, stands, taxiways, aprons and buildings
    const can = FG.airportEdit && !G.buildDenied(code);
    if (can) {
      h += `<div class="row"><button class="primary" data-action="airportBuild" data-code="${code}" title="Place runways and terminals, build stands, taxiways, aprons and buildings">🏗 Build at the airport</button></div>`;
    }
    for (const p of G.state.projects.filter((x) => x.code === code)) {
      const frac = Math.min(1, (G.state.time - p.start) / (p.done - p.start));
      h += `<div>🏗 ${p.label}</div><div class="progress"><i style="width:${Math.round(frac * 100)}%"></i></div>
        <div class="muted">${Math.round(frac * 100)}% · ready ${G.fmtTime(p.done)}</div>`;
    }
    const opts = G.projectOptions(code);
    if (G.stake(code) < C.airports.boardStake && !G.airportByCode[code].built) {
      return h + `<div class="muted">Own ${C.airports.boardStake}% of the airport to build runways, terminals and stands.</div>`;
    }
    for (const o of opts) {
      h += `<div class="row"><button data-action="project" data-kind="${o.kind}" data-code="${code}"
        ${o.err || G.state.money < o.cost ? 'disabled' : ''}>${o.label} · ${G.fmtMoney(o.cost)} · ${o.weeks} wk</button>
        ${o.err ? `<span class="muted">${o.err}</span>` : ''}</div>`;
    }
    const share = G.stake(code) < 100 ? ` You pay your ${G.stake(code)}% share.` : '';
    return h + `<div class="hint">Runways and terminals are placed in 🏗 Build (click where, turn them, set their size); they are built over weeks.${share}</div>`;
  }

  // ---------- airports tab: shares, construction, new airports ----------
  function airportsTab() {
    const s = G.state;
    const A = C.airports;
    const held = Object.keys(s.infra).filter((c) => G.stake(c) > 0);
    let h = `<div class="panel"><h3>Your airport shares</h3>`;
    if (held.length) {
      let total = 0;
      h += `<table class="small"><tr><th>Airport</th><th>stake</th><th>worth</th><th>div./wk</th></tr>`;
      for (const c of held) {
        const st = G.stake(c);
        const d = G.airportProfit(c) * A.payout * st / 100;
        total += d;
        h += `<tr class="click" data-action="selectAirport" data-code="${c}"><td>${c} · ${G.airportByCode[c].city}</td>
          <td>${st}%</td><td>${G.fmtMoney(G.shareSale(c, st))}</td><td class="pos">${G.fmtMoney(d)}</td></tr>`;
      }
      h += `</table><div class="muted">Dividends ≈ ${G.fmtMoney(total)} paid every Monday.</div>`;
    } else {
      h += `<div class="muted">None yet. Click an airport on the map to buy shares – they pay a weekly dividend.</div>`;
    }
    h += `</div><div class="panel"><h3>Construction</h3>`;
    if (s.projects.length) {
      for (const p of s.projects) {
        const frac = Math.min(1, (s.time - p.start) / (p.done - p.start));
        h += `<div class="click" data-action="selectAirport" data-code="${p.code}">🏗 <b>${p.code}</b> ${p.label}
          <div class="progress"><i style="width:${Math.round(frac * 100)}%"></i></div>
          <div class="muted">ready ${G.fmtTime(p.done)}</div></div>`;
      }
    } else h += `<div class="muted">Nothing under construction.</div>`;
    h += `</div><div class="panel"><h3>Build a new airport</h3>
      <div>A new airfield with a ${A.newAirportRunway} m runway, 100% yours: ${G.fmtMoney(A.newAirportCost)},
        opens after ${A.newAirportWeeks} weeks. At least ${A.newAirportMinKm} km from other airports.</div>
      <button class="primary" data-action="buildMode" ${s.money < A.newAirportCost && !ui.buildMode ? 'disabled' : ''}>
        ${ui.buildMode ? 'Cancel – pick a site on the map' : 'Pick a site on the map'}</button></div>`;

    h += `<div class="panel"><h3>Airports near your network</h3><div class="muted">Best value for money (dividend per franc).</div>
      <table class="small"><tr><th>Airport</th><th>5% costs</th><th>div./wk</th></tr>`;
    const near = D.airports.filter((a) => !a.minor && G.stake(a.code) < 100 &&
      Object.keys(s.slots).some((c) => G.dist(c, a.code) < 400));
    near.map((a) => ({ a, cost: G.sharePrice(a.code, 5), d: G.airportProfit(a.code) * A.payout * 0.05 }))
      .sort((x, y) => y.d / y.cost - x.d / x.cost).slice(0, 10).forEach(({ a, cost, d }) => {
        h += `<tr class="click" data-action="selectAirport" data-code="${a.code}"><td>${a.code} · ${a.city}</td>
          <td>${G.fmtMoney(cost)}</td><td>${G.fmtMoney(d)}</td></tr>`;
      });
    return h + `</table></div>`;
  }

  // Day and night (game.js G.sunAt): an icon and a word for how light it is at a place, sunrise and sunset at an
  // airport, and "(09:10 local)" after a time at an airport whose clock is not the home base's.
  function lightIcon(lat, lon, t) {
    const e = G.sunAt(lat, lon, t).elev;
    return e > 6 ? '☀️' : e > -6 ? '🌅' : '🌙';
  }
  function lightName(lat, lon, t) {
    const e = G.sunAt(lat, lon, t).elev;
    return e > 6 ? 'day' : e > 0 ? 'low sun' : e > -6 ? 'dusk' : 'night';
  }
  function sunText(code, t) {
    const st = G.sunTimes(code, t);
    if (!st) return '';
    return st.polar ? (st.polar === 'day' ? 'midnight sun' : 'polar night') : `sunrise ${st.rise}, sunset ${st.set}`;
  }
  // A time at an airport by its local clock, with the home base's beside it where that differs:
  // "10:45 local (05:00 your time)".
  function atClock(code, t) {
    const local = G.fmtAt(code, t);
    return G.aheadOf(code, t) ? `${local} local (${G.fmtClock(Math.round(t) % 1440)} your time)` : local;
  }
  // When the next timetabled flight of a plane leaves (local time at the airport it leaves).
  function nextDep(sch, l) {
    if ((sch.days || 1) <= 1) return atClock(l.from, l.dep);
    return `${G.fmtDue(sch.due, l.from)}${G.aheadOf(l.from, sch.due) ? ' local' : ''}`;
  }

  function planeStatus(p) {
    const f = p.flight;
    if (p.status === 'flying') {
      const verb = { ferry: 'Ferrying', delivery: 'Delivery flight' }[f.kind] || 'Flying';
      return (f.emergency ? '⚠ MAYDAY · ' : '') + `${verb} ${f.from} → ${f.to}, arrives ${atClock(f.to, f.arr)}` +
        (f.kind === 'scheduled' ? ` · ${f.pax} pax` : '') + ` · ${flightText(p)}`;
    }
    if (p.status === 'turnaround' && p.repair) return `🔧 Grounded for repairs at ${p.location} until ${G.fmtTime(p.readyAt)}`;
    const gate = `gate ${G.gateOf(p.location, p.id).name}`;
    if (p.status === 'turnaround') return `Turnaround at ${p.location} ${gate} until ${atClock(p.location, p.readyAt)}`;
    const crew = G.crewOf(p);
    const leg = p.pendingFerry || (p.schedule.active && p.schedule.stops.length >= 2);
    const sch = p.schedule;
    const nextTo = p.pendingFerry || (sch.legs ? sch.legs[sch.index % sch.legs.length].to : sch.stops[(sch.index + 1) % sch.stops.length]);
    const hold = leg && G.holdReason(p, nextTo);
    if (hold) return `At ${p.location} ${gate} · ⛔ ${hold}`;
    if (p.waitSlot) return `At ${p.location} ${gate} · ⏳ waiting for a free slot at ${p.waitSlot}`;
    if (leg && crew && crew.dutyToday >= G.crewDutyMax(crew) - 60) return `At ${p.location} ${gate} · crew resting`;
    if (leg && sch.legs && !p.pendingFerry) {
      const l = sch.legs[sch.index % sch.legs.length];
      if (l.from === p.location) return `At ${p.location} ${gate} · next ${nextDep(sch, l)} to ${l.to}`;
    }
    if (leg) {
      const when = G.departNote(p);
      const where = p.pendingFerry ? `ferries to ${p.pendingFerry}` : 'leaves';
      return `At ${p.location} ${gate} · ${when ? `${where} ${when}` : `${where} now`}`;
    }
    return `Parked at ${p.location} ${gate}${sch.legs ? ' · timetable paused' : ' · no timetable'}`;
  }

  function fleetTab() {
    const s = G.state;
    const owned = Object.keys(s.slots);
    let h = '';
    const list = s.planes.slice().sort((p, q) => (q.id === ui.selectedPlane) - (p.id === ui.selectedPlane));
    for (const p of list) {
      const ac = D.aircraft[p.type];
      const crew = G.crewOf(p);
      const sch = p.schedule;
      h += `<div class="panel plane-card ${ui.selectedPlane === p.id ? 'selected' : ''}">
        ${ui.renaming === p.id
    ? `<div class="row rename"><input id="rename-input" data-plane="${p.id}" maxlength="24" placeholder="${p.id}" value="${p.name || ''}">
        <button class="primary" data-action="renameSave" data-plane="${p.id}">Save</button><button data-action="renameCancel">Cancel</button></div>
        <div class="muted">Empty = no name, just the registration ${p.id}.</div>`
    : `<h3><span class="type-icon">${planeGlyph(p.type)}</span> ${G.planeName(p)}${p.name ? ` <span class="muted">${p.id}</span>` : ''}
        <button class="mini rename-btn" data-action="rename" data-plane="${p.id}" title="Give this plane a name">✏️</button>
        <span class="muted">${ac.name}</span></h3>`}
        <div class="muted">${ac.seats} seats · range ${ac.rangeKm} km · ${ac.speedKmh} km/h · ${ownershipText(p)}</div>
        <div class="status">${planeStatus(p)}</div>`;
      if (crew) {
        h += `<div>👥 ${crew.name}: ${crew.sets > 1 ? `${crew.sets} crews of ` : ''}${crew.pilots} pilots, ${crew.cabin} cabin crew ·
          duty today ${G.fmtDuration(crew.dutyToday)} / ${G.fmtDuration(G.crewDutyMax(crew))}</div>`;
      }
      h += `<div class="muted">Totals: ${p.stats.flights} flights · ${p.stats.pax} pax · ${G.fmtMoney(p.stats.profit)}</div>
        <div class="row"><button data-action="follow" data-plane="${p.id}">🎥 Follow</button>
          <button data-action="planeStats" data-plane="${p.id}" title="Profit this year and last year, load factor, punctuality…">📊 Stats</button></div>`;

      h += `<div class="row"><select id="send-${p.id}">`;
      for (const c of owned) h += `<option value="${c}">${c} · ${G.airportByCode[c].city}</option>`;
      h += `</select><button data-action="sendSelect" data-plane="${p.id}">Ferry there</button></div>`;

      if (sch.legs) {
        h += `<div class="label">Timetable ${(sch.days || 1) > 1 ? `<span class="muted">🌏 every ${sch.days} days</span> ` : ''}${sch.active ? '<span class="pos">● running</span>' : '<span class="muted">⏸ paused</span>'}</div>
          <div class="route">${sch.legs.map((l, i) => `<span class="${i === sch.index % sch.legs.length && p.status !== 'flying' ? 'here' : ''}">${G.fmtLegDep(l.dep, sch.days, l.from)} ${l.from}→${l.to}</span>`).join(' ')}</div>`;
        h += fareTable(sch.stops);
        h += `<div class="row">${sch.active ? `<button data-action="pause" data-plane="${p.id}">⏸ Pause</button>`
            : `<button class="primary" data-action="start" data-plane="${p.id}">▶ Start timetable</button>`}
            <button data-action="planDay" data-plane="${p.id}">🗓 Edit timetable</button></div>`;
      } else {
        h += `<div class="label">Timetable</div><div class="muted">None yet: the plane stays parked.</div>
          <div class="row"><button class="primary" data-action="planDay" data-plane="${p.id}">🗓 Plan its day</button></div>`;
      }
      const confirm = ui.confirmDispose === p.id;
      const label = p.ownership === 'owned' ? `Sell for ${G.fmtMoney(G.saleValue(p))}` : `Return lease (fee ${G.fmtMoney(G.returnFee(p))})`;
      h += `<div class="row"><button class="mini dispose" data-action="dispose" data-plane="${p.id}"
        ${p.status === 'flying' || s.planes.length === 1 ? 'disabled' : ''}>${confirm ? 'Really? Click again' : label}</button></div>`;
      h += `</div>`;
    }
    h += `<div class="hint">Get more aircraft in the <a href="#" data-action="openMarket">Marketplace</a>.</div>`;
    return h;
  }

  function ownershipText(p) {
    const age = G.planeAge(p);
    const ageText = age >= 1 ? ` · ${Math.floor(age)} years old` : '';
    return p.ownership === 'owned'
      ? `owned${ageText}`
      : `leased ${G.fmtMoney(D.aircraft[p.type].leasePerWeek)}/week${ageText}`;
  }

  // ---------- market (hangar overlay) ----------
  const fmtM = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : `${Math.round(n / 1000)}k`);
  const sizeDots = (n) => `${'●'.repeat(n)}${'○'.repeat(5 - n)}`;
  // The category of an airport (one of the four in C.airports.categories) as a small label.
  const categoryTag = (code) => { const c = G.airportCategory(code); return `<span class="tag ap-cat cat-${c.id}">${c.name}</span>`; };
  const MARKET_SORTS = {
    price: ['Price', (a, b) => a.price - b.price],
    seats: ['Seats', (a, b) => D.aircraft[b.type].seats - D.aircraft[a.type].seats],
    range: ['Range', (a, b) => D.aircraft[b.type].rangeKm - D.aircraft[a.type].rangeKm],
    costSeat: ['Cost per seat-hour', (a, b) =>
      D.aircraft[a.type].costPerBlockHour / D.aircraft[a.type].seats - D.aircraft[b.type].costPerBlockHour / D.aircraft[b.type].seats],
    name: ['Name', (a, b) => D.aircraft[a.type].name.localeCompare(D.aircraft[b.type].name)],
  };
  const mk = { open: false, cond: 'new', cat: 'all', sort: 'price', at: null, sel: null, version: null };

  // Offers shown in the marketplace: every type built new this year (all of them outside story mode), or this
  // week's used planes.
  function mkOffers() {
    const list = mk.cond === 'new'
      ? Object.keys(D.aircraft).filter((type) => G.onSale(type)).map((type) => ({ key: `new:${type}`, type, price: G.priceNew(type) }))
      : G.state.market.listings.map((l) => ({ key: `used:${l.id}`, type: l.type, price: l.price, used: l }));
    return list.filter((o) => mk.cat === 'all' || D.aircraft[o.type].category === mk.cat).sort(MARKET_SORTS[mk.sort][1]);
  }

  function mkDeliverTo() {
    return G.ownsSlot(mk.at) ? mk.at : G.home();
  }

  function mkDelivery(o, at) {
    const from = o.used ? (o.used.at !== at ? o.used.at : null) : G.deliveryFrom(o.type, at);
    if (!from) return `Delivered straight to ${at}.`;
    const km = Math.round(G.dist(from, at));
    const t = G.fmtDuration(G.deliveryMinutes(o.type, from, at));
    if (o.used) return `Ferry flight ${from} → ${at} · ${km.toLocaleString('de-CH')} km · ${t}`;
    const f = G.factoryOf(o.type);
    return `Built at ${f.name}.<br>
      Delivery flight ${from} → ${at} · ${km.toLocaleString('de-CH')} km · ${t}`;
  }

  function mkShowcase(o, at) {
    const ac = D.aircraft[o.type];
    const look = D.looks[o.type] || {};
    // (it must be able to stand there too: a slot of its class, or the home base, where it can always park)
    const room = G.fitsAirport(o.type, at) ? G.roomReason(o.type, at) : null;
    const fits = G.fitsAirport(o.type, at) && !room;
    const noSlot = at === G.home() && !G.mySlotClasses(at).some((n, c) => n && c >= G.typeClass(o.type));
    const inFleet = G.state.planes.filter((p) => p.type === o.type).length;
    const need = o.used ? null : G.needsOf(o.type);
    const mult = o.used ? 1 + C.market.agingCostPerYear * o.used.age : 1;
    let h = `<section class="mk-show">
      <div class="mk-stage">${FG.hangar.svg(o.type, 'show')}</div>
      <div class="mk-info">
        <div class="mk-maker">${ac.maker} · ${D.aircraftCategories[ac.category]}</div>
        <h2>${ac.name}</h2>
        <div class="mk-badges">${o.used ? `<span class="b used">Pre-owned · ${o.used.age} years</span>` : '<span class="b new">Factory new</span>'}
          ${inFleet ? `<span class="b fleet">${inFleet} in your fleet</span>` : ''}</div>
        <dl class="mk-specs">
          <div><dt>Seats</dt><dd>${ac.seats}</dd></div>
          <div><dt>Range</dt><dd>${ac.rangeKm.toLocaleString('de-CH')} km</dd></div>
          <div><dt>Cruise</dt><dd>${ac.speedKmh} km/h</dd></div>
          <div><dt>Length</dt><dd>${look.len || '–'} m</dd></div>
          <div><dt>Operating</dt><dd>${G.fmtMoney(ac.costPerBlockHour * mult)}/h</dd></div>
          <div><dt>Crew</dt><dd>${G.fmtMoney(G.crewFor(o.type).weeklySalary)}/wk</dd></div>
          <div><dt>Stand</dt><dd title="${look.span} m wingspan: it needs a stand (and a slot) of class ${G.CLASSES[G.typeClass(o.type)]} or bigger">class ${G.CLASSES[G.typeClass(o.type)]} · ${look.span} m</dd></div>
          <div><dt>Runway</dt><dd>${G.runwayNeed(o.type).m.toLocaleString('de-CH')} m${G.runwayNeed(o.type).paved ? '' : ' (grass ok)'}</dd></div>
          <div><dt>Reversers</dt><dd>${D.reverserText(o.type)}</dd></div>
          <div><dt>Lease rate</dt><dd>${G.fmtMoney(ac.leasePerWeek)}/wk</dd></div>
        </dl>
        ${need ? `<div class="mk-needs ${need.have >= need.count ? 'pos' : 'neg'}">🔒 Only for airlines that own ${need.count} ${need.names}s: you own ${need.have}${need.have >= need.count ? ' ✓' : ''}.</div>` : ''}
        <div class="mk-delivery">${fits ? mkDelivery(o, at) : room ? `<span class="neg">${room}</span>`
    : `<span class="neg">${G.fitsReason(o.type, at)} Deliver to a larger airport.</span>`}
          ${fits && noSlot ? `<div class="muted">It parks at your base. To fly a timetable from ${at} it needs a class ${G.CLASSES[G.typeClass(o.type)]} slot there.</div>` : ''}</div>
        <div class="mk-buy">`;
    if (o.used) {
      h += `<button class="primary big" data-mk="buyUsed" data-id="${o.used.id}" data-cost="${o.price}" data-fits="${fits}">Buy ${G.fmtMoney(o.price)}</button>`;
    } else {
      h += `<button class="primary big" data-mk="buyNew" data-type="${o.type}" data-cost="${o.price}" data-fits="${fits}">Buy ${G.fmtMoney(o.price)}</button>
        <button class="big" data-mk="leaseNew" data-type="${o.type}" data-cost="${G.leaseDeposit(o.type)}" data-fits="${fits}">Lease ${G.fmtMoney(ac.leasePerWeek)}/wk
          <small>${G.fmtMoney(G.leaseDeposit(o.type))} deposit</small></button>`;
    }
    return h + `</div></div></section>`;
  }

  // Story mode: the year, and which new types come next.
  function mkYear() {
    const next = G.nextArrival();
    return `<div class="mk-year"><b>${G.year()}</b>${next ? `<span class="mk-next"> · next: ${next.types.map((t) => D.aircraft[t].name).join(', ')} in ${next.year}</span>` : ''}</div>`;
  }

  function renderMarket() {
    const s = G.state;
    const at = mkDeliverTo();
    const offers = mkOffers();
    if (!offers.some((o) => o.key === mk.sel)) mk.sel = offers.length ? offers[0].key : null;
    mk.version = s.market.nextId;

    let h = `<div class="mk-top">
      <h1>Aircraft Marketplace</h1>
      <div class="mk-money" id="mk-money"></div>
      ${G.isStory() ? mkYear() : ''}
      <div class="spacer"></div>
      <button class="mk-close" data-mk="close" title="Close (Esc)">×</button>
    </div>
    <div class="mk-bar">
      <div class="chips">
        <button class="${mk.cond === 'new' ? 'on' : ''}" data-mk="cond" data-v="new">New</button>
        <button class="${mk.cond === 'used' ? 'on' : ''}" data-mk="cond" data-v="used">Pre-owned <span class="n">${s.market.listings.length}</span></button>
      </div>
      <div class="chips">
        <button class="${mk.cat === 'all' ? 'on' : ''}" data-mk="cat" data-v="all">All</button>`;
    for (const [k, v] of Object.entries(D.aircraftCategories)) {
      h += `<button class="${mk.cat === k ? 'on' : ''}" data-mk="cat" data-v="${k}">${v}</button>`;
    }
    h += `</div>
      <label>Sort <select id="mk-sort">`;
    for (const [k, [v]] of Object.entries(MARKET_SORTS)) h += `<option value="${k}" ${mk.sort === k ? 'selected' : ''}>${v}</option>`;
    h += `</select></label>
      <label>Deliver to <select id="mk-at">`;
    for (const c of Object.keys(s.slots)) {
      const a = G.airportByCode[c];
      h += `<option value="${c}" ${c === at ? 'selected' : ''}>${c} · ${a.city} (size ${G.airportSize(c)}, ${G.longestRunway(c).toLocaleString('de-CH')} m)</option>`;
    }
    h += `</select></label></div><div class="mk-body">`;

    const sel = offers.find((o) => o.key === mk.sel);
    if (sel) h += mkShowcase(sel, at);
    else h += `<div class="mk-empty">No ${mk.cond === 'used' ? 'pre-owned offers' : 'aircraft'} in this category${mk.cond === 'used' ? ' this week – new offers arrive every Monday' : ''}.</div>`;

    h += `<div class="mk-grid">`;
    for (const o of offers) {
      const ac = D.aircraft[o.type];
      const fits = G.fitsAirport(o.type, at);
      h += `<button class="mk-tile ${o.key === mk.sel ? 'sel' : ''} ${fits ? '' : 'toobig'}" data-mk="select" data-key="${o.key}">
        ${FG.hangar.svg(o.type, 'tile')}
        <div class="t-name">${ac.name}</div>
        <div class="t-sub">${o.used ? `${o.used.age} yrs · ` : ''}${ac.seats} seats · ${ac.rangeKm.toLocaleString('de-CH')} km</div>
        <div class="t-price">${C.currency} ${fmtM(o.price)}${fits ? '' : ' <span class="neg">· too big</span>'}</div>
      </button>`;
    }
    h += `</div></div>`;
    $('market').innerHTML = h;
    refreshMarketButtons();
  }

  // Cheap per-tick update: money and which buy buttons are affordable.
  function refreshMarketButtons() {
    $('mk-money').textContent = G.fmtMoney(G.state.money);
    document.querySelectorAll('#market [data-cost]').forEach((b) => {
      b.disabled = b.dataset.fits !== 'true' || G.state.money < Number(b.dataset.cost);
    });
  }

  function openMarket() {
    mk.open = true;
    $('market').hidden = false;
    renderMarket();
  }

  function closeMarket() {
    mk.open = false;
    $('market').hidden = true;
  }

  function onMarketClick(e) {
    const el = e.target.closest('[data-mk]');
    if (!el) return;
    const a = el.dataset.mk;
    const at = mkDeliverTo();
    let err = null;
    let bought = false;
    if (a === 'close') { closeMarket(); return; }
    if (a === 'cond') { mk.cond = el.dataset.v; mk.sel = null; }
    if (a === 'cat') { mk.cat = el.dataset.v; mk.sel = null; }
    if (a === 'select') {
      mk.sel = el.dataset.key;
      $('market').querySelector('.mk-body').scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (a === 'buyNew') { err = G.buyNew(el.dataset.type, at); bought = true; }
    if (a === 'leaseNew') { err = G.leaseNew(el.dataset.type, at); bought = true; }
    if (a === 'buyUsed') { err = G.buyUsed(el.dataset.id, at); bought = true; }
    if (err) { toast(err, true); return; }
    if (bought) {
      const p = G.state.planes[G.state.planes.length - 1];
      toast(p.status === 'flying' ? `${p.id} is on its delivery flight ${p.flight.from} → ${p.flight.to}.` : `${p.id} is ready at ${p.location}.`);
      G.dirty = true;
    }
    renderMarket();
  }

  // ---------- rival airlines ----------
  const RIVAL_KIND = { flag: 'flag carrier', low: 'low-cost', regional: 'regional', human: 'player' };
  const rvDot = (r, big) => `<span class="rv-dot${big ? ' big' : ''}" style="background:${r.color}"></span>`;
  const pct = (x) => `${Math.round(x * 100)}%`;
  // Routes the player doesn't fly yet are judged as if it flew them once a day with a typical plane.
  const PROBE_SEATS = 150;

  // Rivals flying a route: their colour dots and the player's share of the passengers.
  function rivalBadge(a, b) {
    const comp = G.rivalsOn(a, b);
    if (!comp.length) return '';
    const tip = comp.map((c) => `${c.r.name}: ${c.rt.perDay}× a day, fares ${pct(c.rt.fare)}`).join(' · ');
    return ` <span class="rv-badge" title="${tip}">${comp.map((c) => rvDot(c.r)).join('')}you ${pct(G.marketShare(a, b, PROBE_SEATS))}</span>`;
  }

  // Rival airlines with a hub or routes at an airport.
  function rivalsAt(code) {
    const list = G.rivalList()
      .map((r) => ({ r, n: r.routes.filter((rt) => rt.a === code || rt.b === code).length, hub: r.hubs.includes(code) }))
      .filter((x) => x.n || x.hub);
    if (!list.length) return '';
    return `<div class="muted">Rivals here: ${list.map((x) => `${rvDot(x.r)}${x.r.name}${x.hub ? ' (hub)' : ''} · ` +
      `${x.n} route${x.n === 1 ? '' : 's'}`).join(', ')}</div>`;
  }

  // Their routes as thin lines in their colour (redrawn when a network changes).
  function drawRivalRoutes() {
    const sig = G.rivalList().map((r) => r.id + r.routes.map((rt) => rt.a + rt.b + rt.perDay + rt.fare).join('')).join('|') +
      `|${ui.selectedRival || ''}`;
    if (sig === ui.rivalSig) return;
    ui.rivalSig = sig;
    ui.rivalRoutes.clearLayers();
    for (const r of G.rivalList()) {
      const sel = ui.selectedRival === r.id;
      const dim = ui.selectedRival && !sel;
      for (const rt of r.routes) {
        L.polyline(worldCopies(arc(G.airportByCode[rt.a], G.airportByCode[rt.b])), {
          pane: 'rivals', renderer: ui.rivalRenderer, color: r.color,
          weight: sel ? 2.5 : 1.2, opacity: dim ? 0.12 : sel ? 0.95 : 0.4,
        }).bindTooltip(`<b>${r.name}</b> · ${rt.a}–${rt.b} · ${rt.perDay}× a day · ${D.aircraft[rt.type].name} · fares ${pct(rt.fare)}`,
          { sticky: true })
          .on('click', () => { ui.tab = 'rivals'; ui.selectedRival = r.id; G.dirty = true; })
          .addTo(ui.rivalRoutes);
      }
    }
  }

  // Their planes in the air as dots, every third tick.
  // The rival airlines' planes: placed every frame (`tick`: on a game tick, when their routes are drawn too).
  function updateRivalPlanes(tick) {
    if (!ui.map.hasLayer(ui.rivalLayer)) return;
    if (tick) drawRivalRoutes();
    if (ui.map._animatingZoom) return; // (Leaflet places them itself during a zoom animation)
    if (!tick && (ui.paused || st.open)) return; // (standing still between ticks)
    const view = ui.map.getBounds().pad(0.1);
    const flights = G.rivalFlights(nowMinutes(tick || ui.frameAt == null ? undefined : ui.frameAt))
      .map((f) => { [f.lat, f.lon] = nearView([f.lat, f.lon]); return f; })
      .filter((f) => view.contains([f.lat, f.lon]) && (!ui.selectedRival || f.r.id === ui.selectedRival));
    const pool = ui.rivalDots;
    flights.forEach((f, i) => {
      let m = pool[i];
      if (!m) {
        m = L.circleMarker([f.lat, f.lon], { pane: 'rivals', renderer: ui.rivalRenderer, radius: 3.5, weight: 1, color: '#fff', fillOpacity: 1 })
          .bindTooltip('', { direction: 'top', offset: [0, -4] }).addTo(ui.rivalPlanes);
        pool.push(m);
      }
      m.setLatLng([f.lat, f.lon]);
      if (m.options.fillColor !== f.r.color) m.setStyle({ fillColor: f.r.color });
      const tip = `<b>${f.r.name}</b> · ${f.from} → ${f.to} · ${D.aircraft[f.rt.type].name}`;
      if (m._tipText !== tip) { m._tipText = tip; m.setTooltipContent(tip); }
    });
    while (pool.length > flights.length) pool.pop().remove();
  }

  function rivalsTab() {
    const rivals = G.rivalList();
    let h = `<div class="panel"><h3>Rival airlines</h3>
      <div class="muted">${rivals.length} airlines compete with you. On a route you share, passengers split by the seats each
      airline offers and its ticket price – add flights or cut your fare to win them. Every Monday they react: more flights
      on full routes, lower fares where you take their passengers, new routes (sometimes yours).</div>`;
    const mine = G.playerRoutes().filter((x) => G.rivalsOn(x.a, x.b).length);
    if (mine.length) {
      h += `<h4>Your routes with competition</h4><table class="small"><tr><th>Route</th><th>you</th><th>rivals</th><th>your ticket</th></tr>`;
      for (const x of mine) {
        const comp = G.rivalsOn(x.a, x.b);
        h += `<tr><td>${x.a}–${x.b}</td><td>${pct(G.marketShare(x.a, x.b))}</td>
          <td>${comp.map((c) => `<span title="${c.r.name}">${rvDot(c.r)}${c.rt.perDay}× ${pct(c.rt.fare)}</span>`).join(' ')}</td>
          ${fareCell(x.a, x.b)}</tr>`;
      }
      h += `</table>`;
    } else {
      h += `<div class="hint">None of your scheduled routes has competition yet.</div>`;
    }
    h += `</div>`;
    for (const r of rivals) {
      const sel = ui.selectedRival === r.id;
      const flights = r.routes.reduce((n, rt) => n + rt.perDay * 2, 0);
      const shared = r.routes.filter((rt) => G.playerSeats(rt.a, rt.b) + G.playerSeats(rt.b, rt.a) > 0).length;
      h += `<div class="panel rival${sel ? ' selected' : ''}" data-action="selectRival" data-id="${r.id}">
        <h3>${rvDot(r, true)}${r.name} <span class="muted">${RIVAL_KIND[r.kind]}</span></h3>
        <div class="muted">Hub${r.hubs.length > 1 ? 's' : ''} ${r.hubs.join(', ')} · ${r.routes.length} routes · ${flights} flights a day` +
        `${shared ? ` · <b class="neg">${shared} on your routes</b>` : ''}</div>`;
      if (sel) {
        h += `<table class="small"><tr><th>Route</th><th>a day</th><th>aircraft</th><th>fares</th></tr>`;
        for (const rt of r.routes.slice().sort((x, y) => y.perDay - x.perDay)) {
          h += `<tr class="click" data-action="selectAirport" data-code="${rt.b}"><td>${rt.a}–${rt.b}${rivalBadge(rt.a, rt.b) && G.playerSeats(rt.a, rt.b) ? ' ⚔' : ''}</td>
            <td>${rt.perDay}×</td><td>${D.aircraft[rt.type].name}</td><td>${pct(rt.fare)}</td></tr>`;
        }
        h += `</table><div class="hint">Click the panel again to show all airlines on the map.</div>`;
      }
      h += `</div>`;
    }
    return h;
  }

  // Where to go next: shown under the Slots section (js/planner.js).
  function bestRoutes() {
    let h = `<div class="panel"><h3>Best routes from ${G.home()}</h3><div class="hint">Click an airport on the map to see its demand and lease a slot.</div><table class="small">
      <tr><th>Airport</th><th>km</th><th>pax/day</th><th>slot</th></tr>`;
    const ranked = D.airports
      .filter((a) => a.code !== G.home() && !a.minor)
      .map((a) => ({ a, demand: G.paxDemand(G.home(), a.code, PROBE_SEATS) }))
      .sort((x, y) => y.demand - x.demand)
      .slice(0, 15);
    for (const { a, demand } of ranked) {
      h += `<tr class="click" data-action="selectAirport" data-code="${a.code}">
        <td>${G.ownsSlot(a.code) ? '✔ ' : ''}${a.code} · ${a.city}</td><td>${Math.round(G.dist(G.home(), a.code))}</td>
        <td>${demand}${rivalBadge(G.home(), a.code)}</td><td>${G.fmtMoney(G.slotPrice(a.code))}</td></tr>`;
    }
    return h + `</table></div>`;
  }

  // ---------- finance charts ----------
  const CHART_W = 360;
  const CHART_H = 130;
  const PAD = { l: 44, r: 8, t: 8, b: 18 };
  const CHART_DAYS = 30;

  // Oldest first, ending with today so far.
  function financeRows() {
    const s = G.state;
    const day = Math.floor(s.time / 1440);
    const rows = s.history.slice(0, CHART_DAYS - 1).reverse().map((d) => ({
      label: `Day ${d.day + 1}`,
      revenue: d.revenue,
      costs: d.cost + (d.fixed || 0),
      cash: d.cash,
    }));
    const t = s.today;
    rows.push({ label: `Day ${day + 1} (so far)`, revenue: t.revenue, costs: t.cost + (t.fixed || 0), cash: s.money });
    for (const r of rows) r.net = r.revenue - r.costs;
    return rows;
  }

  // Short money labels for axes: 1.2M, 350k.
  function fmtShort(v) {
    const a = Math.abs(v);
    const sign = v < 0 ? '-' : '';
    if (a >= 1e6) return `${sign}${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
    if (a >= 1e3) return `${sign}${Math.round(a / 1e3)}k`;
    return `${sign}${Math.round(a)}`;
  }

  function niceTicks(min, max) {
    if (min === max) { min -= 1; max += 1; }
    const raw = (max - min) / 3;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((x) => x >= raw);
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(v);
    return { lo, hi, ticks };
  }

  // series: [{ key, label, cls }]; kind: 'line' | 'bar'. Hover data lives in ui.charts[id].
  // opts: { now: label of the last slot ('Today'), unit: what a slot is ('days') }.
  function chart(id, rows, series, kind, refs = [], opts = {}) {
    const vals = rows.flatMap((r) => series.map((s) => r[s.key])).filter((v) => v != null);
    if (!vals.length) return '<div class="muted">No data yet.</div>';
    const { lo, hi, ticks } = niceTicks(Math.min(0, ...vals, ...refs.map((r) => r.v)), Math.max(0, ...vals));
    const iw = CHART_W - PAD.l - PAD.r;
    const ih = CHART_H - PAD.t - PAD.b;
    const n = rows.length;
    const slot = iw / n;
    const x = (i) => PAD.l + slot * (i + 0.5);
    const y = (v) => PAD.t + ih - ((v - lo) / (hi - lo)) * ih;

    let g = '';
    for (const v of ticks) {
      g += `<line class="grid${v === 0 ? ' zero' : ''}" x1="${PAD.l}" x2="${CHART_W - PAD.r}" y1="${y(v)}" y2="${y(v)}"/>
        <text class="tick" x="${PAD.l - 4}" y="${y(v) + 3}" text-anchor="end">${fmtShort(v)}</text>`;
    }
    for (const r of refs) {
      g += `<line class="ref" x1="${PAD.l}" x2="${CHART_W - PAD.r}" y1="${y(r.v)}" y2="${y(r.v)}"/>
        <text class="tick" x="${CHART_W - PAD.r}" y="${y(r.v) - 3}" text-anchor="end">${r.label}</text>`;
    }
    g += `<text class="tick" x="${x(0)}" y="${CHART_H - 4}" text-anchor="start">${rows[0].label}</text>`;
    if (n > 1) g += `<text class="tick" x="${x(n - 1)}" y="${CHART_H - 4}" text-anchor="end">${opts.now || 'Today'}</text>`;

    if (kind === 'bar') {
      const key = series[0].key;
      const bw = Math.max(2, Math.min(18, slot - 2));
      rows.forEach((r, i) => {
        const v = r[key];
        if (!v) return;
        const top = y(Math.max(0, v));
        const h = Math.max(1, Math.abs(y(v) - y(0)));
        g += `<rect class="bar ${v >= 0 ? 'gain' : 'loss'}" x="${x(i) - bw / 2}" y="${top}" width="${bw}" height="${h}" rx="2"/>`;
      });
    } else {
      for (const s of series) {
        const pts = rows.map((r, i) => (r[s.key] == null ? null : `${x(i)},${y(r[s.key])}`)).filter(Boolean);
        if (pts.length > 1) g += `<polyline class="line ${s.cls}" points="${pts.join(' ')}"/>`;
        const last = rows.length - 1;
        if (rows[last][s.key] != null) g += `<circle class="dot ${s.cls}" cx="${x(last)}" cy="${y(rows[last][s.key])}" r="3.5"/>`;
      }
    }
    g += `<line class="crosshair" y1="${PAD.t}" y2="${PAD.t + ih}" x1="-10" x2="-10"/>`;

    ui.charts[id] = { rows, series, n, slot };
    const legend = series.length > 1
      ? `<div class="legend">${series.map((s) => `<span><i class="${s.cls}"></i>${s.label}</span>`).join('')}</div>`
      : '';
    return `${legend}<svg class="chart" data-chart="${id}" viewBox="0 0 ${CHART_W} ${CHART_H}" role="img"
      aria-label="${series.map((s) => s.label).join(', ')} over the last ${n} ${opts.unit || 'days'}">${g}</svg>`;
  }

  function chartHover(e) {
    const svg = e.target.closest && e.target.closest('svg.chart');
    const tip = $('chart-tip');
    if (!svg) { tip.hidden = true; return; }
    const c = ui.charts[svg.dataset.chart];
    if (!c) return;
    const box = svg.getBoundingClientRect();
    const sx = ((e.clientX - box.left) / box.width) * CHART_W;
    const i = Math.min(c.n - 1, Math.max(0, Math.floor((sx - PAD.l) / c.slot)));
    const r = c.rows[i];
    const cx = PAD.l + c.slot * (i + 0.5);
    const line = svg.querySelector('.crosshair');
    line.setAttribute('x1', cx);
    line.setAttribute('x2', cx);
    line.style.opacity = 1;
    tip.innerHTML = `<b>${r.label}</b>${c.series.map((s) => `<div><i class="${s.cls}"></i>${s.label}
      <span>${r[s.key] == null ? '–' : G.fmtMoney(r[s.key])}</span></div>`).join('')}`;
    tip.hidden = false;
    const tx = Math.min(window.innerWidth - tip.offsetWidth - 8, e.clientX + 12);
    tip.style.left = `${tx}px`;
    tip.style.top = `${e.clientY + 12}px`;
  }

  function financeTab() {
    const s = G.state;
    const w = G.weeklyCosts();
    const t = s.today;
    const day = Math.floor(s.time / 1440);
    const nextCharge = (Math.floor(day / 7) + 1) * 7;
    let h = `<div class="panel"><h3>Balance: ${G.fmtMoney(s.money)}</h3>
      <div class="muted">Bankrupt below ${G.fmtMoney(G.bankruptcyLimit())}</div>
      <h4>Weekly fixed costs (next charge Day ${nextCharge + 1} 00:00)</h4>
      <table class="small">
        <tr><td>Aircraft leases</td><td>${G.fmtMoney(w.planes)}</td></tr>
        <tr><td>Crew salaries</td><td>${G.fmtMoney(w.crews)}</td></tr>
        <tr><td>Slot fees</td><td>${G.fmtMoney(w.slots)}</td></tr>
        <tr><th>Total</th><th>${G.fmtMoney(w.total)}</th></tr>
      </table>
      <h4>Today so far</h4>
      <div>${t.flights} flights · ${t.pax} pax · revenue ${G.fmtMoney(t.revenue)} · costs ${G.fmtMoney(t.cost)}
        → <b class="${t.revenue - t.cost >= 0 ? 'pos' : 'neg'}">${G.fmtMoney(t.revenue - t.cost)}</b></div></div>`;

    const rows = financeRows();
    h += `<div class="panel"><h3>Cash balance (CHF)</h3>
      ${chart('cash', rows, [{ key: 'cash', label: 'Cash', cls: 's-cash' }], 'line',
        [{ v: G.bankruptcyLimit(), label: 'Bankruptcy' }])}
      <h4>Revenue vs costs per day</h4>
      ${chart('flow', rows, [{ key: 'revenue', label: 'Revenue', cls: 's-rev' }, { key: 'costs', label: 'Costs', cls: 's-cost' }], 'line')}
      <h4>Daily result</h4>
      ${chart('net', rows, [{ key: 'net', label: 'Result', cls: 's-net' }], 'bar')}
      <div class="muted">Costs include weekly fixed charges. Hover a chart for exact values.</div></div>`;

    h += `<div class="panel"><h3>History</h3><table class="small">
      <tr><th>Day</th><th>flights</th><th>pax</th><th>operating</th><th>fixed</th></tr>`;
    for (const d of s.history.slice(0, 14)) {
      const r = d.revenue - d.cost;
      h += `<tr><td>${d.day + 1}</td><td>${d.flights}</td><td>${d.pax}</td>
        <td class="${r >= 0 ? 'pos' : 'neg'}">${G.fmtMoney(r)}</td><td>${d.fixed ? G.fmtMoney(-d.fixed) : ''}</td></tr>`;
    }
    return h + `</table></div>`;
  }

  function logTab() {
    return `<div class="panel log">${G.state.log.slice(0, 120).map((e) =>
      `<div class="entry ${e.kind}"><span class="muted">${G.fmtTime(e.t)}</span> ${e.msg}</div>`).join('')}</div>`;
  }

  const TAB_TITLES = { fleet: 'Fleet', airports: 'Airports', slots: 'Slots', schedule: 'Schedule', finance: 'Finance', rivals: 'Rivals', log: 'Log' };

  function renderSidebar() {
    const open = !!(ui.tab || ui.selectedAirport);
    $('sidebar').hidden = !open;
    document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === ui.tab));
    if (!open) return;
    const P = FG.planner;
    $('side-title').textContent = ui.tab ? TAB_TITLES[ui.tab] : 'Airport';
    $('details').innerHTML = ui.selectedAirport ? airportPanel(ui.selectedAirport) : '';
    renderEvents();
    const tabs = { fleet: fleetTab, slots: P.slotsTab, airports: P.airportsTab, schedule: P.scheduleTab, rivals: rivalsTab, finance: financeTab, log: logTab };
    const scroll = $('sidebar').scrollTop;
    $('tab-content').innerHTML = ui.tab ? tabs[ui.tab]() : '';
    $('sidebar').scrollTop = scroll;
    restoreSelects();
  }

  function setTab(tab) {
    if (tab === 'market') { openMarket(); return; }
    ui.tab = tab;
    G.dirty = true;
  }

  // ---------- bottom strip: one card per plane ----------
  const STATUS_DOT = { flying: 'fly', turnaround: 'turn', idle: 'idle' };
  function renderStrip() {
    const planes = G.state.planes;
    // (the picture in the airline's livery: the file in the first one, else rendered by js/shots3d.js)
    const shot = (p) => (FG.planeShots && FG.planeShots.get(p.type, FG.livery(p))) || `models/hangar/${D.typeSlug(p.type)}.webp`;
    const sig = planes.map((p) => `${p.id}:${p.type}:${p.name || ''}:${shot(p)}`).join('|') + `|${ui.selectedPlane}|${ui.follow}`;
    if (sig === ui.stripSig) {
      // Same cards: only the status dots change (planes take off and land all the time).
      const dots = $('strip-list').querySelectorAll('.pcard[data-plane] .st');
      planes.forEach((p, i) => {
        const cls = `st ${STATUS_DOT[p.status] || 'idle'}${p.repair ? ' repair' : ''}`;
        if (dots[i] && dots[i].className !== cls) dots[i].className = cls;
      });
      return;
    }
    ui.stripSig = sig;
    $('strip-list').innerHTML = planes.map((p) => `<div class="pcard${p.id === ui.selectedPlane ? ' sel' : ''}${p.id === ui.follow ? ' follow' : ''}" data-plane="${p.id}">
        <img src="${shot(p)}" alt="" draggable="false" onerror="this.style.visibility='hidden'">
        <i class="st ${STATUS_DOT[p.status] || 'idle'}${p.repair ? ' repair' : ''}"></i>
        <div class="pc-type" title="${G.planeLabel(p)} · ${p.type}">${p.name || p.type}</div></div>`).join('') +
      `<button class="pcard add" data-action-strip="market" title="Marketplace">＋<div class="pc-type">Buy</div></button>`;
  }

  // Hover box: where it comes from, where it goes, time left and fuel.
  function stripTipHtml(p) {
    const t = nowMinutes();
    const f = p.flight;
    const fuel = Math.round(G.fuelLevel(p, t) * 100);
    const ac = D.aircraft[p.type];
    let h = `<div class="tt-head"><b>${G.planeName(p)}</b> <span class="muted">${p.name ? `${p.id} · ` : ''}${ac.name}</span></div>`;
    if (p.status === 'flying' && f) {
      const left = Math.max(0, f.arr - t);
      h += `<div class="tt-route"><span>${f.from}<small>${G.airportByCode[f.from].city}</small></span><span class="arrow">✈</span>
          <span>${f.to}<small>${G.airportByCode[f.to].city}</small></span></div>
        <div class="tt-prog"><i style="width:${Math.min(100, ((t - f.dep) / Math.max(1, f.arr - f.dep)) * 100)}%"></i></div>
        <div>⏱ <b>${G.fmtDuration(left)}</b> left · lands ${atClock(f.to, f.arr)}</div>
        <div class="muted">${flightText(p)}${f.kind === 'scheduled' ? ` · ${f.pax} pax` : ` · ${f.kind}`}</div>`;
    } else {
      const sch = p.schedule;
      let next = '';
      if (sch.active && sch.legs) {
        const l = sch.legs[sch.index % sch.legs.length];
        next = `next ${l.from}→${l.to} at ${nextDep(sch, l)}`;
      } else if (sch.active && sch.stops.length >= 2) next = `next to ${sch.stops[(sch.index + 1) % sch.stops.length]}`;
      h += `<div class="tt-route"><span>${p.location}<small>${G.airportByCode[p.location].city}</small></span></div>
        <div>${planeStatus(p)}</div>${next ? `<div class="muted">${next}</div>` : ''}`;
    }
    h += `<div class="tt-fuel">⛽ <span class="bar"><i class="${fuel < 25 ? 'low' : ''}" style="width:${fuel}%"></i></span> ${fuel}%</div>
      <div class="hint">Click: select · again: stats · double-click: follow</div>`;
    return h;
  }

  function updateStripTip() {
    const tip = $('strip-tip');
    const p = ui.hoverCard && G.plane(ui.hoverCard);
    if (!p) { tip.hidden = true; return; }
    tip.innerHTML = stripTipHtml(p);
    tip.hidden = false;
    const card = document.querySelector(`.pcard[data-plane="${CSS.escape(p.id)}"]`);
    if (!card) { tip.hidden = true; return; }
    const r = card.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2))}px`;
    tip.style.top = `${r.top - tip.offsetHeight - 8}px`;
  }

  function bindStrip() {
    const list = $('strip-list');
    let last = { id: null, t: 0 };
    let statsSoon = null;
    list.addEventListener('click', (e) => {
      if (e.target.closest('[data-action-strip="market"]')) { openMarket(); return; }
      const card = e.target.closest('.pcard[data-plane]');
      if (!card) return;
      const id = card.dataset.plane;
      const now = performance.now();
      clearTimeout(statsSoon);
      if (last.id === id && now - last.t < 400) { follow(id); last = { id: null, t: 0 }; return; }
      last = { id, t: now };
      // The card of the plane already chosen, clicked again: its stats (unless that click starts a double-click).
      if (id === ui.selectedPlane && FG.planeWin) statsSoon = setTimeout(() => FG.planeWin.openStats(id), 400);
      selectPlane(id);
      if (!(FG.view3d && FG.view3d.on)) {
        const pos = planePosition(G.plane(id));
        if (ui.follow && ui.follow !== id) setFollow2d(null);
        panIntoView(nearView(pos.latlng));
      }
    });
    // Mouse only: on a touch screen the tip would stay up after the tap, and the Fleet tab shows the same.
    list.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const card = e.target.closest('.pcard[data-plane]');
      ui.hoverCard = card ? card.dataset.plane : null;
      updateStripTip();
    });
    list.addEventListener('pointerleave', () => { ui.hoverCard = null; updateStripTip(); });
    // The mouse wheel scrolls the strip sideways.
    list.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { list.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });
  }

  // ---------- phones: the sidebar is a sheet over the lower part of the map ----------
  const phone = window.matchMedia('(max-width: 640px)');
  const SHEET_TOP = 0.34; // default: the top third of the map stays visible
  ui.sheetTop = SHEET_TOP;
  function setSheetTop(f) {
    ui.sheetTop = f;
    $('sidebar').style.setProperty('--sheet-top', `${(f * 100).toFixed(1)}%`);
  }
  // Drag the sheet's head to resize it, pull it down to close it, tap it to switch full / normal height.
  function bindSheet() {
    const sheet = $('sidebar');
    const head = sheet.querySelector('.side-head');
    let drag = null;
    head.addEventListener('pointerdown', (e) => {
      if (!phone.matches || e.target.closest('button')) return;
      drag = { y: e.clientY, top: ui.sheetTop, h: sheet.parentElement.clientHeight, moved: false };
      head.setPointerCapture(e.pointerId);
      sheet.classList.add('dragging');
    });
    head.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dy = e.clientY - drag.y;
      if (Math.abs(dy) > 6) drag.moved = true;
      if (drag.moved) setSheetTop(Math.min(0.9, Math.max(0, drag.top + dy / drag.h)));
    });
    const end = () => {
      if (!drag) return;
      sheet.classList.remove('dragging');
      if (!drag.moved) setSheetTop(ui.sheetTop > 0.05 ? 0 : SHEET_TOP);
      else if (ui.sheetTop > 0.72) { setSheetTop(SHEET_TOP); ui.tab = null; ui.selectedAirport = null; G.dirty = true; }
      else if (ui.sheetTop < 0.08) setSheetTop(0);
      drag = null;
    };
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
  }
  // Centre the map on a selection; on phones in the part the sheet leaves free.
  function panIntoView(latlng) {
    const map = ui.map;
    if (!phone.matches || ui.sheetTop < 0.08) { map.panTo(latlng); return; }
    const h = map.getSize().y;
    map.panTo(map.unproject(map.project(latlng).add([0, (h - h * ui.sheetTop) / 2])));
  }

  // ---------- menu, speed and settings ----------
  const SETTINGS_KEY = 'flightgame.settings';
  const set = { legend: true, autosave: true, overlays: { Towns: true, Routes: true, 'Rival airlines': true, 'Place names': false } };
  function loadSettings() {
    try { Object.assign(set, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (e) { /* private mode */ }
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(set)); } catch (e) { /* private mode */ }
  }
  function applySettings() {
    for (const [name, layer] of Object.entries(ui.overlays)) {
      const on = set.overlays[name] !== false && (name !== 'Place names' || set.overlays[name]);
      if (on && !ui.map.hasLayer(layer)) layer.addTo(ui.map);
      if (!on && ui.map.hasLayer(layer)) ui.map.removeLayer(layer);
    }
    if (ui.legend) ui.legend.style.display = set.legend ? '' : 'none';
    // Light mode: no shadows or blur, planes on the 2D map move 30 times a second, panels are rebuilt at most
    // twice a second, and the 3D view draws at 1 pixel per CSS pixel (not the screen's full density).
    FG.lite = !!set.lite;
    document.body.classList.toggle('lite', FG.lite);
    if (FG.view3d && FG.view3d.map && FG.view3d.map.setPixelRatio) FG.view3d.map.setPixelRatio(FG.lite ? 1 : devicePixelRatio);
    $('fps').hidden = !set.fps;
  }
  function setBasemap(name) {
    if (!ui.base[name]) return;
    // (the 3D view's ground too: satellite pictures, or the map; picked again, it brings the 3D satellite back)
    if (FG.view3d && FG.view3d.setSatellite) FG.view3d.setSatellite(name === 'Satellite');
    if (name === ui.baseName) return;
    ui.map.removeLayer(ui.base[ui.baseName]);
    ui.base[name].addTo(ui.map);
    ui.baseName = name;
    ui.map.fire('baselayerchange', { name, layer: ui.base[name] });
  }

  // Interface styles (js/themes.js) as picks with their colours; `attr` = data-set or data-st.
  function themePicks(attr) {
    return `<div class="theme-picks">${FG.themes.list.map((t) => `<button class="theme-pick${t.id === FG.themes.current() ? ' on' : ''}" ${attr}="theme" data-${attr === 'data-st' ? 'id' : 'v'}="${t.id}">
      <div class="sw">${t.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</div><b>${t.name}</b><span>${t.desc}</span></button>`).join('')}</div>`;
  }
  // The section tabs sit in the top bar on a desktop screen, and in their own bar (at the bottom on phones,
  // a slim column on short screens) otherwise; css/style.css lays out both.
  const wideScreen = window.matchMedia('(min-width: 641px) and (min-height: 501px)');
  function placeTabs() {
    const rail = $('rail');
    const top = wideScreen.matches;
    if (top && rail.parentNode !== $('tb-tabs')) $('tb-tabs').appendChild(rail);
    if (!top && rail.parentNode === $('tb-tabs')) document.querySelector('main').insertBefore(rail, $('market'));
    document.body.classList.toggle('tabs-top', top);
    if (ui.map) ui.map.invalidateSize();
  }

  // A new style can move the section bar: the maps must measure themselves again.
  function setTheme(id) {
    set.theme = FG.themes.apply(id);
    saveSettings();
    setTimeout(() => {
      ui.map.invalidateSize();
      if (FG.view3d && FG.view3d.map) FG.view3d.map.resize();
    }, 60);
  }

  function renderSettings() {
    const el = $('settings');
    el.innerHTML = `<div class="set-card"><div class="side-head"><h2>Settings</h2><button class="close" data-set="close">×</button></div>
      <h4>Style</h4>${themePicks('data-set')}
      <h4>Map style</h4><div class="chips">${Object.keys(ui.base).map((n) =>
        `<button class="${n === ui.baseName ? 'on' : ''}" data-set="base" data-v="${n}">${{ Standard: '🗺', Dark: '🌑', Satellite: '🛰' }[n]} ${n}</button>`).join('')}</div>
      <h4>On the map</h4>${Object.keys(ui.overlays).map((n) =>
        `<label class="check"><input type="checkbox" data-set="overlay" data-v="${n}" ${ui.map.hasLayer(ui.overlays[n]) ? 'checked' : ''}> ${n}</label>`).join('')}
      <label class="check"><input type="checkbox" data-set="legend" ${set.legend ? 'checked' : ''}> Legend</label>
      ${FG.weather && FG.weather.setMode ? `<h4>Weather</h4><div class="chips">${[['sim', '🌍 Realistic', 'Made up from the real climate: seasons, monsoons, deserts, fronts, hurricanes and typhoons in their seasons, jet streams. Works offline, follows the game\'s calendar'],
        ['live', '📡 Live', 'The real weather now, from Open-Meteo (needs the internet)']].map(([v, n, about]) =>
        `<button class="${FG.weather.mode === v ? 'on' : ''}" data-set="weather" data-v="${v}" title="${about}">${n}</button>`).join('')}</div>
      ${FG.weather.mode === 'live' ? `<p class="muted small">${FG.weather.liveStatus || 'waiting for the real weather…'} · <a href="https://open-meteo.com/" target="_blank" rel="noopener">Weather data by Open-Meteo.com</a></p>` : ''}` : ''}
      <h4>Livery</h4><div class="row"><span>${FG.livery().name}</span><button data-set="liveries" title="Choose the airline's livery, one for each plane, design your own or get one from the community">🎨 Liveries… <span class="muted">F7</span></button></div>
      <h4>Game</h4>
      <label class="check"><input type="checkbox" data-set="autosave" ${set.autosave ? 'checked' : ''}> Save automatically every 30 s</label>
      <h4>Performance</h4>
      <label class="check"><input type="checkbox" data-set="lite" ${set.lite ? 'checked' : ''}> Light mode: for slower devices. No shadows or blur, planes move 30 times a second, 3D at lower resolution</label>
      <label class="check"><input type="checkbox" data-set="fps" ${set.fps ? 'checked' : ''}> Show the frame rate</label>
      ${FG.sound ? `<h4>Sound</h4><label class="check"><input type="checkbox" data-set="sound" ${FG.sound.on ? 'checked' : ''}> Aircraft sounds <span class="muted">M</span></label>
      <label class="set-volume">Volume <input type="range" data-set="volume" min="0" max="100" value="${Math.round(FG.sound.volume * 100)}"></label>
      <div class="chips">${FG.sound.styles.map((x) =>
        `<button class="${x.id === FG.sound.style ? 'on' : ''}" data-set="soundStyle" data-v="${x.id}" title="${x.about}">${x.name}</button>`).join('')}</div>
      <p class="muted set-sound-about">${(FG.sound.styles.find((x) => x.id === FG.sound.style) || {}).about || ''}</p>
      <div class="row set-preview"><button class="${FG.sound.previewing ? 'on' : ''}" data-set="preview" title="A whole flight in about 40 s, as from a chase camera">${FG.sound.previewing ? '■ Stop' : '▶ Preview'}</button>
        <div class="chips">${[['jet', 'Jet'], ['turboprop', 'Turboprop'], ['piston', 'Piston']].map(([k, n]) =>
          `<button class="${k === FG.sound.previewKind ? 'on' : ''}" data-set="previewKind" data-v="${k}">${n}</button>`).join('')}</div>
        <span class="muted" data-preview-status>${FG.sound.previewPhase}</span></div>
      ${FG.soundMix ? '<div class="row"><button data-set="soundMix" title="How loud each part is (bass, roar, screech, air, …), for all planes, a kind or one type">🎚 Sound mixer <span class="muted">F6</span></button></div>' : ''}` : ''}
      <h4>3D view</h4><p class="muted">Made for strong devices: a gaming PC, or a recent laptop or Mac.</p><div class="row"><button data-set="3d">${FG.view3d && FG.view3d.on ? 'Back to 2D' : 'Open 3D view'} <span class="muted">V</span></button></div>
      <h4 class="keys-help">Keys</h4><div class="muted keys-help">Space pause · ← → speed · V 3D · M sound · F2 developer tools · F3 airport editor · F6 sound mixer · F7 liveries · F8 airport checklist · F9 photo mode · Esc menu</div></div>`;
    if (FG.win) FG.win.movable(el.querySelector('.set-card'), '.side-head', 'settings'); // (dragged by its title)
  }
  function onSettings(e) {
    const t = e.target.closest('[data-set]');
    if (!t) { if (e.target === $('settings')) $('settings').hidden = true; return; }
    const k = t.dataset.set;
    if (k === 'close') { $('settings').hidden = true; return; }
    if (k === 'theme') setTheme(t.dataset.v);
    if (k === 'base') setBasemap(t.dataset.v);
    if (k === 'overlay') { set.overlays[t.dataset.v] = t.checked; applySettings(); }
    if (k === 'legend') { set.legend = t.checked; applySettings(); }
    if (k === 'weather') FG.weather.setMode(t.dataset.v);
    if (k === 'autosave') set.autosave = t.checked;
    if (k === 'lite' || k === 'fps') { set[k] = t.checked; applySettings(); }
    if (k === 'sound') FG.sound.set({ on: t.checked });
    if (k === 'volume') FG.sound.set({ volume: t.value / 100, on: true }); // (while dragged: the input listener)
    if (k === 'soundStyle') FG.sound.set({ style: t.dataset.v }); // (a preview playing changes at once: compare them)
    if (k === 'previewKind') FG.sound.set({ preview: t.dataset.v });
    if (k === 'preview') FG.sound.preview(); // (a second click stops it)
    if (k === 'soundMix') FG.soundMix.open();
    if (k === 'liveries') { if (FG.liveryWin) FG.liveryWin.open('choose'); $('settings').hidden = true; return; } // (js/liverywin.js)
    if (k === '3d') { $('view3d-toggle').click(); }
    saveSettings();
    renderSettings();
  }

  function closePops() {
    $('menu').hidden = true;
    $('speed-pop').hidden = true;
  }

  // After loading a save or starting over: forget what the UI showed of the old game.
  function resetView() {
    ui.selectedAirport = null;
    ui.selectedPlane = null;
    ui.shownAirport = undefined;
    ui.stripSig = null;
    setFollow2d(null);
    FG.planner.reset();
    Object.values(ui.planeMarkers).forEach((m) => m.remove());
    ui.planeMarkers = {};
    $('newspaper').hidden = true;
    if (ui.newsPaused) { ui.newsPaused = false; ui.paused = ui.wasPaused; }
    for (const code of Object.keys(ui.airportMarkers)) updateLabel(G.airportByCode[code]);
    G.dirty = true;
  }

  const SPEEDS = [1, 10, 60, 300, 1200, 3600, MAX_SPEED];
  function bindTopbar() {
    $('menu-btn').addEventListener('click', (e) => { e.stopPropagation(); const open = $('menu').hidden; closePops(); $('menu').hidden = !open; });
    $('speed-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      if (hostSetsSpeed()) return;
      const open = $('speed-pop').hidden;
      closePops();
      $('speed-pop').hidden = !open;
    });
    $('speed-pop').querySelector('.speed-presets').innerHTML = SPEEDS.map((x) =>
      `<button data-speed="${x}">${x === 1 ? 'Real' : fmtSpeed(x)}</button>`).join('');
    $('speed-pop').addEventListener('click', (e) => {
      e.stopPropagation();
      const b = e.target.closest('[data-speed]');
      if (!b) return;
      ui.speed = Number(b.dataset.speed);
      ui.paused = false;
      $('speed').value = speedToSlider(ui.speed);
    });
    $('menu').addEventListener('click', (e) => { if (e.target.closest('button')) closePops(); });
    document.addEventListener('click', (e) => { if (!e.target.closest('.pop')) closePops(); });
    $('load').addEventListener('click', () => {
      if (!G.load()) { toast('No saved game.', true); return; }
      resetView();
      toast('Saved game loaded.');
    });
    $('exit').addEventListener('click', () => { G.save(); openStart(true, 'modes'); });
    $('settings-btn').addEventListener('click', () => { renderSettings(); $('settings').hidden = false; });
    $('settings').addEventListener('click', onSettings);
    $('settings').addEventListener('input', (e) => { if (e.target.dataset.set === 'volume') FG.sound.set({ volume: e.target.value / 100, on: true }); });
    $('side-close').addEventListener('click', () => { ui.tab = null; ui.selectedAirport = null; G.dirty = true; });
  }

  function renderAll() {
    renderStrip();
    renderSidebar();
    if (FG.planeWin) FG.planeWin.render();
    if (FG.airportEdit && FG.airportEdit.tick) FG.airportEdit.tick();
    // The 2D map is hidden under the 3D view: it is brought up to date when it shows again (frame).
    if (in3d()) { ui.map2dStale = true; return; }
    refreshAirports();
    refreshPlanes();
    drawRoutes();
  }

  // Every animation frame: the planes on the 2D map move on (the 3D view draws its own).
  // Every frame, at the frame's own timestamp (evenly spaced: planes and a followed plane move smoothly).
  function frame(ts) {
    requestAnimationFrame(frame);
    if (set.fps) countFrame(ts);
    if (in3d()) return;
    if (FG.lite && ts - (ui.planesAt || 0) < 30 && !ui.map2dStale) return; // (light mode: 30 times a second)
    ui.planesAt = ts;
    ui.frameAt = ts;
    if (ui.map2dStale) {
      ui.map2dStale = false;
      refreshAirports();
      refreshPlanes();
      drawRoutes();
      updatePlanes(true);
      updateRivalPlanes(true);
      if (FG.weather) FG.weather.redraw();
    }
    updatePlanes(false);
    updateRivalPlanes(false);
  }

  // The frame rate (Settings → Show the frame rate): frames a second and the slowest frame, twice a second.
  const fps = { n: 0, from: 0, last: 0, worst: 0 };
  function countFrame(ts) {
    if (fps.last) fps.worst = Math.max(fps.worst, ts - fps.last);
    fps.last = ts;
    fps.n++;
    if (ts - fps.from < 500) return;
    const rate = Math.round((fps.n * 1000) / (ts - fps.from));
    const el = $('fps');
    el.textContent = `${rate} fps · slowest ${Math.round(fps.worst)} ms`;
    el.className = fps.worst > 100 ? 'bad' : fps.worst > 40 ? 'meh' : '';
    fps.n = 0;
    fps.from = ts;
    fps.worst = 0;
  }

  // ---------- events & newspaper ----------
  function renderEvents() {
    const list = G.activeEffects();
    $('events').innerHTML = list.length ? `<div class="panel events">${list.map((e) => {
      const left = e.until - G.state.time;
      const good = (e.demandMult || 1) > 1 || (e.costMult || 1) < 1;
      return `<div class="event ${good ? 'good' : 'bad'}">${e.noFlights ? '⛔' : good ? '▲' : '▼'} ${e.label}
        <span class="muted">· ${left >= 1440 ? `${Math.ceil(left / 1440)}d` : `${Math.ceil(left / 60)}h`} left</span></div>`;
    }).join('')}</div>` : '';
  }

  // Grayscale sketches for the newspaper photo (viewBox 0 0 160 110).
  const PICTURES = {
    crash: `<rect width="160" height="110" fill="#bbb"/><path d="M0 85 Q40 70 80 82 T160 76 V110 H0Z" fill="#777"/>
      <circle cx="98" cy="40" r="16" fill="#444"/><circle cx="112" cy="26" r="13" fill="#555"/><circle cx="84" cy="24" r="11" fill="#666"/><circle cx="104" cy="12" r="9" fill="#777"/>
      <path d="M40 86 L92 72 L96 80 L44 92Z" fill="#222"/><path d="M100 76 L130 70 L140 56 L144 58 L138 76 L104 84Z" fill="#333"/>
      <path d="M62 78 L70 62 L76 64 L72 80Z" fill="#111"/><path d="M92 74 l4 -6 l3 5 l4 -7 l2 9Z" fill="#999"/>`,
    incident: `<rect width="160" height="110" fill="#c4c4c4"/><rect y="80" width="160" height="30" fill="#666"/>
      <path d="M0 95 H160" stroke="#ddd" stroke-dasharray="12 8" stroke-width="2"/>
      <path d="M20 72 Q20 64 30 64 H120 L140 54 H146 L140 70 Q138 76 128 76 H28 Q20 76 20 72Z" fill="#333"/>
      <path d="M70 70 L52 88 L62 88 L88 70Z" fill="#222"/><circle cx="58" cy="50" r="8" fill="#888"/><circle cx="68" cy="42" r="10" fill="#999"/><circle cx="80" cy="36" r="8" fill="#aaa"/>
      <rect x="112" y="80" width="40" height="14" rx="2" fill="#222"/><rect x="104" y="76" width="16" height="10" fill="#444"/>`,
    strike: `<rect width="160" height="110" fill="#c8c8c8"/><rect y="88" width="160" height="22" fill="#888"/>
      ${[20, 60, 100, 140].map((x, i) => `<circle cx="${x}" cy="${62 + (i % 2) * 3}" r="7" fill="#333"/>
      <path d="M${x - 9} ${100} L${x - 8} ${72 + (i % 2) * 3} Q${x} ${68} ${x + 8} ${72 + (i % 2) * 3} L${x + 9} 100Z" fill="#333"/>
      <rect x="${x + 6}" y="${16 + (i % 2) * 6}" width="2" height="50" fill="#222"/>
      <rect x="${x - 12}" y="${12 + (i % 2) * 6}" width="38" height="22" fill="#eee" stroke="#222"/>
      <text x="${x + 7}" y="${27 + (i % 2) * 6}" font-size="9" font-weight="bold" text-anchor="middle" font-family="sans-serif">${['STRIKE', 'NO!', 'FAIR PAY', 'STRIKE'][i]}</text>`).join('')}`,
    storm: `<rect width="160" height="110" fill="#999"/><path d="M30 46 Q30 26 52 28 Q60 10 84 16 Q104 6 116 24 Q138 24 136 44 Z" fill="#444"/>
      <path d="M84 46 L72 70 H84 L74 96 L102 62 H88 L98 46Z" fill="#eee"/>
      ${Array.from({ length: 14 }, (_, i) => `<path d="M${16 + i * 10} 52 l-8 22" stroke="#555" stroke-width="2"/>`).join('')}
      <rect y="96" width="160" height="14" fill="#555"/>`,
    volcano: `<rect width="160" height="110" fill="#bbb"/><circle cx="80" cy="30" r="22" fill="#444"/><circle cx="104" cy="22" r="18" fill="#555"/>
      <circle cx="60" cy="18" r="14" fill="#666"/><circle cx="126" cy="14" r="12" fill="#777"/><circle cx="144" cy="10" r="9" fill="#888"/>
      <path d="M10 110 L66 52 H94 L150 110Z" fill="#333"/><path d="M66 52 l6 12 l6 -8 l6 10 l4 -10 l6 -4Z" fill="#999"/>`,
    fuel: `<rect width="160" height="110" fill="#ccc"/><rect x="34" y="24" width="44" height="76" rx="4" fill="#333"/>
      <rect x="42" y="32" width="28" height="18" fill="#ddd"/><path d="M78 40 h12 q8 0 8 8 v30 q0 6 6 6" stroke="#333" stroke-width="5" fill="none"/>
      <path d="M118 90 V30 M106 42 L118 26 L130 42" stroke="#111" stroke-width="7" fill="none"/>
      <text x="56" y="45" font-size="11" text-anchor="middle" font-family="monospace" font-weight="bold">$$$</text>`,
    chart: `<rect width="160" height="110" fill="#ddd"/>${[30, 50, 70, 90].map((y) => `<path d="M14 ${y} H150" stroke="#aaa"/>`).join('')}
      <path d="M14 20 V96 H150" stroke="#222" stroke-width="2" fill="none"/>
      <path d="M18 80 L40 70 L58 76 L80 52 L98 58 L120 34 L146 26" stroke="#111" stroke-width="4" fill="none"/>`,
    party: `<rect width="160" height="110" fill="#c8c8c8"/><rect y="78" width="160" height="32" fill="#555"/>
      <path d="M20 78 V40 H140 V78" fill="#888"/><path d="M14 40 L80 14 L146 40Z" fill="#444"/>
      ${Array.from({ length: 30 }, (_, i) => `<rect x="${(i * 37) % 156}" y="${(i * 23) % 70}" width="4" height="4" fill="#${i % 2 ? '222' : 'eee'}" transform="rotate(${i * 25} ${(i * 37) % 156} ${(i * 23) % 70})"/>`).join('')}
      ${Array.from({ length: 12 }, (_, i) => `<circle cx="${8 + i * 13}" cy="${86 + (i % 3) * 3}" r="6" fill="#222"/>`).join('')}`,
    plane: `<rect width="160" height="110" fill="#d4d4d4"/><rect y="84" width="160" height="26" fill="#777"/>
      <path d="M0 96 H160" stroke="#ddd" stroke-dasharray="12 8" stroke-width="2"/>
      <path d="M14 66 Q14 56 28 56 H120 L138 34 H148 L142 60 Q140 70 126 70 H26 Q14 70 14 66Z" fill="#333"/>
      <path d="M62 66 L44 80 H58 L86 66Z" fill="#222"/><path d="M118 58 L132 50 H140 L130 60Z" fill="#222"/>
      ${Array.from({ length: 12 }, (_, i) => `<circle cx="${36 + i * 7}" cy="61" r="1.6" fill="#ddd"/>`).join('')}
      <path d="M20 84 L20 76 M70 84 L70 76" stroke="#222" stroke-width="3"/><circle cx="20" cy="84" r="3" fill="#111"/><circle cx="70" cy="84" r="3" fill="#111"/>
      ${[16, 40, 128, 146].map((x) => `<path d="M${x} 84 l3 -12 l3 12" fill="#555"/>`).join('')}`,
    crowd: `<rect width="160" height="110" fill="#bbb"/><rect x="70" y="8" width="2" height="40" fill="#222"/><path d="M72 8 h30 l-6 8 l6 8 h-30Z" fill="#333"/>
      ${Array.from({ length: 40 }, (_, i) => `<circle cx="${(i % 10) * 17 + (Math.floor(i / 10) % 2) * 8 + 4}" cy="${58 + Math.floor(i / 10) * 13}" r="7" fill="#${['222', '333', '444'][i % 3]}"/>`).join('')}`,
  };

  // Torn paper edge: a polygon with jagged top and bottom.
  function tornEdge() {
    const pts = [];
    for (let x = 0; x <= 100; x += 4) pts.push(`${x}% ${Math.random() * 1.6}%`);
    for (let x = 100; x >= 0; x -= 4) pts.push(`${x}% ${100 - Math.random() * 1.6}%`);
    return `polygon(${pts.join(',')})`;
  }

  function showNewspaper() {
    const n = G.state.news[0];
    const el = $('newspaper');
    if (!n || !el.hidden || mk.open) return;
    if (!ui.newsPaused) ui.wasPaused = ui.paused;
    ui.newsPaused = true;
    if (!(FG.mp && FG.mp.inRoom)) ui.paused = true; // (in a multiplayer room the world doesn't wait for one reader)
    const tilt = (Math.random() * 4 - 2).toFixed(1);
    const more = G.state.news.length - 1;
    const price = (1.5 + Math.floor(G.state.time / 1440 / 60) * 0.1).toFixed(2);
    el.innerHTML = `<div class="paper ${n.kind}" style="transform: rotate(${tilt}deg); clip-path: ${tornEdge()}">
        <div class="masthead">${n.paper}</div>
        <div class="dateline"><span>${G.fmtTime(n.t).replace(/ \d\d:\d\d$/, '')}</span><span>${n.kind === 'good' ? 'Business' : 'Late edition'}</span><span>${C.currency} ${price}</span></div>
        <h1>${n.headline}</h1>
        <div class="sub">${n.sub}</div>
        <div class="cols">
          <figure><svg viewBox="0 0 160 110">${PICTURES[n.picture] || PICTURES.chart}</svg>
            <figcaption>${{ crash: 'The scene of the accident.', incident: 'The aircraft after landing.', strike: 'Picket line at the terminal.',
              storm: 'Dark skies over the region.', volcano: 'The ash plume seen from the coast.', fuel: 'Prices at the pump.',
              party: 'Celebrations in the city.', crowd: 'Fans gather ahead of the match.', plane: 'The new airliner on its first visit.' }[n.picture] || 'Markets react.'}</figcaption></figure>
          <p>${n.body}</p>
        </div>
      </div>
      <button class="primary" data-action="newsNext">${more ? `Next story (${more} more)` : 'Continue'}</button>`;
    el.hidden = false;
  }

  function closeNewspaper() {
    G.state.news.shift();
    $('newspaper').hidden = true;
    if (G.state.news.length) { showNewspaper(); return; }
    ui.newsPaused = false;
    ui.paused = ui.wasPaused;
  }

  // ---------- start screen ----------
  // Shown on every page load and by "New game": continue the saved airline or set up a new one.
  const lastTab = () => { try { const t = localStorage.getItem('flightgame.tab'); return ['fly', 'tycoon', 'missions', 'career'].includes(t) ? t : 'tycoon'; } catch (e) { return 'tycoon'; } };
  const st = { open: false, hasGame: false, page: 'modes', tab: lastTab(), mode: C.defaultMode, difficulty: C.defaultDifficulty,
    airport: C.startAirport, aircraft: C.startAircraft, quickOpen: true, story: '', year: String(C.story.defaultYear) };

  // Home airport choices, grouped by region (C.startAirports).
  function startAirportOptions() {
    return Object.entries(C.startAirports).map(([region, codes]) => `<optgroup label="${region}">${codes
      .filter((c) => G.airportByCode[c])
      .map((c) => { const a = G.airportByCode[c]; return `<option value="${c}"${c === st.airport ? ' selected' : ''}>${c} · ${a.city} – ${a.name}</option>`; })
      .join('')}</optgroup>`).join('');
  }

  function startChoices(group, entries, value) {
    return `<div class="st-choices">${Object.entries(entries).map(([id, m]) =>
      `<button class="st-choice${id === value ? ' on' : ''}${group === 'mode' && id === 'realistic' ? ' danger' : ''}" data-st="${group}" data-id="${id}">
        <b>${m.name}</b><span>${m.desc}</span></button>`).join('')}</div>`;
  }

  // Free play or story mode (and its start year).
  function startStory() {
    return `<div class="st-choices">
      <button class="st-choice${st.story ? '' : ' on'}" data-st="story" data-id=""><b>Free play</b><span>Today's world, every aircraft on sale.</span></button>
      <button class="st-choice${st.story ? ' on' : ''}" data-st="story" data-id="${st.year}"><b>Story mode</b>
        <span>Start in the past. Every year new airliners arrive, in the year they really first flew with airlines.</span></button></div>
      ${st.story ? `<label class="st-label" for="st-year">Start year</label><select id="st-year">${C.story.years.map((y) =>
        `<option value="${y}"${String(y) === st.year ? ' selected' : ''}>${y}</option>`).join('')}</select>` : ''}`;
  }

  // (joining a room: the types of the host's year)
  const startTypes = () => G.starterTypes(st.page === 'mp' && st.mpRoom ? st.mpRoom.year : st.story ? Number(st.story) : null);

  function startPlanes() {
    return startTypes().map((t) => {
      const ac = D.aircraft[t];
      const why = G.fitsReason(t, st.airport);
      return `<button class="st-plane${t === st.aircraft ? ' on' : ''}" data-st="aircraft" data-id="${t}"${why ? ` disabled title="${why}"` : ''}>
        <div class="st-art">${FG.hangar.svg(t, 'tile')}</div>
        <b>${ac.name}</b>
        <span>${ac.seats} seats · ${ac.rangeKm.toLocaleString('de-CH')} km · ${G.fmtMoney(ac.leasePerWeek)}/wk</span>
        ${why ? '<span class="neg">Runway too short here</span>' : ''}</button>`;
    }).join('');
  }

  // Quick start: ready-made airlines (D.presets), one click and they are flying.
  function startPresets() {
    return `<div class="st-choices st-presets">${Object.entries(D.presets || {}).map(([id, pr]) =>
      `<button class="st-choice" data-st="preset" data-id="${id}"><b>${pr.name}</b><span>${pr.desc}</span></button>`).join('')}</div>`;
  }

  // The start screen has pages: 'style' (first start: pick a look), 'modes' (the main menu: the four modes,
  // js/modes.js; 'menu' is the same with Tycoon picked), 'new' (a new airline), 'load' (a saved game or a save file),
  // 'quick' (ready-made airlines), 'mp', 'credits' (js/credits.js) and 'changelog' (js/changelog.js). The mode's film (FG.modes.sky) stays behind all of them.
  function renderStart() {
    const pages = { style: startStyle, modes: startModes, new: startNew, load: startLoad, quick: startQuick, mp: startMp, credits: startCredits, changelog: startChangelog };
    if (st.page === 'menu') { st.page = 'modes'; st.tab = 'tycoon'; }
    const box = $('start-screen');
    let page = box.querySelector('.st-page');
    if (!page) { box.innerHTML = '<div class="st-page"></div>'; page = box.firstChild; }
    page.innerHTML = (pages[st.page] || startModes)();
    box.dataset.page = st.page;
    FG.modes.sky(box, st.tab);
  }

  // A page's top: the way back and its name.
  const head = (name) => `<header class="st-head"><button data-st="page" data-id="modes">‹ Menu</button><h2>${name}</h2></header>`;
  const gameLine = (s) => `${s.company} · ${G.fmtTime(s.time).replace(/ \d\d:\d\d$/, '')} · ${G.fmtMoney(s.money)} · ` +
    `${s.planes.length ?? s.planes} plane${(s.planes.length ?? s.planes) === 1 ? '' : 's'}`;

  function startStyle() {
    const cur = FG.themes.list.find((t) => t.id === FG.themes.current());
    return `<div class="st-card mm-page">
      ${set.theme ? head('Style') : '<header class="st-head"><h2>Welcome to Flightgame</h2></header>'}
      <p class="muted">Colours, letters and the look of every window. Click one to try it; you can change it any time.</p>
      ${themePicks('data-st')}
      <div class="st-actions"><button class="primary big" data-st="styleDone">${set.theme ? `Keep ${cur.name}` : `Start with ${cur.name}`}</button></div>
    </div>`;
  }

  // The main menu: Fly it yourself, Tycoon, Missions and Career.
  const menuOf = () => ({ tab: st.tab, mp: !!FG.mp, game: st.hasGame ? { name: G.state.company, line: `${G.state.planes.length} plane${G.state.planes.length === 1 ? '' : 's'}, ${G.fmtMoney(G.state.money)}` } : null });
  const startModes = () => FG.modes.menuHtml(menuOf());

  function startLoad() {
    const saved = G.savedSummary();
    return `<div class="st-card mm-page">${head('Load game')}
      <div class="st-label">Saved in this browser</div>
      ${saved ? `<div class="st-continue"><div><b>${saved.company}</b><span>${gameLine(saved)}</span></div>
        <button class="primary big" data-st="loadSaved">Load ▶</button></div>` : '<p class="muted">No saved game in this browser yet.</p>'}
      <div class="st-label">From a file</div>
      <label class="mm-file"><input type="file" id="st-file" accept=".json,application/json">
        <b>📂 Open a save file…</b><span class="muted">a .json file saved with “Save to file”</span></label>
      ${st.hasGame ? `<div class="st-label">Keep this game as a file</div>
        <button data-st="export">💾 Download ${G.state.company} as a save file</button>` : ''}
    </div>`;
  }

  function startCredits() {
    return `<div class="st-card mm-page">${head('Credits')}${FG.credits.html()}</div>`;
  }

  function startChangelog() {
    return `<div class="st-card mm-page">${head('Changelog')}${FG.changelog.html()}</div>`;
  }

  function startQuick() {
    return `<div class="st-card mm-page">${head('Quick start')}<p class="muted">Ready-made airlines, already flying – good for trying things out.${st.hasGame ? ' Starting one replaces your saved game.' : ''}</p>
      ${startPresets()}</div>`;
  }

  // Keep the chosen plane valid for the chosen airport and year.
  function validStartPlane() {
    if (!G.airportByCode[st.airport]) st.airport = C.startAirport;
    const types = startTypes();
    if (!types.includes(st.aircraft) || G.fitsReason(st.aircraft, st.airport)) {
      const y = st.page === 'mp' && st.mpRoom ? st.mpRoom.year : st.story ? Number(st.story) : null;
      const year = y || undefined; // (rather one that is still built)
      st.aircraft = types.find((t) => G.onSale(t, year) && !G.fitsReason(t, st.airport))
        || types.find((t) => !G.fitsReason(t, st.airport)) || types[0];
    }
  }

  // Multiplayer (js/multiplayer.js): open a room for this game, or join one with its code (then found an airline
  // in the host's world, or go on with the one saved for that room).
  function startMp() {
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const room = st.mpRoom;
    let h = `<div class="st-card mm-page">${head('Multiplayer')}
      <p class="muted">Play in one world with friends, live. One of you opens a room for their game and sends the others its
      code; they join with an airline of their own. You compete for the same passengers and slots, see each other's planes,
      and the host's clock sets the time and the speed for everyone. Browser and desktop players can share a room.</p>`;
    if (!room) {
      h += `<div class="st-label">Join a room</div>
        <div class="mp-join"><input id="st-mp-code" maxlength="7" placeholder="ABC-234" value="${esc(st.mpCode || '')}" autocomplete="off" spellcheck="false">
        <button class="primary" data-st="mpFind"${st.mpBusy ? ' disabled' : ''}>${st.mpBusy ? 'Looking…' : 'Find the room'}</button></div>
        ${st.mpError ? `<p class="neg">${esc(st.mpError)}</p>` : ''}
        <div class="st-label">Open a room</div>
        ${st.hasGame && !G.state.gameOver ? `<p class="muted">For your game: ${esc(gameLine(G.state))}. You are the host: keep the game open while you play together.</p>
          <button data-st="mpHost">Open a room for ${esc(G.state.company)} ▶</button>`
        : '<p class="muted">Start or load a game first, then open a room for it here or with 👥 Multiplayer in the ⋯ menu.</p>'}`;
      return `${h}</div>`;
    }
    const kinds = `${C.modes[room.mode] ? C.modes[room.mode].name : room.mode} · ${C.difficulties[room.difficulty] ? C.difficulties[room.difficulty].name : room.difficulty}` +
      `${room.story ? ` · story mode, now ${room.year}` : ' · free play'}`;
    h += `<div class="st-continue"><div><b>Room ${FG.mp.showCode(room.code)}</b><span>${esc(room.host)}'s game · ${kinds} · ` +
      `${room.players} player${room.players === 1 ? '' : 's'}</span></div><button data-st="mpCancel">Another code</button></div>`;
    const saved = st.mpSaved;
    if (saved) {
      h += `<div class="st-label">Your airline in this room</div>
        <div class="st-continue"><div><b>${esc(saved.company)}</b><span>${esc(gameLine(saved))}</span></div>
        <button class="primary big" data-st="mpContinue">Join ▶</button></div>
        <div class="st-label">Or found a new one</div>`;
    }
    validStartPlane();
    const ap = G.airportByCode[st.airport];
    h += `<label class="st-label" for="st-name">Airline name</label>
      <input id="st-name" maxlength="40" value="${esc(st.name ?? C.companyName)}">
      <label class="st-label" for="st-airport">Home airport <span class="muted">${ap.name}, ${ap.city} · size ${G.airportSize(ap.code)}</span></label>
      <select id="st-airport">${startAirportOptions()}</select>
      <div class="st-label">First aircraft <span class="muted">leased, with crew</span></div>
      <div class="st-planes">${startPlanes()}</div>
      <div class="st-actions"><button class="primary big" data-st="mpJoin">Join with a new airline ✈</button></div>
      ${saved ? '<p class="muted st-warn">A new airline replaces the one saved for this room.</p>' : ''}
      <p class="muted">Your own saved game stays as it is: the airline you play in a room is saved apart.</p>`;
    return `${h}</div>`;
  }

  async function findRoom() {
    st.mpBusy = true;
    st.mpError = '';
    renderStart();
    try {
      st.mpRoom = await FG.mp.find(st.mpCode);
      // (the airline this browser saved for that room, if any)
      G.saveSlot = 'mp';
      const s = G.savedSummary();
      G.saveSlot = '';
      st.mpSaved = s && s.mp && s.mp.room === FG.mp.normCode(st.mpCode) ? s : null;
    } catch (e) {
      st.mpError = e.message;
    }
    st.mpBusy = false;
    if (st.page === 'mp') renderStart();
  }

  // A guest goes into the room: the new airline (or the saved one) at the host's time.
  function joinRoom(fresh) {
    const room = st.mpRoom;
    enterGame('Joining the room…', () => {
      G.saveSlot = 'mp'; // (the game saved in this browser stays as it is)
      if (fresh || !G.load()) {
        G.newGame({ mode: room.mode, difficulty: room.difficulty, airport: st.airport, aircraft: st.aircraft,
          company: st.name ?? C.companyName, story: room.story });
        G.mpStartAt(FG.mp.hostUtc());
      }
      FG.mp.joined(); // (a saved airline flies on up to the host's time)
      st.mpRoom = null;
      afterNewGame();
    });
  }

  function startNew() {
    validStartPlane();
    const ap = G.airportByCode[st.airport];
    return `<div class="st-card mm-page">${head('New airline')}
      <label class="st-label" for="st-name">Airline name</label>
      <input id="st-name" maxlength="40" value="${(st.name ?? C.companyName).replace(/"/g, '&quot;')}">
      <div class="st-label">Mode</div>${startChoices('mode', C.modes, st.mode)}
      <div class="st-label">Difficulty</div>${startChoices('difficulty', C.difficulties, st.difficulty)}
      <div class="st-label">Game</div>${startStory()}
      <label class="st-label" for="st-airport">Home airport <span class="muted">${ap.name}, ${ap.city} · ${G.airportCategory(ap.code).name.toLowerCase()}, size ${G.airportSize(ap.code)}</span></label>
      <select id="st-airport">${startAirportOptions()}</select>
      <div class="st-label">First aircraft <span class="muted">leased, with crew</span></div>
      <div class="st-planes">${startPlanes()}</div>
      <div class="st-actions">
        <button class="primary big" data-st="start">Start airline ✈</button>
      </div>
      ${st.hasGame ? '<p class="muted st-warn">Starting a new airline replaces your saved game.</p>' : ''}
    </div>`;
  }

  // page: which page to open; by default the main menu, or the style picker on the very first start.
  function openStart(hasGame, page) {
    // Back to the title screen leaves a multiplayer room (a guest's own game comes back).
    if (FG.mp && FG.mp.active) {
      const loaded = FG.mp.leave();
      hasGame = loaded && !G.state.gameOver;
      resetView();
    }
    st.open = true;
    st.hasGame = hasGame;
    st.page = page || (set.theme ? 'modes' : 'style');
    $('start-screen').hidden = false;
    renderStart();
  }

  function closeStart() {
    st.open = false;
    $('start-screen').hidden = true;
    FG.modes.sky($('start-screen'), null); // (the film stops)
  }

  function onStartClick(e) {
    const b = e.target.closest('[data-st]');
    if (!b || b.disabled) return;
    const { st: what, id } = b.dataset;
    if (what === 'continue') { enterGame(FG.modes.flying ? 'Getting your aircraft ready…' : 'Back to your airline…', () => {}); return; }
    if (what === 'tab') { // (a mode of the main menu: its film and what there is to do; picked again, it begins)
      if (st.tab === id) { const go = document.querySelector('.md-now .md-do.main'); if (go) go.click(); return; }
      st.tab = id;
      try { localStorage.setItem('flightgame.tab', id); } catch (err) { /* private mode */ }
      FG.modes.pick($('start-screen'), id, menuOf());
      return;
    }
    if (what === 'play') { // (the flying modes are this page again with ?play=)
      showLoading(id === 'flights' ? 'Getting your flights…' : id === 'missions' ? 'Getting the missions ready…' : id === 'career' ? 'Getting your career ready…' : 'Getting your aircraft ready…');
      if (id === 'flights') FG.modes.go('fly', { flights: 1 }); else FG.modes.go(id);
      return;
    }
    if (what === 'start') { enterGame('Founding your airline…', startNewGame); return; }
    if (what === 'preset') { enterGame('Getting the planes ready…', () => startPreset(id)); return; }
    if (what === 'loadSaved') {
      enterGame('Loading your airline…', () => { if (!G.load()) toast('No saved game.', true); resetView(); centreHome(); });
      return;
    }
    if (what === 'export') { downloadSave(); return; }
    if (what === 'mpFind') { findRoom(); return; }
    if (what === 'mpCancel') { FG.mp.leave(); st.mpRoom = null; renderStart(); return; }
    if (what === 'mpJoin') { joinRoom(true); return; }
    if (what === 'mpContinue') { joinRoom(false); return; }
    if (what === 'mpHost') { enterGame('Opening the room…', () => { FG.mp.host().catch((err) => toast(err.message, true)); }); return; }
    if (what === 'settings') { renderSettings(); $('settings').hidden = false; return; }
    if (what === 'page') {
      if (st.page === 'mp' && id !== 'mp' && st.mpRoom) { FG.mp.leave(); st.mpRoom = null; } // (found a room, then went back)
      st.page = id;
      renderStart();
      $('start-screen').scrollTop = 0;
      return;
    }
    if (what === 'styleDone') { setTheme(FG.themes.current()); st.page = 'modes'; renderStart(); return; }
    if (what === 'theme') { setTheme(id); renderStart(); return; }
    st[what] = id; // mode, difficulty, aircraft or story ('' = free play, else the start year)
    renderStart();
  }

  function onStartInput(e) {
    const t = e.target;
    if (t.id === 'st-name') st.name = t.value;
    if (t.id === 'st-mp-code') st.mpCode = t.value;
    if (t.id === 'st-airport') { st.airport = t.value; refreshStartAirport(); }
    if (t.id === 'st-year') { st.year = st.story = t.value; renderStart(); $('st-year').focus(); }
    if (t.id === 'st-file' && e.type === 'change' && t.files[0]) {
      t.files[0].text().then((text) => {
        enterGame('Loading the save file…', () => {
          const err = G.loadFile(text);
          if (err) toast(err, true);
          else toast(`${G.state.company} loaded.`);
          resetView();
          centreHome();
        });
      });
    }
  }

  // Re-render, keeping the focus on the airport list.
  function refreshStartAirport() {
    renderStart();
    $('st-airport').focus();
  }

  // The game as a .json file to download.
  function downloadSave() {
    const blob = new Blob([G.saveFile()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(G.state.company || 'airline').replace(/[^\w-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function startNewGame() {
    G.newGame({ mode: st.mode, difficulty: st.difficulty, airport: st.airport, aircraft: st.aircraft,
      company: st.name ?? C.companyName, story: st.story ? Number(st.story) : null });
    afterNewGame();
  }

  function startPreset(id) {
    const errors = G.applyPreset(id);
    if (errors.length) console.warn('Quick start:', errors);
    afterNewGame();
    toast(errors.length ? `Started with ${errors.length} problem(s) – see the log.` : `Quick start: ${G.state.company}`);
  }

  function centreHome() {
    const home = G.airportByCode[G.home()];
    ui.map.setView([home.lat, home.lon], 6);
    if (in3d()) FG.view3d.from2d();
  }

  function afterNewGame() {
    closeStart();
    resetView();
    centreHome();
    G.save();
  }

  // ---------- loading screen ----------
  // Shown while the page loads (index.html) and when a game starts, until the map has its tiles.
  function showLoading(text) {
    const el = $('loading');
    el.hidden = false;
    el.classList.remove('done');
    el.classList.add('det'); // (a real progress bar from now on)
    $('ld-text').textContent = text;
    setLoadProgress(0);
  }
  function setLoadProgress(f) { $('ld-bar').style.width = `${Math.round(Math.max(0.04, Math.min(1, f)) * 100)}%`; }
  function hideLoading() {
    const el = $('loading');
    el.classList.add('done');
    setTimeout(() => { if (el.classList.contains('done')) el.hidden = true; }, 450);
  }
  // Resolves when the map's tiles are in (and the 3D map's, when 3D is on), at most after 15 s.
  function untilMapLoaded() {
    const layer = ui.base[ui.baseName];
    let started = 0;
    let done = 0;
    const onStart = () => { started++; };
    const onDone = () => { done++; };
    layer.on('tileloadstart', onStart);
    layer.on('tileload tileerror', onDone);
    const t0 = performance.now();
    return new Promise((resolve) => {
      let quiet = 0;
      const tick = () => {
        const t = performance.now() - t0;
        const busy2d = layer.isLoading ? layer.isLoading() : false;
        const busy3d = !!(FG.view3d && FG.view3d.on && (!FG.view3d.map || !FG.view3d.map.loaded()));
        setLoadProgress(started ? (done / started) * 0.9 + (busy3d ? 0 : 0.1) : Math.min(0.9, t / 2500));
        quiet = busy2d || busy3d ? 0 : quiet + 1;
        if ((quiet >= 3 && t > 700) || t > 15000) {
          layer.off('tileloadstart', onStart);
          layer.off('tileload tileerror', onDone);
          setLoadProgress(1);
          resolve();
          return;
        }
        setTimeout(tick, 100);
      };
      setTimeout(tick, 120);
    });
  }
  // Close the menus, run `start` (which sets up the game) and show the loading screen until the map is in.
  function enterGame(text, start) {
    showLoading(text);
    closeStart();
    // (a frame first, so the loading screen is up before the work starts; no frames come in a hidden tab)
    const go = () => setTimeout(() => {
      // Whatever goes wrong, the loading screen goes: it used to stay up for good when `start` threw.
      try {
        start();
      } catch (e) {
        console.error('Starting the game failed:', e);
        toast(`Something went wrong while starting: ${e.message}`, true);
      }
      G.dirty = true;
      let wait;
      try { wait = untilMapLoaded(); } catch (e) { wait = Promise.resolve(); }
      wait.then(hideLoading, hideLoading);
    }, 30);
    if (document.hidden) go(); else requestAnimationFrame(go);
  }

  // ---------- input ----------
  function onAction(e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const { action, plane, code } = el.dataset;
    const i = Number(el.dataset.i);

    switch (action) {
      case 'closeAirport': ui.selectedAirport = null; break;
      case 'selectAirport': {
        ui.selectedAirport = code;
        const a = G.airportByCode[code];
        ui.map.panTo([a.lat, a.lon]);
        break;
      }
      case 'leaseSlot': act(G.leaseSlot(code)); break;
      case 'releaseSlot': act(G.releaseSlot(code)); break;
      case 'buyShares': act(G.buyShares(code)); break;
      case 'sellShares': act(G.sellShares(code)); break;
      case 'project': act(G.startProject(code, el.dataset.kind)); break;
      case 'buildMode': setBuildMode(!ui.buildMode); break;
      case 'airportBuild': FG.airportEdit.build(code); break;
      case 'openAirport': act(G.openAirport(code)); break;
      case 'zoomRunways': {
        e.preventDefault();
        const a = G.airportByCode[code];
        ui.map.setView([a.lat, a.lon], 14);
        break;
      }
      case 'sendPlane': act(G.sendPlane(plane, code)); break;
      case 'sendSelect': {
        const to = $(`send-${plane}`).value;
        const err = G.sendPlane(plane, to);
        if (!err) {
          const p = G.plane(plane);
          const when = G.departNote(p);
          toast(`${G.planeName(p)} ferries to ${to} ${when || 'now'}.`);
        }
        act(err);
        break;
      }
      case 'fare': G.changeFare(el.dataset.from, el.dataset.to, Number(el.dataset.dir)); break;
      case 'selectRival': {
        const id = el.dataset.id;
        ui.selectedRival = ui.selectedRival === id ? null : id;
        const r = G.rival(id);
        if (ui.selectedRival && r && r.routes.length) {
          const pts = r.routes.flatMap((rt) => [rt.a, rt.b]).map((c) => [G.airportByCode[c].lat, G.airportByCode[c].lon]);
          ui.map.fitBounds(pts, { padding: [30, 30], maxZoom: 7 });
        }
        break;
      }
      case 'start': act(G.setScheduleActive(plane, true)); break;
      case 'follow': follow(plane); break;
      case 'planeStats': if (FG.planeWin) FG.planeWin.openStats(plane); break;
      case 'rename': ui.renaming = plane; setTimeout(() => { const i = $('rename-input'); if (i) { i.focus(); i.select(); } }, 0); break;
      case 'renameSave': {
        const i = $('rename-input');
        const err = G.renamePlane(plane, i ? i.value : '');
        if (err) toast(err, true);
        ui.renaming = null;
        break;
      }
      case 'renameCancel': ui.renaming = null; break;
      case 'planDay':
        FG.planner.openPlane(plane);
        if (FG.planeWin && !phone.matches) FG.planeWin.showTimetable(); else ui.tab = 'schedule';
        break;
      case 'planAdd': { const e2 = FG.planner.addStop(code); if (e2) { toast(e2, true); return; } ui.tab = 'schedule'; break; }
      case 'openMarket': e.preventDefault(); openMarket(); return;
      case 'buyNew': act(G.buyNew(el.dataset.type, code)); break;
      case 'leaseNew': act(G.leaseNew(el.dataset.type, code)); break;
      case 'buyUsed': act(G.buyUsed(el.dataset.id, code)); break;
      case 'dispose': {
        if (ui.confirmDispose !== plane) {
          ui.confirmDispose = plane;
          clearTimeout(ui.disposeTimer);
          ui.disposeTimer = setTimeout(() => { ui.confirmDispose = null; G.dirty = true; }, 3000);
          break;
        }
        ui.confirmDispose = null;
        const err = G.disposePlane(plane);
        if (err) { toast(err, true); return; }
        if (ui.selectedPlane === plane) ui.selectedPlane = null;
        break;
      }
      case 'pause': act(G.setScheduleActive(plane, false)); break;
      default: return;
    }
    G.dirty = true;
  }

  function bindControls() {
    $('sidebar').addEventListener('click', (e) => {
      const pl = e.target.closest('[data-pl]');
      if (pl && pl.tagName !== 'SELECT' && pl.tagName !== 'INPUT') { FG.planner.action(pl); return; }
      onAction(e);
    });
    $('sidebar').addEventListener('change', (e) => { if (FG.planner.change(e.target)) ui.selectOpen = false; });
    $('sidebar').addEventListener('input', (e) => FG.planner.input(e.target));
    $('sidebar').addEventListener('keydown', (e) => {
      if (e.target.id !== 'rename-input') return;
      e.stopPropagation(); // (letters are not game shortcuts here)
      if (e.key === 'Enter') { G.renamePlane(e.target.dataset.plane, e.target.value); ui.renaming = null; e.target.blur(); G.dirty = true; }
      if (e.key === 'Escape') { ui.renaming = null; e.target.blur(); G.dirty = true; }
    });
    bindStrip();
    bindTopbar();
    bindSheet();
    $('sidebar').addEventListener('mousemove', chartHover);
    $('sidebar').addEventListener('mouseleave', () => { $('chart-tip').hidden = true; });
    // A tap on a chart leaves its tip up on touch screens; scrolling the panel takes it away.
    $('sidebar').addEventListener('scroll', () => { $('chart-tip').hidden = true; }, { passive: true });
    document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      // A second click on the open section closes the sidebar.
      setTab(ui.tab === b.dataset.tab ? null : b.dataset.tab);
    }));
    $('pause').addEventListener('click', () => { if (!hostSetsSpeed()) ui.paused = !ui.paused; });
    $('speed').addEventListener('input', (e) => { ui.speed = sliderToSpeed(Number(e.target.value)); });
    // Click the speed label to go back to real time.
    $('speed-label').addEventListener('click', () => {
      if (hostSetsSpeed()) return;
      ui.speed = 1;
      $('speed').value = speedToSlider(1);
    });
    $('market').addEventListener('click', onMarketClick);
    $('market').addEventListener('change', (e) => {
      if (e.target.id === 'mk-sort') mk.sort = e.target.value;
      if (e.target.id === 'mk-at') mk.at = e.target.value;
      renderMarket();
    });
    $('save').addEventListener('click', () => {
      const ok = G.save();
      toast(ok ? 'Game saved.' : 'Could not save.', !ok);
    });
    // Keep the sidebar stable while a click is in progress.
    $('sidebar').addEventListener('mousedown', () => { ui.pointerDown = true; });
    document.addEventListener('mouseup', () => setTimeout(() => { ui.pointerDown = false; }, 0));
    $('sidebar').addEventListener('change', (e) => {
      if (e.target.tagName !== 'SELECT') return;
      ui.selectValues[e.target.id] = e.target.value;
      ui.selectOpen = false;
    });
    // Typing a time or choosing from a list must not be interrupted by a re-render.
    $('sidebar').addEventListener('focusin', (e) => { if (e.target.matches('select, input')) ui.selectOpen = true; });
    $('sidebar').addEventListener('focusout', (e) => { if (e.target.matches('select, input')) { ui.selectOpen = false; G.dirty = true; } });
    $('newgame').addEventListener('click', () => openStart(true, 'new'));
    $('savefile').addEventListener('click', downloadSave);
    $('start-screen').addEventListener('click', onStartClick);
    // (the browser's back button from the cockpit can bring this page back as it was left, behind its loading screen)
    window.addEventListener('pageshow', (e) => { if (e.persisted) hideLoading(); });
    $('start-screen').addEventListener('input', onStartInput);
    $('start-screen').addEventListener('change', onStartInput);
    $('start-screen').addEventListener('toggle', (e) => { // 'toggle' doesn't bubble
      if (e.target.classList.contains('st-quick')) st.quickOpen = e.target.open;
    }, true);
    $('newspaper').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="newsNext"]')) closeNewspaper();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && mk.open) { closeMarket(); return; }
      if (e.key === 'Escape' && !$('settings').hidden) { $('settings').hidden = true; return; }
      if (e.key === 'Escape' && (!$('menu').hidden || !$('speed-pop').hidden)) { closePops(); return; }
      if (e.key === 'Escape' && ui.buildMode) { setBuildMode(false); return; }
      if (!$('newspaper').hidden && (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ')) {
        closeNewspaper();
        e.preventDefault();
        return;
      }
      if (st.open) {
        if (e.key === 'Escape' && st.hasGame) closeStart();
        if (st.page === 'mp') {
          if (e.key === 'Enter' && e.target.id === 'st-mp-code' && !st.mpBusy) findRoom();
          if (e.key === 'Enter' && e.target.id === 'st-name' && st.mpRoom) joinRoom(true);
          return;
        }
        if (e.key === 'Enter' && e.target.id === 'st-name') startNewGame();
        return;
      }
      if (e.target.matches('input, select, textarea')) return;
      if ((e.key === ' ' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') && hostSetsSpeed()) { e.preventDefault(); return; }
      if (e.key === ' ') { ui.paused = !ui.paused; e.preventDefault(); }
      if (e.key === 'Escape' && !ui.buildMode && $('newspaper').hidden) { $('menu').hidden = false; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const step = e.key === 'ArrowRight' ? 50 : -50;
        const v = Math.min(SLIDER_MAX, Math.max(0, speedToSlider(ui.speed) + step));
        $('speed').value = v;
        ui.speed = sliderToSpeed(v);
        e.preventDefault();
      }
    });
  }

  // Don't rebuild the sidebar mid-click or while a dropdown is open.
  function sidebarBusy() {
    return ui.pointerDown || ui.selectOpen;
  }

  // Restore dropdown choices after a re-render.
  function restoreSelects() {
    for (const [id, value] of Object.entries(ui.selectValues)) {
      const el = $(id);
      if (el && [...el.options].some((o) => o.value === value)) el.value = value;
    }
  }

  function loop() {
    const now = performance.now();
    const elapsed = Math.min(now - ui.lastTick, MAX_STEP_MS);
    ui.lastTick = now;
    const speed = runSpeed();
    if (speed) {
      ui.pendingMinutes += (speed * elapsed) / 60000;
      const whole = Math.floor(ui.pendingMinutes);
      ui.pendingMinutes -= whole;
      if (whole > 0) G.advance(whole);
    }
    // In a background tab the game only runs: nothing is drawn, and news waits for the player
    // (a newspaper pauses the game).
    if (document.hidden) return;
    showNewspaper();
    renderHeader();
    if (!in3d()) {
      updatePlanes(true);
      updateRivalPlanes(true);
    }
    if (ui.hoverCard) updateStripTip();
    if (mk.open) {
      if (mk.version !== G.state.market.nextId) renderMarket(); // new weekly offers
      else refreshMarketButtons();
    }
    if (G.dirty && !sidebarBusy() && !(FG.lite && now - (ui.renderedAt || 0) < 500)) {
      G.dirty = false;
      ui.renderedAt = now;
      renderAll();
    }
  }

  // The ticks come from a worker's timer. In a background tab the browser slows the page's own timers to
  // one a second (after a few minutes to one a minute), and as a tick moves the game on by at most
  // MAX_STEP_MS, the game all but stopped. A worker's timer runs on. Where no worker starts (or it never
  // ticks), the page's own timer takes over.
  function startTicks() {
    let ticked = false, page = null;
    const usePage = () => { if (!page) page = setInterval(loop, TICK_MS); };
    try {
      const src = `setInterval(() => postMessage(0), ${TICK_MS});`;
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      w.onmessage = () => { ticked = true; if (!page) loop(); };
      w.onerror = () => { w.terminate(); usePage(); };
      setTimeout(() => { if (!ticked) { w.terminate(); usePage(); } }, 3000);
    } catch (e) {
      usePage();
    }
  }

  function init() {
    const saved = G.load();
    if (!saved) G.newGame(); // placeholder game behind the start screen
    loadSettings();
    placeTabs();
    wideScreen.addEventListener('change', placeTabs);
    initMap();
    applySettings();
    FG.planner.init({ ui, toast, planeGlyph, setTab, bestRoutes, legacyAirports: airportsTab,
      selectAirport(code) { const a = G.airportByCode[code]; ui.selectedAirport = code; panIntoView([a.lat, a.lon]); G.dirty = true; } });
    bindControls();
    renderAll();
    // index.html?preset=<id> starts that ready-made airline straight away (on every reload); otherwise the
    // loading screen of the page load makes way for the main menu.
    const preset = new URLSearchParams(location.search).get('preset');
    if (preset && D.presets && D.presets[preset]) enterGame('Getting the planes ready…', () => startPreset(preset));
    else {
      // index.html?join=<room code> (the link a multiplayer host copies) opens the Multiplayer page with the code.
      const join = new URLSearchParams(location.search).get('join');
      if (join && FG.mp) st.mpCode = FG.mp.showCode(FG.mp.normCode(join));
      // index.html?play=tycoon (back from the cockpit) opens Tycoon's menu, with &go=1 straight on with the saved airline.
      const on = new URLSearchParams(location.search);
      const tycoon = on.get('play') === 'tycoon' && set.theme;
      const goOn = tycoon && on.get('go') === '1' && saved && !G.state.gameOver;
      openStart(saved && !G.state.gameOver, join && FG.mp && set.theme ? 'mp' : tycoon ? 'menu' : undefined);
      if (goOn) enterGame('Back to your airline…', () => {});
      else hideLoading();
    }
    startTicks();
    requestAnimationFrame(frame);
    setInterval(() => { if (set.autosave) G.save(); }, 30000);
    // Hook for the 3D view (js/view3d.js).
    FG.ui = {
      get selectedPlane() { return ui.selectedPlane; },
      get selectedAirport() { return ui.selectedAirport; },
      get following() { return ui.follow; }, // the plane the 2D map keeps on (js/sound.js)
      get speed() { return ui.paused || st.open ? 0 : ui.speed; },
      get time() { return nowMinutes(); }, // fractional game minutes
      timeAt: (at) => nowMinutes(at), // ... at a moment (performance.now() scale), e.g. a frame's timestamp
      selectPlane,
      showFleet(id) { ui.selectedPlane = id; setTab('fleet'); G.dirty = true; },
      toast,
      selectAirport(code) { ui.selectedAirport = code; G.dirty = true; },
      showAirport(code) { // select it and bring it into view, close enough for its gates
        const a = G.airportByCode[code];
        ui.selectedAirport = code;
        ui.map.setView([a.lat, a.lon], 13);
        if (FG.view3d && FG.view3d.map) FG.view3d.map.jumpTo({ center: [a.lon, a.lat], zoom: 12.6 });
        G.dirty = true;
      },
      clearSelection() { ui.selectedAirport = null; ui.selectedPlane = null; G.dirty = true; },
      exitToTitle() { G.save(); openStart(true, 'menu'); }, // (js/multiplayer.js: a guest leaves the room)
      follow,
      chart, // (the plane stats window draws its weekly profit with the Finance charts)
      chartHover,
      get buildMode() { return ui.buildMode; },
      buildAt(lat, lon) { buildAt({ lat, lng: lon }); },
      get map() { return ui.map; }, // the 2D map (the airport editor draws on it)
      // Airports, runways and gates drawn again (the airport editor changed some).
      redrawAirports() {
        ui.runwaySig = '';
        ui.gateLayer.clearLayers();
        ui.gates = {};
        delete ui.areas.airports;
        delete ui.areas.runways;
        delete ui.areas.gates;
        updateVisible();
        drawRunways();
      },
    };
    window.dispatchEvent(new Event('fg-ui-ready'));
    window.addEventListener('beforeunload', () => G.save());
  }

  window.addEventListener('DOMContentLoaded', init);
})();

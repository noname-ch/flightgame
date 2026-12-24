// The game's four modes, all on this one page (index.html):
//   (no ?play)       the main menu, and Tycoon: the airline game
//   ?play=fly        Fly it yourself: fly/src/ (pilot.js, the autopilot, the 3D flight decks), opens its start screen
//   ?play=missions   Missions: the same flying, with goals and stars (fly/src/missions.js, fly/src/data/missions.js)
//   ?play=career     Career: jobs for money, a research tree of aircraft, things to find (fly/src/career.js, fly/src/data/career.js)
// The flying's files (about 2 MB of code, 20 MB of cockpits and sounds as they are needed) are only loaded in its three
// modes: index.html calls FG.modes.early() right after js/game.js and FG.modes.late() where js/flylink.js is, and these
// write the script tags into the page while it is read, so they run in order as if they stood there. They get the same
// ?v= as this file. While flying nothing is ever saved (fly/src/guard.js): your airline waits as it was.
(function () {
  'use strict';
  window.FG = window.FG || {};
  const q = new URLSearchParams(location.search);
  const current = ['fly', 'missions', 'career'].includes(q.get('play')) ? q.get('play') : 'tycoon';
  const flying = current !== 'tycoon';
  const V = (/\?v=\d+/.exec((document.currentScript && document.currentScript.src) || '') || [''])[0];
  const script = (f, module) => document.write(`<script${module ? ' type="module"' : ''} src="fly/src/${f}.js${V}"><\/script>`);

  // The page for a mode: { play: 'fly', type: 'A320', … }. Tycoon with { go: 1 }: straight on with the saved airline.
  function url(mode, params = {}) {
    const p = new URLSearchParams();
    if (mode && mode !== 'menu') p.set('play', mode);
    for (const [k, v] of Object.entries(params)) if (v != null && v !== '') p.set(k, v);
    const s = p.toString();
    return `${location.pathname}${s ? `?${s}` : ''}`;
  }

  // The missions' stars for the main menu's card (fly/src/missions.js keeps them): { stars, max } or null.
  function stars() {
    try {
      const m = JSON.parse(localStorage.getItem('flightgame.missions') || 'null');
      return m && m.max ? { stars: m.stars || 0, max: m.max } : null;
    } catch (e) { return null; }
  }

  // The career for the main menu's card (fly/src/career.js keeps it): { money, planes } or null.
  function career() {
    try {
      const c = JSON.parse(localStorage.getItem('flightgame.career') || 'null');
      return c && c.planes ? { money: c.money || 0, planes: c.planes.length } : null;
    } catch (e) { return null; }
  }

  // ---------- the main menu (the start screen's first page, js/ui.js startModes) ----------
  // The four modes along the bottom; the one picked fills the screen with its film and says what there is to do in it.
  // The Rust app's menu (its src/home.rs) is the same and takes the same files: img/<mode>.webp and .mp4 (filmed in the
  // game: tools/pictures.mjs, tools/videos.mjs), the colours of css/ and the typefaces of fonts/. Change both together.
  const MODES = {
    fly: ['Fly it yourself', 'Any airport in the world. Take off, land, or let the autopilot do it.'],
    tycoon: ['Tycoon', 'Build an airline from a single plane: routes, timetables, airports, rivals.'],
    missions: ['Missions', 'A strip deep in the woods, a storm across the runway, both engines out. Can you land it?'],
    career: ['Career', 'Start with an old DC-3. Fly jobs, research new aircraft, and find what is hidden on the map.'],
  };
  const FILMS = ['fly', 'tycoon', 'missions']; // (img/<mode>.mp4; the career has only its picture so far)
  const MISSIONS = 27; // (fly/src/data/missions.js; the smoke test counts them)
  const AIRCRAFT = 22; // (fly/src/pilot.js TYPES; the smoke test counts them)
  const pic = (name) => `img/${name}.webp${V}`;
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches || !!(navigator.connection && navigator.connection.saveData);

  // The film behind the start pages, in `box` (kept there from page to page): `id` a mode, or null: nothing any more.
  function sky(box, id) {
    let el = box.querySelector('.md-sky');
    if (!id) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.className = 'md-sky'; el.setAttribute('aria-hidden', 'true'); box.prepend(el); }
    if (el.dataset.id === id) return;
    el.dataset.id = id;
    const old = [...el.children], next = document.createElement('div');
    next.innerHTML = `<img src="${pic(id)}" alt="" decoding="async" fetchpriority="high">`;
    if (!still() && FILMS.includes(id)) {
      const v = document.createElement('video');
      Object.assign(v, { muted: true, loop: true, playsInline: true, src: `img/${id}.mp4${V}` });
      v.addEventListener('playing', () => v.classList.add('on'), { once: true });
      next.appendChild(v);
      v.play().catch(() => { /* the picture stays */ });
    }
    el.appendChild(next);
    // (the new one comes in over the old one, which goes once it is covered)
    if (old.length) { next.className = 'in'; setTimeout(() => old.forEach((x) => x.remove()), 800); }
  }

  // What there is to do in a mode. o: { game: { name, line } or null (the saved airline), mp: multiplayer is there }
  function doing(id, o) {
    const b = (st, data, text, main, sub) => `<button class="md-do${main ? ' main' : ''}" data-st="${st}"${data ? ` data-id="${data}"` : ''}><b>${text}</b>${sub ? `<span>${sub}</span>` : ''}</button>`;
    if (id === 'fly') return b('play', 'fly', 'Choose a flight', true) + b('play', 'flights', 'My flights');
    if (id === 'career') return b('play', 'career', career() ? 'Continue your career' : 'Start your career', true, career() ? `${FG.game.fmtMoney(career().money)}, ${career().planes} aircraft` : '');
    if (id === 'missions') return b('play', 'missions', stars() && stars().stars ? 'Fly a mission' : 'Fly your first mission', true);
    return (o.game ? b('continue', '', 'Continue', true, `${o.game.name}, ${o.game.line}`) : '') + b('page', 'new', 'New airline', !o.game) +
      b('page', 'load', o.game ? 'Load' : 'Load or import') + b('page', 'quick', 'Quick start') + (o.mp ? b('page', 'mp', 'Multiplayer') : '');
  }
  const about = (id, o) => `<h2>${MODES[id][0]}</h2><p>${MODES[id][1]}</p><div class="md-acts">${doing(id, o)}</div>`;

  // The menu's page. o.tab: the mode picked. Clicks: data-st (ui.js onStartClick); 'tab' picks a mode (pick below).
  function menuHtml(o) {
    const got = stars();
    const line = { fly: `${AIRCRAFT} aircraft`, tycoon: o.game ? o.game.name : 'Start your first airline', missions: got ? `${got.stars} of ${3 * MISSIONS} stars` : `${3 * MISSIONS} stars to win`,
      career: career() ? `${career().planes} of ${AIRCRAFT} aircraft` : 'From a DC-3 to an A380' };
    return `<div class="md-wrap">
        <header class="md-head"><h1 class="md-title">Flightgame</h1>
          <nav><button class="md-do small" data-st="page" data-id="style">Style</button><button class="md-do small" data-st="settings">Settings</button></nav></header>
        <section class="md-now" aria-live="polite">${about(o.tab, o)}</section>
        <div class="md-cards" role="group" aria-label="What to play">${Object.keys(MODES).map((id) => `<button class="md-card${id === o.tab ? ' on' : ''}" data-st="tab" data-id="${id}" aria-pressed="${id === o.tab}">
          <img src="${pic(id)}" alt="" decoding="async"><b>${MODES[id][0]}</b><span>${line[id]}</span></button>`).join('')}</div>
        <p class="mm-foot">Filmed in the game. Imagery © Esri</p>
      </div>`;
  }
  // Another mode picked: only what changes.
  function pick(box, id, o) {
    sky(box, id);
    for (const c of box.querySelectorAll('.md-card')) { c.classList.toggle('on', c.dataset.id === id); c.setAttribute('aria-pressed', c.dataset.id === id); }
    box.querySelector('.md-now').innerHTML = about(id, o);
  }

  FG.modes = {
    current, flying, url, stars, menuHtml, pick, pic, sky, AIRCRAFT, MISSIONS,
    go(mode, params) { location.href = url(mode, params); },
    early() {
      if (!flying) return;
      document.write(`<link rel="stylesheet" href="fly/css/fly.css${V}"><link rel="stylesheet" href="fly/css/missions.css${V}"><link rel="stylesheet" href="fly/css/replay.css${V}">${current === 'career' ? `<link rel="stylesheet" href="fly/css/career.css${V}">` : ''}`);
      script('guard');
    },
    late() {
      if (!flying) return;
      for (const f of ['pilot', 'touch', 'cocksnd', 'select', 'data/navdata', 'oans', 'fmgc', 'fcu', 'mcdu', 'data/missions', 'missions', 'replay', 'flights', 'boot']) script(f);
      script('cockpit3d', true);
      script('mission3d', true);
      if (current === 'career') { script('data/career'); script('career'); script('career3d', true); }
    },
  };
})();

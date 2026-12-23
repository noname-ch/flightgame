// The game's three modes, all on this one page (index.html):
//   (no ?play)       the main menu, and Tycoon: the airline game
//   ?play=fly        Fly it yourself: fly/src/ (pilot.js, the autopilot, the 3D flight decks), opens its start screen
//   ?play=missions   Missions: the same flying, with goals and stars (fly/src/missions.js, fly/src/data/missions.js)
// The flying's files (about 2 MB of code, 20 MB of cockpits and sounds as they are needed) are only loaded in its two
// modes: index.html calls FG.modes.early() right after js/game.js and FG.modes.late() where js/flylink.js is, and these
// write the script tags into the page while it is read, so they run in order as if they stood there. They get the same
// ?v= as this file. While flying nothing is ever saved (fly/src/guard.js): your airline waits as it was.
(function () {
  'use strict';
  window.FG = window.FG || {};
  const q = new URLSearchParams(location.search);
  const current = ['fly', 'missions'].includes(q.get('play')) ? q.get('play') : 'tycoon';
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

  // ---------- the main menu (the start screen's first page, js/ui.js startModes) ----------
  // Pictures: taken in the game (tools/pictures.mjs), kept in img/.
  const pic = (name) => `img/${name}.webp${V}`;
  const sky = () => `<div class="md-sky" aria-hidden="true"><img src="${pic('title')}" alt="" decoding="async" fetchpriority="high"></div>`;
  // o: { game: a line about the saved airline or '' }. Clicks: data-st="play" (ui.js onStartClick).
  function menuHtml(o) {
    const got = stars();
    const card = (id, name, text, extra = '') => `<div class="md-card md-${id}">
        <button class="md-go" data-st="play" data-id="${id}"><span class="md-art"><img src="${pic(id)}" alt="" decoding="async"></span><b>${name}</b><span class="md-text">${text}</span></button>${extra}</div>`;
    return `${sky()}<div class="md-wrap">
        <h1 class="mm-title md-title"><span>✈</span> Flightgame</h1>
        <div class="md-cards">
          ${card('fly', 'Fly it yourself', '22 aircraft, any airport in the world. Take off, land, or let the autopilot do it.')}
          ${card('tycoon', 'Tycoon', 'Build an airline from a single plane: routes, timetables, airports, rivals.',
    o.game ? `<button class="md-more" data-st="continue"><b>▶ Continue</b><span>${o.game}</span></button>` : '')}
          ${card('missions', 'Missions', 'A strip deep in the woods, a storm across the runway, both engines out. Can you land it?',
    got ? `<div class="md-more md-stars"><b>★ ${got.stars}</b><span>of ${got.max} stars</span></div>` : '')}
        </div>
        <div class="mm-small">
          <button data-st="page" data-id="style">🎨 Style</button>
          <button data-st="settings">⚙ Settings</button>
        </div>
        <p class="mm-foot">Flying and the 3D view need a strong device: a gaming PC, a recent laptop or a good phone.<span>Pictures from the game · Imagery © Esri</span></p>
      </div>`;
  }

  FG.modes = {
    current, flying, url, stars, menuHtml, pic, sky,
    go(mode, params) { location.href = url(mode, params); },
    early() {
      if (!flying) return;
      document.write(`<link rel="stylesheet" href="fly/css/fly.css${V}"><link rel="stylesheet" href="fly/css/missions.css${V}">`);
      script('guard');
    },
    late() {
      if (!flying) return;
      for (const f of ['pilot', 'touch', 'cocksnd', 'select', 'data/navdata', 'oans', 'fmgc', 'fcu', 'mcdu', 'data/missions', 'missions', 'boot']) script(f);
      script('cockpit3d', true);
      script('mission3d', true);
    },
  };
})();

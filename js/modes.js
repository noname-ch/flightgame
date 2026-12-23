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
  // Pictures: the runway through the windscreen, a route map, a strip in the mountains with the windsock out.
  const pine = (x, y, h, c) => `<path fill="${c}" d="M${x} ${y - h}l${h * 0.24} ${h * 0.42}h${-h * 0.1}l${h * 0.19} ${h * 0.34}h${-h * 0.12}l${h * 0.14} ${h * 0.24}h${-h * 0.7}l${h * 0.14} ${-h * 0.24}h${-h * 0.12}l${h * 0.19} ${-h * 0.34}h${-h * 0.1}z"/>`;
  const ART = {
    fly: `<svg viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs><linearGradient id="mda" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f6fb5"/><stop offset=".55" stop-color="#9cc8ee"/><stop offset=".62" stop-color="#f3dcb4"/></linearGradient>
      <linearGradient id="mdb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fa36a"/><stop offset="1" stop-color="#44663f"/></linearGradient></defs>
      <rect width="320" height="160" fill="url(#mda)"/><circle cx="232" cy="66" r="11" fill="#fff4d2"/>
      <path d="M0 84l34-13 30 9 44-17 40 14 52-11 46 13 38-9 36 10v14H0z" fill="#7b95ad"/><rect y="86" width="320" height="74" fill="url(#mdb)"/>
      <path d="M152 88h16l52 72H100z" fill="#4a4f57"/><path d="M153.500 88l-48 72h4l45-72zM166.500 88l48 72h-4l-45-72z" fill="#f4f4f0"/>
      <path d="M159.300 91h1.400l.4 6h-2.200zM158.500 101h3l.6 8h-4.200zM157.200 115h5.600l1 12h-7.600z" fill="#f4f4f0"/>
      <g fill="#ffe9a8"><circle cx="148" cy="91" r="1"/><circle cx="172" cy="91" r="1"/><circle cx="140" cy="103" r="1.400"/><circle cx="180" cy="103" r="1.400"/><circle cx="129" cy="119" r="1.900"/><circle cx="191" cy="119" r="1.900"/></g>
      <path d="M0 0h320v160H0zM16 0l16 116q2 12 14 12h228q12 0 14-12L304 0z" fill="#1b1f26" fill-rule="evenodd"/>
      <path d="M0 160v-26q0-10 14-12 146-16 292 0 14 2 14 12v26z" fill="#11141a"/>
      <g stroke="#2d333d"><rect x="44" y="133" width="52" height="40" rx="4" fill="#05070a"/><rect x="104" y="133" width="52" height="40" rx="4" fill="#05070a"/><rect x="166" y="133" width="46" height="40" rx="4" fill="#05070a"/><rect x="222" y="133" width="52" height="40" rx="4" fill="#05070a"/></g>
      <path d="M55 137h30v11H55z" fill="#3e9be0"/><path d="M55 148h30v12H55z" fill="#8a5a2c"/><path d="M62 148h7m2 0h7" stroke="#ffd23e" stroke-width="1.600"/>
      <path d="M114 160a16 16 0 0132 0" fill="none" stroke="#e8eef8"/><path d="M130 160v-20l12-4" fill="none" stroke="#3cff6a" stroke-width="1.400"/>
      <path d="M174 158a7 7 0 017-7m11 7a7 7 0 017-7" fill="none" stroke="#3cff6a" stroke-width="2"/><path d="M230 141h24M230 146h34M230 151h18" stroke="#3ccfff" stroke-width="1.500"/></svg>`,
    tycoon: `<svg viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="320" height="160" fill="#14273b"/><g fill="#28455f"><path d="M-6 34q28-22 58-12t44 2 20 24-22 20-18 26-26 8-24-22-32-20z"/><path d="M58 118q20-8 28 8t-6 42H58q-14-26 0-50z"/>
      <path d="M140 30q20-20 44-12t30 0 56-6 54 14v48q-22 2-30 14t-28 2-24 8-22-10-30-6-24-8-22 2-14-20 10-26z"/><path d="M150 92q26-10 44 4t4 34-18 38h-14q-22-54-16-76z"/><path d="M262 122q26-14 40 2t-6 28-34-4 0-26z"/></g>
      <g fill="none" stroke-width="1.700" stroke-linecap="round"><path d="M166 52Q110 6 62 46" stroke="#ffb84a"/><path d="M166 52Q220 14 274 52" stroke="#7fd4ff"/><path d="M166 52Q196 84 178 116" stroke="#7dffa0"/><path d="M166 52Q230 70 286 134" stroke="#ffb84a"/><path d="M62 46Q56 90 74 134" stroke="#7fd4ff"/><path d="M166 52Q150 40 142 36" stroke="#7dffa0"/></g>
      <g fill="#fff"><circle cx="62" cy="46" r="3"/><circle cx="274" cy="52" r="3"/><circle cx="178" cy="116" r="3"/><circle cx="286" cy="134" r="3"/><circle cx="74" cy="134" r="3"/><circle cx="142" cy="36" r="2.400"/></g>
      <circle cx="166" cy="52" r="8" fill="none" stroke="#ff5a4a" stroke-width="2"/><circle cx="166" cy="52" r="4" fill="#ff5a4a"/>
      <g fill="#fff" font-size="15" text-anchor="middle"><text transform="translate(110 30) rotate(-88)" dy="5">✈</text><text transform="translate(226 33) rotate(6)" dy="5">✈</text><text transform="translate(238 86) rotate(48)" dy="5">✈</text></g>
      <g transform="translate(208 6)"><rect width="104" height="30" rx="6" fill="#0c1826" opacity=".9"/><path d="M8 23l14-5 12 3 16-9 14 4 16-8" fill="none" stroke="#7dffa0" stroke-width="2"/><path d="M80 8h9v0l-1 9" fill="none" stroke="#7dffa0" stroke-width="2"/></g></svg>`,
    missions: `<svg viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs><linearGradient id="mdc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#38455c"/><stop offset=".7" stop-color="#d98d5f"/><stop offset="1" stop-color="#f1c58b"/></linearGradient></defs>
      <rect width="320" height="160" fill="url(#mdc)"/><path d="M0 96l40-46 22 20 40-52 34 44 26-22 42 48 32-38 30 30 26-18 28 30v68H0z" fill="#566178"/>
      <path d="M102 18l-17 22 10-3 7 7 8-8 10 5zM62 70L40 50 28 64l9-1 6 6 6-5zM236 50l-14 16 9-2 6 6 8-7z" fill="#eef2f8"/>
      <path d="M0 112q80-26 160-10t160-12v70H0z" fill="#3b5240"/><path d="M0 128q90-16 170-6t150-10v48H0z" fill="#2c4233"/>
      <path d="M196 118l26-1 82 43h-118z" fill="#6d6a62"/><path d="M209.500 121l1.600 0 6 6-2.600 0zM218 131l3.200 0 8 8-4.600 0zM231 144l5 0 11 12-7 0z" fill="#e9e6da"/>
      ${[[12, 142, 44], [34, 132, 34], [54, 146, 50], [82, 134, 36], [104, 148, 48], [132, 134, 32], [152, 146, 42], [178, 130, 26], [252, 122, 22], [270, 124, 28], [292, 124, 32], [312, 130, 38], [20, 162, 46], [76, 164, 44], [124, 166, 40], [306, 160, 44]].map(([x, y, h], i) => pine(x, y, h, i % 3 ? '#1c2f26' : '#243a2c')).join('')}
      <g transform="translate(174 152)"><path d="M0 0v-40" stroke="#e8e8e8" stroke-width="2"/><path d="M0-41l30 3v7L0-31z" fill="#ff6a2b"/><path d="M8-40.200l7 .7v7.800l-7 .6zM22-38.800l8 .8v7l-8 .7z" fill="#fff"/></g>
      <g transform="translate(118 62) rotate(8)" fill="#f7f8fa"><path d="M0 0l58-5q12 0 14 4t-10 5L6 7Q-2 6 0 0z"/><path d="M4 1L-6-13h7L14 0z"/><path d="M22 4l-16 13h9l22-13z" fill="#cfd6e0"/><path d="M34-2l2-15h7L48-3z" fill="#dfe5ec"/><circle cx="35" cy="6" r="4" fill="#9aa5b4"/><path d="M58-3h7l4 2h-10z" fill="#33404f"/></g></svg>`,
  };
  // o: { game: a line about the saved airline or '' }. Clicks: data-st="play" (ui.js onStartClick).
  function menuHtml(o) {
    const got = stars();
    const card = (id, name, text, extra = '') => `<div class="md-card md-${id}">
        <button class="md-go" data-st="play" data-id="${id}"><span class="md-art">${ART[id]}</span><b>${name}</b><span class="md-text">${text}</span></button>${extra}</div>`;
    return `<div class="md-wrap">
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
        <p class="mm-foot">Flying and the 3D view need a strong device: a gaming PC, a recent laptop or a good phone.</p>
      </div>`;
  }

  FG.modes = {
    current, flying, url, stars, menuHtml,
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

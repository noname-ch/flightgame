// My flights (FG.flights.open): the flights recorded (src/replay.js), the newest first, to watch again, save, rename or
// delete. From the main menu (?play=fly&flights=1), the start screens of Fly it yourself and the missions, and after a
// replay started here.
(function () {
  'use strict';
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const STAR = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="currentColor"><path d="m8 1.2 2.1 4.300 4.700.700-3.400 3.300.800 4.700L8 12l-4.200 2.200.800-4.700L1.200 6.200l4.700-.700z"/></svg>';
  let el = null, busy = false;

  function when(at) {
    const d = new Date(at), now = new Date(), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const ago = Math.round((day(now) - day(d)) / 864e5), hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `${ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : d.toLocaleDateString([], { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })}, ${hm}`;
  }
  // How it ended, in a few words.
  function ending(x) {
    if (x.crash) return `<span class="bad">${esc(x.crash)}</span>`;
    if (x.touch) return `<span class="${x.touch.fpm < 300 ? 'good' : ''}">${{ butter: 'Landed like butter', smooth: 'Smooth landing', firm: 'Firm landing' }[x.touch.rating] || 'Hard landing'}, ${x.touch.fpm} ft/min</span>`;
    return '<span>Not landed</span>';
  }
  function item(x, fresh) {
    const t = FG.pilot.types[x.type], l = x.line || [], pts = l.map((y, i) => `${((i / (l.length - 1)) * 100).toFixed(1)} ${(38 - 34 * y).toFixed(1)}`);
    return `<li class="fl-item${fresh ? ' new' : ''}" data-id="${esc(x.id)}">
      <img class="fl-pic" src="${esc(FG.flySelect.picture(x.type, x.livery))}" alt="" onerror="this.style.visibility='hidden'">
      <div class="fl-text"><b>${esc(x.name)}</b><span>${esc(t ? t.name : x.type)}, ${FG.replay.clock(x.dur)} long${x.stars ? `, ${x.stars} of 3 stars` : ''}</span><br>${ending(x)}<br><span>${when(x.at)}</span></div>
      ${pts.length > 1 ? `<svg class="fl-line" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Height flown, up to ${x.topFt.toLocaleString('en')} ft"><path d="M0 40L${pts.join('L')}L100 40z"/><path d="M${pts.join('L')}"/></svg>` : '<span></span>'}
      <div class="fl-do"><button class="primary" data-do="play">Watch</button><button data-do="save" class="${x.saved ? 'kept' : ''}" aria-pressed="${!!x.saved}" title="${x.saved ? 'Saved: it stays until you delete it' : 'Save it, so that it stays'}">${x.saved ? 'Saved' : 'Save'}</button><button data-do="name">Rename</button><button data-do="del">Delete</button></div></li>`;
  }
  async function fill(o = {}) {
    const l = await FG.replay.list();
    if (!el) return;
    const body = el.querySelector('.fl-body'), old = el.querySelector('.fl-list'), top = old ? old.scrollTop : 0;
    if (el.querySelector('.fl-text input')) return; // (a name being typed)
    body.innerHTML = l.length ? `<ul class="fl-list">${l.map((x) => item(x, x.id === o.id)).join('')}</ul><p class="fl-note">The last 12 flights stay here by themselves. Saved ones stay until you delete them. They are kept in this browser.</p>`
      : `<div class="fl-none"><h3>No flights yet</h3><p>Every flight you fly is recorded by itself. Fly one, then come back to watch it from any camera.</p><button class="primary big" data-do="fly">Choose a flight</button></div>`;
    const now = el.querySelector('.fl-list');
    if (now) now.scrollTop = top;
    if (o.id && now) { const x = now.querySelector(`[data-id="${CSS.escape(o.id)}"]`); if (x) x.scrollIntoView({ block: 'nearest' }); }
  }
  const mode = () => FG.modes.current; // (fly, missions or career: whose screen comes back)
  function open(o = {}) {
    if (FG.pilot.active) return;
    close();
    if (FG.missions && FG.missions.close) FG.missions.close();
    if (FG.career) FG.career.close();
    const start = document.getElementById('pilot-start');
    if (start) { const no = start.querySelector('[data-ps=no]'); if (no) no.click(); }
    el = document.createElement('div');
    el.id = 'flights';
    el.innerHTML = `<div class="ms-card" role="dialog" aria-modal="true" aria-label="My flights">
      <header class="ms-head"><button class="fl-back" data-do="fly">${{ missions: '‹ Missions', career: '‹ Career' }[mode()] || '‹ New flight'}</button><h2>My flights</h2></header>
      <div class="fl-body" style="flex:1;min-height:0;display:flex;flex-direction:column"></div></div>`;
    document.body.appendChild(el);
    if (FG.modes.sky) FG.modes.sky(el, mode());
    el.addEventListener('click', click);
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' && !e.target.matches('input')) back(); });
    fill(o);
  }
  const back = () => { close(); FG.fly.screen(); };
  async function click(e) {
    const b = e.target.closest('[data-do]');
    if (!b || busy) return;
    const li = b.closest('.fl-item'), id = li && li.dataset.id, what = b.dataset.do;
    if (what === 'fly') back();
    else if (what === 'play') {
      busy = true; b.disabled = true; b.textContent = 'Loading';
      const v = FG.view3d;
      const card = el; // (gone once it plays; there again if it can't)
      try { if (v && await FG.replay.play(id)) { if (el === card) close(); } else { b.disabled = false; b.textContent = 'Watch'; } } finally { busy = false; }
    } else if (what === 'save') { const on = b.getAttribute('aria-pressed') !== 'true'; await FG.replay.save(id, on); } else if (what === 'name') {
      const t = li.querySelector('.fl-text b'), box = document.createElement('input');
      box.value = t.textContent; box.maxLength = 60; box.setAttribute('aria-label', 'Name of this flight');
      t.replaceWith(box); box.focus(); box.select();
      let done = false;
      const end = async (keep) => { if (done) return; done = true; const name = box.value; box.remove(); if (keep && name.trim()) await FG.replay.rename(id, name); fill(); };
      box.addEventListener('keydown', (k) => { k.stopPropagation(); if (k.key === 'Enter') end(true); if (k.key === 'Escape') end(false); });
      box.addEventListener('blur', () => end(true));
    } else if (what === 'del') {
      if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Really?'; setTimeout(() => { if (b.isConnected) { b.classList.remove('sure'); b.textContent = 'Delete'; } }, 3000); return; }
      await FG.replay.remove(id);
    }
  }
  function close() { if (el) { el.remove(); el = null; } }
  window.addEventListener('fg-flights', () => { if (el) fill(); });

  FG.flights = { open, close, get isOpen() { return !!el; } };
})();

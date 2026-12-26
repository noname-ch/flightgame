// Starts the game's world without its interface (src/guard.js keeps your save untouched), opens the 3D view and the
// mode's own screen:
//   ?play=fly       the "Fly it yourself" start screen (src/select.js), filled from the link:
//                   &type=A320&from=ZRH&rw=14&to=GVA&crz=340&mode=runway|cold|final|takeover&plane=<id>&back=tycoon&go=1
//                   &flights=1 your recorded flights (src/flights.js)
//   ?play=missions  the missions (src/missions.js): &m=<mission> picks one
//   ?play=career    the career (src/career.js)
// go=1 starts at once. Leaving the cockpit brings the screen back.
(function () {
  'use strict';
  const q = new URLSearchParams(location.search);
  const code = (v) => (v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || undefined;
  const missions = FG.modes.current === 'missions', career = FG.modes.current === 'career';
  const NAME = career ? 'Career' : missions ? 'Missions' : 'Fly it yourself';
  // (from the airline game's ✈ Fly button: back means straight on with the airline)
  const airline = q.get('back') === 'tycoon';
  FG.fly = {
    backUrl: airline ? FG.modes.url('tycoon', { go: 1 }) : FG.modes.url('menu'),
    backText: airline ? '‹ Your airline' : '‹ Menu',
  };
  document.body.classList.add('fly');
  if (career) document.body.classList.add('career');
  document.title = `Flightgame · ${missions || career ? NAME : 'Fly'}`;

  const opts = {
    type: q.get('type') || undefined, from: code(q.get('from')), to: code(q.get('to')),
    rw: (q.get('rw') || '').replace(/[^0-9LRC]/gi, '').toUpperCase() || undefined,
    crz: Number(q.get('crz')) || undefined, mode: q.get('mode') || undefined, plane: q.get('plane') || undefined,
  };

  const badge = document.createElement('div');
  badge.id = 'fly-badge';
  badge.innerHTML = `<span>${NAME}</span><a></a><button type="button"></button>`;
  const a = badge.querySelector('a');
  a.href = FG.fly.backUrl; a.textContent = FG.fly.backText;
  const again = badge.querySelector('button');
  again.textContent = missions || career ? NAME : 'New flight';
  again.onclick = () => { if (FG.flights) FG.flights.close(); screen(); };
  document.body.appendChild(badge);

  function when(test, then, every = 150) {
    const t = setInterval(() => { let ok = false; try { ok = test(); } catch (e) { /* not yet */ } if (ok) { clearInterval(t); then(); } }, every);
  }
  // the game's start screen: straight into the world (your saved airline, or the placeholder one)
  function enterWorld() {
    const ss = document.getElementById('start-screen');
    if (!ss || ss.hidden) return;
    const b = document.createElement('button');
    b.dataset.st = 'continue'; b.hidden = true;
    ss.appendChild(b); b.click(); b.remove();
  }
  function planeId() {
    if (!opts.plane) return undefined;
    const p = (FG.game.state.planes || []).find((x) => String(x.id) === opts.plane);
    return p ? p.id : undefined;
  }
  // The mode's own screen: the missions, or the aircraft, airport and weather to fly with.
  function screen(o) {
    if (FG.pilot.active) return;
    if (FG.flights && FG.flights.isOpen) return;
    if (career) FG.career.open();
    else if (missions) FG.missions.open(o);
    else FG.pilot.open(o || { ...opts, plane: planeId() });
  }
  FG.fly.screen = screen; // (back from the list of flights)
  when(() => FG.ui && FG.game.state, () => {
    enterWorld();
    when(() => FG.view3d && FG.view3d.setOn, () => {
      if (!FG.view3d.on) FG.view3d.setOn(true);
      const ap = opts.from && FG.game.airportByCode[opts.from];
      if (ap && FG.ui.showAirport) setTimeout(() => FG.ui.showAirport(opts.from), 300);
      if (q.get('go') === '1' && (opts.from || missions)) {
        when(() => FG.view3d.map, () => {
          if (missions) { FG.missions.start(q.get('m')); return; }
          screen();
          const go = document.querySelector('#pilot-start [data-ps="go"]');
          if (go) go.click();
        });
      } else if (q.get('flights') === '1') FG.flights.open();
      else screen(missions ? { id: q.get('m') } : undefined);
    });
  });
  // No 3D here (no WebGL 2, or its files did not come): say so, instead of an empty page.
  setTimeout(() => {
    if (FG.view3d && FG.view3d.map) return;
    let gl = null;
    try { gl = document.createElement('canvas').getContext('webgl2'); } catch (e) { /* none */ }
    const no = document.createElement('div');
    no.id = 'fly-no3d';
    no.innerHTML = `<div class="ps-card"><h2>The 3D view did not start</h2><p>${gl ? 'Its files did not load. Check your internet connection and reload the page.'
      : 'Flying needs 3D graphics (WebGL 2), and this browser has none or has it switched off. Try another browser or device, or turn on hardware acceleration in the browser\'s settings.'}</p>
      <div class="row"><a href="${FG.fly.backUrl}">${FG.fly.backText}</a><button class="primary">Reload</button></div></div>`;
    no.querySelector('button').onclick = () => location.reload();
    document.body.appendChild(no);
  }, 30000);
  // back from a flight: the screen again, with the last flight's airports
  window.addEventListener('fg-pilot-stop', () => setTimeout(() => {
    if (FG.pilot.active) return;
    const last = FG.pilot.state.startOpts || {};
    screen(missions || career ? {} : { type: FG.pilot.type, from: last.end && last.end.code, to: last.to || undefined, crz: last.crz });
  }, missions || career ? 150 : 400));
})();

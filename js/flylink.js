// From the airline game into the cockpit: the ✈ Fly button in the 3D view and the P key open Fly it yourself (?play=fly,
// js/modes.js) with the selected plane's type, the airport and, when that plane is in the air, the plane to take over.
// "← Back to your airline" there comes back here and goes straight on.
(function () {
  'use strict';
  if (FG.modes.flying) return; // (there P and the button are fly/src/pilot.js's)
  const G = FG.game;

  // The link for what is selected now: ?play=fly&type=&from=&mode=takeover&plane=&back=tycoon
  function url() {
    const ui = FG.ui || {};
    const q = {};
    const p = ui.selectedPlane && G.plane(ui.selectedPlane);
    if (p) q.type = p.type;
    let from = ui.selectedAirport && G.airportByCode[ui.selectedAirport] ? ui.selectedAirport : null;
    if (!from && p) from = p.status === 'flying' && p.flight ? p.flight.from : p.location;
    if (!from) from = G.state.home;
    if (from) q.from = from;
    if (p && p.status === 'flying') { q.mode = 'takeover'; q.plane = p.id; }
    q.back = 'tycoon';
    return FG.modes.url('fly', q);
  }

  function open() {
    if (G.state && G.state.company && G.save) G.save(); // (the flying page reads your airline from the save)
    location.href = url();
  }

  // P opens it (not on the start screen, not while typing)
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'p' && e.key !== 'P')) return;
    if (e.target.matches('input, select, textarea')) return;
    const startScreen = document.getElementById('start-screen');
    if (startScreen && !startScreen.hidden) return;
    open();
  });

  FG.flyLink = { url, open };
})();

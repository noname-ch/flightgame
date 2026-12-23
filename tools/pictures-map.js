// The scene of tools/pictures.html: the ready-made airline of ?preset= in the morning, no clouds, no towns.
/* global FG */
(() => {
  const G = FG.game, q = new URLSearchParams(location.search);
  G.save = () => {}; // (your own airline stays saved as it was)
  const wait = setInterval(() => {
    const ui = FG.ui, map = ui && ui.map;
    if (!map || !G.state || !G.state.planes || G.state.planes.length < 5 || G.state.time > 400) return; // (not an airline saved before)
    clearInterval(wait);
    const pause = document.getElementById('pause'); if (ui.speed > 0) pause.click();
    G.advance(Number(q.get('t')) || 150);
    ui.clearSelection();
    const at = (q.get('at') || '46.2,9.4').split(',').map(Number);
    map.options.zoomSnap = 0;
    map.invalidateSize();
    map.setView(at, Number(q.get('z')) || 4.9, { animate: false });
    G.dirty = true;
    setTimeout(() => { document.title = 'ready'; }, 2500);
  }, 200);
})();

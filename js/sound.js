// The sound switch: on or off and how loud (FG.sound). Off until turned on, remembered. The sounds themselves are
// the flight deck's (fly/src/cocksnd.js), so the button only shows while flying.
(function () {
  const KEY = 'flightgame.sound';
  const prefs = { on: false, volume: 0.6 };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY)) || {}); } catch (e) { /* private mode */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* private mode */ } };

  function apply() {
    const btn = document.getElementById('sound-toggle');
    if (!btn) return;
    btn.hidden = !(FG.modes && FG.modes.flying);
    btn.textContent = prefs.on ? '🔊' : '🔇';
    btn.classList.toggle('off', !prefs.on);
    btn.title = `Sound ${prefs.on ? 'on' : 'off'} (M)`;
  }

  FG.sound = {
    get on() { return prefs.on; },
    get volume() { return prefs.volume; },
    // { on, volume (0..1) }
    set(o) {
      if (o.on != null) prefs.on = !!o.on;
      if (o.volume != null) prefs.volume = Math.max(0, Math.min(1, Number(o.volume) || 0));
      save();
      apply();
    },
    toggle() { this.set({ on: !prefs.on }); },
  };

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'm' && e.key !== 'M') return;
    if (e.target.matches('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!document.getElementById('start-screen').hidden) return;
    FG.sound.toggle();
    if (FG.ui && FG.ui.toast) FG.ui.toast(prefs.on ? '🔊 Sound on' : '🔇 Sound off');
  });
  window.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('sound-toggle');
    if (btn) btn.addEventListener('click', () => FG.sound.toggle());
    apply();
  });
})();

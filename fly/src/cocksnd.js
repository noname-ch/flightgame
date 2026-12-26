// The flight deck's sounds for the hand-flown aircraft (src/pilot.js): what the crew hears.
//
// - The warning computer's voice: the GPWS words recorded from real ones (pull up, terrain, sink rate, too low
//   gear/flaps, bank angle, stall). No other words. The DC-3 and the Ju 52 have none.
// - The warning tones, as each maker has them: Airbus' continuous repetitive chime, cricket and cavalry charge;
//   Boeing's fire bell, overspeed clacker, stick shaker, autopilot wailer, take-off config horn; the GPWS "whoop".
// - The aircraft itself, all recorded: the inside at idle, take-off power and cruise, the flaps and gear, the APU,
//   touchdowns, metal creaking, tearing and scraping, fire.
//
// Off with the game's sound (FG.sound.on), as loud as its volume. Nothing here changes the flying: it reads
// FG.pilot.state 20 times a second (s.warn: the warnings the HUD shows) and src/pilot.js speak() asks say(text)
// first. FG.cocksnd.log lists what played (for tests: they run muted).
(() => {
  'use strict';
  const FG = (window.FG = window.FG || {});
  const HERE = document.currentScript.src; // (fly/src/)
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const KT = 0.514444;
  const REAL = new URL('../sounds/real/', HERE).href; // (real recordings: tools/build_real_sounds.py)

  // ---------- the real recordings ----------
  // The GPWS words recorded from real warning computers (the same Honeywell voice on the Airbuses, Boeings, ATR and
  // Dash 8).
  const REAL_GPWS = new Set(['pullup', 'bankAngle', 'terrain', 'sinkrate', 'lowGear', 'lowFlaps', 'lowTerrain', 'stall']);
  // The inside of each aircraft: loops at idle, at take-off power and cruising (recorded in real ones), by type.
  const BEDS = {
    a320: { idle: 'a320', power: 'a320', cruise: 'a320' }, a330: { idle: 'a320', power: 'a320', cruise: 'a330' },
    a350: { idle: 'a320', power: 'a320', cruise: 'a350' }, b737: { idle: 'b737', power: 'b737', cruise: 'b737' },
    b747: { idle: 'b737', power: 'b747', cruise: 'b747' }, b777: { idle: 'b737', power: 'b747', cruise: 'b777' },
    dash8: { idle: 'dash8', power: 'dash8', cruise: 'dash8' }, radial: { idle: 'radial', power: 'radial', cruise: 'radial:power' },
  };
  function bedOf(type, sp) {
    if (/^A35/.test(type)) return 'a350';
    if (/^A3[348]/.test(type)) return 'a330';
    if (/^A3/.test(type)) return 'a320';
    if (/^B737/.test(type)) return 'b737';
    if (sp.fighter) return 'b737'; // (a fighter's cockpit: the smallest jet's we have)
    if (/^B747/.test(type) || sp.engine === 'sst') return 'b747';
    if (/^B77|^B78/.test(type)) return 'b777'; // (the 787's inside: the 777's recordings, the nearest we have)
    if (sp.engine === 'prop') return 'dash8';
    if (sp.engine === 'piston') return 'radial';
    return 'a320';
  }
  // the moving parts that have their real sound on this type: the flaps running (a loop), the gear coming down
  function partsOf(type, sp) {
    const small = sp.engine === 'prop' || sp.engine === 'piston';
    return { flaps: /^A35/.test(type) ? 'a350-flaps' : small ? 'flaps-small' : null, gear: /^A35/.test(type) ? 'a350-gear' : small ? 'gear-small' : null };
  }

  // ---------- each family's sounds ----------
  // voice: it has a warning computer that speaks (null: none); whoop: the GPWS sweeps before "pull up";
  // stall / overspeed / master / fire / ap / config: what sounds
  const FAM = {
    airbus: { voice: 'airbus', whoop: false, stall: 'cricket', overspeed: 'crc', vfe: 'crc', master: 'crc', fire: 'crc', ap: 'cavalry', config: 'crc' },
    boeing: { voice: 'boeing', whoop: true, stall: 'shaker', overspeed: 'clacker', master: 'beeper', fire: 'bell', ap: 'wailer', config: 'horn' },
    regional: { voice: 'regional', whoop: true, stall: 'shaker', overspeed: 'clacker', master: 'beeper', fire: 'bell', ap: 'wailer', config: 'horn' },
    concorde: { voice: 'concorde', whoop: true, stall: 'shaker', overspeed: 'clacker', master: 'gong', fire: 'bell', ap: 'wailer', config: 'horn' },
    classic: { voice: null, whoop: false, stall: null, overspeed: null, master: null, fire: 'bell', ap: null, config: null },
  };
  function familyOf(sp) {
    if (!sp) return 'airbus';
    if (/Airbus/.test(sp.maker || '')) return 'airbus';
    if (/Boeing/.test(sp.maker || '')) return 'boeing';
    if (sp.fighter) return 'boeing'; // (the F-15 is Boeing's now: its voice warnings)
    if (sp.engine === 'sst') return 'concorde';
    if (sp.law === 'classic') return 'classic';
    return 'regional';
  }
  // the words src/pilot.js, src/fmgc.js and src/aircraft.js speak → recordings
  const SAY = {
    'v one': 'v1', rotate: 'rotate', 'one hundred above': 'hundredAbove', minimum: 'minimum', retard: 'retard',
    'twenty five hundred': 'a2500', 'one thousand': 'a1000', 'five hundred': 'a0500', 'one hundred': 'a0100',
    50: 'a0050', 40: 'a0040', 30: 'a0030', 20: 'a0020', 10: 'a0010',
    'terrain ahead, pull up': 'terrainAheadPullup', 'terrain ahead': 'terrainAhead', 'evacuate, evacuate': 'evacuate',
    config: 'config', 'top of descent': 'topOfDescent', 'thrust levers climb': 'thrustLeversClimb',
    'you have control': 'youHaveControl', 'tail strike': 'tailStrike', stall: 'stall',
  };
  // The GPWS and the other warnings the HUD shows (s.warn) → what is heard: priority (1 first), the words, the gap
  // before they're said again while it lasts.
  const MODES = [
    [/^TERRAIN AHEAD — PULL UP/, 1, 'terrainAheadPullup', 0.25],
    [/^PULL UP/, 1, 'pullup', 0.15],
    [/^TERRAIN TERRAIN/, 2, 'terrain', 0.3],
    [/^TERRAIN AHEAD/, 3, 'terrainAhead', 4],
    [/^TOO LOW — TERRAIN/, 4, 'lowTerrain', 0.8],
    [/^TOO LOW — GEAR/, 4, 'lowGear', 0.8],
    [/^TOO LOW — FLAPS/, 4, 'lowFlaps', 0.8],
    [/^SINK RATE/, 5, 'sinkrate', 0.8],
    [/^DON'T SINK/, 5, 'dontSink', 0.8],
    [/^GLIDE SLOPE/, 6, 'glideslope', 2],
    [/^BANK ANGLE/, 7, 'bankAngle', 1.2],
  ];

  // ---------- audio ----------
  let ac = null, out = null, fxBus = null, fxTone = null, spk = null, noise = null;
  const L = {}; // the loops
  const bufs = new Map(); // "fam/key" → AudioBuffer | Promise | null (failed)
  const log = [];
  const note = (what) => { log.push({ what, at: performance.now() }); if (log.length > 60) log.shift(); };
  function build() {
    if (ac) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try { ac = new AC(); } catch (e) { return false; }
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 4;
    out = ac.createGain(); out.gain.value = 0;
    out.connect(comp).connect(ac.destination);
    out.connect(meter = ac.createAnalyser());
    meter.fftSize = 2048;
    // the aircraft's own sounds (muffled through the cockpit's walls) and the flight deck's loudspeaker
    fxTone = ac.createBiquadFilter(); fxTone.type = 'lowpass'; fxTone.frequency.value = 12000; fxTone.Q.value = 0.5;
    fxBus = ac.createGain(); fxBus.connect(fxTone).connect(out);
    bedBus = ac.createGain(); bedBus.connect(out); // (the recorded inside: already as heard in there)
    const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 250;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6000;
    spk = ac.createGain(); spk.gain.value = 0.9; spk.connect(hp).connect(lp).connect(out);
    const n = ac.sampleRate * 6;
    noise = ac.createBuffer(1, n, ac.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    loops();
    for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => { if (ac && ac.state === 'suspended') ac.resume().catch(() => {}); }, true);
    return true;
  }
  let meter = null;
  function src(rate = 1) {
    const b = ac.createBufferSource();
    b.buffer = noise; b.loop = true; b.playbackRate.value = rate;
    b.start(0, Math.random() * 5);
    return b;
  }
  const filt = (type, f, q = 0.7) => { const x = ac.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return x; };
  const gain = (v = 0) => { const g = ac.createGain(); g.gain.value = v; return g; };
  // A loop: noise (or an oscillator) through filters into a gain that tick() sets.
  function loops() {
    // the stick shaker's motor: a rattle at about 18 Hz
    L.shaker = { g: gain(), am: gain(0), lfo: ac.createOscillator() };
    L.shaker.lfo.type = 'square'; L.shaker.lfo.frequency.value = 18;
    L.shaker.lfo.connect(L.shaker.am.gain); L.shaker.lfo.start();
    src().connect(filt('bandpass', 420, 1.5)).connect(L.shaker.am).connect(L.shaker.g).connect(fxBus);
  }
  const T = (param, v, tau = 0.08) => param.setTargetAtTime(Number.isFinite(v) ? v : 0, ac.currentTime, tau);
  // a recording: the AudioBuffer once it's in (null until then, or if it failed)
  function rec(url) {
    const b = bufs.get(url);
    if (b instanceof AudioBuffer) return b;
    if (!bufs.has(url)) {
      bufs.set(url, fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))).then((x) => ac.decodeAudioData(x))
        .then((x) => { bufs.set(url, x); return x; }, () => { bufs.set(url, null); return null; }));
    }
    return null;
  }
  // R: the real loops playing ({ g, src, url }), by name; set once a flight starts (realSet)
  const R = {};
  function realLoop(name, url, to = fxBus) {
    if (R[name] && R[name].url === url) return;
    if (R[name]) { try { R[name].src.stop(); } catch (e) { /* */ } R[name].g.disconnect(); }
    const r = R[name] = { url, g: gain(0), src: null };
    r.g.connect(to);
    const go = (b) => { if (!b || R[name] !== r) return; const s0 = ac.createBufferSource(); s0.buffer = b; s0.loop = true; s0.connect(r.g); s0.start(0, Math.random() * b.duration); r.src = s0; };
    const b = rec(url);
    if (b) go(b); else Promise.resolve(bufs.get(url)).then(go);
  }
  const has = (name) => !!(R[name] && R[name].src);
  function realSet(type, sp) {
    const bed = BEDS[bedOf(type, sp)];
    for (const part of ['idle', 'power', 'cruise']) {
      const [set, as] = bed[part].split(':');
      realLoop('bed-' + part, `${REAL}bed/${set}-${as || part}.wav`, bedBus);
    }
    const pt = partsOf(type, sp);
    if (pt.flaps) realLoop('flaps', `${REAL}fx/${pt.flaps}.wav`); else if (R.flaps) { T(R.flaps.g.gain, 0); }
    for (const [n, f] of [['apu', 'apu'], ['scrape', 'scrape'], ['fire', 'fire']]) realLoop(n, `${REAL}fx/${f}.wav`);
    parts = pt;
    for (const f of ['touchdown.mp3', 'chime.mp3', 'creak-1.mp3', 'creak-2.mp3', 'creak-3.mp3', 'tear-1.mp3', 'tear-2.mp3', 'tear-3.mp3']) rec(REAL + 'fx/' + f);
    if (pt.gear) rec(`${REAL}fx/${pt.gear}.mp3`);
  }
  let parts = {}, bedBus = null;
  // a real one-shot: false if it isn't in (yet)
  function shot(file, v = 1, to = fxBus, rate = 1) {
    const b = rec(REAL + 'fx/' + file);
    if (!b) return false;
    const s0 = ac.createBufferSource(), g = gain(v);
    s0.buffer = b; s0.playbackRate.value = rate; s0.connect(g).connect(to); s0.start();
    note('rec ' + file);
    return true;
  }

  // ---------- one-shot sounds (all recorded: nothing until one is in) ----------
  // a burst of noise through a filter, with an envelope (the warning tones' clacker)
  function burst({ type = 'lowpass', f = 1000, f1 = null, q = 0.7, a = 0.005, d = 0.3, v = 0.5, rate = 1, at = 0, to = fxBus }) {
    const t = ac.currentTime + 0.01 + at;
    const b = ac.createBufferSource(); b.buffer = noise; b.playbackRate.value = rate;
    const fl = filt(type, f, q), g = gain(0);
    if (f1) fl.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + a + d);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(0.0008, t + a + d);
    b.connect(fl).connect(g).connect(to);
    b.start(t, Math.random() * 5); b.stop(t + a + d + 0.05);
  }
  function osc({ type = 'sine', f = 440, f1 = null, a = 0.005, d = 0.3, hold = 0, v = 0.3, at = 0, to = spk, curve = 'exp' }) {
    const t = ac.currentTime + 0.01 + at;
    const o = ac.createOscillator(), g = gain(0);
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + a + hold + d);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + a);
    if (hold) g.gain.setValueAtTime(v, t + a + hold);
    if (curve === 'exp') g.gain.exponentialRampToValueAtTime(0.0008, t + a + hold + d);
    else g.gain.linearRampToValueAtTime(0, t + a + hold + d);
    o.connect(g).connect(to);
    o.start(t); o.stop(t + a + hold + d + 0.05);
  }
  const fx = {
    // a heavy part going: the long tearing of metal (size 0.3 … 1.5; girders for a wing, aluminium for the smaller parts)
    tear(size = 1) {
      if (shot(size > 1 ? (Math.random() < 0.5 ? 'tear-1.mp3' : 'tear-2.mp3') : 'tear-3.mp3', 1.4 * Math.min(1.2, size + 0.3), fxBus, size > 1 ? 0.8 : 1)) note('tear');
    },
    // metal groaning under load (louder the more it's overstressed)
    creak(k = 1) {
      if (shot(`creak-${1 + Math.floor(Math.random() * 3)}.mp3`, 0.9 * k, fxBus, 0.7 + 0.5 * Math.random())) note('creak');
    },
    // the wheels meeting the runway, as hard as the landing
    thump(fpm) {
      shot('touchdown.mp3', 0.5 + 0.6 * clamp(fpm / 600, 0.15, 1.6), bedBus);
      note('touchdown');
    },
    // the impact: the wreckage tearing
    crash() {
      shot('tear-1.mp3', 1.6, fxBus, 0.7);
      shot('tear-2.mp3', 1.4, fxBus, 0.8);
      note('crash');
    },
  };
  // the warning tones, through the loudspeaker
  const tones = {
    chime() { osc({ f: 1100, d: 0.16, v: 0.25 }); osc({ f: 2200, d: 0.1, v: 0.06 }); }, // (one of the CRC's)
    crc() { for (let i = 0; i < 3; i++) { osc({ f: 1100, d: 0.14, v: 0.25, at: i * 0.17 }); osc({ f: 2200, d: 0.08, v: 0.06, at: i * 0.17 }); } note('crc'); },
    cricket() { for (let i = 0; i < 3; i++) { osc({ type: 'square', f: 3800, hold: 0.07, d: 0.01, v: 0.08, at: i * 0.12, curve: 'lin' }); } note('cricket'); },
    whoop(at = 0) { osc({ type: 'triangle', f: 360, f1: 1250, a: 0.02, hold: 0.22, d: 0.05, v: 0.3, at, curve: 'lin' }); note('whoop'); },
    clacker() { for (let i = 0; i < 4; i++) { burst({ type: 'bandpass', f: 1600, q: 5, a: 0.001, d: 0.03, v: 0.8, at: i * 0.125, to: spk }); } note('clacker'); },
    bell() { for (const [f, v] of [[700, 0.22], [1680, 0.12], [2810, 0.07], [3930, 0.04]]) for (let i = 0; i < 9; i++) osc({ f, d: 0.07, v, at: i * 0.055 }); note('bell'); },
    beeper() { for (let i = 0; i < 3; i++) osc({ type: 'square', f: 1000, hold: 0.09, d: 0.01, v: 0.06, at: i * 0.16, curve: 'lin' }); note('beeper'); },
    gong() { osc({ f: 520, d: 1.1, v: 0.3 }); osc({ f: 1310, d: 0.6, v: 0.1 }); note('gong'); },
    horn() { for (let i = 0; i < 2; i++) { osc({ type: 'sawtooth', f: 440, hold: 0.22, d: 0.02, v: 0.06, at: i * 0.45, curve: 'lin' }); osc({ type: 'sawtooth', f: 554, hold: 0.22, d: 0.02, v: 0.05, at: i * 0.45, curve: 'lin' }); } note('horn'); },
    wailer() {
      const t = ac.currentTime + 0.01, o = ac.createOscillator(), g = gain(0), lfo = ac.createOscillator(), dep = gain(320);
      o.type = 'triangle'; o.frequency.value = 900; lfo.frequency.value = 3.2;
      lfo.connect(dep).connect(o.frequency);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 0.03); g.gain.setValueAtTime(0.22, t + 1.5); g.gain.linearRampToValueAtTime(0, t + 1.6);
      o.connect(g).connect(spk); o.start(t); lfo.start(t); o.stop(t + 1.7); lfo.stop(t + 1.7);
      note('wailer');
    },
    cavalry() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => osc({ type: 'square', f, hold: 0.09, d: 0.02, v: 0.06, at: i * 0.13, curve: 'lin' })); note('cavalry'); },
  };

  // ---------- the voice ----------
  function load(key) {
    const id = `real/${key}`;
    if (bufs.has(id)) return bufs.get(id);
    const p = fetch(`${REAL}gpws/${key}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
      .then((b) => ac.decodeAudioData(b)).then((b) => { bufs.set(id, b); return b; }, () => { bufs.set(id, null); return null; });
    bufs.set(id, p);
    return p;
  }
  function preload(fam) {
    if (FAM[fam] && FAM[fam].voice && ac) for (const k of REAL_GPWS) load(k);
  }
  let cur = null; // { key, prio, src, ends }
  const lastEnd = {};
  let pending = []; // [{ key, prio, at }]: one-shot words waiting for the voice
  const voiceOf = (key) => (FAM[fam].voice && REAL_GPWS.has(key) ? 'real' : null);
  // Says key now (cutting in on anything less urgent). Returns whether it plays.
  function play(key, prio) {
    const v = voiceOf(key);
    if (!v) return false;
    const b = bufs.get(`${v}/${key}`);
    if (!(b instanceof AudioBuffer)) { if (!bufs.has(`${v}/${key}`)) load(key); return false; }
    if (cur && cur.ends > ac.currentTime) { if (prio >= cur.prio) return false; try { cur.src.stop(); } catch (e) { /* */ } }
    let at = ac.currentTime + 0.02;
    if (key === 'pullup' && FAM[fam].whoop) { tones.whoop(0); tones.whoop(0.36); at += 0.74; }
    const s0 = ac.createBufferSource(); s0.buffer = b; s0.connect(spk); s0.start(at);
    cur = { key, prio, src: s0, ends: at + b.duration };
    s0.onended = () => { lastEnd[key] = ac.currentTime; if (cur && cur.src === s0) cur = null; };
    note('say ' + key);
    return true;
  }
  function silence() { if (cur) { try { cur.src.stop(); } catch (e) { /* */ } cur = null; } pending = []; }

  // src/pilot.js speak(text): said if there is a real recording of it, else nothing is heard.
  function say(text) {
    if (!FG.sound || !FG.sound.on || !ready()) return false;
    const t = String(text).trim().toLowerCase();
    const key = SAY[t];
    if (!key || !voiceOf(key)) return true;
    if (performance.now() - (said[key] || 0) < 1500) return true; // (two parts calling the same: once)
    said[key] = performance.now();
    pending.push({ key, prio: /^a\d/.test(key) || key === 'minimum' || key === 'hundredAbove' || key === 'retard' ? 6.5 : 4, at: performance.now() });
    return true;
  }
  const said = {};

  // ---------- each tick ----------
  let fam = 'airbus', prev = null, startAt = null, stallT = 0, ovsT = 0, cfgT = 0, mwT = 0, mwSeen = '', creakT = 0, bankT = 0;
  function ready() {
    if (!FG.sound || !FG.sound.on) return false;
    if (!ac && !build()) return false;
    return true;
  }
  function tick() {
    const P = FG.pilot, s = P && P.state;
    if (!s || !s.active || s.loading || !FG.sound || !FG.sound.on) { if (ac) { T(out.gain, 0, 0.1); silence(); } prev = null; return; }
    if (!ready()) return;
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    if (s.startAt !== startAt) { startAt = s.startAt; fam = familyOf(s.spec); preload(fam); prev = null; silence(); realSet(s.type, s.spec); stallT = ovsT = cfgT = mwT = creakT = bankT = 0; mwSeen = ''; }
    const idle = s.paused || s.menu || s.quiet; // (quiet: a replay running fast, or just moved to another moment)
    if (s.quiet) prev = null;
    T(out.gain, idle ? 0 : 0.9 * (FG.sound.volume ?? 0.6), 0.1);
    if (idle) { silence(); return; }
    const F = FAM[fam], sp = s.spec, now = performance.now(), dt = 0.05;
    const inside = s.cam === 'cockpit';
    T(fxTone.frequency, inside ? 1800 : 12000, 0.2);
    const Q5 = inside && FG.a350sys && FG.a350sys.on ? FG.a350sys : null; // (AUX on the A350's radio panels: the warnings quieter, never silent)
    T(spk.gain, (inside ? 0.9 : 0.45) * (Q5 ? 0.25 + 0.75 * Q5.volume('AUX') : 1), 0.2);
    const kt = s.crashed ? 0 : (P.api && P.api.ias ? P.api.ias() : s.V / KT);
    const q = (kt / 250) ** 2; // (the dynamic pressure, about 1 at 250 kt)
    const air = !s.onGround && !s.crashed;

    const n1 = s.crashed ? 0 : (s.n1 || []).reduce((a, b) => a + b, 0) / Math.max(1, (s.n1 || []).length);
    const k1 = clamp(n1 / 100, 0, 1.1), prop = sp.engine === 'prop' || sp.engine === 'piston';
    // the inside as recorded in the real aircraft: idle, take-off power and cruise loops, mixed by the engines'
    // power and the speed (outside, in the chase camera, quieter)
    const sm = (a, b, x) => clamp((x - a) / (b - a), 0, 1);
    const engRun = s.crashed ? 0 : sm(5, 18, n1);
    const wPow = sm(0.55, 0.9, k1) * (1 - sm(190, 280, kt));
    const wCru = sm(120, 240, kt) * (1 - 0.7 * wPow) * engRun;
    const wIdle = (1 - sm(0.45, 0.75, k1)) * (1 - wCru) * engRun;
    const bedK = (inside ? 1 : 0.35) * (s.crashed ? 0 : 1);
    if (R['bed-idle']) T(R['bed-idle'].g.gain, 0.55 * wIdle * bedK, 0.4);
    if (R['bed-power']) T(R['bed-power'].g.gain, (0.25 + 0.75 * k1) * wPow * bedK, 0.4);
    if (R['bed-cruise']) T(R['bed-cruise'].g.gain, (0.5 + 0.3 * clamp(q, 0, 1.5)) * wCru * bedK, 0.6);
    // the flaps running (the types that have a recording of theirs)
    const flapMoving = !s.crashed && Math.abs(s.conf - s.flapPos) > 0.002;
    if (R.flaps) T(R.flaps.g.gain, flapMoving && parts.flaps && has('flaps') ? (inside ? 1.1 : 0.7) : 0, 0.25);
    // the APU running on the ground (src/systems.js)
    const apu = FG.systems && FG.systems.S && FG.systems.S.apu;
    if (R.apu) T(R.apu.g.gain, apu && apu.avail && !s.crashed ? (inside ? 0.12 : 0.35) * (s.onGround ? 1 : 0.5) : 0, 0.8);
    // scraping metal: a wing on the ground, the wreck sliding
    const slide = s.crashed && s.wreck ? clamp(s.wreck.v / 40, 0, 1.2) : 0;
    const scr = Math.max(s.scrape > 0 && !s.crashed ? clamp(kt / 100, 0.3, 1.2) : 0, slide);
    if (R.scrape) T(R.scrape.g.gain, 1.2 * scr, 0.05);
    // fire: a burning wing, a burning wreck
    const pose = P.pose ? P.pose() : null;
    const fw = pose && pose.fire ? Math.max(...(pose.fire.wing || [0]), ...(pose.fire.eng || []).map((f) => f * 0.45), (pose.fire.apu || 0) * 0.3, pose.fire.slide || 0) : 0;
    const burnt = s.burnAt == null ? Infinity : (P.clock ? P.clock(now) : now) - s.burnAt; // (a replay: by its own clock)
    const burning = burnt < 240000 ? clamp(1 - burnt / 240000, 0.3, 1) : 0;
    const fire = Math.max(fw, burning);
    if (R.fire) T(R.fire.g.gain, 1.3 * fire, 0.3);

    // the events since the last tick
    const d = s.dmg || {};
    const cur0 = { cut0: (d.cut || [])[0] || 0, cut1: (d.cut || [])[1] || 0, elev: d.elev || 0, rud: d.rud || 0, crashed: !!s.crashed,
      touch: s.touch ? s.touch.at : 0, gearDown: s.gearDown, gearUp: s.gear < 0.002, gearDn: s.gear > 0.998, conf: s.conf, flapAt: !flapMoving && !s.crashed,
      body: (d.body || []).join(','), gone: !!s.gone };
    if (prev) {
      for (const k of ['cut0', 'cut1']) if (cur0[k] && cur0[k] !== prev[k]) fx.tear(cur0[k] <= 0.55 ? 1.4 : 0.6); // (a wing: 0.5 of the span, a tip: 0.8)
      if (cur0.elev === 2 && prev.elev !== 2) fx.tear(0.6);
      if (cur0.rud && !prev.rud) fx.tear(0.5);
      if (cur0.crashed && !prev.crashed) {
        silence();
        fx.crash();
      }
      if (cur0.touch && cur0.touch !== prev.touch && !s.crashed) fx.thump(Math.abs(s.touch.fpm || 200));
      // (the gear coming down, as recorded in a real A350 or a small aircraft)
      if (cur0.gearDown && !prev.gearDown && sp.gear !== 'fixed' && !s.crashed && parts.gear) shot(parts.gear + '.mp3', inside ? 1.2 : 0.8);
    }
    prev = cur0;
    if (s.crashed) { stopWarnings(); return; }

    // creaking under load: from 85 % of the limit load (or pushing past -0.6 g), more often and louder towards the break
    const over = sp.gLimit ? Math.max((s.load || 1) / sp.gLimit, -(s.load || 0) / 1) : 0;
    if (air && over > 0.85) {
      creakT -= dt;
      if (creakT <= 0) { fx.creak(clamp((over - 0.75) * 2, 0.3, 1.5)); creakT = 0.15 + Math.random() * 0.9 / Math.max(1, (over - 0.85) * 8); }
    }

    // the warnings, as this family sounds them
    const W = (s.warn || []).map((x) => x[0]);
    const hasW = (re) => W.some((t) => re.test(t));
    const stall = hasW(/^(STALL|STICK SHAKER)/);
    T(L.shaker.g.gain, stall && F.stall === 'shaker' ? 0.35 : 0, 0.03);
    if (stall && F.stall === 'cricket') { stallT -= dt; if (stallT <= 0) { tones.cricket(); stallT = 1.1; } }
    if (stall && F.stall === 'cricket') want('stall', 1, 0.4); // (Airbus: "stall, stall"; the others shake the stick)
    if (!stall) stallT = 0;
    const ovs = hasW(/^OVERSPEED/) ? 'overspeed' : hasW(/^(FLAP|GEAR) SPEED/) ? 'vfe' : null;
    const ovTone = ovs && F[ovs];
    if (ovTone) { ovsT -= dt; if (ovsT <= 0) { tones[ovTone](); ovsT = ovTone === 'clacker' ? 0.5 : 0.62; } } else ovsT = 0;
    if (hasW(/^CONFIG:/) && F.config) { cfgT -= dt; if (cfgT <= 0) { tones[F.config](); cfgT = F.config === 'horn' ? 0.9 : 0.62; } } else cfgT = 0;
    // damage: the master warning for a few seconds when something new goes
    const dmg = W.filter((t) => /LOST|F\/CTL|OUT OF CONTROL|OVERSTRESS/.test(t)).join('|');
    if (dmg && dmg !== mwSeen && F.master) mwT = 4;
    mwSeen = dmg;
    if (mwT > 0) { const b = mwT; mwT -= dt; const per = F.master === 'gong' ? 1.2 : 0.62; if (Math.floor(b / per) !== Math.floor(mwT / per) || b === 4) tones[F.master](); }
    // the GPWS: its modes, the bank angle, then the callouts waiting
    if (F.voice) {
      for (const [re, prio, key, gap] of MODES) if (hasW(re)) want(key, prio, gap);
    }
    pending = pending.filter((p) => now - p.at < 2500);
    for (const p of pending) wants.push(p);
    resolve();
  }
  let wants = [];
  function want(key, prio, gap) {
    if (ac.currentTime - (lastEnd[key] ?? -99) < gap) return;
    wants.push({ key, prio });
  }
  function resolve() {
    if (wants.length) {
      wants.sort((a, b) => a.prio - b.prio);
      const w = wants[0];
      if (play(w.key, w.prio)) pending = pending.filter((p) => p.key !== w.key);
    }
    wants = [];
  }
  function stopWarnings() { T(L.shaker.g.gain, 0, 0.05); }
  setInterval(() => { try { tick(); } catch (e) { console.warn('cocksnd', e); } }, 50);

  // ---------- for the other parts ----------
  // the fire bell and the autopilot's disconnect, as this family has them (src/systems.js, src/fmgc.js): true if
  // played here (else they play their Airbus tones)
  function ours(kind) {
    const s = FG.pilot && FG.pilot.state;
    if (!s || !s.active || !ready()) return false;
    const t = FAM[familyOf(s.spec)][kind];
    if (!t || t === 'crc' || t === 'cavalry') return false;
    tones[t]();
    return true;
  }
  FG.cocksnd = {
    say,
    cabin: () => { const s = FG.pilot && FG.pilot.state; return !!(s && s.active && ready() && familyOf(s.spec) === 'airbus' && shot('chime.mp3', 0.6, spk)); }, // (the real A320 chime)
    bell: () => ours('fire'), // (the fire warning, once round)
    apOff: () => ours('ap'),
    familyOf, get family() { return fam; },
    get real() { return Object.fromEntries(Object.entries(R).map(([k, r]) => [k, { on: !!r.src, g: Math.round(r.g.gain.value * 1000) / 1000 }])); }, // (the real loops: loaded, how loud)
    tones, fx, log,
    level() { // (the loudness now, 0 … 1: tests run muted)
      if (!meter) return 0;
      const a = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(a);
      let e = 0; for (const x of a) e += x * x; return Math.sqrt(e / a.length);
    },
    get ctx() { return ac; },
  };
})();

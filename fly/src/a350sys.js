// What the A350's own buttons do (FG.a350sys), plugged into src/systems.js: every control of src/a350panels.js that the
// A320's panels have nothing for. The A380 shares the flight deck, so it has all of this too.
//
// A control is one line of D below: its name (the plate's: 'ovh.fctl.prim-1'), what kind it is, where it rests, its two
// lights, what it says when the pointer is on it. What it does follows in step(), warnings(), cautions() ... from where
// the switches stand (val('ovh.fctl.prim-1')), or in its `act`. Where they stand is S.a35.v: checkpoints keep it.
//   latch  stays in or out (off(): normally in, OFF lit when it is out; on(): normally out)
//   once   can't be taken back in flight (an oil drive or a pump disconnected)
//   push   only while it is pressed: does its `act`
//   sel    a selector, tog a toggle (its first position up), dim a knob (0 … 1), wheel turned without end
//
//   - ELEC: two generators an engine with their drives, four batteries, BUS TIE, the AC buses and the captain's screens'
//     feed (AC ESS FEED), what the generators carry (GALLEY, PAX PWR ...): one alone is overloaded with everything on;
//   - HYD: green and yellow, a pump of each on both engines, two electric pumps each; the RAT gives green. Without both
//     the flight controls go on with their own electric actuators, in alternate law;
//   - F/CTL: three PRIMs and three SECs. No PRIM: direct law. Nothing at all: a thin backup;
//   - FUEL: a second cross-feed, jettison, refuelling on the ground; AIR: the zones' temperatures, hot air, cross-bleed,
//     ram air, the cabin's altitude by hand; CARGO: temperatures, isolation, fires and the two bottles; VENT: the
//     avionics' cooling and smoke; the windows' heat (without it they mist up);
//   - the breakers over the pilots' heads, the calls, the voice recorder, the radio panels' HF and phone, the ECAM's
//     marker and pages, the emergency descent, the weather radar, the brakes' accumulator and fans, trims, the cockpit
//     door, the printer, the mailbox, the standby instruments, the lamps.
// The Rust app has the same (its src/a350sys.rs): change both.
(function () {
  'use strict';
  const P = FG.pilot, SYS = FG.systems;
  if (!P) return;
  const A = P.api || {}, s = P.state; // (without either, tools/export_a350_panels.mjs: only what the controls are)
  const { KT, FT, DEG } = A;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const near = (a, b, dt, tau) => a + (b - a) * (1 - Math.exp(-dt / tau));
  const is = (type = s.type) => /^A35|^A38/i.test(type || '');
  let S = null, X = null, blink = 0; // (systems.js's state, this one's part of it; seconds, for lights that flash)
  const ready = () => !!(X && s.active && is() && SYS.ready());
  const four = () => !!S && S.eng.length > 2;
  const air = () => !s.onGround, altFt = () => s.h / FT, parked = () => s.onGround && s.V < KT;
  const say = (t, lvl = 'info', ms = 3500) => A.say(t, lvl, ms);
  const voice = (t) => { if (FG.sound && FG.sound.on) A.speak(t); };
  const heard = () => !!(FG.sound && FG.sound.on);
  const SIDE = ['CAPT', 'F/O'];

  // ---------- the controls ----------
  const D = {};
  const val = (id) => { const d = D[id]; return !d ? 0 : d.get ? d.get() : X && X.v[id] !== undefined ? X.v[id] : d.rest; };
  const put = (id, v) => { const d = D[id]; if (d.put) d.put(v); else X.v[id] = v; };
  const def = (k, rest) => (id, tip, o = {}) => { D[id] = { k, rest, tip, ...o }; };
  const off = (id, tip, o = {}) => def('latch', 1)(id, tip, { bot: ['OFF', 'white'], ...o });
  const on = (id, tip, o = {}) => def('latch', 0)(id, tip, { bot: ['ON', 'blue'], ...o });
  const once = (id, tip, o = {}) => def('once', 0)(id, tip, { bot: ['DISC', 'amber'], ...o });
  const push = (id, tip, act, o = {}) => def('push', 0)(id, tip, { act, ...o });
  const sel = (id, tip, opts, rest, o = {}) => def('sel', rest)(id, tip, { opts, ...o });
  const tog = (id, tip, opts, rest, o = {}) => def('tog', rest)(id, tip, { opts, ...o });
  const dim = (id, tip, rest = 0.7, o = {}) => def('dim', rest)(id, tip, o);
  const wheel = (id, tip, act, o = {}) => def('wheel', 0)(id, tip, { act, ...o });
  // something that goes on for a while after a push (a test, a spray): the seconds left
  const T = (k) => (X && X.t[k]) || 0, start = (k, secs) => { X.t[k] = secs; };

  // ----- the breakers: in, or pulled (what they feed is dead; push again: reset) -----
  const cb = (id, what) => def('latch', 1)(id, `${what} (click: pull the breaker; again: reset it)`, { bot: ['', 'blue'],
    act: (v) => { SYS.note(`Breaker ${id.split('.').pop().replace(/^cb-/, '').toUpperCase()} ${v ? 'reset' : 'pulled'}`); if (v) X.boot[id] = 5; } });
  const cbOk = (k) => { const id = CB[k]; return val(id) === 1 && !(X.boot[id] > 0); };
  const CB = {};
  const addCb = (k, id, what) => { CB[k] = id; cb(id, what); };
  addCb('elec1', 'ovh.cb-l.elec-1', 'ELEC 1: generator 1A\'s control'); addCb('elec2', 'ovh.cb-l.elec-2', 'ELEC 2: generator 1B\'s control');
  addCb('elec3', 'ovh.cb-r.elec-3', 'ELEC 3: generator 2A\'s control'); addCb('elec4', 'ovh.cb-r.elec-4', 'ELEC 4: generator 2B\'s control');
  addCb('hyd1', 'ovh.cb-l.hyd-1', 'HYD 1: the green pumps\' control'); addCb('hyd2', 'ovh.cb-r.hyd-2', 'HYD 2: the yellow pumps\' control');
  addCb('fuel1', 'ovh.cb-l.fuel-1', 'FUEL 1: the left pumps'); addCb('fuel2', 'ovh.cb-r.fuel-2', 'FUEL 2: the right pumps');
  addCb('air1', 'ovh.cb-l.air-1', 'AIR 1: pack 1\'s controller'); addCb('air2', 'ovh.cb-r.air-2', 'AIR 2: pack 2\'s controller');
  addCb('nav1', 'ovh.cb-l.nav-1', 'NAV 1: flight management 1 and landing receiver 1'); addCb('nav2', 'ovh.cb-r.nav-2', 'NAV 2: flight management 2 and landing receiver 2');
  addCb('com1', 'ovh.cb-l.com-1', 'COM 1: VHF 1'); addCb('com2', 'ovh.cb-r.cb-com-2', 'COM 2: VHF 2');
  addCb('surv1', 'ovh.cb-l.surv-1', 'SURV 1: the transponder and TCAS'); addCb('surv2', 'ovh.cb-r.cb-surv-2', 'SURV 2: the weather radar and the terrain warnings');
  addCb('fcgc', 'ovh.cb-r.cb-fcgc', 'FCGC: the autopilot\'s computers'); addCb('cds', 'ovh.cb-r.cb-cds', 'CDS: the two screens in the middle'); addCb('ois', 'ovh.cb-r.cb-ois', 'OIS: both information screens');
  [['ovh.capt-pwr', 0], ['ovh.fo-pwr', 1]].forEach(([g, i]) => {
    addCb(`ois${i}`, `${g}.ois`, `${SIDE[i]} OIS power: this pilot's information screen`); addCb(`hud${i}`, `${g}.hud`, `${SIDE[i]} HUD power: the head-up display over the glareshield`);
    addCb(`efb${i}`, `${g}.efb`, `${SIDE[i]} EFB power: the tablet`); addCb(`rmp${i}`, `${g}.rmp-${i + 1}`, `RMP ${i + 1} power: this radio panel`);
    addCb(`pc${i}`, `${g}.pc-pwr`, `${SIDE[i]} PC PWR: charges the tablet`);
  });

  // ----- the cabin -----
  off('ovh.cabin.pax-sys', 'PAX PWR SPLY: the passengers\' sockets and screens (off: less for the generators to carry)', { act: (v) => cabin(v ? 'The screens are back on.' : 'The passengers ask why their screens went dark.') });
  off('ovh.cabin.commercial', 'LANDSCAPE CAMERA: the picture from the fin on the passengers\' screens and on VIDEO');
  off('ovh.cabin.galley', 'PAX INFO: the moving map and the flight\'s news in the cabin', { act: (v) => { if (v) announce(infoText()); } });
  on('ovh.cabin.pax-seats', 'MOBILE TEL: phones and the internet in the cabin, above 10 000 ft', { top: ['INHIB', 'amber', () => val('ovh.cabin.pax-seats') && !mobile()] });
  push('ovh.cabin.cab-lt', 'LAVATORY: a smoke warning from a lavatory; push: test it, or reset it', () => { if (X.lav > 0) { X.lav = 0; cabin('It was a cigarette. It is out.'); } else { start('lav', 3); SYS.snd.caution(); } }, { top: ['SMOKE', 'amber', () => X.lav > 0 || T('lav') > 0], bot: ['RESET', 'white'], lit: () => X.lav > 0 });

  // ----- the flight controls' computers -----
  const PRIM = ['ovh.fctl.prim-1', 'ovh.fctl-r.prim-2', 'ovh.fctl.prim-3'], SEC = ['ovh.fctl.sec-1', 'ovh.fctl-r.sec-2', 'ovh.fctl.sec-3'];
  PRIM.forEach((id, k) => off(id, `PRIM ${k + 1}: a primary flight control computer (without all three: direct law)`, { top: ['FAULT', 'amber', () => X.bad[`prim${k + 1}`]], act: (v) => { if (v) X.bad[`prim${k + 1}`] = 0; } }));
  SEC.forEach((id, k) => off(id, `SEC ${k + 1}: a secondary flight control computer (each has a share of the spoilers)`, { top: ['FAULT', 'amber', () => X.bad[`sec${k + 1}`]], act: (v) => { if (v) X.bad[`sec${k + 1}`] = 0; } }));
  off('ovh.fctl-r.fcdc', 'FCDC: tells the screens what the flight controls do');
  const primOk = (k) => val(PRIM[k]) === 1 && !X.bad[`prim${k + 1}`], secOk = (k) => val(SEC[k]) === 1 && !X.bad[`sec${k + 1}`];
  const count = (f, n = 3) => { let c = 0; for (let k = 0; k < n; k++) if (f(k)) c++; return c; };

  // ----- the inertial references: off and on (the selector under each: OFF, NAV, ATT) -----
  for (const k of [0, 1, 2]) off(`ovh.adirs.ir-${k + 1}-fault`, `IR ${k + 1}: the inertial reference (off in the air it is lost: it aligns only on the ground)`, { get: () => (S && S.adirs.ir[k].mode !== 'OFF' ? 1 : 0), put: (v) => SYS.set('irMode', v ? 'NAV' : 'OFF', k),
    top: ['FAULT', 'amber', () => { const q = S.adirs.ir[k]; return q.align > 0 ? Math.floor(blink * 2) % 2 === 0 : q.mode === 'NAV' && !q.ok; }] });

  // ----- emergency power, evacuation, oxygen, the calls -----
  off('ovh.emer.emer-gen', 'EMER GEN: the generator on the ram air turbine (off: only its hydraulic pump)', { top: ['FAULT', 'amber', () => S.elec.rat && air() && A.ias() < 100] });
  on('ovh.emer.stby-inv', 'BUS ISOL: takes the cabin, the galleys and the cargo off the buses (against smoke)');
  push('ovh.emer.horn-off', 'HORN OFF: silences the evacuation horn', () => { S.misc.evacT = Math.max(S.misc.evacT, 20); X.horn = 0; }, { bot: ['', 'white'], lit: () => S.misc.evac && S.misc.evacT < 20 });
  on('ovh.emer.purs', 'CAPT & PURS: the purser may order the evacuation too (else only the captain)', { bot: ['', 'blue'] });
  off('ovh.oxy.passenger', 'PASSENGER oxygen: the supply to the masks in the cabin', { top: ['SYS ON', 'white', () => S.air.paxMasks] });
  on('ovh.oxy.flt-int', 'FLT INT: a headset plugged in outside: the mechanic hears the interphone on the ground', { bot: ['', 'blue'], act: (v) => { if (v && parked()) ground('Headset connected. Hello cockpit!'); } });
  push('ovh.oxy.tmr-reset', 'TMR RESET: after the masks are stowed again, sets the oxygen back', () => { if (S.air.cabAlt > 10000) { say('The cabin is still too high: the masks stay', 'amber'); return; } if (S.air.paxMasks) { S.air.paxMasks = 0; SYS.note('PAX OXY reset'); cabin('Masks stowed.'); } }, { bot: ['', 'blue'], lit: () => S.air.paxMasks });
  for (const [k, who] of [['fwd', 'forward galley'], ['mid', 'middle cabin'], ['aft', 'aft galley'], ['purs', 'purser'], ['rest', 'crew rest'], ['ckpt', 'cockpit door']]) push(`ovh.calls.${k}`, `Call: the ${who}`, () => callCabin(k), { bot: ['', 'blue'], lit: () => T(`call-${k}`) > 0 });
  push('ovh.calls.emer', 'EMER: the emergency call to every station', () => { for (let i = 0; i < 3; i++) setTimeout(SYS.snd.cabin, i * 650); start('call-emer', 8); cabin(`Emergency call. ${report('purs')}`, 'red'); }, { bot: ['', 'red'], lit: () => T('call-emer') > 0 });
  for (const [g, i] of [['ovh.wiper-l', 0], ['ovh.wiper-r', 1]]) push(`${g}.rain-rplnt`, `RAIN RPLNT: sprays the ${i ? 'first officer' : 'captain'}'s windshield; the rain runs off for two minutes`, () => { start(`rplnt${i}`, 120); SYS.tone([3200, 2600], 0.10, 0.02, 0.02, 'sawtooth'); }, { bot: ['', 'blue'], lit: () => T(`rplnt${i}`) > 0 });

  // ----- maintenance, the recorder -----
  for (const i of [0, 1]) on(`ovh.maint.fadec-${i + 1}`, `FADEC ${i + 1} GND PWR: the engines' computers live on the ground with the engine off`, { top: null });
  on('ovh.maint.hyd', 'HYD: leak measurement, on the ground: shuts the hydraulics off the flight controls', { may: () => s.onGround || tell('Leak measurement: only on the ground') });
  on('ovh.maint.avncs', 'AVNCS: runs the avionics\' cooling on the ground without an engine');
  push('ovh.maint.apu-test', 'APU TEST: checks the APU\'s fire loops, bottle, fuel and oil', () => { if (T('apu-test') > 0) return; start('apu-test', 6); say('APU TEST …', 'info', 5500); }, { top: ['FAULT', 'amber', () => T('apu-test') > 4 || X.apuTest === 2], bot: ['OK', 'green'], lit: () => T('apu-test') > 4 || X.apuTest === 1 });
  push('ovh.cvr.test', 'CVR TEST: a tone through the voice recorder', () => { start('cvr', 3); if (heard()) SYS.tone([600, 600, 600], 0.7, 0.1, 0.05); say('CVR TEST: OK', 'info', 3000); }, { bot: ['', 'green'], lit: () => T('cvr') > 0 });
  push('ovh.cvr.erase', 'CVR ERASE: wipes the voice recorder, parked with the brake set', () => { if (!parked() || !s.parking) { say('CVR ERASE: only parked, with the parking brake set', 'amber'); return; } start('erase', 3); SYS.note('Voice recorder erased'); say('Voice recorder erased', 'info'); }, { bot: ['', 'blue'], lit: () => T('erase') > 0 });

  // ----- hydraulics and fuel -----
  // (which pumps there are: the A350's engines each have a green and a yellow one, the A380's 1 and 2 green, 3 and 4 yellow)
  const NAME = { G: 'green', Y: 'yellow' };
  for (const k of ['G', 'Y']) for (let i = 0; i < 4; i++) {
    const n = NAME[k], id = `ovh.hyd-fuel.${n}-eng-${i + 1}`, disc = `ovh.hyd-fuel.${n}-disc-${i + 1}`;
    off(id, `${n.toUpperCase()} ENG ${i + 1} PUMP`, { get: () => (S && S.hyd.edp[k + i] ? 1 : 0), put: (v) => { S.hyd.edp[k + i] = v; }, top: ['FAULT', 'amber', () => S.eng[i] && S.eng[i].run === 1 && (val(disc) || S.hyd.p[k] < 1450)] });
    once(disc, `${n.toUpperCase()} ENG ${i + 1} PUMP DISC: takes the pump off its engine for good`, { act: () => SYS.note(`${n.toUpperCase()} ENG ${i + 1} pump disconnected`) });
  }
  for (const k of ['G', 'Y']) for (const p of ['A', 'B']) on(`ovh.elec-pumps.${NAME[k]}-${p.toLowerCase()}`, `${NAME[k].toUpperCase()} ELEC PUMP ${p}: pressure without an engine`, { get: () => (S && S.hyd.elecP[k + p] ? 1 : 0), put: (v) => { S.hyd.elecP[k + p] = v; }, top: ['FAULT', 'amber', () => S.hyd.elecP[k + p] && X.leak[k] > 0] });
  const hydOk = (k) => cbOk(k === 'G' ? 'hyd1' : 'hyd2') && !(X.leak[k] >= 1);
  on('ovh.hyd-fuel.x-feed-2', 'X FEED 2: the second cross-feed valve: either wing feeds either engine', { top: ['OPEN', 'green', () => val('ovh.hyd-fuel.x-feed-2')], act: (v) => { S.fuel.xfeed2 = v; } });
  on('ovh.hyd-fuel.jettison', 'JETTISON: fuel overboard, down to what an hour needs (in the air; again: stop)', { top: ['FLOW', 'green', () => X.jet > 0], may: (v) => !v || air() || tell('JETTISON: only in the air'), act: (v) => { SYS.note(v ? 'Fuel jettison' : 'Jettison stopped'); } });
  on('ovh.hyd-fuel.ctr-feed-r', 'CTR FEED: the right centre pump by hand (it runs without an engine too)', { bot: ['MAN', 'white'], act: (v) => { S.fuel.modeSelR = v ? 'MAN' : 'AUTO'; } });
  on('ovh.vent.fuel-pnl', 'FUEL PNL: fuel aboard, parked: fills the tanks until you switch it off', { top: ['FILL', 'green', () => X.fill > 0], may: (v) => !v || parked() || tell('Refuelling: only parked') });

  // ----- electrics -----
  const GENS = [[0, 'A', '1a', 'elec1'], [0, 'B', '1b', 'elec2'], [1, 'A', '2a', 'elec3'], [1, 'B', '2b', 'elec4']];
  // (the generators of the aircraft flown: engine, which of its two, name, breaker)
  const gens = () => (four() ? S.eng.map((e, i) => [i, 'A', String(i + 1), `elec${i + 1}`]) : GENS);
  const genSw = (i, ab) => (ab === 'A' ? S.elec.gen : S.elec.genB)[i], drive = (n) => !val(`ovh.elec-air.drive-gen-${n}`);
  const genLive = ([i, ab, n, br]) => !!(S.eng[i] && S.eng[i].run === 1 && genSw(i, ab) && drive(n) && cbOk(br) && !(n === '1a' && !S.elec.gen1Line));
  for (const [i, ab, n] of GENS) off(`ovh.elec-air.gen-${n}`, `GEN ${n.toUpperCase()}: a generator of engine ${i + 1}`, { get: () => (S && genSw(i, ab) ? 1 : 0), put: (v) => { (ab === 'A' ? S.elec.gen : S.elec.genB)[i] = v; }, top: ['FAULT', 'amber', () => S.eng[i].run === 1 && !genLive(GENS.find((g) => g[2] === n))] });
  for (const n of ['1a', '1b', '2a', '2b', '1', '2', '3', '4']) once(`ovh.elec-air.drive-gen-${n}`, `GEN ${n.toUpperCase()} DRIVE DISC: takes the generator off its engine for good`, { top: ['FAULT', 'amber', () => X.bad[`drive${n}`]], act: () => { X.bad[`drive${n}`] = 0; SYS.note(`GEN ${n.toUpperCase()} drive disconnected`); } });
  for (const i of [1, 2]) off(`ovh.elec-air.emer-${i}`, `EMER BAT ${i}: with it the batteries last longer`, { get: () => (S && S.elec.emerBat ? S.elec.emerBat[i - 1] : 1), put: (v) => { S.elec.emerBat[i - 1] = v; } });
  on('ovh.elec-air.ext-2', 'EXT 2: the second ground cart, parked', { top: ['AVAIL', 'green', () => parked() && !val('ovh.elec-air.ext-2')], may: (v) => !v || parked() || tell('EXT PWR: only parked on the ground') });
  off('ovh.elec-air.galley', 'GALLEY: the ovens and the coffee: the biggest load on the generators', { get: () => (S && S.elec.galley ? 1 : 0), put: (v) => { S.elec.galley = v; }, top: ['SHED', 'amber', () => X.shed] });
  off('ovh.elec-air.remote', 'REMOTE: the cargo hold\'s and the lavatories\' power');
  on('ovh.elec-air.ac-ess', 'AC ESS FEED: the captain\'s screens from bus 2 instead of bus 1', { bot: ['ALTN', 'white'], top: ['FAULT', 'amber', () => !essOk()] });
  off('ovh.elec-air.bus-1', 'BUS 1: the AC bus on the left (off: the captain\'s screens go dark until AC ESS FEED is ALTN)', { top: ['FAULT', 'amber', () => !S.elec.ac[0]] });
  off('ovh.elec-air.bus-2', 'BUS 2: the AC bus on the right (off: the first officer\'s screens go dark)', { top: ['FAULT', 'amber', () => !S.elec.ac[1]] });
  off('ovh.elec-air.tr-1', 'TR 1: makes the direct current: off, the batteries no longer charge');
  const essOk = () => S.elec.level === 'emer' || S.elec.level === 'bat' || (val('ovh.elec-air.ac-ess') ? S.elec.ac[1] : S.elec.ac[0]);

  // ----- air, temperatures, the cabin's altitude, the cargo hold, ventilation -----
  sel('ovh.elec-air.pack-flow', 'AIR FLOW: how much air the packs give (HI cools and heats faster and burns a little more)', ['LO', 'NORM', 'HI'], 1);
  const degrees = (v) => Math.round(18 + 12 * v), cargoDeg = (v) => Math.round(5 + 20 * v);
  dim('ovh.elec-air.ckpt', () => `CKPT TEMP: ${degrees(val('ovh.elec-air.ckpt'))} °C wanted, ${Math.round(X ? X.temp.ckpt : 22)} °C now`, 0.35);
  dim('ovh.elec-air.cabin', () => `CABIN TEMP: ${degrees(val('ovh.elec-air.cabin'))} °C wanted, ${Math.round(X ? X.temp.cab : 23)} °C now`, 0.4);
  sel('ovh.elec-air.x-bleed', 'X BLEED: joins the two engines\' air (CLOSE: each pack only from its own engine)', ['CLOSE', 'AUTO', 'OPEN'], 1);
  for (const i of [1, 2]) off(`ovh.elec-air.hot-air-${i}`, `HOT AIR ${i}: warms the ${i === 1 ? 'cockpit and the forward' : 'aft'} cabin`);
  off('ovh.elec-air.cab-fans', 'CAB FANS: mix the cabin\'s air (off against smoke)');
  on('ovh.elec-air.ram-air', 'RAM AIR: outside air into the cabin when no pack works, below 10 000 ft; clears smoke');
  on('ovh.lights.mode-sel', 'ALT MODE: MAN: the cabin\'s altitude as ALT TRGT says', { bot: ['MAN', 'white'], get: () => (S && S.air.altMode === 'MAN' ? 1 : 0), put: (v) => { S.air.altMode = v ? 'MAN' : 'AUTO'; S.air.altTrgt = trgtFt(val('ovh.lights.ldg-elev')); } });
  const trgtFt = (v) => Math.round((-1000 + 15000 * v) / 100) * 100;
  dim('ovh.lights.ldg-elev', () => `ALT TRGT: ${trgtFt(val('ovh.lights.ldg-elev'))} ft of cabin altitude (with ALT MODE at MAN)`, 0.4, { act: (v) => { S.air.altTrgt = trgtFt(v); } });
  on('ovh.lights.cab-alt', 'V/S MODE: MAN: the cabin climbs or sinks as V/S TRGT says', { bot: ['MAN', 'white'], get: () => (S && S.air.mode === 'MAN' ? 1 : 0), put: (v) => { S.air.mode = v ? 'MAN' : 'AUTO'; } });
  tog('ovh.lights.storm-lt', 'STORM: every light in the cockpit full on, against the lightning\'s glare', ['ON', 'OFF'], 1);
  for (const [h, n] of [['fwd', 'forward'], ['aft', 'aft']]) {
    dim(`ovh.cargo-air.${h}-temp`, () => `${h.toUpperCase()} TEMP: the ${n} hold: ${cargoDeg(val(`ovh.cargo-air.${h}-temp`))} °C wanted, ${Math.round(X ? X.temp[h] : 15)} °C now`, 0.5);
    on(`ovh.cargo-air.${h}-cool`, `${h.toUpperCase()} COOL: cold air into the ${n} hold (needs a pack)`);
    on(`ovh.cargo-smoke.${h}-agent`, `${h.toUpperCase()} CARGO: the first bottle into the ${n} hold`, { k: 'push', top: ['SMOKE', 'red', () => X.cargo[h] > 0 || S.test > 0], bot: ['AGENT', 'white'], lit: () => X.cargo[h] > 0 && X.bottle[0], act: () => bottle(0, h) });
  }
  for (const [h, n] of [['fwd', 'forward'], ['aft', 'aft'], ['bulk', 'bulk']]) off(`ovh.cargo-air.${h}-isol`, `${h.toUpperCase()} ISOL: the ${n} hold's air valves (OFF: shut, a fire in it starves)`);
  push('ovh.cargo-smoke.disch-1', 'DISCH: the second bottle, slowly, keeps a cargo fire down to the landing', () => bottle(1, X.cargo.aft > X.cargo.fwd ? 'aft' : 'fwd'), { top: ['LO PR', 'amber', () => !X.bottle[0]], bot: ['DISCH', 'amber'], lit: () => !X.bottle[1] });
  push('ovh.cargo-smoke.avncs', 'AVNCS SMOKE: smoke in the avionics bay; push: test the detector', () => { start('avncs-test', 3); SYS.snd.caution(); }, { top: ['SMOKE', 'amber', () => X.smoke > 0.05 || T('avncs-test') > 0], bot: ['TEST', 'white'], lit: () => T('avncs-test') > 0 });
  on('ovh.cargo-smoke.coolg', 'COOLG: OVRD: the avionics\' cooling at full', { bot: ['OVRD', 'white'], top: ['FAULT', 'amber', () => X.hot > 0.6] });
  on('ovh.cargo-smoke.extract', 'EXTRACT: OVRD: draws the avionics bay\'s air, and smoke, overboard', { bot: ['OVRD', 'white'] });
  off('ovh.cargo-smoke.cab-fans', 'CAB FANS: mix the cabin\'s air (off against smoke)', { get: () => val('ovh.elec-air.cab-fans'), put: (v) => put('ovh.elec-air.cab-fans', v) });
  on('ovh.vent.ovbd-vlv', 'VENT OVBD VLV: open: smoke goes overboard, the cabin\'s air with it', { bot: ['OPEN', 'white'] });
  off('ovh.vent.blower', 'VENT BLOWER: cools the avionics (off: they get hot, and a screen fails)', { top: ['FAULT', 'amber', () => X.hot > 0.6] });
  off('ovh.vent.window-ht', 'WINDOW HT: the windshields\' heating (off: they mist up in the cold)');

  // ----- the keyboards -----
  for (const i of [0, 1]) {
    const g = `ped.kccu-${i + 1}`, go = (k) => () => { if (FG.a350.run) FG.a350.run(k, i); };
    const page = (p) => () => { FG.a350.mfd[i] = FG.a350.mfd[i] === p ? 'FMS' : p; if (p === 'MAIL') for (const m of X.mail) m.ack = 1; };
    push(`${g}.note-pad`, 'NOTE PAD: a page for your own notes: type on this keyboard (again: back)', page('NOTE'), { bot: ['', 'green'], lit: () => FG.a350.mfd[i] === 'NOTE' });
    push(`${g}.mail-box`, 'MAILBOX: the messages from air traffic control and the airline (again: back)', page('MAIL'), { bot: ['', 'green'], lit: () => FG.a350.mfd[i] === 'MAIL' });
    push(`${g}.ois`, 'OIS: the next page of the information screen beside this pilot', () => { if (FG.a350.oisNext) FG.a350.oisNext(i); });
    push(`${g}.nd`, 'ND: the airport map on this pilot\'s ND, and back', () => { const n = nd(i); if (n) { if (n.range < 10) n.range = 10; else n.range = n.zoom || 1; } });
    push(`${g}.spare-1`, 'No name on the real one: here the flight\'s progress (PROG)', go('f:PROG'));
    push(`${g}.spare-2`, 'No name on the real one: here the fuel at the destination (FUEL PRED)', go('f:FUEL PRED'));
    [['pad-2', 'clears the last letter', 'k:CLR'], ['pad-3', 'the page before', 'f:←'], ['pad-4', 'the next page', 'f:→'], ['pad-5', 'up the page', 'f:↑'], ['pad-6', 'down the page', 'f:↓']].forEach(([k, t, what]) => push(`${g}.${k}`, `No name on the real one: here ${t}`, go(what)));
  }

  // ----- the radio panels: who hears you, how loud, HF and the phone -----
  const HF = ['HF1', 'HF2'], TEL = ['TEL1', 'TEL2'];
  for (const i of [0, 1, 2]) {
    const g = `ped.rmp-${i + 1}`, u = () => FG.a350.rmp[i];
    const call = (l, tip, act) => push(`${g}.call-${l.toLowerCase()}`, tip, () => { X.tx[i] = X.tx[i] === l ? null : l; if (X.tx[i] && act) act(); }, { bot: ['', 'green'], lit: () => X.tx[i] === l });
    for (const h of HF) call(h, `${h}: talk on ${h.replace('HF', 'HF ')}: the long-range radio, over the oceans`, () => { u().page = 'HF'; });
    for (const t of TEL) call(t, `${t}: the satellite phone: ${t === 'TEL1' ? 'the airline' : 'a doctor on call'}`, () => { u().page = 'TEL'; phone(t); });
    call('INT', 'INT: the interphone: the mechanic outside (FLT INT plugged in), or the crew', () => { if (parked() && val('ovh.oxy.flt-int')) ground(groundReport()); else cabin(report('purs')); });
    call('CAB', 'CAB: talk to the cabin crew', () => { SYS.snd.cabin(); cabin(report('purs')); });
    call('PA', 'PA: speak to the passengers', () => { announce(paText()); });
    for (const v of ['vhf1', 'vhf2', 'vhf3']) dim(`${g}.vol-${v}`, () => `${v.toUpperCase()}: how loud: ${Math.round(val(`${g}.vol-${v}`) * 100)} %`);
    for (const v of ['hf1', 'hf2', 'tel1', 'tel2', 'int', 'cab', 'pa']) dim(`${g}.vol-${v}`, () => `${v.toUpperCase()}: how loud: ${Math.round(val(`${g}.vol-${v}`) * 100)} %`);
    dim(`${g}.vol-voice`, () => `VOICE: how loud the navaid\'s Morse is: ${Math.round(val(`${g}.vol-voice`) * 100)} %`); dim(`${g}.vol-aux`, () => `AUX: how loud the warnings\' voice is here: ${Math.round(val(`${g}.vol-aux`) * 100)} %`);
    on(`${g}.voice`, 'VOICE: filters the navaid\'s Morse out', { bot: ['', 'green'] });
    sel(`${g}.navaid`, 'Which navaid\'s Morse you hear', ['ADF 1', 'ADF 2', 'LS', 'VOR 1', 'VOR 2', 'MKR'], 5, { act: () => { X.morseAt = 0; } });
    tog(`${g}.int-rad`, 'INT: talk on the interphone · RAD: talk on the radio picked (the tower says it again)', ['INT', '', 'RAD'], 1, { spring: true, act: (v) => { if (v === 0) { if (parked() && val('ovh.oxy.flt-int')) ground(groundReport()); else cabin(report('purs')); } else if (v === 2) transmit(i); } });
    dim(`${g}.brt`, 'BRT: this radio panel\'s screen', 0.8);
    push(`${g}.spare`, 'No name on the real one: here back to the VHF page', () => { u().page = 'VHF'; u().typed = ''; });
    on(`${g}.spare-2`, 'No name on the real one: here it mutes this panel', { bot: ['', 'green'] });
  }

  // ----- the ECAM's own panel -----
  for (const d of ['l', 'r']) {
    push(`ped.eng-ecam.check-${d}`, '✓: ticks the line the marker is on (a call, a decision: what no switch tells the ECAM), or opens it', () => tick());
    wheel(`ped.eng-ecam.scroll-${d}`, 'Moves the ECAM\'s marker up and down', (d2) => { X.ecam.at = Math.max(0, X.ecam.at - d2); X.ecam.t = 20; });
  }
  const page = (p) => () => { X.ecam.page = X.ecam.page === p ? null : p; X.ecam.at = 0; X.ecam.open = null; X.ecam.t = 60; };
  push('ped.eng-ecam.defrd-proc', 'DEFRD PROC: what is left to do later, for the approach (again: back)', page('DEFRD'), { bot: ['', 'green'], lit: () => X.ecam.page === 'DEFRD' });
  push('ped.eng-ecam.abn-proc', 'ABN PROC: procedures no sensor calls up (smoke, ditching …): the wheel and ✓ open one', page('ABN'), { bot: ['', 'green'], lit: () => X.ecam.page === 'ABN' });
  push('ped.eng-ecam.rcl-all', 'RCL ALL: every fault of this flight, also those cleared (again: back)', () => { S.misc.cleared = []; page('LOG')(); }, { bot: ['', 'green'], lit: () => X.ecam.page === 'LOG' });
  push('ped.eng-ecam.dispch', 'DISPCH: what would keep it on the ground after this flight', () => SYS.set('ecp', 'DISPATCH'), { bot: ['', 'green'], lit: () => S.misc.ecp === 'DISPATCH' });
  push('ped.eng-ecam.more', 'MORE: the lines below those shown', () => { X.ecam.at += 7; X.ecam.t = 20; });
  push('ped.eng-ecam.video', 'VIDEO: the camera on the fin on the systems display', () => SYS.set('ecp', 'VIDEO'), { bot: ['', 'green'], lit: () => S.misc.ecp === 'VIDEO' });
  dim('ped.eng-ecam.video-brt', () => `VIDEO BRT: ${Math.round(val('ped.eng-ecam.video-brt') * 100)} %`, 0.8);

  // ----- the pedestal's rear -----
  push('ped.spd-brk.emer-descent', 'EMER DESCENT: the autopilot down to 10 000 ft: idle, speed brakes out, as fast as it may (again: stop)', () => emerDescent(), { bot: ['ON', 'green'], lit: () => X.des });
  for (const [c, i] of [['c', 0], ['f', 1]]) {
    dim(`ped.surv.elevn-${c}`, () => `ELEVN: the radar beam ${tilt(i) > 0 ? '+' : ''}${tilt(i)}° (${SIDE[i]})`, 0.5); dim(`ped.surv.gain-${c}`, () => `GAIN: how much rain the radar shows: ${Math.round(gain(i) * 100)} % (${SIDE[i]})`, 0.5);
    dim(`ped.surv.vd-azim-${c}`, () => `VD AZIM: which way the vertical display looks: ${azim(i) ? `${Math.abs(azim(i))}° ${azim(i) < 0 ? 'left' : 'right'}` : 'ahead'} (${SIDE[i]})`, 0.5);
  }
  const tilt = (i) => Math.round((val(`ped.surv.elevn-${i ? 'f' : 'c'}`) - 0.5) * 30), gain = (i) => 0.4 + 1.2 * val(`ped.surv.gain-${i ? 'f' : 'c'}`), azim = (i) => Math.round((val(`ped.surv.vd-azim-${i ? 'f' : 'c'}`) - 0.5) * 12) * 10;
  push('ped.surv.spare', 'No name on the real one: here all the traffic again (NORM)', () => SYS.set('traffic', 'ALL'));
  push('ped.park-brk.accu', 'ACCU REINFLATE: pumps the brakes\' accumulator up again', () => { if (!power()) { say('ACCU REINFLATE: no power for the pump', 'amber'); return; } start('accu', 8); SYS.tone([210, 220, 205], 0.35, 0.05, 0.05, 'sawtooth'); }, { bot: ['', 'blue'], lit: () => T('accu') > 0 });
  on('ped.park-brk.lg-gravity', 'L/G GRVTY EXTN: the gear falls down by its own weight, without hydraulics (again: RESET)', { bot: ['DOWN', 'white'], act: (v) => { if (v) { s.gearDown = true; SYS.note('Landing gear: gravity extension'); say('Gear: gravity extension', 'info'); } } });
  dim('ped.park-brk.dome-lt', () => `DOME LT: ${Math.round(val('ped.park-brk.dome-lt') * 100)} %`, 0, { act: (v) => { S.lt.dome = v < 0.05 ? 'OFF' : v < 0.7 ? 'DIM' : 'BRT'; }, get: () => { const d = S && S.lt.dome, v = X && X.v['ped.park-brk.dome-lt']; return d === 'OFF' ? 0 : v > 0.04 && (d === 'BRT') === (v >= 0.7) ? v : d === 'BRT' ? 1 : 0.4; } });
  wheel('ped.park-brk.pitch-trim', 'PITCH TRIM: nose up or down (normal law trims itself: it works in direct law, and sets the take-off trim)', (d) => { X.trim = clamp(X.trim + d * 0.5, -4, 7); s.trimNudge = (s.trimNudge || 0) + d * 0.35; });
  sel('ped.park-brk.rudder-trim', 'RUDDER TRIM: turn and it goes that way', ['NOSE L', '', 'NOSE R'], 1, { spring: true, act: (v) => { X.rudTrim = clamp(Math.round((X.rudTrim + (v - 1) * 0.1) * 10) / 10, -1, 1); say(`Rudder trim ${rudText()}`, 'info', 1500); } });
  push('ped.park-brk.rudder-trim-reset', 'RESET: the rudder trim to zero', () => { X.rudTrim = 0; say('Rudder trim 0', 'info', 1500); });
  const rudText = () => (X.rudTrim ? `${X.rudTrim < 0 ? 'L' : 'R'} ${(Math.abs(X.rudTrim) * 20).toFixed(1)}°` : '0');
  push('ped.park-brk.ckpt-door', 'CKPT DOOR: opens and shuts the cockpit door', () => door(X.door < 0.5), { bot: ['OPEN', 'white'], lit: () => X.door > 0.5, top: ['FAULT', 'amber', () => S.elec.level === 'dark'] });
  tog('ped.park-brk.cockpit-door', 'COCKPIT DOOR: UNLOCK opens it to the crew · NORM: locked, they may call · LOCK: nobody for five minutes', ['UNLOCK', 'NORM', 'LOCK'], 1, { act: (v) => { SYS.tone(v === 2 ? [300] : [520, 520], 0.12, 0.05, 0.05, 'square'); if (v === 0) door(true); else if (v === 2) { door(false); start('lock', 300); } } });
  push('ped.printer.test', 'TEST: the printer prints a test page', () => print('PRINTER TEST', ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789 +-*/.,:()', `${s.spec.name}`, 'PRINTER OK']));
  push('ped.printer.slew', 'SLEW: feeds the paper out: prints the latest message, or an empty strip', () => { const m = X.mail[0]; if (m) print(m.from, wrap(m.text)); else print('', ['', '', '']); });
  push('ped.printer.abort', 'ABORT: stops printing and tears the paper off', () => { X.paper = null; paper(); });
  push('ped.printer.status', 'STATUS: prints the state of the aircraft', () => print('AIRCRAFT STATUS', statusLines()), { bot: ['', 'green'], lit: () => !!X.paper });
  push('ped.end.handset', 'Handset: take it to talk to the cabin, or put it back', () => { X.handset = X.handset ? 0 : 1; if (X.handset) { SYS.snd.cabin(); cabin(report('purs')); } else say('Handset back in its bed', 'info', 1500); });

  // ----- the glareshield -----
  const nd = (i) => (FG.fmgc && FG.fmgc.F && FG.fmgc.F.nds ? FG.fmgc.F.nds[i] : null);
  for (const i of [0, 1]) {
    const g = `gs.efis-${i + 1}`, w = i ? 'gs.fo' : 'gs.capt';
    on(`${g}.taxi`, 'TAXI: the taxi cameras on this pilot\'s ND, on the ground', { bot: ['', 'green'] });
    push(`${g}.spare`, 'No name on the real one: here the ND back to ARC at 40 NM', () => { const n = nd(i); if (n) { n.mode = 'ARC'; n.range = 40; } });
    off(`${g}.vv`, 'VV: the flight path vector on this pilot\'s PFD: where the aircraft really goes', { bot: ['', 'green'], lit: () => val(`${g}.vv`) });
    on(`${g}.nd-wx`, 'WX: the weather radar on this pilot\'s ND (ELEVN and GAIN on the pedestal)', { bot: ['', 'green'] });
    off(`${g}.nd-traf`, 'TRAF: the other aircraft on this pilot\'s ND', { bot: ['', 'green'], lit: () => val(`${g}.nd-traf`) });
    push(`${w}-warn.sidestick`, `SIDESTICK PRIORITY: ${SIDE[i]} takes over: the autopilot off, the other stick dead (again: both)`, () => { const now = X.prio === i + 1; X.prio = now ? 0 : i + 1; if (!now) { if (FG.fmgc && FG.fmgc.disconnect) FG.fmgc.disconnect('priority'); voice(i ? 'priority right' : 'priority left'); say(`Priority ${i ? 'right' : 'left'}`, 'info', 2000); } }, { top: ['◀', 'red', () => X.prio === 2 - i], bot: [SIDE[i], 'green'], lit: () => X.prio === i + 1 });
    push(`${w}.atc-msg`, 'ATC MSG: a message has come: push: read it on the lower screen', () => { FG.a350.mfd[i] = 'MAIL'; for (const m of X.mail) m.ack = 1; }, { top: ['ATC', 'blue', () => unread()], bot: ['MSG', 'blue'], lit: () => unread() });
    push(`${w}.autoland`, 'AUTO LAND: red below 200 ft when an automatic landing must be broken off; push: test it', () => start(`land${i}`, 2), { bot: ['AUTO LAND', 'red'], lit: () => T(`land${i}`) > 0 || landWarn() });
    dim(`${w}.loudspeaker`, () => `LOUDSPEAKER: ${Math.round(val(`${w}.loudspeaker`) * 100)} %: the radio and the calls`);
    push(`${w}.mic`, 'MIC: the hand microphone: talks on the radio this side has picked', () => transmit(i), { bot: ['', 'green'], lit: () => T(`mic${i}`) > 0 });
  }
  on('gs.fcu.true-mag', 'TRUE / MAG: headings from true or from magnetic north on the FCU, the PFD and the ND', { act: () => start('ref', 8) });
  on('gs.fcu.metric-alt', 'METRIC ALT: the altitude in metres too, on the PFD and the FCU');

  // ----- the main panel -----
  const pairs = (g, ids) => ids.forEach(([id, key, name]) => [-1, 1].forEach((q) => push(`${g}.${id}-${q < 0 ? 'down' : 'up'}`, `${name} ${q < 0 ? 'darker' : 'brighter'}`, () => { const B = S.misc.bright; B[key] = clamp(Math.round(((B[key] ?? 1) + q * 0.1) * 10) / 10, 0.1, 1); })));
  pairs('main.du0', [['ois-l', 'ois1', 'OIS'], ['ois-r', 'ois1', 'OIS']]); pairs('main.du4', [['ois-l', 'ois2', 'OIS'], ['ois-r', 'ois2', 'OIS']]); pairs('main.du5', [['mfd-l', 'mcdu1', 'MFD'], ['mfd-r', 'mcdu2', 'MFD']]);
  sel('main.switching.fms', 'FMS: which flight management computer each pilot\'s pages come from', ['BOTH\nON 2', 'NORM', 'BOTH\nON 1'], 1);
  on('main.brakes.brk-fans', 'BRK FAN: cools the brakes (HOT: over 300 °C)', { top: ['HOT', 'amber', () => (s.brakeT ?? 60) > 300] });
  for (const i of [0, 1]) {
    const g = i ? 'main.fo-lt' : 'main.capt-lt';
    dim(`${g}.map-lt`, `MAP LT: a light on the ${SIDE[i]}'s lap`, 0); dim(`${g}.console-lt`, `CONSOLE LT: a light on the ${SIDE[i]}'s side console`, 0);
    tog(`${g}.pedals-lt`, 'PEDALS LT: a light in the footwell', ['ON', 'OFF'], 1);
    tog(`${g}.ois`, 'OIS: AVNCS its own pages · EFB: what the tablet shows', ['AVNCS', 'EFB'], 0);
    on(`${g}.view-offside`, 'VIEW OFFSIDE: the other pilot\'s information screen on this one', { bot: ['ON', 'green'] });
    dim(`side.heat-${i + 1}.window-defog`, () => `LAT WINDOW DEFOG: ${Math.round(val(`side.heat-${i + 1}.window-defog`) * 100)} % (off: the side window mists up in the cold)`); dim(`side.heat-${i + 1}.foot-heat`, () => `FOOT HEAT: ${Math.round(val(`side.heat-${i + 1}.foot-heat`) * 100)} %`, 0.3);
  }
  // ----- the two standby instruments: s1 the horizon (SFD), s2 the compass (SND) -----
  for (const [g, n, k] of [['low.l', 'sfd', 0], ['low.r', 'sfd2', 1]]) {
    const q = () => X.sfd[k], step = (d) => () => { const f = q(); if (k) f.hdg = (f.hdg + d + 360) % 360; else if (f.pick) f.alt = clamp(f.alt + d * 100, 0, 45000); else f.spd = clamp(f.spd + d, 60, 380); f.bug = 1; };
    push(`${g}.${n}-plus`, 'Standby instrument +: its bug up', step(1)); push(`${g}.${n}-minus`, 'Standby instrument −: its bug down', step(-1));
    push(`${g}.${n}-ls`, 'Standby instrument LS: the landing system\'s scales', () => { q().ls = q().ls ? 0 : 1; });
    push(`${g}.${n}-bug`, k ? 'Standby instrument BUG: a heading bug, on and off' : 'Standby instrument BUG: speed bug, altitude bug, off', () => { const f = q(); if (k) f.bug = f.bug ? 0 : 1; else if (!f.bug) { f.bug = 1; f.pick = 0; } else if (!f.pick) f.pick = 1; else { f.bug = 0; f.pick = 0; } });
    push(`${g}.${n}-rst`, 'Standby instrument RST: sets its horizon anew: ten seconds without', () => start(`sfd${k}`, 10));
    push(`${g}.${n}-brt`, 'Standby instrument BRT: brighter, and round again', () => { const f = q(); f.brt = f.brt >= 0.99 ? 0.25 : Math.min(1, f.brt + 0.25); });
    wheel(`${g}.${n}-baro`, 'Standby instrument: the wheel sets its altimeter, pulled (right-click) standard, pushed the QNH', (d, o) => { const f = q(); if (o.button === 2) f.std = 1; else if (!o.wheel && Math.abs(o.fx || 0) <= 0.6) { f.std = 0; f.set = 0; } else { f.std = 0; f.set = clamp(f.set + d, -60, 60); } });
    push(`${g}.display-cycle`, 'DISPLAY CYCLE: the horizon and the compass change places', () => { X.swap = X.swap ? 0 : 1; }, { bot: ['ON', 'green'], lit: () => X.swap });
  }
  push('low.l.capt-ois', 'CAPT OIS ON CENTER: the captain\'s information screen on the lower one, and back', () => { X.oisCtr = X.oisCtr === 1 ? 0 : 1; }, { bot: ['ON', 'green'], lit: () => X.oisCtr === 1 });
  push('low.r.fo-ois', 'F/O OIS ON CENTER: the first officer\'s information screen on the lower one, and back', () => { X.oisCtr = X.oisCtr === 2 ? 0 : 2; }, { bot: ['ON', 'green'], lit: () => X.oisCtr === 2 });

  // ---------- the state ----------
  function fresh(x, n) {
    S = x;
    x.elec.genB = Array(n).fill(1); x.elec.emerBat = [1, 1];
    x.fuel.xfeed2 = 0; x.fuel.modeSelR = 'AUTO'; x.air.altMode = 'AUTO'; x.air.altTrgt = 5000;
    X = x.a35 = {
      v: {}, t: {}, boot: {}, bad: {}, // (the switches; what goes on for a while; breakers starting again; what is broken)
      leak: { G: 0, Y: 0 }, jet: 0, fill: 0, load: 45, over: 0, shed: 0,
      temp: { ckpt: 22, cab: 23, fwd: 15, aft: 15, bulk: 15 }, cargo: { fwd: 0, aft: 0 }, cargoT: 0, held: 0, bottle: [1, 1],
      smoke: 0, hot: 0, fog: [0, 0, 0], accu: 1, lav: 0, horn: 0, apuTest: 0,
      trim: 0, rudTrim: 0, prio: 0, door: 0, des: 0, handset: 0, swap: 0, oisCtr: 0,
      tx: [null, null, null], hf: { HF1: { act: 8891, stby: 5649 }, HF2: { act: 5598, stby: 8864 } }, morseAt: 0,
      ecam: { page: null, at: 0, open: null, done: {}, t: 0 },
      sfd: [{ bug: 0, pick: 0, spd: 140, alt: 5000, ls: 0, brt: 1, std: 0, set: 0 }, { bug: 0, hdg: 0, ls: 0, brt: 1, std: 0, set: 0 }],
      mail: [], sent: {}, paper: null, note: ['', ''], evacBy: 0, batt: [0.86, 0.92], purs: 0,
    };
    x.a35.sfd[1].hdg = Math.round(s.psi || 0) % 360;
  }

  // ---------- a click ----------
  const tell = (t) => { say(t, 'amber', 3000); return false; };
  function press(id, o = {}) {
    const d = D[id];
    if (!d || !ready()) return false;
    SYS.snd.click();
    const v = val(id), n = d.opts ? d.opts.length : 0;
    if (d.k === 'push') { if (d.act) d.act(1, 0, o); }
    else if (d.k === 'wheel') d.act(o.wheel ? (o.wheel > 0 ? 1 : -1) : Math.abs(o.fx || 0) > 0.6 ? Math.sign(o.fx) : (o.fy ?? -1) < 0 ? 1 : -1, o);
    else {
      let to = v;
      if (d.k === 'latch') to = v ? 0 : 1;
      else if (d.k === 'once') { if (v) return false; to = 1; }
      else if (d.k === 'sel') to = clamp(v + (o.wheel ? (o.wheel > 0 ? 1 : -1) : (o.fx ?? 1) < 0 ? -1 : 1), 0, n - 1);
      else if (d.k === 'tog') to = clamp(v + (o.wheel ? (o.wheel > 0 ? -1 : 1) : (o.fy ?? -1) < 0 ? -1 : 1), 0, n - 1);
      else if (d.k === 'dim') to = Math.round(clamp(v + (o.wheel ? o.wheel * 0.1 : (o.fx ?? 1) < 0 ? -0.2 : 0.2), 0, 1) * 20) / 20;
      if (d.may && !d.may(to)) return false;
      put(id, to);
      if (d.act && (to !== v || d.spring)) d.act(to, v, o);
      if (d.spring) { start(`back:${id}`, 0.35); }
    }
    SYS.refresh();
    return true;
  }
  // For src/a350panels.js (as the A320's panels' controls): what a control shows, what a click on it does.
  function control(id) {
    const d = D[id];
    if (!d) return null;
    const c = { sys: d.k, tip: d.tip, click: (o) => press(id, o) };
    if (['latch', 'once', 'push'].includes(d.k)) {
      if (d.top) c.top = () => ({ t: d.top[0], col: d.top[1], on: ready() && !!d.top[2]() });
      c.bot = () => ({ t: d.bot ? d.bot[0] : '', col: d.bot ? d.bot[1] : 'white', on: ready() && !!(d.lit ? d.lit() : d.k === 'latch' && d.rest ? !val(id) : val(id)) });
    } else if (d.opts) { c.opts = d.opts.map((l, i) => [i, l]); c.get = () => val(id); }
    else if (d.k === 'dim') c.get = () => val(id);
    return c;
  }

  // ---------- each frame ----------
  // The rain on the windshield (js/weather.js draws it): the wiper in front of you clears some of it, RAIN RPLNT most.
  let clear = '';
  function glass() {
    const on = X && is() && s.cam === 'cockpit', w = on ? Math.max(...S.wipers) : 0, k = on ? (T('rplnt0') || T('rplnt1') ? 0.3 : 1) * [1, 0.7, 0.5][w || 0] : 1;
    const to = k < 1 ? `opacity(${k.toFixed(2)})` : '';
    if (to === clear) return;
    const l = document.querySelectorAll('#wx-fx > .wx-a, #wx-fx > .wx-b'); if (!l.length) return;
    clear = to; for (const e of l) e.style.filter = to;
  }
  function step(dt) {
    glass();
    if (!X || !is()) { if (paperEl && !paperEl.hidden) paperEl.hidden = true; return; }
    blink += dt;
    for (const k of Object.keys(X.t)) { const was = X.t[k]; X.t[k] = Math.max(0, was - dt); if (was > 0 && !X.t[k]) { if (k.startsWith('back:')) X.v[k.slice(5)] = 1; delete X.t[k]; done(k); } }
    for (const k of Object.keys(X.boot)) { X.boot[k] -= dt; if (X.boot[k] <= 0) delete X.boot[k]; }
    const E = S.elec, F = S.fuel, up = air(), oat = SYS.oatC ? SYS.oatC() : 10, ac = power();

    // what the generators carry: each can carry 45, the APU's 60, a ground cart 90
    const cabinOn = !val('ovh.emer.stby-inv');
    const need = 26 + (cabinOn ? (E.galley ? 26 : 0) + (val('ovh.cabin.pax-sys') ? 12 : 0) + (val('ovh.elec-air.remote') ? 8 : 0) + (val('ovh.cabin.pax-seats') ? 3 : 0) + (val('ovh.cabin.galley') ? 1 : 0) + (val('ovh.cabin.commercial') ? 1 : 0) : 0)
      + (val('ovh.elec-air.cab-fans') ? 5 : 0) + (val('ovh.vent.window-ht') ? 4 : 0) + Object.values(S.hyd.elecP).reduce((a, b) => a + (b ? 6 : 0), 0) + (S.lt.land === 'ON' ? 2 : 0);
    const give = gens().reduce((a, g) => a + (genLive(g) ? (four() ? 60 : 45) : 0), 0) + (S.apu.avail && E.apuGen ? 60 : 0) + (up ? 0 : (E.ext ? 90 : 0) + (val('ovh.elec-air.ext-2') ? 90 : 0));
    X.load = near(X.load, give ? Math.min(250, (need / give) * 100) : 0, dt, 1.5);
    X.over = X.load > 100 ? X.over + dt : 0;
    if (X.over > 45 && E.galley) { E.galley = 0; X.shed = 1; X.over = 0; SYS.note('GALLEY shed by itself: generators overloaded'); }
    if (E.galley) X.shed = 0;

    // a hydraulic leak drains its system in half a minute
    for (const k of ['G', 'Y']) if (X.leak[k] > 0) X.leak[k] = Math.min(1, X.leak[k] + dt / 30);

    // fuel overboard (down to about an hour's), or aboard
    X.jet = 0; X.fill = 0;
    if (val('ovh.hyd-fuel.jettison')) {
      const keep = F.wingCap * 0.18, q = 32 * dt;
      let left = q;
      for (const k of ['C', 'L', 'R']) { const t = Math.min(Math.max(0, F[k] - (k === 'C' ? 0 : keep)), k === 'C' ? left : left / 2); F[k] -= t; left -= k === 'C' ? t : 0; X.jet += t / dt; s.mass -= t; if (k === 'C' && left <= 0) break; }
      if (!up || !X.jet) { put('ovh.hyd-fuel.jettison', 0); SYS.note('Jettison finished'); say('JETTISON finished', 'info'); }
    }
    if (val('ovh.vent.fuel-pnl')) {
      if (!parked()) put('ovh.vent.fuel-pnl', 0);
      else for (const [k, cap] of [['L', F.wingCap], ['R', F.wingCap], ['C', F.cap * 0.36]]) { if (k === 'C' && (F.L < F.wingCap || F.R < F.wingCap)) break; const t = Math.min(cap - F[k], 45 * dt); if (t > 0) { F[k] += t; s.mass += t; X.fill += t / dt; } }
      if (val('ovh.vent.fuel-pnl') && !X.fill) { put('ovh.vent.fuel-pnl', 0); say('Tanks full', 'info'); SYS.note('Refuelled: tanks full'); }
    }

    // the zones' temperatures: towards what was asked for (with air and heat), else towards the outside's
    const flow = (packAir(0) + packAir(1)) * [0.6, 1, 1.5][val('ovh.elec-air.pack-flow')], out = clamp(oat, -30, 45), fans = val('ovh.elec-air.cab-fans') ? 1 : 0.5;
    const zone = (k, want, hot, share) => { const to = flow > 0 ? (hot || want < 17 ? want : Math.min(want, 13)) : out; X.temp[k] = near(X.temp[k], to, dt, flow > 0 ? share / (flow * fans) : 900); };
    zone('ckpt', degrees(val('ovh.elec-air.ckpt')) + (val('side.heat-1.foot-heat') + val('side.heat-2.foot-heat')) * 1.2, val('ovh.elec-air.hot-air-1'), 60);
    zone('cab', degrees(val('ovh.elec-air.cabin')), val('ovh.elec-air.hot-air-1') || val('ovh.elec-air.hot-air-2'), 150);
    for (const h of ['fwd', 'aft']) {
      const open = val(`ovh.cargo-air.${h}-isol`), cool = val(`ovh.cargo-air.${h}-cool`) && flow > 0;
      const want = cool ? 5 : cargoDeg(val(`ovh.cargo-air.${h}-temp`)), heat = X.cargo[h] * 180;
      X.temp[h] = near(X.temp[h], (open ? (flow > 0 ? want : out) : 8) + heat, dt, heat ? 40 : open ? 120 : 500);
    }
    X.temp.bulk = near(X.temp.bulk, val('ovh.cargo-air.bulk-isol') ? 16 : 6, dt, 200);

    // a cargo fire: grows; starved by the shut valves and a bottle; the second bottle keeps it down
    for (const h of ['fwd', 'aft']) if (X.cargo[h] > 0) {
      const shut = !val(`ovh.cargo-air.${h}-isol`);
      X.cargo[h] = X.held > 0 ? Math.max(shut ? 0 : 0.12, X.cargo[h] - dt / (shut ? 25 : 60)) : Math.min(1, X.cargo[h] + dt / (shut ? 240 : 60));
      if (!X.cargo[h]) { SYS.note(`${h.toUpperCase()} cargo fire out`); say(`${h.toUpperCase()} CARGO: the smoke is gone`, 'info', 4000); }
      X.cargoT = X.cargo[h] >= 1 ? X.cargoT + dt : 0;
      if (X.cargoT > 90 && !X.leak.Y) { X.leak.Y = 0.01; X.cargoT = -600; SYS.note('The cargo fire burned through a yellow hydraulic line'); }
    }
    X.held = Math.max(0, X.held - dt);

    // smoke from the avionics, and their heat
    const draw = (val('ovh.cargo-smoke.extract') ? 1 : 0) + (val('ovh.vent.ovbd-vlv') ? 0.6 : 0) + (val('ovh.elec-air.ram-air') && altFt() < 10500 ? 0.8 : 0) + (val('ovh.emer.stby-inv') ? 0.8 : 0) + (fans < 1 ? 0.3 : 0);
    if (X.bad.smoke) { X.smoke = clamp(X.smoke + dt * (1 / 45 - draw / 30), 0, 1); if (!X.smoke) { X.bad.smoke = 0; SYS.note('Avionics smoke cleared'); say('The smoke is clearing', 'info'); } }
    else X.smoke = Math.max(0, X.smoke - dt / 20);
    const cooled = ac && (val('ovh.vent.blower') && (up || S.eng.some((e) => e.run === 1) || val('ovh.maint.avncs')) || val('ovh.cargo-smoke.coolg') || val('ovh.cargo-smoke.extract'));
    X.hot = clamp(X.hot + dt * (cooled ? -1 / 40 : ac ? 1 / (up ? 240 : 600) : 0), 0, 1);

    // the windows: mist where they aren't heated, more the colder and wetter it is
    const w = SYS.wx ? SYS.wx() : null, wet = w ? Math.max(w.rain || 0, w.fog ? 1 : 0, (w.cover || 0) * 0.3) : 0.2, cold = clamp((6 - oat) / 25, 0, 1) + wet * 0.5;
    const heat = [val('ovh.vent.window-ht') && ac ? 1 : 0, ac ? val('side.heat-1.window-defog') : 0, ac ? val('side.heat-2.window-defog') : 0];
    heat.forEach((h, k) => { X.fog[k] = clamp(X.fog[k] + dt * (h > 0.05 ? -(0.3 + h) / 12 : cold / 60), 0, 1); });

    // the brakes: their accumulator, their fans
    if (S.hyd.p.Y > 1450 || T('accu') > 0) X.accu = Math.min(1, X.accu + dt / 8);
    else if (S.hyd.p.G < 1450 && s.onGround && s.V > 1) X.accu = Math.max(0, X.accu - dt * (s.brake || 0) / 25);
    if (val('main.brakes.brk-fans') && ac && s.brakeT > 60) s.brakeT = Math.max(60, s.brakeT - dt * (s.brakeT - 40) / 45);
    if (val('ped.park-brk.lg-gravity')) s.gearDown = true;

    // the tablets' batteries, the emergency descent, the purser, the mail
    for (const i of [0, 1]) X.batt[i] = clamp(X.batt[i] + dt * (cbOk(`pc${i}`) && ac ? 1 / 3600 : -1 / 14400), 0, 1);
    descend();
    const trouble = parked() && (S.eng.some((e) => e.fire) || X.cargo.fwd > 0.6 || X.cargo.aft > 0.6 || X.smoke > 0.9);
    X.purs = trouble && val('ovh.emer.purs') && !S.misc.evac ? X.purs + dt : 0;
    if (X.purs > 20) { X.purs = 0; SYS.note('The purser ordered the evacuation'); SYS.set('evac', 1); }
    if (T('evac') > 0 || (S.misc.evac && S.misc.evacT < 20)) X.horn = 1;
    mail(); morse(dt);
    if (X.ecam.t > 0) { X.ecam.t -= dt; if (X.ecam.t <= 0 && !X.ecam.page) X.ecam.at = 0; }
  }
  // something that went on for a while is over
  function done(k) {
    if (k === 'apu-test') {
      const bad = S.apu.fire || S.apu.firePb || S.apu.agent; X.apuTest = bad ? 2 : 1; start('apu-shown', 6);
      say(bad ? 'APU TEST: FAULT (fire button or bottle used)' : 'APU TEST: OK: loops, bottle, fuel, oil', bad ? 'amber' : 'info', 4000); SYS.note(`APU TEST ${bad ? 'FAULT' : 'OK'}`);
    } else if (k === 'apu-shown') X.apuTest = 0;
    SYS.refresh();
  }

  // ---------- what src/aircraft.js asks ----------
  const power = () => S.elec.level === 'normal' || S.elec.level === 'one';
  // pack k's air: its own engine's, or the other side's or the APU's over the cross-bleed; its controller in
  function packAir(k) {
    const R = S.air, n = S.eng.length, side = (q) => S.eng.some((e, i) => (i < n / 2 ? 0 : 1) === q && e.run === 1 && R.engBleed[i]), x = val('ovh.elec-air.x-bleed');
    const apu = S.apu.avail && S.apu.bleed && altFt() < 22500;
    return R.pack[k] && power() && cbOk(k ? 'air2' : 'air1') && (side(k) || (x && side(1 - k)) || (apu && (k === 0 || x))) ? 1 : 0;
  }
  const hooks = {
    two: true,
    genOk: (i) => gens().some((g) => g[0] === i && genLive(g)),
    ac: (E) => { if (!val('ovh.elec-air.bus-1')) E.ac[0] = false; if (!val('ovh.elec-air.bus-2')) E.ac[1] = false; },
    ext: () => !!val('ovh.elec-air.ext-2'),
    emerGen: () => !!val('ovh.emer.emer-gen'),
    charging: () => !!val('ovh.elec-air.tr-1'),
    batteries: (E) => E.bat[0] + E.bat[1] + (E.emerBat ? E.emerBat[0] + E.emerBat[1] : 0),
    edp: (k, i) => !!S.hyd.edp[k + i] && !val(`ovh.hyd-fuel.${NAME[k]}-disc-${i + 1}`) && hydOk(k),
    elecPump: (k) => !!(S.hyd.elecP[`${k}A`] || S.hyd.elecP[`${k}B`]) && hydOk(k),
    ratPump: () => !(X.leak.G >= 1),
    pump: (k) => !!S.fuel.pump[k] && cbOk(/^L|^CL/.test(k) ? 'fuel1' : 'fuel2'),
    packAir,
    startAir: () => !!val('ovh.elec-air.x-bleed') || (S.apu.avail && S.apu.bleed),
    cabin: (vs, altf) => (val('ovh.vent.ovbd-vlv') && air() ? vs + 400 : val('ovh.elec-air.ram-air') && air() ? clamp((altf - S.air.cabAlt) * 1.2, -1500, 3000) : vs),
    // the law: direct without a PRIM; how much the stick still does; the spoilers' share
    direct: () => count(primOk) === 0,
    ctl: () => (s.onGround && val('ovh.maint.hyd') ? 0 : count(primOk) + count(secOk) === 0 ? 0.35 : 1),
    spoil: () => (count(primOk) + count(secOk)) / 6,
    brake: () => (X.accu > 0.08 ? 0.45 : 0), gearUp: () => (val('ped.park-brk.lg-gravity') ? 0 : 1),
    rudTrim: () => X.rudTrim * 0.5,
    apOk: () => cbOk('fcgc') && count(primOk) > 0,
    // a screen's power beyond the buses': the captain's from AC ESS, the first officer's from bus 2, the breakers
    screen(id) {
      const L = S.elec.level, on2 = power();
      if (/^ois/.test(id)) return on2 && cbOk('ois') && cbOk(`ois${Number(id[3]) - 1}`);
      if (id === 'ewd' || id === 'sd' || id === 'mcdu1' || id === 'mcdu2') { if (!cbOk('cds')) return false; if (id === 'sd' && X.hot >= 1) return false; }
      if (id === 'pfd1' || id === 'nd1') return essOk();
      if (id === 'pfd2' || id === 'nd2') return on2 && S.elec.ac[1];
      return id === 'isis' ? null : L === 'dark' ? false : null;
    },
    rmp: (i) => power() && (i > 1 || cbOk(`rmp${i}`)),
  };

  // ---------- warnings, cautions, procedures, memos ----------
  function warnings() {
    if (!X || !is()) return [];
    const w = [];
    for (const h of ['fwd', 'aft']) if (X.cargo[h] > 0.03) w.push(`SMOKE ${h.toUpperCase()} CARGO SMOKE`);
    if (X.smoke > 0.6) w.push('SMOKE AVNCS SMOKE');
    return w;
  }
  function cautions() {
    if (!X || !is()) return [];
    const c = [], run = S.eng.some((e) => e.run === 1), up = air();
    for (const g of gens()) if (S.eng[g[0]].run === 1) { if (X.bad[`drive${g[2]}`]) c.push(`ELEC GEN ${g[2].toUpperCase()} DRIVE OVHT`); else if (!genLive(g)) c.push(`ELEC GEN ${g[2].toUpperCase()} OFF`); }
    if (X.load > 100 && X.over > 4) c.push('ELEC GENS OVERLOAD');
    if (!essOk() && S.elec.level === 'one') c.push('ELEC AC ESS BUS FAULT');
    if (!val('ovh.elec-air.tr-1')) c.push('ELEC TR 1 OFF');
    const pr = PRIM.map((id, k) => (primOk(k) ? 0 : k + 1)).filter(Boolean), se = SEC.map((id, k) => (secOk(k) ? 0 : k + 1)).filter(Boolean);
    if (pr.length) c.push(`F/CTL PRIM ${pr.join('+')} FAULT`);
    if (se.length) c.push(`F/CTL SEC ${se.join('+')} FAULT`);
    if (!val('ovh.fctl-r.fcdc')) c.push('F/CTL FCDC FAULT');
    if (val('ovh.maint.hyd') && s.onGround) c.push('HYD LEAK MEASUREMENT');
    for (const k of ['G', 'Y']) if (X.leak[k] > 0) c.push(`HYD ${k} RSVR LO LVL`);
    if (X.smoke > 0.05 && X.smoke <= 0.6) c.push('VENT AVNCS SMOKE');
    if (X.hot > 0.6) c.push('VENT AVNCS OVHT');
    if (X.lav > 0) c.push('SMOKE LAVATORY SMOKE');
    if (!val('ovh.vent.window-ht') && (up || run)) c.push('ANTI ICE L+R WINDSHIELD HEAT');
    if (power() && !cbOk('fcgc')) c.push('AUTO FLT AP 1+2 FAULT');
    if (!cbOk('nav1') || !cbOk('nav2')) c.push(`NAV FMS ${!cbOk('nav1') ? (!cbOk('nav2') ? '1+2' : '1') : '2'} FAULT`);
    if (!cbOk('surv2')) c.push('SURV TERR + WXR FAULT'); if (!cbOk('surv1')) c.push('SURV XPDR + TCAS FAULT');
    if ((s.brakeT ?? 60) > 300) c.push('WHEEL BRAKES HOT');
    if (X.accu < 0.3) c.push('BRAKES ACCU LO PR');
    if (up && X.temp.cab > 32) c.push('COND CABIN HOT'); else if (up && X.temp.cab < 14) c.push('COND CABIN COLD');
    if (!val('ovh.oxy.passenger') && up) c.push('OXY PAX SUPPLY OFF');
    if (val('ped.park-brk.lg-gravity') && s.gear > 0.99) c.push('L/G GRVTY EXTN USED');
    if (X.door > 0.5 && up) c.push('DOOR COCKPIT DOOR OPEN');
    return c.filter((q) => !S.misc.cleared.includes(q));
  }
  function proc(name, add) {
    if (!X || !is()) return;
    const cy = (t) => add(t, 'cyan'), wh = (t) => add(t, 'white');
    const hold = /^SMOKE (FWD|AFT) CARGO/.exec(name);
    if (hold) {
      const h = hold[1].toLowerCase();
      if (val(`ovh.cargo-air.${h}-isol`)) cy(`-${hold[1]} ISOL ............. OFF`);
      if (X.bottle[0]) cy(`-${hold[1]} AGENT .......... DISCH`); else if (X.bottle[1]) cy('-AGENT (2ND) ........ DISCH');
      add('-LAND ASAP', 'red'); if (air()) cy('-ATC ............... NOTIFY'); else cy('-CARGO DOORS ...... KEEP SHUT');
    } else if (/AVNCS SMOKE/.test(name)) {
      if (!val('ovh.cargo-smoke.extract')) cy('-EXTRACT ............ OVRD'); if (val('ovh.elec-air.cab-fans')) cy('-CAB FANS ............. OFF'); if (!val('ovh.emer.stby-inv')) cy('-BUS ISOL .............. ON');
      if (X.smoke > 0.4) cy('-CREW OXY MASKS ...... USE');
    } else if (name === 'VENT AVNCS OVHT') { if (!val('ovh.vent.blower')) cy('-BLOWER ................ ON'); if (!val('ovh.cargo-smoke.coolg')) cy('-COOLG .............. OVRD'); }
    else if (/^ELEC GEN (..?) DRIVE/.test(name)) cy(`-GEN ${name.split(' ')[2]} DRIVE ......... DISC`);
    else if (/^ELEC GEN (\d[AB]) OFF/.test(name)) { const n = name.split(' ')[2]; if (val(`ovh.elec-air.drive-gen-${n.toLowerCase()}`)) wh('.DRIVE DISCONNECTED'); else cy(`-GEN ${n} ................. ON`); }
    else if (name === 'ELEC GENS OVERLOAD') { if (S.elec.galley) cy('-GALLEY ............... OFF'); if (val('ovh.cabin.pax-sys')) cy('-PAX PWR SPLY ......... OFF'); if (!S.apu.avail && altFt() < 25000) cy('-APU ................ START'); }
    else if (name === 'ELEC AC ESS BUS FAULT') cy(`-AC ESS FEED ......... ${val('ovh.elec-air.ac-ess') ? 'NORM' : 'ALTN'}`);
    else if (name === 'ELEC TR 1 OFF') cy('-TR 1 ................. ON');
    else if (/^F\/CTL (PRIM|SEC)/.test(name)) { cy(`-${name.split(' ')[1]} ${name.split(' ')[2]} ....... OFF THEN ON`); if (/PRIM 1\+2\+3/.test(name)) wh('.DIRECT LAW: PROT LOST'); if (/SEC/.test(name)) wh('.SPOILERS REDUCED'); }
    else if (name === 'HYD LEAK MEASUREMENT') cy('-MAINT HYD ............ OFF');
    else if (/RSVR LO LVL/.test(name)) { const k = name[4]; for (const p of Object.keys(S.hyd.edp)) if (p[0] === k && S.hyd.edp[p]) cy(`-${NAME[k].toUpperCase()} ENG ${Number(p[1]) + 1} PUMP .... OFF`); }
    else if (name === 'SMOKE LAVATORY SMOKE') cy('-CABIN CREW .......... CALL');
    else if (/WINDSHIELD HEAT/.test(name)) cy('-WINDOW HT ............ ON');
    else if (name === 'WHEEL BRAKES HOT') { if (!val('main.brakes.brk-fans')) cy('-BRK FAN ............... ON'); if (s.onGround) cy('-T.O ............... DELAY'); }
    else if (name === 'BRAKES ACCU LO PR') cy('-ACCU REINFLATE ...... PUSH');
    else if (/^COND CABIN/.test(name)) { cy(`-CABIN TEMP .......... ${/HOT/.test(name) ? 'COLDER' : 'WARMER'}`); if (!val('ovh.elec-air.hot-air-1')) cy('-HOT AIR 1+2 ........... ON'); }
    else if (/^NAV FMS (\d) /.test(name)) { const n = name.split(' ')[2], want = n === '1' ? 0 : 2; if (val('main.switching.fms') !== want) cy(`-FMS SWTG ....... BOTH ON ${n === '1' ? 2 : 1}`); }
    else if (name === 'OXY PAX SUPPLY OFF') cy('-PASSENGER OXY ........ ON');
    else if (name === 'DOOR COCKPIT DOOR OPEN') cy('-CKPT DOOR .......... SHUT');
  }
  function memo() {
    if (!X || !is()) return [];
    const m = [];
    if (X.des) m.push('EMER DESCENT');
    if (X.jet) m.push('FUEL JETTISON'); if (X.fill) m.push('REFUELG');
    if (val('ovh.emer.stby-inv')) m.push('BUS ISOL'); if (!val('ovh.elec-air.galley') || !val('ovh.cabin.pax-sys')) m.push('CABIN LOAD SHED');
    if (mobile()) m.push('MOBILE ON'); if (!val('ovh.cabin.galley')) m.push('PAX INFO OFF');
    if (val('ovh.elec-air.ram-air')) m.push('RAM AIR ON'); if (val('ovh.vent.ovbd-vlv')) m.push('OVBD VLV OPEN');
    if (S.air.altMode === 'MAN') m.push('MAN CAB ALT'); if (val('ovh.elec-air.pack-flow') === 2) m.push('PACKS HI FLOW');
    if (Object.values(S.hyd.elecP).some((v) => v)) m.push('HYD ELEC PUMP'); if (val('main.brakes.brk-fans')) m.push('BRK FAN');
    if (T('rplnt0') > 0 || T('rplnt1') > 0) m.push('RAIN RPLNT'); if (val('ovh.lights.storm-lt') === 0) m.push('STORM LT');
    if (T('apu-test') > 0) m.push('APU TEST'); if (T('cvr') > 0) m.push('CVR TEST'); if (val('ovh.oxy.flt-int') && s.onGround) m.push('GND INTERPHONE');
    if (unread()) m.push('ATC MSG'); if (T('lock') > 0) m.push('CKPT DOOR LOCKED');
    if (X.rudTrim) m.push(`RUD TRIM ${rudText()}`);
    return m;
  }

  // ---------- cargo, doors, descents ----------
  function bottle(n, h) {
    if (!X.bottle[n]) { say('That bottle is empty', 'amber', 2000); return; }
    if (n && X.bottle[0]) { say('The first bottle first: FWD or AFT', 'amber', 2500); return; }
    X.bottle[n] = 0; X.held = n ? 14400 : Math.max(X.held, 240);
    SYS.note(`${h.toUpperCase()} cargo: bottle ${n + 1} discharged`); say(`${h.toUpperCase()} CARGO: agent ${n + 1} discharged`, 'info'); SYS.tone([900, 500, 300], 0.12, 0.01, 0.04, 'sawtooth');
  }
  function door(open) {
    if (open && T('lock') > 0 && val('ped.park-brk.cockpit-door') === 2) { say('The cockpit door is locked for five minutes: NORM first', 'amber'); return; }
    if ((X.door > 0.5) === open) return;
    X.door = open ? 1 : 0; SYS.note(`Cockpit door ${open ? 'open' : 'shut'}`); say(`Cockpit door ${open ? 'open' : 'shut and locked'}`, 'info', 2000); if (FG.cocksnd && FG.cocksnd.tap) FG.cocksnd.tap();
  }
  function emerDescent() {
    const M = FG.fmgc;
    if (X.des) { X.des = 0; s.sb = 0; say('Emergency descent stopped', 'info'); return; }
    if (!air() || altFt() < 11000) { say('EMER DESCENT: only in the air, above 11 000 ft', 'amber'); return; }
    X.des = 1; X.desTo = Math.max(10000, Math.ceil(((s.groundH || 0) / FT + 2000) / 1000) * 1000);
    SYS.note('EMERGENCY DESCENT'); voice('emergency descent'); say('EMERGENCY DESCENT', 'red', 4000);
    if (M && M.F && M.F.on) { M.F.fcu.alt = X.desTo; if (!M.F.ap1 && !M.F.ap2) M.press('AP1'); M.pull('alt'); }
    if (S.signs.belts !== 1) SYS.set('belts', 1);
  }
  function descend() {
    if (!X.des) return;
    const M = FG.fmgc;
    if (altFt() < X.desTo + 900 || s.onGround) { X.des = 0; s.sb = 0; say(`Levelling at ${X.desTo} ft`, 'info', 4000); return; }
    s.sb = 1; s.spdSel = Math.round(A.vmo() - 8); s.machSel = null;
    if (!(M && M.F && (M.F.ap1 || M.F.ap2)) || !s.athr) s.lever = Math.max(0, s.lever - 0.02);
  }

  // ---------- who talks ----------
  // (`k`: what it comes over, a knob on the radio panels: turned down, it isn't heard)
  const line = (t, who, col = 'info', k = 'CAB') => {
    if (k && volume(k) < 0.03) { say(`${who} calls, but ${k} is turned down or its radio panel is off`, 'info', 3000); return; }
    say(`${who}: “${t}”`, col, Math.max(3500, t.length * 70));
  };
  const cabin = (t, col) => { if (X) line(t, 'Cabin', col); }, ground = (t) => line(t, 'Mechanic', 'info', 'INT');
  // what a station says: what is wrong there, or nothing
  function report(where) {
    const c = X.temp.cab, bits = [];
    if (S.misc.evac) return s.onGround ? 'We are getting everybody out!' : 'We wait until it stands still.';
    if (S.air.paxMasks) bits.push(val('ovh.oxy.passenger') ? 'The masks are down, everybody has one on.' : 'The masks are down, but no oxygen comes out!');
    if (X.lav > 0) { X.lav = 0; bits.push('Somebody smoked in the lavatory. It is out.'); }
    if (X.smoke > 0.3) bits.push('We smell smoke from the front.'); if (X.cargo.aft > 0.2 || X.cargo.fwd > 0.2) bits.push('The floor is getting warm.');
    if (S.eng.some((e) => e.fire)) bits.push('We see flames on an engine!');
    if (c > 28) bits.push(`It is hot back here, ${Math.round(c)} degrees.`); else if (c < 17) bits.push(`It is cold back here, ${Math.round(c)} degrees.`);
    if (!S.elec.galley && where !== 'rest') bits.push('No power in the galley: no coffee.');
    if (bits.length) return bits.slice(0, 2).join(' ');
    return { fwd: S.signs.belts ? 'Everybody is seated.' : 'We are serving drinks.', mid: 'All quiet here.', aft: S.signs.belts ? 'The aft galley is secured.' : 'Dinner is in the ovens.', rest: 'We were asleep. Is it time?', ckpt: 'I am at the door. Coffee?', purs: s.onGround ? 'Cabin is ready.' : S.signs.belts ? 'Cabin is secure.' : 'All is well. Do you need anything?' }[where] || 'Cabin here.';
  }
  function callCabin(k) { SYS.snd.cabin(); start(`call-${k}`, 6); if (k === 'ckpt' && val('ped.park-brk.cockpit-door') !== 2) { cabin(report('ckpt')); return; } line(report(k), { fwd: 'Forward galley', mid: 'Middle cabin', aft: 'Aft galley', purs: 'Purser', rest: 'Crew rest' }[k] || 'Cabin'); }
  const groundReport = () => (S.eng.some((e) => e.run === 1) ? 'All clear around the engines.' : X.fill ? 'Fuel is flowing.' : S.apu.avail ? 'APU is running, doors are shut, ready when you are.' : 'Doors are shut. Do you want the APU?');
  const minsTo = () => { const M = FG.fmgc, d = M && M.F && M.F.plan && M.dtg ? M.dtg() : null; return d != null && s.V > 60 ? Math.round((d / (s.V / KT)) * 60) : null; };
  const infoText = () => { const m = minsTo(), p = FG.fmgc && FG.fmgc.F && FG.fmgc.F.plan; return air() ? `We are at ${Math.round(altFt() / 100) * 100} feet${p && m != null ? `, ${m} minutes from ${cityOf(p.to)}` : ''}. Outside it is ${Math.round(SYS.oatC())} degrees.` : 'Welcome aboard.'; };
  const cityOf = (c) => { const a = FG.game && FG.game.airportByCode && FG.game.airportByCode[c]; return (a && (a.city || a.name)) || c; };
  function paText() {
    if (S.eng.some((e) => e.fire) || X.smoke > 0.5) return 'Ladies and gentlemen, please stay in your seats and follow the crew.';
    if (X.des || S.air.paxMasks) return 'Emergency descent. Put on your masks.';
    if (s.onGround) return s.landed ? `Welcome to ${cityOf(here())}. Please stay seated until the signs are off.` : 'Cabin crew, seats for take-off.';
    return A.agl() / FT < 6000 && A.vsFpm() < -200 ? 'Cabin crew, seats for landing.' : infoText();
  }
  const here = () => { const a = FG.radio && FG.radio.airportsNear ? FG.radio.airportsNear({ lat: s.lat, lon: s.lon }, 12)[0] : null; return a ? a.code : ''; };
  const announce = (t) => { SYS.snd.cabin(); line(t, 'PA', 'info', 'PA'); if (volume('PA') >= 0.03) voice(t); };
  function phone(t) {
    const m = minsTo();
    if (t === 'TEL1') line(m != null ? `Operations. We have you in ${m} minutes, stand is free.` : 'Operations. All good here, have a nice flight.', 'Airline', 'info', t);
    else line(S.air.paxMasks ? 'Give oxygen to whoever feels faint, and come down.' : 'Doctor on call. Nobody ill? Good.', 'Doctor', 'info', t);
  }
  // the talk switch, the hand microphone: on the radio picked (or what this panel's CALL key picked)
  function transmit(i) {
    const t = X.tx[i], R = S.radio;
    start(`mic${i}`, 2);
    if (t === 'INT' || t === 'CAB') { cabin(report('purs')); return; }
    if (t === 'PA') { announce(paText()); return; }
    if (TEL.includes(t)) { phone(t); return; }
    if (HF.includes(t)) {
      const f = X.hf[t].act; line(`Position ${posText()} received${air() ? `, ${Math.round(altFt() / 100)} hundred feet` : ''}. Next report in one hour.`, `Ocean radio ${f} kHz`, 'info', t); return;
    }
    const k = R.rmp[Math.min(i, 1)].sel;
    if (!comOk(k)) { say(`${k}: no power, nobody hears you`, 'amber'); return; }
    R.said = {}; say(`${k} ${R.vhf[k].act.toFixed(3)}: say again, please`, 'info', 2500);
  }
  const posText = () => `${Math.abs(s.lat).toFixed(0)} ${s.lat < 0 ? 'south' : 'north'}, ${Math.abs(s.lon).toFixed(0)} ${s.lon < 0 ? 'west' : 'east'}`;
  const comOk = (k) => (k === 'VHF1' ? cbOk('com1') : cbOk('com2'));
  // how loud something is heard (0 … 1; VHF1 … HF1 … TEL1 … INT CAB PA AUX): through the radio panel and the loudspeaker of the
  // seat you are in, the third panel when that one is muted or has no power
  const seatAt = () => (FG.cockpit3d && FG.cockpit3d.side ? FG.cockpit3d.side : 0);
  const volume = (k) => {
    if (!ready()) return 0.8;
    if (/^VHF/.test(k) && !comOk(k)) return 0;
    const i = seatAt(), p = [i, 2].find((n) => hooks.rmp(n) && !val(`ped.rmp-${n + 1}.spare-2`));
    return p == null ? 0 : clamp((val(`ped.rmp-${p + 1}.vol-${k.toLowerCase()}`) * val(i ? 'gs.fo.loudspeaker' : 'gs.capt.loudspeaker')) / 0.49, 0, 1);
  };
  // the Morse of the navaid picked on a radio panel, every ten seconds
  const MORSE = { A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..', 0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.' };
  const ils = () => (FG.fmgc && FG.fmgc.ils ? FG.fmgc.ils() : A.ils ? A.ils() : null);
  function ident(i) {
    const N = S.radio && S.radio.nav, k = val(`ped.rmp-${i + 1}.navaid`);
    if (!N) return null;
    if (k === 2) { const l = ils(); return l && cbOk('nav1') ? `I${l.e.code || ''}`.slice(0, 4) : null; }
    const n = k < 2 ? N.adf[k] : k < 5 ? N.vor[k - 3] : null; return n ? n.id : null;
  }
  function morse(dt) {
    X.morseAt -= dt;
    if (X.morseAt > 0) return;
    X.morseAt = 10;
    for (const i of [0, 1, 2]) {
      const g = `ped.rmp-${i + 1}`; if (val(`${g}.voice`) || val(`${g}.spare-2`) || !hooks.rmp(i)) continue;
      const vol = val(`${g}.vol-voice`) * 0.05;
      if (val(`${g}.navaid`) === 5) { const l = ils(), d = l ? l.d / 1852 : 99; if (heard() && air() && ((d > 3.6 && d < 4.4) || (d > 0.45 && d < 0.7))) SYS.tone(d > 2 ? [400, 400, 400, 400] : [1300, 1300, 1300, 1300], 0.35, 0.12, vol); X.morseAt = 2; return; }
      const id = ident(i); if (!id) continue;
      const seq = []; for (const ch of id) { for (const q of MORSE[ch] || '') { for (let n = 0; n < (q === '-' ? 3 : 1); n++) seq.push(1020); seq.push(0); } seq.push(0, 0); }
      X.heardId = id; if (heard() && vol > 0.003) SYS.tone(seq, 0.09, 0, vol);
      return;
    }
  }

  // ---------- messages: air traffic control's and the airline's, on the lower screen (MAILBOX) and the printer ----------
  const unread = () => ready() && X.mail.some((m) => !m.ack);
  function post(key, from, text) { if (X.sent[key]) return; X.sent[key] = 1; X.mail.unshift({ from, text, at: FG.game && FG.game.state ? FG.game.state.time : 0, ack: 0 }); X.mail.length = Math.min(X.mail.length, 8); SYS.tone([1200, 900], 0.09, 0.03, 0.05); SYS.refresh(); }
  function mail() {
    const F = FG.fmgc && FG.fmgc.F, p = F && F.plan, t = s.flightT || 0;
    if (!p || !S.radio) return;
    if (s.onGround && !s.landed && t > 12 && p.from) post('dcl', 'ATC', `CLEARED TO ${p.to} VIA FLIGHT PLAN, CLIMB FL${Math.round((F.crzFt || p.crz * 100 || 10000) / 1000) * 10}, SQUAWK ${S.radio.xpdr.code}`);
    if (air() && altFt() > 12000 && A.vsFpm() > 300) post('climb', 'ATC', `RADAR CONTACT, PROCEED DIRECT ${(p.wps[Math.min(p.wps.length - 1, p.active + 1)] || {}).id || p.to}`);
    const m = minsTo();
    if (air() && m != null && m < 25 && A.vsFpm() < 300) { const r = FG.game.airportByCode[p.to], a = r && FG.radio && FG.radio.atis ? FG.radio.atis({ ...r }) : null; post('arr', 'AIRLINE', `ARRIVING ${p.to} IN ${m} MIN. ${a ? a.text.toUpperCase() : 'STAND IS FREE'}`); }
    if (s.landed && s.onGround && s.V < 30 * KT) post('in', 'AIRLINE', 'WELCOME BACK. GROUND CREW IS WAITING AT THE STAND');
  }
  const wrap = (t, n = 26) => { const o = []; let l = ''; for (const w of String(t).split(' ')) { if ((`${l} ${w}`).length > n) { o.push(l); l = w; } else l = l ? `${l} ${w}` : w; } if (l) o.push(l); return o; };
  const statusLines = () => { const F = S.fuel; return [`GW   ${(s.mass / 1000).toFixed(1)} T`, `FOB  ${((F.L + F.C + F.R) / 1000).toFixed(1)} T`, `ELEC ${Math.round(X.load)} %`, `HYD  G ${Math.round(S.hyd.p.G / 50) * 50}  Y ${Math.round(S.hyd.p.Y / 50) * 50}`, `CAB  ${Math.round(S.air.cabAlt / 50) * 50} FT  ${Math.round(X.temp.cab)} C`, ...(SYS.currentCautions().length ? SYS.currentCautions().slice(0, 5) : ['NO FAULT'])]; };
  function print(title, lines) { X.paper = { title, lines, at: performance.now() }; for (let i = 0; i < 5; i++) setTimeout(() => SYS.tone([1800, 1500, 1900], 0.03, 0.01, 0.015, 'square'), i * 160); paper(); }
  // the strip of paper that comes out of the printer, over the view (a click tears it off)
  let paperEl = null;
  function paper() {
    if (!paperEl && X.paper) {
      paperEl = document.createElement('div'); paperEl.id = 'fly-paper'; paperEl.title = 'Tear it off';
      paperEl.style.cssText = 'position:fixed;left:50%;bottom:0;transform:translate(-50%,100%);transition:transform 1.1s steps(9);z-index:2060;width:260px;padding:16px 16px 26px;background:#f7f5ee;color:#24272b;font:600 13px/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;box-shadow:0 4px 24px rgba(0,0,0,.45);cursor:pointer';
      paperEl.addEventListener('click', () => { if (X) X.paper = null; paper(); }); document.body.appendChild(paperEl);
    }
    if (!paperEl) return;
    if (!X.paper) { paperEl.style.transform = 'translate(-50%,100%)'; return; }
    const t = FG.game && FG.game.state ? FG.game.state.time % 1440 : 0;
    paperEl.textContent = `${X.paper.title}\n${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}\n--------------------------\n${X.paper.lines.join('\n')}`;
    paperEl.hidden = false; void paperEl.offsetWidth; paperEl.style.transform = 'translate(-50%,0)';
  }

  // ---------- the E/WD's lines with the marker ----------
  const ABN = {
    'SMOKE / FUMES': ['-CREW OXY MASKS ...... USE', '-EXTRACT ............ OVRD', '-CAB FANS ............. OFF', '-BUS ISOL .............. ON', '-LAND ASAP'],
    'EMER DESCENT': ['-CREW OXY MASKS ...... USE', '-SIGNS ................ ON', '-EMER DESCENT ........ PUSH', '-ATC ............... NOTIFY'],
    DITCHING: ['-GEAR .................. UP', '-FLAPS ............... FULL', '-DITCHING .............. ON', '-APU + BLEED .......... OFF', '-ATC ............... NOTIFY'],
    'EMER EVAC': ['-PARK BRK .............. ON', '-ENG MASTERS .......... OFF', '-FIRE P/B (ALL) ...... PUSH', '-EVAC COMMAND .......... ON'],
    'FUEL LEAK': ['-X FEED 1+2 .......... SHUT', '-LEAK SIDE ENG ........ OFF', '-LAND ASAP'],
    'UNRELIABLE SPEED': ['-AP, FD, A/THR ........ OFF', '-PITCH ............... 5 UP', '-THRUST ............... CLB', '-ADR .... OFF ONE BY ONE'],
    'OVERWEIGHT LDG': ['-JETTISON .............. ON', '-PACKS ................ OFF', '-FLAPS ............... FULL', '-SINK RATE ...... < 360 FPM'],
    'GEAR WITHOUT HYD': ['-SPEED ........... < 220 KT', '-L/G GRVTY EXTN ...... DOWN', '-GEAR LEVER .......... DOWN'],
  };
  const UNSENSED = /ATC|LAND ASAP|NOTIFY|OXY MASKS|EMER DESCENT|EVAC|CABIN CREW|DOORS|DELAY|SPEED|PITCH|SINK|ONE BY ONE|FLAPS|THR LEVERS|THRUST|SIDE ENG|INITIATE/;
  function ecamAll(lines) {
    const E = X.ecam, o = [];
    if (E.page === 'ABN') {
      if (E.open && ABN[E.open]) { o.push([E.open, 'white']); for (const l of ABN[E.open]) o.push([l, 'cyan']); o.push(['BACK TO THE LIST', 'white']); return o; }
      return [...Object.keys(ABN).map((k) => [k, 'cyan'])];
    }
    if (E.page === 'LOG') { o.push(['ALL OF THIS FLIGHT', 'white']); const l = [...new Set([...SYS.currentWarnings(), ...SYS.currentCautions(), ...S.log.map((q) => q.text.toUpperCase())])]; return [...o, ...(l.length ? l.map((t) => [t.slice(0, 30), 'amber']) : [['NOTHING', 'green']])]; }
    if (E.page === 'DEFRD') {
      o.push(['DEFERRED: APPR + LDG', 'white']);
      const H = S.hyd.p;
      if (s.altLaw) o.push([`${s.dirLaw ? 'DIRECT' : 'ALTN'} LAW: APPR SPD +10`, 'cyan']);
      if (H.G < 1450) o.push(['-L/G GRVTY EXTN ...... DOWN', 'cyan']); if (H.G < 1450 || H.Y < 1450) o.push(['-FLAPS ........... USE CONF 3', 'cyan']);
      if (count(secOk) < 3) o.push(['-LDG DIST ............ LONGER', 'cyan']); if (X.accu < 0.5) o.push(['-ACCU REINFLATE ...... PUSH', 'cyan']);
      if (S.eng.some((e) => !e.run)) o.push(['-ENGINE OUT ....... CONF 3', 'cyan']); if (S.fuel.imbal > S.fuel.wingCap * 0.2) o.push(['-X FEED .............. SHUT', 'cyan']);
      if (X.cargo.fwd > 0 || X.cargo.aft > 0) o.push(['-CARGO DOORS ...... KEEP SHUT', 'cyan']);
      if (o.length === 1) o.push(['NOTHING DEFERRED', 'green']);
      return o;
    }
    return lines;
  }
  // the lines shown (at most n): [words, colour, the marker is on it]
  function ecamView(lines, n) {
    if (!ready()) return lines.slice(0, n);
    const E = X.ecam, all = ecamAll(lines), on2 = E.page || E.t > 0;
    E.at = clamp(E.at, 0, Math.max(0, all.length - 1));
    const from = on2 ? clamp(E.at - n + 2, 0, Math.max(0, all.length - n)) : 0;
    const out = all.slice(from, from + n).map(([t, col], i) => [t, E.done[t] && col === 'cyan' ? 'green' : col, on2 && from + i === E.at]);
    if (all.length > from + n) out[n - 1] = ['↓ MORE', 'green', false];
    return out;
  }
  function tick() {
    const E = X.ecam, all = ecamAll(SYS.ecamLines()), l = all[E.at];
    if (!l) return;
    E.t = 20;
    if (E.page === 'ABN') { if (!E.open) { E.open = l[0]; E.at = 1; E.done = {}; return; } if (E.at === all.length - 1 || E.at === 0) { E.open = null; E.at = 0; return; } }
    if (l[1] !== 'cyan') { E.at = Math.min(all.length - 1, E.at + 1); return; }
    if (!E.page && !UNSENSED.test(l[0])) { say('That line goes by itself when the switch is set', 'info', 2500); return; }
    E.done[l[0]] = 1; E.at = Math.min(all.length - 1, E.at + 1);
  }

  // ---------- north ----------
  // The magnetic variation (°, east positive) from the first four degrees of the World Magnetic Model 2025.
  const GH = [[-29351.8, 0], [-1410.8, 4545.4], [-2556.6, 0], [2951.1, -3133.6], [1649.3, -815.1], [1361.0, 0], [-2404.1, -56.6], [1243.8, 237.5], [453.6, -549.5], [895.0, 0], [799.5, 278.6], [55.7, -133.9], [-281.1, 212.0], [12.1, -375.6]];
  let varAt = null;
  function variation() {
    if (varAt && Math.abs(varAt.lat - s.lat) < 0.2 && Math.abs(varAt.lon - s.lon) < 0.2) return varAt.v;
    const th = (90 - s.lat) * DEG, ph = s.lon * DEG, ct = Math.cos(th), st = Math.max(1e-4, Math.sin(th));
    // (Schmidt half-normalised Legendre functions and their slopes, by recursion)
    const p = [[1]], dp = [[0]]; let bx = 0, by = 0, i = 0;
    for (let n = 1; n <= 4; n++) {
      p[n] = []; dp[n] = [];
      for (let m = 0; m <= n; m++) {
        if (m === n) { const k = n === 1 ? 1 : Math.sqrt(1 - 1 / (2 * n)); p[n][m] = k * st * p[n - 1][m - 1]; dp[n][m] = k * (st * dp[n - 1][m - 1] + ct * p[n - 1][m - 1]); }
        else { const k = Math.sqrt(n * n - m * m), a = (2 * n - 1) / k, b = Math.sqrt((n - 1) ** 2 - m * m) / k, q = n > 1 && m <= n - 2 ? p[n - 2][m] : 0, dq = n > 1 && m <= n - 2 ? dp[n - 2][m] : 0; p[n][m] = a * ct * p[n - 1][m] - b * q; dp[n][m] = a * (ct * dp[n - 1][m] - st * p[n - 1][m]) - b * dq; }
        const [g, h] = GH[i++], c = Math.cos(m * ph), z = Math.sin(m * ph);
        bx += (g * c + h * z) * dp[n][m]; by += (m * (g * z - h * c) * p[n][m]) / st;
      }
    }
    const v = Math.atan2(by, bx) / DEG;
    varAt = { lat: s.lat, lon: s.lon, v };
    return v;
  }
  const magnetic = () => ready() && !!val('gs.fcu.true-mag');
  const heading = (h) => (magnetic() ? (h - variation() + 720) % 360 : h);

  // ---------- for the screens (src/cockpit3d.js, src/fmgc.js, src/pilot.js) ----------
  const mobile = () => !!val('ovh.cabin.pax-seats') && air() && altFt() > 10000;
  const landWarn = () => { const F = FG.fmgc && FG.fmgc.F; if (!F || !air() || A.agl() / FT > 200 || !F.appr) return false; const l = ils(), ap = F.ap1 || F.ap2; return Math.floor(blink * 3) % 2 === 0 && (!ap || (l && (Math.abs(l.loc) > 0.5 || (l.gs != null && Math.abs(l.gs) > 0.5)))); };
  const view = {
    taxi: (i) => ready() && !!val(`gs.efis-${i + 1}.taxi`) && s.onGround && s.V < 60 * KT,
    vv: (i) => !ready() || !!val(`gs.efis-${i + 1}.vv`), wx: (i) => ready() && !!val(`gs.efis-${i + 1}.nd-wx`) && cbOk('surv2') && power(), traf: (i) => !ready() || (!!val(`gs.efis-${i + 1}.nd-traf`) && cbOk('surv1')),
    metric: () => ready() && !!val('gs.fcu.metric-alt'), tilt, gain, azim,
    fms: (i) => { const k = val('main.switching.fms'), n = k === 0 ? 2 : k === 2 ? 1 : i + 1; return { n, ok: cbOk(n === 1 ? 'nav1' : 'nav2') }; },
    ois: (i) => ({ from: val(`main.${i ? 'fo' : 'capt'}-lt.view-offside`) ? 1 - i : i, efb: val(`main.${i ? 'fo' : 'capt'}-lt.ois`) === 1 }),
    hud: (i = seatAt()) => ready() && cbOk(`hud${i}`) && power(), efb: (i) => !ready() || (cbOk(`efb${i}`) && X.batt[i] > 0.01), video: () => ready() && S.misc.ecp === 'VIDEO',
    rmpBrt: (i) => (ready() ? (hooks.rmp(i) ? val(`ped.rmp-${i + 1}.brt`) : 0) : 1), ils: () => !ready() || cbOk('nav1') || cbOk('nav2'),
    // what lights the cockpit beyond the A320's lamps: STORM, each pilot's lamp (0 … 1: the lap, the console, the footwell)
    lamps: () => (ready() && power() ? { storm: val('ovh.lights.storm-lt') === 0 ? 1 : 0, dome: val('ped.park-brk.dome-lt'), side: [0, 1].map((i) => { const g = i ? 'main.fo-lt' : 'main.capt-lt'; return [val(`${g}.map-lt`), val(`${g}.console-lt`), val(`${g}.pedals-lt`) === 0 ? 0.8 : 0]; }) } : { storm: 0, dome: 0, side: [[0, 0, 0], [0, 0, 0]] }),
    fog: () => (ready() ? X.fog : [0, 0, 0]), smoke: () => (ready() ? Math.max(0, X.smoke - 0.15) : 0), dry: (i) => (ready() && T(`rplnt${i}`) > 0 ? 1 : 0),
    fadec: (i) => ready() && !!val(`ovh.maint.fadec-${i < S.eng.length / 2 ? 1 : 2}`),
  };

  // ---------- the systems display's own pages ----------
  const COL = { g: '#30d158', a: '#ffb000', r: '#ff3b30', c: '#4fd6ff', w: '#e8eef8', d: '#6d7480' };
  function sd(c, W, H, page) {
    if (!ready() || !['ELEC', 'HYD', 'BLEED', 'COND', 'F/CTL', 'DOOR', 'DISPATCH'].includes(page)) return false;
    c.fillStyle = '#05070a'; c.fillRect(0, 0, W, H); c.textBaseline = 'middle';
    const txt = (t, x, y, col = COL.w, k = 0.042, al = 'center') => { c.font = `600 ${Math.round(H * k)}px system-ui, sans-serif`; c.fillStyle = col; c.textAlign = al; c.fillText(t, x * W, y * H); };
    const ln = (x0, y0, x1, y1, col = COL.g, w = 2) => { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(x0 * W, y0 * H); c.lineTo(x1 * W, y1 * H); c.stroke(); };
    const bx = (t, x, y, ok, k = 0.036) => { const col = ok === null ? COL.d : ok ? COL.g : COL.a; c.font = `600 ${Math.round(H * k)}px system-ui, sans-serif`; const tw = c.measureText(t).width + 10; c.fillStyle = '#05070a'; c.fillRect(x * W - tw / 2, y * H - H * 0.028, tw, H * 0.056); c.strokeStyle = col; c.lineWidth = 1.5; c.strokeRect(x * W - tw / 2, y * H - H * 0.028, tw, H * 0.056); txt(t, x, y, col, k); };
    txt(page, 0.5, 0.06, COL.w, 0.05); ln(0.42, 0.095, 0.58, 0.095, COL.w, 1.5);
    const E = S.elec, R = S.air, hy = (k) => S.hyd.p[k] > 1450;
    if (page === 'ELEC') {
      ['BAT 1', 'EMER 1', 'EMER 2', 'BAT 2'].forEach((t, i) => { const k = i === 0 ? E.bat[0] : i === 3 ? E.bat[1] : E.emerBat[i - 1]; bx(t, 0.14 + i * 0.24, 0.17, !!k); txt(k ? `${(24 + 4 * E.batCharge[i < 2 ? 0 : 1]).toFixed(1)} V` : 'OFF', 0.14 + i * 0.24, 0.23, k ? COL.g : COL.a, 0.03); });
      bx('TR 1', 0.14, 0.33, !!val('ovh.elec-air.tr-1') && E.ac[0]); bx('AC ESS', 0.5, 0.33, essOk()); bx('EMER GEN', 0.82, 0.33, E.rat ? A.ias() > 100 && !!val('ovh.emer.emer-gen') : null);
      bx('AC BUS 1', 0.24, 0.45, E.ac[0]); bx('AC BUS 2', 0.76, 0.45, E.ac[1]); if (val('ovh.elec-air.ac-ess')) ln(0.66, 0.42, 0.56, 0.36); else ln(0.34, 0.42, 0.44, 0.36);
      const g = gens(); g.forEach((q, i) => { const x = 0.13 + i * 0.247, ok = genLive(q); bx(`GEN ${q[2].toUpperCase()}`, x, 0.62, ok); txt(ok ? `${Math.round(X.load)} %` : val(`ovh.elec-air.drive-gen-${q[2]}`) ? 'DISC' : genSw(q[0], q[1]) ? 'XX' : 'OFF', x, 0.68, ok ? (X.load > 100 ? COL.a : COL.g) : COL.a, 0.032); if (ok) ln(x, 0.585, x < 0.5 ? 0.24 : 0.76, 0.485); });
      bx('APU GEN', 0.5, 0.79, S.apu.avail ? !!E.apuGen : null); if (parked()) { bx('EXT 1', 0.2, 0.79, E.ext ? true : null); bx('EXT 2', 0.8, 0.79, val('ovh.elec-air.ext-2') ? true : null); }
      txt([!E.galley && 'GALLEY', !val('ovh.cabin.pax-sys') && 'PAX', !val('ovh.elec-air.remote') && 'REMOTE'].filter(Boolean).map((t) => `${t} OFF`).join('  ') || (E.busTie ? '' : 'BUS TIE OFF'), 0.5, 0.88, COL.w, 0.032);
    } else if (page === 'HYD') {
      [['G', 0.27, 'GREEN'], ['Y', 0.73, 'YELLOW']].forEach(([k, x, n]) => {
        txt(n, x, 0.17, hy(k) ? COL.w : COL.a, 0.05); txt(`${Math.round((S.hyd.p[k] * 5) / 3 / 50) * 50} PSI`, x, 0.25, hy(k) ? COL.g : COL.a, 0.05); ln(x, 0.29, x, 0.52, hy(k) ? COL.g : COL.a);
        const eng = Object.keys(S.hyd.edp).filter((q) => q[0] === k).map((q) => Number(q[1])); eng.forEach((i, j) => { const px = x + (j - (eng.length - 1) / 2) * 0.2, d = val(`ovh.hyd-fuel.${NAME[k]}-disc-${i + 1}`); bx(d ? 'DISC' : `ENG ${i + 1}`, px, 0.57, !d && !!S.hyd.edp[k + i] && S.eng[i].run === 1 && hydOk(k)); });
        ['A', 'B'].forEach((p, j) => bx(`ELEC ${p}`, x + (j - 0.5) * 0.2, 0.69, S.hyd.elecP[k + p] ? hydOk(k) : null)); txt(`QTY ${Math.round(100 - 100 * X.leak[k])} %`, x, 0.79, X.leak[k] > 0.3 ? COL.a : COL.g, 0.036);
      });
      if (E.rat) txt('RAT', 0.27, 0.87, COL.g, 0.04); txt(`ACCU ${Math.round(X.accu * 3000 / 50) * 50} PSI`, 0.73, 0.87, X.accu > 0.3 ? COL.g : COL.a, 0.034); if (!hy('G') && !hy('Y')) txt('FLIGHT CONTROLS ON THEIR ELECTRIC ACTUATORS', 0.5, 0.92, COL.w, 0.026);
    } else if (page === 'BLEED') {
      [0, 1].forEach((k) => { const ok = packAir(k); bx(`PACK ${k + 1}`, k ? 0.75 : 0.25, 0.26, !!ok); txt(ok ? ['LO', 'NORM', 'HI'][val('ovh.elec-air.pack-flow')] : R.pack[k] ? 'NO AIR' : 'OFF', k ? 0.75 : 0.25, 0.32, ok ? COL.g : COL.a, 0.03); bx(`HOT AIR ${k + 1}`, k ? 0.75 : 0.25, 0.42, !!val(`ovh.elec-air.hot-air-${k + 1}`)); });
      const xb = val('ovh.elec-air.x-bleed'); ln(0.25, 0.57, 0.75, 0.57, xb ? COL.g : COL.d); bx(`X BLEED ${['SHUT', 'AUTO', 'OPEN'][xb]}`, 0.5, 0.57, !!xb);
      S.eng.forEach((e, i) => { const n = S.eng.length, x = n > 2 ? 0.14 + i * 0.24 : i ? 0.75 : 0.25, ok = R.engBleed[i] && e.run === 1; bx(`ENG ${i + 1}`, x, 0.76, !!ok); txt(ok ? `${Math.round(40 + e.n1 * 0.15)} PSI` : 'XX', x, 0.82, ok ? COL.g : COL.a, 0.03); });
      bx('APU', 0.5, 0.76, S.apu.avail && S.apu.bleed ? true : null); bx('RAM AIR', 0.5, 0.26, val('ovh.elec-air.ram-air') ? true : null);
    } else if (page === 'COND') {
      const deg = (t) => `${Math.round(t)} °C`, tone = (t, lo, hi) => (t < lo || t > hi ? COL.a : COL.g);
      [['CKPT', X.temp.ckpt, degrees(val('ovh.elec-air.ckpt')), 0.2], ['CABIN', X.temp.cab, degrees(val('ovh.elec-air.cabin')), 0.6]].forEach(([n, t, w, x]) => { txt(n, x, 0.18, COL.w, 0.038); txt(deg(t), x, 0.25, tone(t, 16, 30), 0.055); txt(`SET ${w}`, x, 0.31, COL.c, 0.03); });
      ['1', '2'].forEach((n, k) => { bx(`HOT AIR ${n}`, 0.3 + k * 0.4, 0.42, !!val(`ovh.elec-air.hot-air-${n}`)); }); bx('CAB FANS', 0.5, 0.5, !!val('ovh.elec-air.cab-fans')); ln(0.06, 0.56, 0.94, 0.56, COL.w, 1);
      txt('CARGO', 0.5, 0.60, COL.w, 0.036);
      [['FWD', 'fwd', 0.2], ['BULK', 'bulk', 0.5], ['AFT', 'aft', 0.8]].forEach(([n, k, x]) => { const fire = X.cargo[k] > 0.03; txt(n, x, 0.66, COL.w, 0.034); txt(fire ? 'SMOKE' : deg(X.temp[k]), x, 0.73, fire ? COL.r : tone(X.temp[k], 0, 35), 0.046); bx('ISOL', x, 0.81, val(`ovh.cargo-air.${k}-isol`) ? null : false); });
      txt(`AVNCS ${X.smoke > 0.05 ? 'SMOKE' : X.hot > 0.6 ? 'HOT' : 'COOLED'}`, 0.5, 0.90, X.smoke > 0.05 || X.hot > 0.6 ? COL.a : COL.g, 0.036);
    } else if (page === 'F/CTL') {
      const live = val('ovh.fctl-r.fcdc'), k = hooks.ctl(), dead = (v) => (live ? v : 0);
      txt(s.dirLaw ? 'DIRECT LAW' : s.altLaw ? 'ALTN LAW' : 'NORMAL LAW', 0.5, 0.15, s.altLaw ? COL.a : COL.g, 0.04); if (k > 0 && k < 1) txt('BACKUP', 0.5, 0.2, COL.a, 0.035);
      const bar = (x, y, v, label) => { ln(x - 0.06, y, x + 0.06, y, COL.w, 1); if (live) { c.fillStyle = k ? COL.g : COL.a; c.fillRect((x + v * 0.06) * W - 3, y * H - 8, 6, 16); } else txt('XX', x, y - 0.03, COL.a, 0.03); txt(label, x, y + 0.05, COL.w, 0.028); };
      bar(0.2, 0.30, dead(s.roll || 0) * k, 'L AIL'); bar(0.8, 0.30, dead(-(s.roll || 0)) * k, 'R AIL'); bar(0.3, 0.62, dead(s.stick || 0) * k, 'ELEV'); bar(0.7, 0.62, dead(s.stick || 0) * k, 'ELEV'); bar(0.5, 0.62, dead((s.rud || 0) + X.rudTrim * 0.5), 'RUD');
      txt(`PITCH TRIM ${X.trim > 0 ? 'UP' : X.trim < 0 ? 'DN' : ''} ${Math.abs(X.trim).toFixed(1)}°   RUD TRIM ${rudText()}`, 0.5, 0.74, COL.g, 0.032);
      [0, 1, 2].forEach((i) => { bx(`PRIM ${i + 1}`, 0.25 + i * 0.25, 0.41, primOk(i)); bx(`SEC ${i + 1}`, 0.25 + i * 0.25, 0.49, secOk(i)); }); txt('G', 0.45, 0.82, hy('G') ? COL.g : COL.a, 0.045); txt('Y', 0.55, 0.82, hy('Y') ? COL.g : COL.a, 0.045);
      const spl = Math.max(s.gs || 0, s.sb || 0); txt(`SPEED BRAKES ${Math.round(spl * 100)} %  (${Math.round(hooks.spoil() * 100)} % OF THEM WORK)`, 0.5, 0.89, spl > 0.05 ? COL.g : COL.w, 0.03);
    } else if (page === 'DOOR') {
      c.strokeStyle = COL.w; c.lineWidth = 2; c.beginPath(); c.ellipse(W / 2, H * 0.52, W * 0.12, H * 0.36, 0, 0, 7); c.stroke();
      ['CABIN', 'CABIN', 'CARGO', 'CARGO'].forEach((t, j) => txt(t, j % 2 ? 0.72 : 0.28, 0.32 + j * 0.13, COL.g, 0.032)); txt(`COCKPIT ${X.door > 0.5 ? 'OPEN' : T('lock') > 0 ? 'LOCKED' : 'SHUT'}`, 0.23, 0.2, X.door > 0.5 ? COL.a : COL.g, 0.032);
      txt(`CREW OXY ${S.misc.crewOxy ? '1850 PSI' : 'OFF'}`, 0.27, 0.90, S.misc.crewOxy ? COL.g : COL.a, 0.032); txt(`PAX OXY ${val('ovh.oxy.passenger') ? (S.air.paxMasks ? 'IN USE' : 'READY') : 'OFF'}`, 0.73, 0.90, val('ovh.oxy.passenger') ? COL.g : COL.a, 0.032);
    } else if (page === 'DISPATCH') {
      const l = []; for (const id of Object.keys(D)) if (D[id].k === 'once' && val(id)) l.push(String(D[id].tip).split(':')[0]);
      if (!X.bottle[0] || !X.bottle[1]) l.push('CARGO FIRE BOTTLE USED'); S.eng.forEach((e, i) => { if (e.firePb || e.failed) l.push(`ENGINE ${i + 1}: CHECK`); }); if (S.apu.firePb || S.apu.agent) l.push('APU: CHECK'); if (S.air.paxMasks) l.push('PAX MASKS TO STOW'); if (S.elec.rat) l.push('RAT TO STOW');
      for (const k of Object.keys(CB)) if (!cbOk(k)) l.push(`BREAKER ${CB[k].split('.').pop().replace(/^cb-/, '').toUpperCase()} PULLED`); if (X.leak.G || X.leak.Y) l.push('HYDRAULIC LEAK'); if (S.misc.burst) l.push('TYRES BURST');
      if (!l.length) txt('NOTHING: GOOD TO GO AGAIN', 0.5, 0.5, COL.g, 0.045); l.slice(0, 12).forEach((t, i) => txt(t, 0.07, 0.17 + i * 0.062, COL.a, 0.036, 'left'));
    }
    ln(0.02, 0.955, 0.98, 0.955, COL.w, 1); txt(`SAT ${Math.round(SYS.oatC())} °C`, 0.04, 0.98, COL.g, 0.028, 'left'); txt(`GW ${(s.mass / 1000).toFixed(1)} T`, 0.96, 0.98, COL.g, 0.028, 'right');
    return true;
  }

  // ---------- failures (the tablet's Events: src/pilot.js) and their repair ----------
  function fail(what) {
    if (!ready()) return false;
    const pick = (l) => l[Math.floor(Math.random() * l.length)];
    if (what === 'cargo') { const h = pick(['fwd', 'aft']); X.cargo[h] = Math.max(X.cargo[h], 0.05); SYS.note(`${h.toUpperCase()} CARGO SMOKE`); }
    else if (what === 'smoke') { X.bad.smoke = 1; X.smoke = Math.max(X.smoke, 0.08); SYS.note('Avionics smoke'); }
    else if (what === 'leak') { const k = X.leak.G ? 'Y' : pick(['G', 'Y']); X.leak[k] = Math.max(X.leak[k], 0.01); SYS.note(`${NAME[k].toUpperCase()} hydraulic leak`); }
    else if (what === 'computers') { for (const k of ['prim1', 'prim2', 'prim3']) X.bad[k] = 1; SYS.note('PRIM 1+2+3 failed'); }
    else if (what === 'drive') { const g = pick(gens()); X.bad[`drive${g[2]}`] = 1; SYS.note(`GEN ${g[2].toUpperCase()} drive overheats`); }
    else if (what === 'lavatory') X.lav = 1;
    else return false;
    S.mwSilenced = false; SYS.refresh(); return true;
  }
  function repair() {
    if (!X) return;
    X.bad = {}; X.leak = { G: 0, Y: 0 }; X.cargo = { fwd: 0, aft: 0 }; X.held = 0; X.bottle = [1, 1]; X.smoke = 0; X.hot = 0; X.lav = 0; X.shed = 0; X.boot = {}; X.accu = 1;
    for (const id of Object.keys(X.v)) if (D[id] && (D[id].k === 'once' || (D[id].k === 'latch' && /^ovh\.(cb-|capt-pwr|fo-pwr|fctl|elec-air|hyd-fuel|vent|emer|cargo-air)/.test(id)))) delete X.v[id];
    S.elec.genB = S.elec.genB.map(() => 1); S.elec.emerBat = [1, 1]; S.elec.galley = 1; S.elec.rat = 0; S.elec.ratMan = 0; S.fuel.xfeed2 = 0; S.fuel.modeSelR = 'AUTO'; S.air.paxMasks = 0;
  }

  if (!SYS || !P.api) { FG.a350sys = { D, control, names: () => Object.keys(D) }; return; }
  const take = (x) => { S = x; X = x.a35; };
  SYS.plug({ fresh, begin: take, restored: take, step, warnings, cautions, proc, memo,
    set: (what, v, id) => (what === 'a350' ? press(id, v && typeof v === 'object' ? v : {}) !== undefined : false) });
  FG.a350sys = {
    is, D, val: (id) => (ready() ? val(id) : D[id] ? D[id].rest : 0), press, control, view, ecamView, volume, heading, variation, magnetic, sd, fail, repair, unread, comOk: (k) => !ready() || comOk(k),
    get X() { return X; }, get on() { return ready(); }, hooks: () => (X && is() ? hooks : null), ident, cbOk: (k) => !ready() || cbOk(k),
    refText: () => (ready() && (magnetic() || T('ref') > 0) ? (magnetic() ? 'MAG' : 'TRU') : ''), names: () => Object.keys(D),
  };
})();

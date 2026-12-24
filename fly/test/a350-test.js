// The A350's and the A380's buttons and systems (src/a350sys.js, src/aircraft.js), run in the page by systems.mjs with
// the 3D deck there: `buttons()` presses every control and wants something to change, `page()` tries the overhead's page,
// `drills()` flies the failures and what the crew does about them (engine, APU and cargo fires, smoke, the electrics, the
// hydraulics, ...), stepped by hand. Each gives a list of what is wrong. `drills()` leaves the aircraft in the air: end the flight after it.
const press = (id, o) => { if (!FG.buttons.press(id, o)) throw new Error(`no button ${id}`); };

// What rightly changes nothing in these conditions: a space at the end of an empty scratchpad, a second decimal point,
// a list already at its end, a printer without paper, a knob already where the click turns it.
const NOTHING = /pad-1-space|rmp-\d\.dot|eng-ecam\.(scroll|clear)-|printer\.abort|spd-mach|rwy-cond/;

export function buttons() {
  const s = FG.pilot.state, bad = [], held = s.paused;
  s.paused = true;
  const cv = document.createElement('canvas'); cv.width = 200; cv.height = 150;
  const mcdu = () => { FG.mcdu.draw(cv.getContext('2d'), 200, 150); return cv.toDataURL(); };
  const now = () => {
    const S = FG.systems.S, F = FG.fmgc.F, A = FG.a350, X = FG.a350sys.X, m = {}, paper = document.getElementById('fly-paper');
    for (const k of ['spdSel', 'machSel', 'athr', 'parking', 'gearDown', 'trimNudge', 'sb', 'lever', 'armed']) m[k] = s[k];
    return JSON.stringify([S, { ...F, plan: 0 }, A.mfd, A.sys, A.baro, A.rmp, A.ois, A.tab, X && X.sfd, m, s.msgs.map((q) => q.text + Math.round(q.until)), FG.mcdu.open, mcdu(), paper && paper.style.transform],
      (k, v) => (k === 'wps' ? 0 : v));
  };
  const last = (id) => (/fire\.|agent|disch|disc-|drive-|evac/.test(id) ? 1 : 0); // (what cannot be undone comes last)
  const list = FG.buttons.list().sort((a, b) => last(a.id) - last(b.id));
  for (const { id, kind, works } of list) {
    if (!works) bad.push(`${id} has no function`);
    const k = id.split('.')[2];
    // (a page and a scratchpad that every key has something to do on)
    if (id.startsWith('ped.rmp-')) { const u = FG.a350.rmp[Number(id[8]) - 1]; u.page = k === 'page-vhf' ? 'HF' : 'VHF'; u.typed = '12'; }
    if (id.startsWith('ped.kccu')) {
      for (let i = 0; i < 25; i++) FG.mcdu.press('k', 'CLR');
      FG.mcdu.press('f', /up|left|right|down|prev|next|scroll|pad-[3456]/.test(k) ? 'F-PLN' : k === 'perf' || k === 'f-pln' ? 'INIT' : 'PERF');
      FG.mcdu.press('k', 'A'); if (/up|prev|pad-5|scroll/.test(k)) FG.mcdu.press('f', '↓');
    }
    if (k === 'master-warn') FG.systems.S.mw = true;
    if (k === 'master-caut') FG.systems.S.mc = true;
    if (k === 'wxr-sys1' || k === 'xpdr-sys1') press(id.replace('1', '2'));
    s.msgs.length = 0;
    const was = now(), turned = ['tog', 'sel', 'dim'].includes(kind);
    try {
      press(id, turned ? { fx: 1, fy: 1 } : {});
      if (now() === was && turned) press(id, { fx: -1, fy: -1 });
      if (now() === was && !NOTHING.test(id)) bad.push(`${id} did nothing`);
    } catch (e) { bad.push(`${id}: ${e.message}`); }
  }
  s.paused = held;
  return { n: list.length, bad };
}

// The overhead's page (0): each of its controls is hit where it is drawn.
export function page() {
  FG.panels.page('overhead', true);
  const g = FG.panels.pagePanel('overhead'), bad = [];
  for (const c of g.controls) { const h = g.hitXY((c.ox + c.x) * g.k, (c.oy + c.y) * g.k); if (!h || h.c.id !== c.id) bad.push(`${c.id} hits ${h && h.c.id}`); }
  FG.panels.page('overhead', false);
  return { n: g.controls.length, bad };
}

export async function drills() {
  const s = FG.pilot.state, Y = FG.systems, Q = FG.a350sys, out = [], n4 = Y.S.eng.length > 2;
  const S = () => Y.S, X = () => Y.S.a35, red = () => Y.currentWarnings(), amber = () => Y.currentCautions(), burns = () => FG.pilot.pose().fire;
  const run = (t) => { for (let i = 0; i < t * 10; i++) Y.step(0.1); };
  const ok = (what, v, more) => { if (!v) out.push(`${what} (${JSON.stringify(more ?? [red(), amber()])})`); };
  const each = (...ids) => ids.forEach((id) => press(id));
  const lucky = async (id) => { const r = Math.random; Math.random = () => 0.01; try { press(id); await new Promise((q) => setTimeout(q, 2800)); } finally { Math.random = r; } }; // (the bottle works)
  s.paused = false; s.gearDown = false; s.V = 150; s.h = s.groundH + 3000; run(2);
  ok('quiet at the start', !red().length && !amber().length);

  // flight controls: the computers, the spoilers
  const prims = ['ovh.fctl.prim-1', 'ovh.fctl-r.prim-2', 'ovh.fctl.prim-3'], secs = ['ovh.fctl.sec-1', 'ovh.fctl-r.sec-2'];
  each(...prims); run(1); ok('no PRIM: direct law, no autopilot', s.dirLaw && s.altLaw && !Y.apOk() && amber().some((c) => /PRIM 1\+2\+3/.test(c)));
  each(...prims); run(1); ok('PRIMs back: normal law', !s.altLaw && !s.dirLaw);
  each(...secs); run(1); ok('two SECs off: a third of the spoilers gone', Math.abs(s.sysK.spoil - 4 / 6) < 0.01, s.sysK); each(...secs);

  // hydraulics: the engines' pumps, the electric ones, a pump taken off for good
  const G = ['1', '2'].map((e) => `ovh.hyd-fuel.green-eng-${e}`), P = (e) => `ovh.hyd-fuel.yellow-disc-${n4 ? e + 2 : e}`;
  each(...G); run(40); ok('green pumps off: no green', S().hyd.p.G < 300 && S().hyd.p.Y > 2900 && amber().some((c) => /HYD G/.test(c)), S().hyd.p);
  press('ovh.elec-pumps.green-a'); run(20); ok('green electric pump: green again', S().hyd.p.G > 2900, S().hyd.p);
  each(...G, 'ovh.elec-pumps.green-a', P(1), P(2), P(2)); run(40); ok('yellow pumps disconnected for good', S().hyd.p.Y < 300, S().hyd.p);
  press('ovh.elec-pumps.yellow-b'); run(20); ok('yellow electric pump', S().hyd.p.Y > 2900, S().hyd.p);

  // electrics: the generators' load, a bus, a breaker
  const gens = (l) => l.map((g) => `ovh.elec-air.gen-${g}`), two = gens(n4 ? ['1', '2'] : ['1a', '1b']), was = X().load;
  each(...two); run(8); ok('two generators off: the others carry more', X().load > was * 1.5 && S().elec.level === 'normal', [was, X().load]);
  if (!n4) { press('ovh.elec-air.drive-gen-2a'); run(60); ok('one generator left: the galleys shed', !S().elec.galley && X().shed, X().load); press('ovh.elec-air.galley'); }
  each(...two); run(3);
  press('ovh.elec-air.bus-1'); run(1); ok('BUS 1 off: the captain\'s screens dark', !Y.screenOn('pfd1') && Y.screenOn('pfd2') && amber().some((c) => /AC ESS/.test(c)));
  press('ovh.elec-air.ac-ess'); run(1); ok('AC ESS FEED ALTN: back', Y.screenOn('pfd1')); each('ovh.elec-air.bus-1', 'ovh.elec-air.ac-ess');
  press('ovh.cb-r.cb-cds'); ok('CDS breaker pulled: the middle screens dark', !Y.screenOn('ewd'));
  press('ovh.cb-r.cb-cds'); run(2); ok('reset: starting', !Y.screenOn('ewd')); run(5); ok('and back', Y.screenOn('ewd'));

  // an engine fire: seen outside too; the FIRE button first, then the bottle
  Y.set('fail', 'fire', 0); run(5); ok('engine 1 fire: warned and seen outside', red().includes('ENG 1 FIRE') && burns().eng[0] > 0.9, [red(), burns()]);
  press('ovh.fire.eng-1-agent-1'); ok('no agent before the FIRE button', !S().eng[0].agents[0]);
  press('ovh.fire.eng-1-fire'); for (let i = 0; i < 400; i++) { const e = S().eng[0]; e.n1 = Y.engine(0, e.n1 ?? 30, 0.1) ?? 30; Y.step(0.1); }
  ok('FIRE button: its fuel is cut', S().eng[0].run === 0 && burns().eng[0] < 0.6, [S().eng[0], burns()]);
  await lucky('ovh.fire.eng-1-agent-1'); run(2); ok('agent 1: the fire is out, the engine shut down', !S().eng[0].fire && amber().includes('ENG 1 SHUT DOWN') && s.sysK.ctl === 1);

  // the APU: start, bleed, test, fire
  each('ovh.lights.apu-master', 'ovh.lights.apu-start'); run(70); ok('the APU starts', S().apu.avail && S().apu.n > 95, S().apu);
  press('ovh.elec-air.apu-bleed'); run(1); ok('its bleed feeds both packs', Q.hooks().packAir(0) && Q.hooks().packAir(1));
  press('ovh.maint.apu-test'); run(7); ok('APU TEST: OK', X().apuTest === 1);
  Y.set('fail', 'apuFire'); run(3); ok('APU fire: warned and seen outside', red().includes('APU FIRE') && burns().apu > 0.2, burns());
  press('ovh.fire.apu-fire'); await lucky('ovh.fire.apu-agent'); ok('APU fire out, the APU off', !S().apu.fire && !S().apu.master, S().apu);

  // smoke in a hold, smoke in the cockpit, no cooling
  Q.fail('cargo'); const h = X().cargo.fwd ? 'fwd' : 'aft'; run(20); ok('cargo smoke', red().some((w) => /CARGO SMOKE/.test(w)) && X().temp[h] > 20, X().temp);
  each(`ovh.cargo-air.${h}-isol`, `ovh.cargo-smoke.${h}-agent`); run(80); ok('isolated, the agent in: it goes out', !X().cargo[h] && !X().bottle[0], X().cargo); press(`ovh.cargo-air.${h}-isol`);
  const clear = ['ovh.cargo-smoke.extract', 'ovh.elec-air.cab-fans', 'ovh.emer.stby-inv'];
  Q.fail('smoke'); run(40); ok('avionics smoke', red().includes('SMOKE AVNCS SMOKE'), X().smoke); each(...clear); run(70); ok('EXTRACT, CAB FANS, BUS ISOL: cleared', !X().smoke, X().smoke); each(...clear);
  press('ovh.vent.blower'); run(260); ok('no cooling: the systems display fails', !Y.screenOn('sd') && amber().includes('VENT AVNCS OVHT'), X().hot);
  press('ovh.vent.blower'); run(45); ok('cooled again', Y.screenOn('sd'));

  // how loud: the calls through the seat's own radio panel and loudspeaker, the third panel when that one is muted
  const said = (id) => { s.msgs.length = 0; press(id); return s.msgs.some((m) => m.text.includes('“')); }, down = (id) => { for (let i = 0; i < 5; i++) press(id, { fx: -1 }); };
  ok('the galley answers', said('ovh.calls.fwd') && Q.volume('CAB') > 0.9, Q.volume('CAB'));
  down('ped.rmp-1.vol-cab'); ok('CAB turned down: not heard', !said('ovh.calls.fwd') && Q.volume('PA') > 0.9, Q.volume('CAB'));
  press('ped.rmp-1.spare-2'); ok('the first panel muted: heard through the third', said('ovh.calls.fwd')); press('ped.rmp-1.spare-2');
  down('gs.capt.loudspeaker'); ok('the loudspeaker off: nothing heard', ['VHF1', 'INT', 'PA', 'AUX'].every((k) => Q.volume(k) === 0));
  each(...Array(4).fill('gs.capt.loudspeaker'), ...Array(4).fill('ped.rmp-1.vol-cab')); ok('and up again', said('ovh.calls.fwd'));

  // fuel overboard, a warmer cabin, the gear by gravity, the cabin's altitude by hand
  const tanks = () => S().fuel.L + S().fuel.C + S().fuel.R, m0 = s.mass, f0 = tanks();
  press('ovh.hyd-fuel.jettison'); run(20); ok('jettison', f0 - tanks() > 250 && m0 - s.mass > 250, [f0 - tanks(), m0 - s.mass]); if (Q.val('ovh.hyd-fuel.jettison')) press('ovh.hyd-fuel.jettison');
  press('ovh.elec-air.cabin', { fx: 1 }); press('ovh.elec-air.cabin', { fx: 1 }); run(300); ok('a warmer cabin', X().temp.cab > 26, X().temp);
  press('ped.park-brk.lg-gravity'); run(0.2); ok('the gear down by gravity, and it can\'t come up', s.gearDown && s.sysK.gearUp === 0); press('ped.park-brk.lg-gravity');
  s.h = 9000; s.groundH = 400; S().air.cabAlt = 6000; press('ovh.lights.mode-sel'); press('ovh.lights.ldg-elev', { fx: -1 }); run(900);
  ok('the cabin at the altitude set by hand', Math.abs(S().air.cabAlt - S().air.altTrgt) < 400, [S().air.cabAlt, S().air.altTrgt]); press('ovh.lights.mode-sel');

  // the emergency descent, the ram air turbine alone, then the batteries
  const F = FG.fmgc.F; press('ped.spd-brk.emer-descent'); run(1); ok('emergency descent', X().des && F.fcu.alt === 10000 && s.sb === 1 && s.spdSel > 300, [F.fcu.alt, F.vert, s.sb, s.spdSel]); press('ped.spd-brk.emer-descent');
  press('ovh.emer.rat-man-on'); each(...gens(n4 ? ['1', '2', '3', '4'] : ['1a', '1b', '2b'])); run(3); ok('the RAT alone', S().elec.level === 'emer' && Y.screenOn('pfd1') && !Y.screenOn('pfd2'), S().elec.level);
  press('ovh.emer.emer-gen'); run(1); ok('EMER GEN off: batteries', S().elec.level === 'bat', S().elec.level); press('ovh.emer.emer-gen');

  // a checkpoint has the switches too, and what is switched after it works; everything repaired
  const snap = Y.snapshot(); press('ovh.fctl.prim-1'); Y.restore(snap); ok('a checkpoint puts the switches back', Q.val('ovh.fctl.prim-1') === 1 && Y.S.a35 === Q.X);
  press('ovh.elec-air.pack-1'); ok('and the others work on it', S().air.pack[0] === 0, S().air.pack); press('ovh.elec-air.pack-1');
  S().fuel.starve.fill(9); FG.pilot.event('repair'); ok('repaired: fuel reaches the engines again', S().fuel.starve.every((t) => !t), S().fuel.starve); run(5); ok('repaired', !red().length && S().hyd.p.Y > 2000 && S().elec.level === 'normal');
  return out;
}

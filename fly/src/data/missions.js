// The missions (src/missions.js plays them; ?play=missions). Real airports, their real runways and ground.
//   type       the aircraft (src/pilot.js TYPES)            at     the airport to land at (none: gates only)
//   rw         the landing runway's course (°, true): the end nearest to it
//   start      { nm } on final that far out (moved in, or up, where the ground is in the way) · { from, rw } lined up
//              on a runway for take-off · { air: [lat, lon], hdg, agl | alt ft, kt } anywhere in the air
//              · { brg, nm, alt ft above the field, kt, hdg } off the threshold on that bearing
//   time       dawn, day, dusk, night (local, the game's sun)
//   wx         cover, rain, storm, fog 0…1; vis km; base ft; temp ° more or less than usual; snow
//              head, cross kt for the landing runway (cross: + from the right), gust kt on top
//   air        turb 0…1 (how rough), crab ° the gear takes sideways, gear × the sink rate it takes, surface 0…1
//   via        [[lat, lon], …] gates to fly through on the way, `snap` km: each moved to the valley floor within that
//              distance; `step` km: more gates between them; `agl` m over the floor; `r` m: the ring's radius
//              (fly/test/missions.html?m=<id>&route=1 works out gates that follow the real valley)
//   events     [{ when: 'start' | { agl: ft } | { nm }, do: a key of src/pilot.js EVENTS, say }]
//   fcu        the glareshield panel is out from the start
//   trees      conifer or jungle: a 3D forest round the runway, where the satellite picture shows one
//   bonus      the second and third star (src/missions.js BONUS); the first is always the landing in one piece
(function () {
  'use strict';
  FG.data.missionGroups = [
    ['wild', '🌲', 'Wilderness', 'Short strips a long way from anywhere'],
    ['wind', '🌬', 'Crosswind', 'From a fresh breeze to a gale'],
    ['alps', '🏔', 'Mountains', 'Valleys, snow and a runway on a slope'],
    ['sos', '🚨', 'Emergencies', 'Something just broke'],
    ['special', '⭐', 'Special', 'Fog, a canyon and a beach'],
  ];
  FG.data.missions = [
    { id: 'woods', group: 'wild', icon: '🌲', level: 1, mins: 5, name: 'The strip in the woods', type: 'DC-3', at: 'QBC', rw: 71,
      start: { nm: 6 }, time: 'day', wx: { cover: 0.3, head: 5, cross: 3, vis: 30 }, trees: 'conifer',
      brief: 'Bella Coola, on the coast of British Columbia: 1,200 m of runway at the bottom of a deep valley, forest up to both edges. Come in over the fjord and follow the valley floor.',
      tips: ['Gear down (G) before 1,000 ft, full flaps (F) under 97 kt.', 'Aim for 90 kt over the trees, then idle and hold the nose up.'],
      bonus: [{ k: 'fpm', max: 300 }, { k: 'left', min: 350 }] },
    { id: 'jungle', group: 'wild', icon: '🦜', level: 2, mins: 6, name: 'Jungle run', type: 'ATR72-600', at: 'SJL', rw: 50,
      start: { nm: 8 }, time: 'day', wx: { cover: 0.95, rain: 0.7, storm: 0.45, vis: 4, base: 1600, head: 10, cross: 8, gust: 9 }, air: { turb: 0.35 }, trees: 'jungle',
      brief: 'São Gabriel da Cachoeira on the upper Rio Negro: no road leads here, and the afternoon storm got here first. Medicine on board, rain on the windscreen.',
      tips: ['Follow the ILS diamonds: you see the runway late.', 'About 115 kt on final. Reverse (R) works well on a wet runway.'],
      bonus: [{ k: 'fpm', max: 360 }, { k: 'centre', max: 6 }] },
    { id: 'supplies', group: 'wild', icon: '📦', level: 3, mins: 28, name: 'Supplies for the valley', type: 'DC-3', at: 'QBC', rw: 251,
      start: { from: 'YAA', rw: 325 }, time: 'dawn', wx: { cover: 0.45, head: 4, cross: 2, vis: 25 }, trees: 'conifer', trees2: 'YAA',
      via: [[52.4663, -125.4327], [52.4629, -125.4887], [52.4224, -125.5846], [52.3926, -125.6907], [52.3801, -125.7402], [52.3666, -125.7788], [52.4048, -125.8639], [52.4061, -125.9310], [52.3998, -125.9552],
        [52.3624, -126.0060], [52.3584, -126.0230], [52.3661, -126.0618], [52.4116, -126.1485], [52.4314, -126.2332], [52.4381, -126.3499], [52.4155, -126.4559], [52.4098, -126.4947]], snap: 0.2, agl: 480, r: 280,
      brief: 'The whole trip: take off from Anahim Lake up on the plateau, drop into the canyon and follow the river between the mountains, 90 km down to the strip at Bella Coola.',
      tips: ['The gates lead down the river. Keep to 120 kt in the canyon and turn early: at the river fork it bends sharply right.', 'You start 1,100 m up: the engines pull less than you are used to.'],
      bonus: [{ k: 'gates' }, { k: 'fpm', max: 400 }] },

    { id: 'school', group: 'wind', icon: '🎓', level: 1, mins: 5, name: 'Crosswind school', type: 'A320', at: 'ZRH', rw: 137,
      start: { nm: 7 }, time: 'day', wx: { cover: 0.35, head: 6, cross: 18, gust: 3, vis: 30 }, air: { turb: 0.08 },
      brief: 'Zurich, 18 knots from the right. The nose points into the wind while you slide down the centre line: that is a crab, and it is right. Kick it straight with the rudder just before the wheels touch.',
      tips: ['Keep the track on the runway, not the nose.', 'At about 30 ft hold Q (rudder left) until the nose is in line. On a phone: the RUDDER buttons.'],
      bonus: [{ k: 'crab', max: 5 }, { k: 'centre', max: 8 }] },
    { id: 'windy', group: 'wind', icon: '🐑', level: 2, mins: 5, name: 'The windy city', type: 'ATR72-600', at: 'WLG', rw: 3,
      start: { nm: 6 }, time: 'dusk', wx: { cover: 0.7, head: 27, cross: -14, gust: 13, vis: 20 }, air: { turb: 0.6 },
      brief: 'Wellington lies in the gap between two islands, and the Roaring Forties squeeze through it. A light turboprop, water at both ends of the runway and air like a gravel road.',
      tips: ['The gusts are airspeed: carry 5 to 10 kt more.', 'Small corrections. Wait for a lull before you flare.'],
      bonus: [{ k: 'fpm', max: 420 }, { k: 'zone', max: 500 }] },
    { id: 'madeira', group: 'wind', icon: '🏝', level: 3, mins: 5, name: 'Storm over Madeira', type: 'A320', at: 'FNC', rw: 44,
      start: { nm: 6 }, time: 'dusk', wx: { cover: 0.8, rain: 0.2, head: 9, cross: -30, gust: 11, vis: 15 }, air: { turb: 0.5 },
      brief: 'Funchal: a good part of the runway stands on pillars over the sea, and the wind tumbles off the mountains beside it. Others have diverted. You have fuel for one good try.',
      tips: ['Flaps 3 and a few knots more: the ailerons bite better.', 'Keep the left wing down after touchdown.'],
      bonus: [{ k: 'crab', max: 6 }, { k: 'fpm', max: 420 }] },
    { id: 'gale', group: 'wind', icon: '🌪', level: 4, mins: 6, name: 'Extreme crosswind', type: 'B777-300ER', at: 'KEF', rw: 90,
      start: { nm: 8 }, time: 'day', wx: { cover: 1, rain: 0.45, base: 1500, vis: 6, temp: -4, head: 10, cross: 42, gust: 14 }, air: { turb: 0.5 },
      brief: 'Keflavík, Iceland: 42 knots straight across the runway, gusting well past 50, more than the book allows. 73 metres of aircraft and nowhere else to go.',
      tips: ['You will see the runway through the side window. That is normal today.', 'Over 18° of crab at touchdown folds the gear: rudder in the flare, then keep steering, it wants to turn into the wind.'],
      bonus: [{ k: 'crab', max: 8 }, { k: 'centre', max: 12 }] },

    { id: 'foehn', group: 'alps', icon: '🏔', level: 2, mins: 6, name: 'Föhn in Innsbruck', type: 'A320', at: 'INN', rw: 261,
      start: { nm: 8 }, time: 'day', wx: { cover: 0.25, head: 6, cross: -19, gust: 11, vis: 40, temp: 8 }, air: { turb: 0.7 },
      brief: 'The warm south wind falls over the Brenner into the Inn valley and turns it into a washing machine. Mountains 2,000 m high on both sides, the runway in the middle.',
      tips: ['It is roughest low down on the south side.', 'Stay on the ILS: the sides of the valley are close.'],
      bonus: [{ k: 'zone', max: 700 }, { k: 'fpm', max: 380 }] },
    { id: 'engadin', group: 'alps', icon: '❄️', level: 3, mins: 5, name: 'Snow in the Engadin', type: 'GLOBAL7500', at: 'SMV', rw: 209,
      start: { nm: 6 }, time: 'day', wx: { cover: 1, rain: 0.5, snow: true, base: 2500, vis: 3.5, temp: -10, head: 5, cross: 9, gust: 6 }, air: { turb: 0.25 }, trees: 'conifer',
      brief: 'Samedan, 1,707 m up, is one of the highest airports in Europe. Your guests are due in St. Moritz, it snows, and 1,800 m of runway are not much for a jet in thin air.',
      tips: ['Thin air: you are faster over the ground than the speed tape says.', 'Down early, spoilers armed (Shift + X), full reverse.'],
      bonus: [{ k: 'fpm', max: 320 }, { k: 'left', min: 300 }] },
    { id: 'altiport', group: 'alps', icon: '⛷', level: 4, mins: 4, name: 'The altiport', type: 'JU52', at: 'CVF', rw: 222,
      start: { nm: 3.5 }, time: 'day', wx: { cover: 0.15, head: 3, cross: 2, vis: 40, temp: -6 }, air: { turb: 0.12, gear: 2.4 }, trees: 'conifer',
      brief: 'Courchevel: 537 m of runway between ski slopes, and it climbs as steeply as a ramp. You land uphill. There is no going around: the mountain starts where the runway ends.',
      tips: ['Fly level at the foot of the runway and pull up along the slope as you touch.', '70 kt, and keep some power on until the wheels are down.'],
      bonus: [{ k: 'zone', max: 200 }, { k: 'centre', max: 5 }] },

    { id: 'glider', group: 'sos', icon: '🪂', level: 3, mins: 7, name: 'The Atlantic glider', type: 'A330-200', at: 'TER', rw: 321,
      start: { brg: 118, nm: 14, alt: 7500, kt: 230, hdg: 300 }, time: 'dawn', wx: { cover: 0.2, head: 7, cross: 4, vis: 40 },
      events: [{ when: 'start', do: 'failAll', say: 'Both engines are out of fuel. You are a glider: Lajes is ahead.' }],
      brief: 'A fuel leak over the Atlantic, and both engines have stopped. The only runway in reach is Lajes on the Azores, 14 miles ahead. You get one approach and no thrust to fix it.',
      tips: ['About 220 kt glides best. Too high? S-turns, speed brakes (X), then the gear.', 'With little hydraulic power flaps and gear are slow: start early.'],
      bonus: [{ k: 'zone', max: 900 }, { k: 'fpm', max: 500 }] },
    { id: 'fire', group: 'sos', icon: '🔥', level: 2, mins: 10, name: 'Fire after take-off', type: 'B737-800', at: 'NCE', rw: 44,
      start: { from: 'NCE', rw: 44 }, time: 'day', wx: { cover: 0.2, head: 8, cross: 2, vis: 40 },
      events: [{ when: { agl: 700 }, do: 'fire0', say: 'ENGINE 1 FIRE. Climb to 2,000 ft, shut it down and come back.' }],
      brief: 'A normal departure from Nice, until the left engine catches fire just off the ground. Fight the fire, fly a circuit over the sea on one engine and land again.',
      tips: ['Fire: overhead (0), ENG 1 FIRE pushbutton, then AGENT 1.', 'For the approach pick a lower speed ([ ]) or set the thrust yourself: the autothrust wants 250 kt.', 'Any runway at Nice counts, in either direction.'],
      bonus: [{ k: 'time', max: 600 }, { k: 'fpm', max: 400 }] },

    { id: 'fog', group: 'special', icon: '🌫', level: 2, mins: 7, name: 'Blind in the fog', type: 'A350-900', at: 'ZRH', rw: 137,
      start: { nm: 11 }, time: 'dawn', wx: { cover: 0, fog: 1, vis: 0.25, head: 3, cross: 2 },
      fcu: true,
      brief: 'Zurich is in the soup: you will not see the runway before the wheels are on it. The A350 can land by itself, if you set it up right.',
      tips: ['Autopilot on (U), approach mode (J), levers in CL (2).', 'Gear and flaps are still yours. At "retard" pull the levers to idle (1).'],
      bonus: [{ k: 'auto' }, { k: 'centre', max: 5 }] },
    { id: 'canyon', group: 'special', icon: '🏜', level: 3, mins: 7, name: 'Canyon run', type: 'F-15C',
      start: { air: [36.2451, -111.8243], hdg: 160, agl: 2300, kt: 300 }, time: 'dusk', wx: { cover: 0.1, head: 0, cross: 0, vis: 40 },
      via: [[36.2049, -111.8062], [36.1618, -111.8132], [36.1188, -111.8258], [36.0852, -111.8604], [36.0554, -111.9008], [36.0472, -111.9218], [36.0505, -111.9748], [36.0714, -112.0219], [36.0938, -112.0682],
        [36.0993, -112.1216], [36.1021, -112.1590], [36.1016, -112.2066], [36.1324, -112.2442], [36.1517, -112.2930], [36.1909, -112.3175], [36.2297, -112.3419]], snap: 0.2, agl: 650, r: 330, climb: 0.12, sink: 0.12,
      brief: 'The Grand Canyon from the inside: follow the Colorado through the gates, below the rim, in a fighter. No runway today. The mission ends at the last gate.',
      tips: ['About 300 kt. Much faster, and the turns get wider than the canyon.', 'Turn before the gate, not after it: bank hard and pull. You have 9 g to spend.'],
      bonus: [{ k: 'gates' }, { k: 'time', max: 405 }] },
    { id: 'beach', group: 'special', icon: '🏖', level: 4, mins: 3, name: 'Over the hill, onto the beach', type: 'JU52', at: 'SBH', rw: 88,
      start: { nm: 3 }, time: 'day', wx: { cover: 0.2, head: 11, cross: 3, gust: 4, vis: 40 }, air: { turb: 0.2 },
      brief: 'St. Barths: a road on a hilltop right before the threshold, 650 m of runway behind it, then swimmers. Clear the hill by a few metres and drop down the other side.',
      tips: ['Cross the hill at 75 kt with full flaps, then idle and nose down.', 'Not down by the middle? Full power and round again.'],
      bonus: [{ k: 'zone', max: 260 }, { k: 'left', min: 120 }] },
  ];
})();

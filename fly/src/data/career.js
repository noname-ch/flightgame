// The career (?play=career, src/career.js): the aircraft and how each is won, the special flights, and what there is to
// find on the map. Money in the game's own currency, points = research points.
(function () {
  'use strict';
  const D = FG.data.career = {};

  D.start = { money: 8000, points: 0, type: 'DC-3' };
  // where a career can begin (short names; every one takes a DC-3 and has something to find close by)
  D.homes = ['INN', 'ZRH', 'SZG', 'GVA', 'BER', 'EDI', 'KEF', 'JFK', 'SFO', 'YVR', 'GIG', 'CPT', 'HND', 'SYD', 'ZQN'];

  // ---------- the aircraft ----------
  //   earn    what a middling job pays with it           line, after   its place in the research tree
  //   points  to research it   price  to buy it then     km            how far its jobs go
  //   know    times the research points its flights bring (1 if left out)
  //   runway  m it needs       rough  takes grass and gravel          cross   kt of crosswind its jobs may have
  // (every type of src/pilot.js TYPES is here: the smoke test looks)
  D.lines = [
    ['props', 'Propellers', 'Short strips, small cargo'],
    ['airbus', 'Airbus', 'Fly-by-wire, from short to long haul'],
    ['boeing', 'Boeing', 'Conventional controls'],
    ['four', 'Four engines', 'The heavy ones'],
  ];
  const W = { km: [350, 1500], runway: 2500, cross: 26, know: 1.8 };
  D.planes = {
    'DC-3': { line: 'props', points: 0, price: 0, earn: 12000, km: [40, 130], runway: 800, rough: true, cross: 12 },
    'ATR72-600': { line: 'props', after: 'DC-3', points: 80, price: 65000, earn: 19000, km: [80, 280], runway: 1250, cross: 20 },
    'Q400': { line: 'props', after: 'ATR72-600', points: 140, price: 130000, earn: 26000, km: [100, 380], runway: 1400, cross: 20 },
    'A320': { line: 'airbus', after: 'ATR72-600', points: 180, price: 230000, earn: 42000, know: 1.4, km: [200, 900], runway: 1800, cross: 26 },
    'A330-300': { ...W, line: 'airbus', after: 'A320', points: 280, price: 500000, earn: 70000 },
    'A330-200': { ...W, line: 'airbus', after: 'A330-300', points: 300, price: 600000, earn: 77000 },
    'A330-900': { ...W, line: 'airbus', after: 'A330-200', points: 340, price: 750000, earn: 88000 },
    'A350-900': { ...W, line: 'airbus', after: 'A330-900', points: 420, price: 1000000, earn: 110000, know: 2.1 },
    'A350-1000': { ...W, line: 'airbus', after: 'A350-900', points: 500, price: 1350000, earn: 130000, know: 2.1 },
    'B737-800': { line: 'boeing', after: 'ATR72-600', points: 180, price: 220000, earn: 41000, know: 1.4, km: [200, 900], runway: 1800, cross: 24 },
    'B787-8': { ...W, line: 'boeing', after: 'B737-800', points: 280, price: 520000, earn: 72000 },
    'B787-9': { ...W, line: 'boeing', after: 'B787-8', points: 320, price: 680000, earn: 84000 },
    'B787-10': { ...W, line: 'boeing', after: 'B787-9', points: 360, price: 800000, earn: 95000 },
    'B777-300ER': { ...W, line: 'boeing', after: 'B787-10', points: 480, price: 1250000, earn: 125000, know: 2.1 },
    'A340-300': { ...W, line: 'four', after: 'A330-300', points: 300, price: 560000, earn: 74000 },
    'A340-600': { ...W, line: 'four', after: 'A340-300', points: 380, price: 900000, earn: 98000 },
    'A380-800': { ...W, line: 'four', after: 'A340-600', points: 600, price: 2000000, earn: 170000, know: 2.1 },
    // not for sale: won (D.special)
    'JU52': { special: 'presents', earn: 15000, km: [30, 100], runway: 650, rough: true, cross: 10 },
    'GLOBAL7500': { special: 'vip', earn: 60000, know: 1.6, km: [250, 1300], runway: 1700, cross: 20 },
    'F-15C': { special: 'canyon', earn: 65000, know: 1.6, km: [120, 600], runway: 2200, cross: 20 },
    'B747-400': { ...W, special: 'cargo', earn: 120000, know: 2.1 },
    'CONCORDE': { ...W, special: 'museum', earn: 190000, know: 2.1, km: [700, 2600], runway: 3000, cross: 16 },
  };

  // ---------- the special aircraft ----------
  D.special = [
    { id: 'presents', type: 'JU52', icon: '🎄', name: 'Presents for the north', text: 'Bring presents to five snowy airports with your DC-3. Only from 1 December to 6 January, but it comes back every winter, and what you delivered stays delivered.' },
    { id: 'canyon', type: 'F-15C', icon: '🏜', name: 'The canyon run', text: 'Fly the mission Canyon run in a borrowed F-15 and win its star for the time.' },
    { id: 'vip', type: 'GLOBAL7500', icon: '🥂', name: 'The quiet guest', text: 'Fly 10 VIP jobs in a row without a landing harder than 400 ft/min. One hard landing, and you start again.' },
    { id: 'cargo', type: 'B747-400', icon: '📦', name: 'Heavy cargo', text: 'Five cargo flights in a borrowed Jumbo, each harder than the one before.', needs: 'A wide-body of your own first: any A330, A340, A350, 777 or 787' },
    { id: 'museum', type: 'CONCORDE', icon: '🏛', name: 'Where the Concordes sleep', text: 'A real Concorde stands on display in each of 13 places from Sinsheim to Seattle. Fly over any five of them.' },
  ];
  // (as src/data/missions.js; `pic`: the picture while the ground loads)
  const snow = (o) => ({ cover: 1, rain: 0.3, snow: true, base: 2500, vis: 6, temp: -8, ...o });
  D.presents = [
    { id: 'xmas-inn', name: 'Presents for Innsbruck', type: 'DC-3', at: 'INN', rw: 261, start: { nm: 5 }, time: 'day', wx: snow({ head: 5, cross: 3, vis: 9 }), air: { turb: 0.15 }, bonus: [{ k: 'fpm', max: 300 }, { k: 'zone', max: 600 }], tips: ['Follow the valley down. Gear (G), then full flaps (F) under 97 kt.'] },
    { id: 'xmas-smv', name: 'Presents for the Engadin', type: 'DC-3', at: 'SMV', rw: 209, start: { nm: 5 }, time: 'dawn', wx: snow({ head: 4, cross: 6, vis: 6 }), air: { turb: 0.2 }, trees: 'conifer', bonus: [{ k: 'fpm', max: 320 }, { k: 'centre', max: 6 }], tips: ['1,707 m up: the old engines pull less, and you are faster over the ground.'] },
    { id: 'xmas-svj', name: 'Presents for the Lofoten', type: 'DC-3', at: 'SVJ', rw: 12, start: { nm: 5 }, time: 'day', wx: snow({ head: 9, cross: -8, gust: 6, vis: 7 }), air: { turb: 0.3 }, bonus: [{ k: 'left', min: 200 }, { k: 'fpm', max: 340 }], tips: ['Svolvær has 820 m between sea and rock. Touch down early.'] },
    { id: 'xmas-tos', name: 'Presents for Tromsø', type: 'DC-3', at: 'TOS', rw: 193, start: { nm: 6 }, time: 'night', wx: snow({ head: 8, cross: 11, gust: 6, vis: 6 }), air: { turb: 0.3 }, bonus: [{ k: 'centre', max: 6 }, { k: 'fpm', max: 340 }], tips: ['Polar night. The lights of the runway lie along the shore of the island.'] },
    { id: 'xmas-rvn', name: 'The last stop: Rovaniemi', type: 'DC-3', at: 'RVN', rw: 217, start: { nm: 6 }, time: 'night', wx: snow({ head: 6, cross: -9, gust: 8, vis: 4 }), air: { turb: 0.35 }, trees: 'conifer', bonus: [{ k: 'fpm', max: 250 }, { k: 'zone', max: 500 }], tips: ['The home airport of Father Christmas. He is watching: land softly.'] },
  ].map((m) => ({ ...m, pic: 'career', icon: '🎁', level: 2, mins: 5 }));
  D.cargo = [
    { id: 'cargo-1', name: 'Salmon to Anchorage', at: 'ANC', rw: 90, start: { nm: 9 }, time: 'day', wx: { cover: 0.4, head: 8, cross: 4, vis: 30 }, air: { turb: 0.08 }, bonus: [{ k: 'fpm', max: 400 }, { k: 'centre', max: 8 }], tips: ['A quiet one to get to know her. 155 kt, and everything early.'] },
    { id: 'cargo-2', name: 'Racing cars to Dubai', at: 'DXB', rw: 121, start: { nm: 9 }, time: 'dusk', wx: { cover: 0.1, head: 6, cross: 15, gust: 6, vis: 7 }, air: { turb: 0.2 }, bonus: [{ k: 'crab', max: 5 }, { k: 'fpm', max: 400 }], tips: ['Wind from the right and dust in the air. Kick the nose straight at 30 ft.'] },
    { id: 'cargo-3', name: 'Night freight to Narita', at: 'NRT', rw: 149, start: { nm: 9 }, time: 'night', wx: { cover: 1, rain: 0.6, base: 1500, vis: 5, head: 10, cross: -21, gust: 9 }, air: { turb: 0.35 }, bonus: [{ k: 'centre', max: 9 }, { k: 'zone', max: 700 }], tips: ['Rain, dark and 21 kt across. Trust the ILS diamonds until the lights come.'] },
    { id: 'cargo-4', name: 'Roses from Quito', at: 'UIO', rw: 358, start: { nm: 9 }, time: 'day', wx: { cover: 0.85, rain: 0.4, storm: 0.4, base: 3000, vis: 8, head: 8, cross: 14, gust: 10 }, air: { turb: 0.4 }, bonus: [{ k: 'fpm', max: 450 }, { k: 'left', min: 900 }], tips: ['The airport lies 2,400 m up: 155 kt on the tape are 175 over the ground.'] },
    { id: 'cargo-5', name: 'The turbine for La Paz', at: 'LPB', rw: 92, start: { nm: 9 }, time: 'dusk', wx: { cover: 0.9, rain: 0.3, storm: 0.5, base: 2500, vis: 8, head: 12, cross: -20, gust: 12 }, air: { turb: 0.45 }, bonus: [{ k: 'centre', max: 10 }, { k: 'left', min: 500 }], tips: ['4,060 m: the highest big airport there is. You touch down at 190 kt over the ground, so touch down early.'] },
  ].map((m, i) => ({ ...m, type: 'B747-400', livery: 'white', pic: 'career', icon: '📦', level: Math.min(4, i + 1), mins: 6, pay: 40000 + 25000 * i }));
  // where a real Concorde is on display
  D.museum = [
    ['con-sinsheim', 'Sinsheim', 49.2388, 8.8970, 'Technik Museum: on the roof, next to its Soviet rival'], ['con-toulouse', 'Toulouse', 43.6638, 1.3617, 'Aeroscopia, where she was built'],
    ['con-lebourget', 'Le Bourget', 48.9472, 2.4350, 'Musée de l\'Air: two of them, one the very first'], ['con-cdg', 'Paris Charles de Gaulle', 49.0137, 2.5410, 'On a pedestal by Terminal 3'],
    ['con-duxford', 'Duxford', 52.0970, 0.1330, 'Imperial War Museum'], ['con-manchester', 'Manchester', 53.3503, -2.2860, 'Runway Visitor Park'], ['con-filton', 'Bristol Filton', 51.5250, -2.5830, 'Aerospace Bristol: the last one that flew'],
    ['con-brooklands', 'Brooklands', 51.3510, -0.4690, 'Inside the old race track at Weybridge'], ['con-yeovilton', 'Yeovilton', 51.0070, -2.6390, 'Fleet Air Arm Museum'], ['con-eastfortune', 'East Fortune', 56.0000, -2.7150, 'National Museum of Flight, Scotland'],
    ['con-newyork', 'New York', 40.7645, -74.0000, 'On the pier beside the carrier Intrepid'], ['con-dulles', 'Washington Dulles', 38.9110, -77.4440, 'Udvar-Hazy Center'], ['con-seattle', 'Seattle', 47.5180, -122.2965, 'Museum of Flight, Boeing Field'],
  ].map(([id, name, lat, lon, say]) => ({ id, name, lat, lon, say, set: 'museum', r: 4, below: 6000, pay: 5000 }));

  // ---------- to find on the map ----------
  //   r km to come within, below: ft over the ground at most, pay money, hint: a hidden one (no name, no mark until found)
  const L = (set, r, below, pay) => ([id, name, lat, lon, say]) => ({ id, name, lat, lon, say, set, r, below, pay });
  D.finds = [
    ...[
      ['matterhorn', 'Matterhorn', 45.9766, 7.6585, '4,478 m, and the shape every child draws'], ['montblanc', 'Mont Blanc', 45.8326, 6.8652, 'The top of the Alps'], ['eiger', 'Eiger north face', 46.5776, 8.0053, '1,800 m straight down'],
      ['zugspitze', 'Zugspitze', 47.4211, 10.9853, 'The top of Germany'], ['neuschwanstein', 'Neuschwanstein', 47.5576, 10.7498, 'The castle all the others copy'], ['geiranger', 'Geirangerfjord', 62.1040, 7.0900, 'Waterfalls on both sides'], ['preikestolen', 'Preikestolen', 58.9864, 6.1904, 'A pulpit 604 m over the fjord'],
      ['lochness', 'Loch Ness', 57.3229, -4.4244, 'Nothing seen. As always'], ['denali', 'Denali', 63.0692, -151.0070, 'The top of North America'], ['halfdome', 'Half Dome', 37.7460, -119.5332, 'Yosemite\'s broken egg'], ['grandcanyon', 'Grand Canyon', 36.1069, -112.1129, '1,600 m deep'],
      ['monumentvalley', 'Monument Valley', 36.9830, -110.1000, 'You know it from every western'], ['tablemountain', 'Table Mountain', -33.9628, 18.4098, 'Often with a tablecloth of cloud'], ['aoraki', 'Aoraki / Mount Cook', -43.5950, 170.1418, 'The cloud piercer'], ['everest', 'Mount Everest', 27.9881, 86.9250, 'There is nothing higher'],
      ['aconcagua', 'Aconcagua', -32.6532, -70.0109, 'The top of the Americas'], ['paine', 'Torres del Paine', -50.9423, -73.4068, 'Three towers at the end of the world'], ['uluru', 'Uluru', -25.3444, 131.0369, 'Red, and alone'],
    ].map(L('mountains', 6, 12000, 5000)),
    ...[
      ['goldengate', 'Golden Gate Bridge', 37.8199, -122.4783, 'Over it, please'], ['liberty', 'Statue of Liberty', 40.6892, -74.0445, 'With a tablet and a torch'], ['niagara', 'Niagara Falls', 43.0799, -79.0747, 'Two countries, one roar'], ['rio', 'Sugarloaf, Rio', -22.9486, -43.1566, 'And the statue on the next hill'], ['iguazu', 'Iguazú Falls', -25.6953, -54.4367, '275 waterfalls'],
      ['machupicchu', 'Machu Picchu', -13.1631, -72.5450, 'The city in the clouds'], ['victoria', 'Victoria Falls', -17.9243, 25.8572, 'The smoke that thunders'], ['giza', 'Pyramids of Giza', 29.9792, 31.1342, '4,500 years old'], ['eiffel', 'Eiffel Tower', 48.8584, 2.2945, 'Built to be taken down after 20 years'], ['stonehenge', 'Stonehenge', 51.1789, -1.8262, 'Nobody is quite sure'],
      ['cologne', 'Cologne Cathedral', 50.9413, 6.9583, 'It took 632 years'], ['brandenburg', 'Brandenburg Gate', 52.5163, 13.3777, 'Once in the middle of a wall'], ['rhinefall', 'Rhine Falls', 47.6779, 8.6155, 'The biggest in Europe'], ['burj', 'Burj Khalifa', 25.1972, 55.2744, '828 m: watch your height'], ['angkor', 'Angkor Wat', 13.4125, 103.8670, 'The jungle nearly had it'], ['sydney', 'Sydney Opera House', -33.8568, 151.2153, 'Sails that never move'],
    ].map(L('sights', 4, 5000, 4000)),
    ...[
      ['etna', 'Etna', 37.7510, 14.9934, 'It is nearly always smoking'], ['vesuvius', 'Vesuvius', 40.8210, 14.4260, 'Asleep, over a big city'], ['teide', 'Teide', 28.2723, -16.6425, 'The top of Spain'], ['fuji', 'Mount Fuji', 35.3606, 138.7274, 'Come in the morning, before the clouds'],
      ['sthelens', 'Mount St. Helens', 46.1914, -122.1956, 'It lost its top in 1980'], ['kilimanjaro', 'Kilimanjaro', -3.0674, 37.3556, 'Snow on the equator'], ['eyjafjalla', 'Eyjafjallajökull', 63.6314, -19.6083, 'The one that stopped every flight in Europe in 2010'],
    ].map(L('volcanoes', 6, 14000, 8000)),
    ...[
      ['navagio', 'The smugglers\' ship', 37.8594, 20.6247, 'The Panagiotis ran aground here in 1980', 'A rusty ship lies on a white beach under cliffs, in the north-west of the Greek island of Zakynthos.'],
      ['douglas', 'The Douglas on the beach', 63.4591, -19.3647, 'A US Navy cousin of your DC-3. Everyone walked away in 1973', 'One of your DC-3\'s family lies on the black sand of Iceland\'s south coast, west of Vík.'],
      ['bohlen', 'The ship in the desert', -23.9953, 14.4572, 'The Eduard Bohlen, stranded in fog in 1909. The desert has grown round her', 'A ship lies in the middle of the sand, 400 m from the sea, about 120 km south of Walvis Bay.'],
      ['maheno', 'The Maheno', -25.2670, 153.2390, 'An ocean liner, blown ashore by a cyclone in 1935', 'A liner rusts on the endless east beach of the biggest sand island in the world, in Queensland.'],
      ['tempelhof', 'Tempelhof', 52.4731, 13.4039, 'Every 90 seconds an aircraft landed here in 1948. Now people fly kites', 'An old airfield in the middle of Berlin, now a park as big as a town.'],
      ['kaitak', 'Kai Tak', 22.3150, 114.2050, 'The runway of the checkerboard approach', 'The old runway of Hong Kong still sticks out into the harbour, on the Kowloon side.'],
      ['fornebu', 'Fornebu', 59.8960, 10.6170, 'Oslo flew from here until 1998', 'Before 1998 Oslo\'s airport was on a peninsula just west of the city.'],
      ['boneyard', 'The boneyard', 32.1530, -110.8300, 'Some 4,000 aircraft, waiting in the dry air', 'Thousands of old aircraft stand in rows in the desert, on the edge of Tucson.'],
      ['nazca', 'The Nazca lines', -14.7390, -75.1300, 'A hummingbird 93 m long', 'Giant animals are drawn in the desert of southern Peru. You only see them from above.'],
      ['darvaza', 'The Door to Hell', 40.2526, 58.4397, 'A gas crater that has burned since the 1970s', 'A hole in the Karakum desert has been on fire for 50 years, some 260 km north of Ashgabat.'],
    ].map(([id, name, lat, lon, say, hint]) => ({ id, name, lat, lon, say, hint, set: 'hidden', r: 2.5, below: 2000, pay: 15000 })),
    ...D.museum,
  ];
  D.sets = [
    { id: 'volcanoes', icon: '🌋', name: 'Volcanoes', prize: 60000, livery: true, text: 'All seven: a big bonus and the Magma livery' },
    { id: 'mountains', icon: '🏔', name: 'Mountains', prize: 90000 },
    { id: 'sights', icon: '🗽', name: 'Sights', prize: 80000 },
    { id: 'hidden', icon: '🕵️', name: 'Hidden places', prize: 120000, text: 'Only a hint. Fly low: under 2,000 ft' },
    { id: 'museum', icon: '🏛', name: 'Concordes on display', prize: 60000, text: 'Any five win you a Concorde' },
  ];
  D.photo = 0.5; // (a picture of it in photo mode, F9: this share of its reward once more)
  D.livery = { id: 'career-magma', name: 'Magma', title: 'MAGMA', titleColor: 0xffb13b, body: 0x24262c, wing: 0x8b9098, engine: 0xd8401f, belly: { color: 0xd8401f, from: 0.72, nose: 0.25, line: 0xffb13b, lineWidth: 0.05 },
    fin: 0xd8401f, tail: true, mark: { kind: 'logo', logo: 'sun', color: 0xffb13b }, winglet: 0xffb13b, finish: { gloss: 0.9 }, group: 'Career' };

  // ---------- jobs ----------
  //   pay: times what the aircraft earns; bonus: the stars (src/missions.js BONUS) for easy, middling and hard ones
  D.jobs = {
    cargo: { icon: '📦', pay: 1, what: ['Spare parts', 'Mail', 'Fresh fish', 'Tyres', 'Tools', 'Medicine for animals', 'Books', 'Coffee', 'Machine parts', 'Flowers'], bonus: () => [{ k: 'zone', max: 600 }, { k: 'centre', max: 8 }] },
    pax: { icon: '🧳', pay: 1.05, what: ['Holiday guests', 'A football team', 'A school class', 'Commuters', 'A choir', 'Hikers', 'Conference guests'], bonus: () => [{ k: 'fpm', max: 300 }, { k: 'centre', max: 8 }] },
    vip: { icon: '🥂', pay: 1.35, what: ['A film star', 'A minister', 'A conductor and her violin', 'A chef with three stars', 'A shy billionaire'], bonus: () => [{ k: 'fpm', max: 200 }, { k: 'centre', max: 5 }] },
    medical: { icon: '🚑', pay: 1.3, what: ['A donor heart', 'Blood for the hospital', 'A patient and a doctor', 'Vaccines on ice'], bonus: (sec) => [{ k: 'time', max: sec }, { k: 'fpm', max: 350 }] },
  };
  D.hardVip = 400; // ft/min
  D.weather = [ // easy, middling, hard: what the job pays times this
    { name: 'calm', pay: 1, points: 0 }, { name: 'windy', pay: 1.35, points: 10 }, { name: 'rough', pay: 1.8, points: 20 },
  ];
  D.points = { flight: 20, star: 10, mission: 25, find: 15 };
  D.half = 0.45;    // (only the landing: this share of the pay, half the points)
  D.star = 0.25;    // (each star past the first: that much more)
  D.extra = 0.1;    // (each bonus: a soft touchdown, a strong crosswind, a short runway)
  D.repair = 0.3;   // (a crash: this share of what the aircraft earns)
  D.missions = [0, 15000, 30000, 55000, 90000]; // (by level, for the first star; the others D.star more each, once; again: a fifth)
  D.first = 0.08;   // (the first landing at an airport: this share of what the aircraft earns)
  D.balloon = 4000;
  D.ticket = [300, 0.35]; // (as a passenger: this much, and this much a km)
})();

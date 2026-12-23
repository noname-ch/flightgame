// 3D model of each aircraft type: models/<file>.glb, drawn in the 3D view (js/view3d.js) and in the hangar
// (js/hangar3d.js). Types without their own model use a close relative. Each type also has a picture for the
// hangar tiles, models/hangar/<type>.webp, and a top view for the map, models/icons/<type>.webp (see typeSlug).
// After adding a model or a type, open tools/hangar_shots.html to make the pictures and icons.
FG.data.models = {
  'DHC6-400': 'dhc6', 'DO228NG': 'do228', 'B1900D': 'b1900d', 'SAAB340': 'saab340', 'SAAB2000': 'saab2000',
  'DO328': 'atr42', 'ATR42-600': 'atr42', 'ATR72-600': 'atr42', 'Q400': 'q400',
  'ERJ145': 'crj700', 'CRJ200': 'crj700', 'CRJ900': 'crj900', 'F100': 'crj900', 'RJ100': 'bae146',
  'E175': 'e170', 'E190': 'e190', 'E195': 'e190', 'E190-E2': 'e190', 'E195-E2': 'e190', 'SSJ100': 'e190',
  'A220-100': 'cs100', 'A220-300': 'cs300',
  'A318': 'a318', 'A319': 'a319', 'A320': 'a320', 'A320neo': 'a20n', 'C919': 'a320',
  'A321': 'a321', 'A321neo': 'a321', 'A321XLR': 'a321',
  'B737-700': 'b737', 'B737-800': 'b738', 'B737-8': 'b738', 'B737-9': 'b739', 'B757-200': 'b752', 'MD-82': 'crj900',
  'B767-300ER': 'b763', 'A330-200': 'a332', 'A330-300': 'a333', 'A330-900': 'a333',
  'B787-8': 'b788', 'B787-9': 'b789-9', 'B787-10': 'b789', 'A340-600': 'a346', 'A350-900': 'a359-9', 'A350-1000': 'a359',
  'A350-900ULR': 'a359', 'A350-1000ULR': 'a359', 'A350-2000': 'a359', 'A350-20000': 'a359',
  'B777-200ER': 'b772', 'B777-300ER': 'b773', 'B777-9': 'b773', 'B747-400': 'b744', 'B747-8': 'b748', 'A380-800': 'a380',
  'JU52': 'ju52', 'DC-3': 'dc3', 'CONCORDE': 'concorde',
  // flown by hand only (Fly it yourself, flightgame-fly), not an airline type: the Global 7500 is drawn as its Bombardier relative
  'GLOBAL7500': 'crj700',
  // ... and a fighter in its own US Air Force paint (FG.data.ownPaint)
  'F-15C': 'f15',
  // story-mode types: none has its own model yet, each borrows a relative's
  'DC-4': 'dc3', 'CV-340': 'dc3', 'DC-6B': 'dc3', 'L-1049G': 'dc3', 'DC-7C': 'dc3', 'VC-700': 'saab2000',
  'BRIT-310': 'saab2000', 'L-188': 'saab2000', 'IL-18': 'saab2000', 'TU-114': 'saab2000', 'HS748': 'saab340',
  'YS-11': 'saab340', 'EMB110': 'b1900d', 'EMB120': 'b1900d', 'DHC6': 'dhc6', 'DHC7': 'q400', 'DASH8-100': 'q400',
  'F27': 'atr42', 'ATR42-300': 'atr42', 'F50': 'atr42', 'ATR72-500': 'atr42', 'YAK-40': 'crj700', 'CRJ100': 'crj700',
  'CRJ700': 'crj700', 'VFW614': 'e170', 'E170': 'e170', 'BAE146': 'bae146', 'BAC111': 'crj900', 'TU-134': 'crj900',
  'F28': 'crj900', 'F70': 'crj900', 'CARAVELLE': 'crj900', 'B727-100': 'crj900', 'VC10': 'crj900',
  'TRIDENT': 'crj900', 'DC-9-30': 'crj900', 'B727-200': 'crj900', 'IL-62': 'crj900', 'TU-154': 'crj900',
  'DC-9-50': 'crj900', 'MD-81': 'crj900', 'B717': 'crj900', 'TU-104': 'b752', 'COMET4': 'a346', 'B707-120': 'a346',
  'CV-880': 'a346', 'B720': 'a346', 'DC-8-50': 'a346', 'B707-320B': 'a346', 'DC-8-63': 'a346', 'IL-86': 'a346',
  'A340-300': 'a343', 'B737-200': 'b737', 'B737-300': 'b737', 'B747-100': 'b744', 'B747-200B': 'b744',
  'B747SP': 'b744', 'DC-10-10': 'dc1010', 'L-1011': 'b772', 'DC-10-30': 'dc1030', 'MD-11': 'b772', 'A300': 'a332',
  'A310': 'a332', 'B767-200': 'b763', 'TU-144': 'concorde',
};

// The aircraft each model shows: its length (m) and fuselage height (m, as `dia` in looks.js). A type that
// borrows a relative's model is drawn with its own length, but with the model's wing and a fuselage as thick
// as its own (js/models3d.js modelSize): a stretched variant gets longer, not bigger all round.
FG.data.modelSize = {
  dhc6: [15.75, 1.8], do228: [16.37, 1.8], b1900d: [17.74, 1.9], saab340: [19.7, 2.3], saab2000: [27.3, 2.3],
  atr42: [22.77, 2.9], q400: [32.59, 2.7], crj700: [32.46, 2.7], crj900: [36.36, 2.7], bae146: [28.31, 3.6],
  e170: [29.8, 3.3], e190: [35.83, 3.3], cs100: [35.02, 3.7], cs300: [38.17, 3.7],
  a318: [31.71, 4.1], a319: [33.89, 4.1], a320: [38.27, 4.1], a20n: [37.57, 4.14], a321: [44.52, 4.1],
  b737: [34.93, 4.0], b738: [39.42, 4.0], b739: [40.62, 4.0], b752: [46.34, 4.0], b763: [55.2, 5.4],
  a332: [58.36, 5.6], a333: [63.05, 5.6], a343: [63.69, 5.64], a346: [77.12, 5.6], a359: [66.8, 6.1], 'a359-9': [66.8, 6.09], a380: [72.72, 8.4],
  b788: [56.68, 5.9], b789: [65.9, 5.9], 'b789-9': [62.81, 5.9], b772: [64.43, 6.2], b773: [74.38, 6.2], b744: [70.94, 6.5], b748: [76.55, 6.5],
  dc1010: [55.5, 6.0], dc1030: [55.35, 6.0], ju52: [19.01, 2.2], dc3: [19.68, 2.4], concorde: [61.77, 3.3],
  f15: [19.43, 3.0],
};

// Where a model's fuselage is lengthened for a longer type (FG.data.looks `plugs`, js/models3d.js reshape), in model
// units (y along the nose): `front` and `back` are barrel sections (y from, to: rings of the fuselage that no
// triangle crosses, cabin windows included), ahead of the wing and behind it, repeated as plugs; `ahead` = about the
// share of the new length put in ahead of the wing; `body` = |x| within which a triangle is fuselage. `engine`: a box
// round one engine (|x|, y, z) and the point it grows from (|x|, y, z: the back of the nacelle's top, under the pylon).
FG.data.plugs = {
  a359: { front: [0.25, 0.345], back: [-0.23, -0.2], ahead: 0.55, body: 0.06,
    engine: { x: [0.12, 0.19], y: [0.045, 0.175], z: [-0.125, -0.056], at: [0.155, 0.081, -0.059] } },
};

// Where a model's engines are (the right one; the left is mirrored): the box every piece of an engine lies in, and the
// top of the nacelle at its back, which a type with bigger engines (FG.data.looks `engines`) grows them from
// (js/models3d.js growEngines).
// A light model drawn instead of a heavy one where the picture is small (the 2D map's icons: js/icons3d.js) and on
// phones, tablets and browsers without a graphics chip (js/models3d.js loadModel, weakDevice).
FG.data.liteModels = { a20n: 'a320' };

FG.data.engineBox = {
  a320: { x: [0.135, 0.195], y: [0.06, 0.205], z: [-0.155, -0.09], at: [0.1645, 0.068, -0.092] },
};

// File name of a type's hangar picture and map icon: 'B737-8' -> 'b737-8'.
// Models drawn in their own paint, not in a livery (js/livery.js): their textures' colours and markings stay; they
// still get the finish, the light, moving surfaces and damage. (A fighter in an airline's colours made no sense.)
FG.data.ownPaint = { f15: { rough: 0.62, metal: 0.08 } };
// Control surfaces named in a model's meshes (js/livery.js ownSurfaces), where the usual search for an airliner's tail
// would not find them: the F-15's all-moving tailplanes and the rudders in the lower rear of its twin fins.
FG.data.ownSurfaces = { f15: { stabilators: ['Ellipse04', 'Ellipse08'], pivot: 0.45, fins: ['Ellipse03', 'Ellipse07'], rudder: { from: 0.02, to: 0.55, chord: 0.3 } } };
// Engine nozzles named in a model, where js/view3d.js lights the afterburners (reheat): the F-15's two in its tail.
FG.data.nozzles = { f15: ['Cylinder02', 'Cylinder46'] };
FG.data.typeSlug = (type) => type.toLowerCase().replace(/[^a-z0-9]+/g, '-');

// Frame of the hangar pictures, in aircraft lengths: width, height, and how far the lowest point of the
// aircraft sits above the lower edge. tools/hangar_shots.html renders with these, js/hangar.js places with them.
FG.data.modelShot = { w: 1.1, h: 0.5, ground: 0.04 };

// Models that have landing gear of their own. The others get theirs from js/gear3d.js (FG.data.gear).
FG.data.modelsOnGear = ['dhc6', 'ju52'];

// Landing gear of each model without gear of its own (js/gear3d.js builds it): main = where the main legs are
// ('wing' under the wing root, 'nacelle' in the engine nacelles, 'body' on the fuselage sides), track = half
// the distance between the main legs in fuselage widths, wheels = each main leg's tyres as rows x across
// ('1x2' a pair, '2x1' in tandem, '2x2' and '3x2' bogies), tyre = main tyre diameter (m), noseTyre = the nose
// gear's (m; else two thirds of the main ones), mainAt = the main legs' distance from the nose (share of the length;
// else behind the middle of the wing root), nose = the nose gear's distance from
// the nose (share of the length), tail = a tail wheel instead (leg = its main legs below the nacelles, m),
// body = more legs under the fuselage { track, wheels, aft: behind the main legs (share of the length) }, tilt = how
// far the bogies hang tilted in flight (degrees: + the rear wheels lowest, touching first; - the front ones). A type
// can have an entry of its own, for other gear than its model's (js/gear3d.js gearKey).
FG.data.gear = {
  do228: { main: 'body', track: 0.95, wheels: '1x1', tyre: 0.65 },
  b1900d: { main: 'nacelle', wheels: '1x2', tyre: 0.56, nose: 0.1 },
  saab340: { main: 'nacelle', wheels: '1x2', tyre: 0.75, nose: 0.1 },
  saab2000: { main: 'nacelle', wheels: '1x2', tyre: 0.8, nose: 0.09 },
  atr42: { main: 'body', track: 0.68, wheels: '1x2', tyre: 0.86, noseTyre: 0.45, nose: 0.08, mainAt: 0.476 },
  q400: { main: 'nacelle', wheels: '1x2', tyre: 0.85, nose: 0.09 },
  crj700: { main: 'wing', track: 0.62, wheels: '1x2', tyre: 0.9 },
  crj900: { main: 'wing', track: 0.62, wheels: '1x2', tyre: 0.9 },
  bae146: { main: 'body', track: 0.66, wheels: '1x2', tyre: 0.85, nose: 0.1 },
  e170: { main: 'wing', track: 0.95, wheels: '1x2', tyre: 1 },
  e190: { main: 'wing', track: 0.95, wheels: '1x2', tyre: 1 },
  cs100: { main: 'wing', track: 0.9, wheels: '1x2', tyre: 1.05 },
  cs300: { main: 'wing', track: 0.9, wheels: '1x2', tyre: 1.05 },
  a318: { main: 'wing', track: 0.95, wheels: '1x2', tyre: 1.17 },
  a319: { main: 'wing', track: 0.95, wheels: '1x2', tyre: 1.17 },
  a320: { main: 'wing', track: 0.95, wheels: '1x2', tyre: 1.17 },
  a20n: { main: 'wing', track: 0.95, wheels: '1x2', tyre: 1.17 },
  a321: { main: 'wing', track: 0.95, wheels: '1x2', tyre: 1.17 },
  b737: { main: 'wing', track: 0.76, wheels: '1x2', tyre: 1.1 },
  b738: { main: 'wing', track: 0.76, wheels: '1x2', tyre: 1.1 },
  b739: { main: 'wing', track: 0.76, wheels: '1x2', tyre: 1.1 },
  b752: { main: 'wing', track: 0.9, wheels: '2x2', tyre: 1.17, tilt: 10 },
  b763: { main: 'wing', track: 0.92, wheels: '2x2', tyre: 1.17, tilt: -10 },
  a332: { main: 'wing', track: 0.95, wheels: '2x2', tyre: 1.27, tilt: 18 },
  a333: { main: 'wing', track: 0.95, wheels: '2x2', tyre: 1.27, tilt: 18 },
  a343: { main: 'wing', track: 0.95, wheels: '2x2', tyre: 1.4, body: { track: 0, wheels: '2x2', aft: 0.02 }, tilt: 10 },
  a346: { main: 'wing', track: 0.95, wheels: '2x2', tyre: 1.4, body: { track: 0, wheels: '2x2', aft: 0.02 }, tilt: 10 },
  a359: { main: 'wing', track: 0.89, wheels: '2x2', tyre: 1.4, tilt: 9 },
  'a359-9': { main: 'wing', track: 0.89, wheels: '2x2', tyre: 1.4, tilt: 9 },
  a380: { main: 'wing', track: 0.88, wheels: '2x2', tyre: 1.4, nose: 0.1, body: { track: 0.35, wheels: '3x2', aft: 0.05 }, tilt: -8 },
  b788: { main: 'wing', track: 0.85, wheels: '2x2', tyre: 1.3, tilt: -9 },
  b789: { main: 'wing', track: 0.85, wheels: '2x2', tyre: 1.3, tilt: -9 },
  'b789-9': { main: 'wing', track: 0.85, wheels: '2x2', tyre: 1.3, nose: 0.08613, mainAt: 0.49737, tilt: -9 },
  b772: { main: 'wing', track: 0.89, wheels: '3x2', tyre: 1.32, nose: 0.1, tilt: 12 },
  b773: { main: 'wing', track: 0.89, wheels: '3x2', tyre: 1.32, nose: 0.1, tilt: 12 },
  b744: { main: 'wing', track: 0.85, wheels: '2x2', tyre: 1.25, nose: 0.1, body: { track: 0.3, wheels: '2x2', aft: 0.05 }, tilt: 9 },
  b748: { main: 'wing', track: 0.85, wheels: '2x2', tyre: 1.25, nose: 0.1, body: { track: 0.3, wheels: '2x2', aft: 0.05 }, tilt: 9 },
  // (where the Sketchfab DC-10 had its own gear, models/README.md; the -30 adds the centreline leg)
  dc1010: { main: 'wing', track: 0.873, wheels: '2x2', tyre: 1.27, noseTyre: 0.98, nose: 0.154, mainAt: 0.543, tilt: -6 },
  dc1030: { main: 'wing', track: 0.873, wheels: '2x2', tyre: 1.27, noseTyre: 0.98, nose: 0.154, mainAt: 0.543,
    body: { track: 0, wheels: '1x2', aft: 0.019 }, tilt: -6 },
  // (where the Sketchfab F-15 had its own gear, models/README.md: main legs from the fuselage sides, the belly
  // `clear` metres above the ground, the doors in its grey)
  f15: { main: 'body', track: 1.081, wheels: '1x1', noseWheels: '1x1', tyre: 0.86, noseTyre: 0.56, nose: 0.3368, mainAt: 0.6083, clear: 1.357, door: 0x8f9aa6 },
  dc3: { main: 'nacelle', wheels: '1x1', tyre: 1.15, tail: true, leg: 1.5 },
  concorde: { main: 'wing', track: 1.33, wheels: '2x2', tyre: 1.2, nose: 0.24 },
  // types with other gear than the model they borrow: the later propliners drawn with the DC-3 had a nose wheel
  'DC-4': { main: 'nacelle', wheels: '1x2', tyre: 1.2, nose: 0.13 },
  'CV-340': { main: 'nacelle', wheels: '1x2', tyre: 1.1, nose: 0.12 },
  'DC-6B': { main: 'nacelle', wheels: '1x2', tyre: 1.25, nose: 0.13 },
  'L-1049G': { main: 'nacelle', wheels: '1x2', tyre: 1.3, nose: 0.12 },
  'DC-7C': { main: 'nacelle', wheels: '1x2', tyre: 1.3, nose: 0.13 },
  // the A350-1000 stands on six-wheel bogies, the -900 it is drawn with on four
  'A350-1000': { main: 'wing', track: 0.89, wheels: '3x2', tyre: 1.4, tilt: 9 },
  'A350-1000ULR': { main: 'wing', track: 0.89, wheels: '3x2', tyre: 1.4, tilt: 9 },
  'A350-2000': { main: 'wing', track: 0.89, wheels: '3x2', tyre: 1.45, tilt: 9 },
  // twice as long: four main legs of four axles each, the middle pair under the fuselage as on an A380
  'A350-20000': { main: 'wing', track: 0.9, wheels: '4x2', tyre: 1.5, nose: 0.07, body: { track: 0.35, wheels: '4x2', aft: 0.035 }, tilt: 8 },
};
// Gear with doors cut out of the model's skin, real bays, folding stays and hydraulic cylinders (js/gearrig.js), for
// these models or types (FG.data.gear has their simpler one, for the rest): kind = whose gear it is, main = where the
// main legs' tops are (metres behind the nose, on this model's wing), nose = the nose gear further back than on the
// real one (m), root = how far out the belly fairing meets the wing (m), clear = the model's lowest point above the
// ground (m).
const A359_MEND = {
  len: 66.8,
  drop: ['Object03-FACES', 'Object04-FACES'],   // (its nose doors, open for good)
  close: [
    { quad: [[-0.92, 28.62], [0.92, 28.62], [0.92, 31.5], [-0.92, 31.5]], like: [0.3, 27.8], top: -4.4 },
    { quad: [[3.08, -0.76, -5.426], [5.9, 0.25, -4.8], [5.9, 1.75, -4.83], [3.092, 2.55, -5.545]], like: [4.5, 3.2], top: -3, both: true },
  ],
  wipe: [[0.32, 0.55, -0.6, 2.8, 'x'], [0.32, 2.72, -0.77, -0.6, 'y'], [0.32, 2.72, 2.8, 2.96, 'y'], [2.72, 3.3, -0.77, 2.96, 0, 3.9]],
};
// (its wing is thinner over the wells: the legs' tops lower and folded further, the stays' ends with them)
const A359_FIT = {
  up: 0.27, ret: 84, lockUp: -0.2,
  stays: [{ a: [2.05, 1.2, -0.22], b: [0.2, 0.2, 2.0], l: 0.42, bend: [1, 0, 0], lock: true }, { a: [2.05, -1.1, -0.22], b: [0.2, -0.2, 2.0], l: 0.42, bend: [1, 0, 0], lock: true }],
};
FG.data.gearRigs = {
  a318: { kind: 'a320', main: 14.42, root: 1.96, clear: 0.6 },
  a319: { kind: 'a320', main: 15.27, root: 1.96, clear: 0.6 },
  a320: { kind: 'a320', main: 16.26, root: 1.96, clear: 0.6 },
  a20n: { kind: 'a320', main: 16.46, root: 2.0, clear: 0.6 },
  'a359-9': { kind: 'a350', main: 30.42, root: 2.97 },
  a359: { kind: 'a350', main: 32.4, root: 3.2, mend: A359_MEND, fit: A359_FIT },
  'A350-1000': { kind: 'a350k', main: 35.8, root: 3.2, mend: A359_MEND, fit: A359_FIT },
  'A350-1000ULR': { kind: 'a350k', main: 35.8, root: 3.2, mend: A359_MEND, fit: A359_FIT },
};

// Propellers of the models that have them, for their colours (js/livery.js): hub x (either side) and z, the y
// of the blades and their radius, t = half the blades' thickness along y, tip = the y of the spinner's tip
// (model units, measured off the models). Black blades with yellow tips and a black spinner, as on most
// turboprops; `blade` and `spinner` for others (the propliners' bare metal ones).
FG.data.props = {
  atr42: { x: 0.174, z: -0.024, y: 0.2216, r: 0.088, t: 0.0065, tip: 0.2558 },
  q400: { x: 0.134, z: -0.0346, y: 0.1627, r: 0.063, t: 0.0055, tip: 0.1856 },
  saab340: { x: 0.1653, z: -0.0857, y: 0.2212, r: 0.0858, t: 0.006, tip: 0.2331 },
  saab2000: { x: 0.135, z: -0.0702, y: 0.2111, r: 0.0704, t: 0.005, tip: 0.223 },
  b1900d: { x: 0.1485, z: -0.0433, y: 0.2167, r: 0.0775, t: 0.009, tip: 0.2375 },
  do228: { x: 0.154, z: -0.0096, y: 0.1834, r: 0.083, t: 0.003, tip: 0.2166 },
  dhc6: { x: 0.1814, z: -0.0029, y: 0.2659, r: 0.0788, t: 0.003, tip: 0.2923 },
  dc3: { x: 0.143, z: -0.0822, y: 0.3552, r: 0.0891, t: 0.003, tip: 0.377, blade: 0x9ea4ab, spinner: 0xb9bec4 },
};

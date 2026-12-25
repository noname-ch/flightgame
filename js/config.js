// Global game settings. Tweak balance here.
window.FG = window.FG || {};
FG.data = FG.data || {};

FG.config = {
  // Esri API key for the satellite pictures (ArcGIS Location Platform, restricted to this website):
  // paste it between the quotes. Empty: the old address without a key.
  esriKey: 'AAPTaZr9YJSkqHvg-hloku13pWg..Dud0AgudsYGaE6tKW_jKCpnsK-s7GwHxbc-CCn-XMJulteL352YWvX-YbPUKFMi1fVavz5wfrwb0OxO0d2R5GEncYzCSLfZ8hJIrjRjJmjz5NfukSXsxvLCncyCD2657utbgG492oqkZHrr4lh-zelcgzxs_F4Gf8G0vrOY4pNsy_uiLsy4Jn8NR8PQ29iSWEzWuSJ3KnypreHuoIJw6T2QVJdqxRy30MNEmG0yZKRbup13wvBT_xA..AT1_UksmtlGe',

  companyName: 'Bern Air',
  currency: 'CHF',
  startMoney: 1500000,
  startAirport: 'BRN',
  startAircraft: 'A220-300',
  startRegistration: 'HB-AEA',
  startCrew: 'standard',

  // Map view: the whole world, starting over Europe.
  map: {
    center: [49, 10],
    zoom: 5,
    minZoom: 2,
    maxZoom: 17,            // runways are drawn from runwayZoom on
    runwayZoom: 11,
    bounds: [[-80, -220], [85, 220]],
    labelZoom: 10,          // airport code shown from zoom (labelZoom - size); own slots always
  },

  // Demand model
  catchmentRadiusKm: 150,   // towns within this radius feed an airport
  demandFactor: 0.00011,    // daily pax per direction = factor * sqrt(catchA * catchB) * distanceFactor
  ticket: {
    base: 60, perKm: 0.11,    // standard fare = base + perKm * distance
    elasticity: 1.5,          // demand = standard demand * priceFactor ^ -elasticity
    minFactor: 0.5, maxFactor: 2, step: 0.05, // player's price factor per route
  },
  paxFee: 8,                // airport fee per passenger
  landingFee: { base: 300, perSize: 400 },

  // Slot prices by airport size (index 1..5)
  slot: {
    upfront: [0, 60000, 120000, 250000, 450000, 750000],
    weekly: [0, 1500, 4000, 9000, 18000, 32000],
  },

  // Operations
  taxiMin: 30,              // added to every flight for taxi/climb/approach
  // Turnaround at the gate after landing (unloading, cleaning, catering, fuel, boarding): base + perSeat × seats
  // minutes, rounded to 5, from min to max. Twin Otter 15, ATR 72 20, A220 25, A320 30, A330 40, 777 55, A380 60.
  turnaround: { base: 10, perSeat: 0.11, min: 15, max: 60 },
  curfew: { start: 6 * 60, end: 22 * 60 }, // departures only allowed in this window
  crewMaxDutyMin: 12 * 60,  // max block time per crew per day
  crewsMax: 2,              // a plane flying more than that a day (long haul) takes a second crew along, paid too

  // Aircraft market
  market: {
    priceWeeks: 110,          // new price = this many weeks of lease (unless the type sets price)
    leaseDepositWeeks: 2,     // paid upfront when leasing, not refunded
    returnFeeWeeks: 2,        // fee for handing a leased plane back
    resaleFactor: 0.9,        // you get this share of the current value when selling
    depreciationPerYear: 0.07,
    agingCostPerYear: 0.012,  // older planes burn more fuel and need more maintenance
    usedListings: 8,          // refreshed every Monday
    usedAge: [3, 28],         // years
    registrationPrefix: 'HB-',
    pilotSalary: 4000,        // per week
    cabinSalary: 1500,
  },

  // Airports as investments: shares, dividends and construction projects
  airports: {
    // The four categories of airports, by size (0-5): `upTo` is the largest size in each. They only name the
    // sizes: prices, fees, slots and passengers all go by the size itself.
    categories: [
      { id: 'small', name: 'Small airport', plural: 'Small airports', upTo: 1 },
      { id: 'regional', name: 'Regional airport', plural: 'Regional airports', upTo: 2 },
      { id: 'large', name: 'Large airport', plural: 'Large airports', upTo: 4 },
      { id: 'hub', name: 'Major hub', plural: 'Major hubs', upTo: 5 },
    ],
    paxPerHead: [0, 0.3, 1, 2, 3, 4], // passengers per year per catchment inhabitant, by size
    minorFactor: 0.3,         // airfields without an IATA code (size 1) draw fewer passengers
    profitPerPax: 4,          // airport operating profit per passenger
    peRatio: 2,               // value = yearly profit * this + share of what was invested (low, so dividends matter)
    investedValue: 0.7,
    payout: 0.8,              // share of weekly profit paid out as dividend
    shareStep: 5,             // percent bought or sold per click
    buyPremium: 1.05,
    sellDiscount: 0.95,
    boardStake: 25,           // stake needed to order construction
    majorityStake: 50,        // from here you pay no weekly slot fee at the airport, and nothing to lease a free one
    // Slots: one per aircraft stand. Airlines that aren't in the game hold this share, by airport size.
    otherAirlines: [0, 0.1, 0.25, 0.4, 0.55, 0.7],
    // Offers for a slot someone holds: fair price = slot lease upfront * fairUpfronts (* hubFactor at a
    // rival's hub). The airport's view: offer / fair * (repLow..repHigh by reputation 0..100) = v, chance
    // (v - from) / span, at most maxChance.
    offer: { fairUpfronts: 3, hubFactor: 1.5, repLow: 0.6, repHigh: 1.4, from: 0.55, span: 0.8, maxChance: 0.95 },
    // Reputation 0-100: base + flights flown (1 point per flightsPerPoint, up to experienceMax) + punctuality
    // (on time share against 85 %, up to +-punctuality) - crashes and incidents (fading over their days)
    // + at an airport: perStake per percent you own there, home at your home base.
    reputation: { base: 50, flightsPerPoint: 40, experienceMax: 15, punctuality: 15, crash: 30, crashDays: 120,
      incident: 6, incidentDays: 30, perStake: 0.2, home: 5 },
    // Construction. Costs in CHF, durations in weeks.
    runwayLengths: [1200, 1800, 2500, 3200, 4000],
    runwayCost: { base: 2000000, perM: 4000 }, runwayWeeks: { base: 4, perKm: 2 },
    extendBy: 500, extendCost: 3000000, extendWeeks: 6, maxRunwayM: 4500,
    terminalCost: [0, 0, 10000000, 30000000, 80000000, 200000000], // by new size
    terminalWeeks: [0, 0, 8, 12, 20, 30],
    terminalRunway: [0, 0, 1200, 1800, 2500, 3000], // longest paved runway needed for that size
    terminalDemand: 0.25,     // each terminal expansion adds this much passenger demand
    // A new airport: its site (you build the runway, apron, stands, terminal and taxiways on it, build mode);
    // newAirportWeeks / newAirportRunway are for games from before (a ready airfield after 12 weeks).
    newAirportCost: 3000000, newAirportWeeks: 12, newAirportRunway: 1200, newAirportMinKm: 8,
    // Building by hand (the airport editor's build mode), in CHF: per m² of apron, pad, building or taxiway
    // (its length times its width), per stand and per tower. Moving or reshaping something costs `rework` of what
    // it is then (at least what it grew by), pulling it down `demolish` of it. You pay your share.
    build: { apron: 150, pad: 150, terminal: 2500, hangar: 900, building: 1200, taxiway: 200, stand: 1500000,
      tower: 4000000, rework: 0.3, demolish: 0.1 },
  },

  bankruptcyLimit: -500000,

  // AI competitor airlines (js/data/rivals.js). On a route several airlines fly, passengers split
  // by attractiveness = seats offered per day ^ capacityExp × fare factor ^ -ticket.elasticity.
  // Multiplayer (js/multiplayer.js, MULTIPLAYER.md): players meet in a room on public MQTT brokers (over
  // WebSocket); every message is encrypted with a key made from the room code. A client joins all of these
  // and sends on each it reached (so one broker being down doesn't split a room).
  multiplayer: {
    brokers: ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'],
    roomEvery: 1000,          // ms: the host sends the room (players, clock) this often
    airlineEvery: 3000,       // ms: every player sends its airline this often
    timeoutMs: 15000,         // a player not heard from for this long has left
    joinWaitMs: 10000,        // a guest waits this long for the host's answer
    colors: ['#e11d48', '#2563eb', '#16a34a', '#9333ea', '#d97706', '#0891b2', '#be185d', '#4d7c0f'],
  },
  rivals: {
    near: 5,                  // rivals with hubs closest to the player's home
    far: 5,                   // and this many from elsewhere in the world
    capacityExp: 0.8,
    routes: { flag: 12, low: 14, regional: 8 },     // routes each one starts with
    fare: { flag: 1.1, low: 0.75, regional: 1.05 }, // their ticket price factor
    rangeKm: { flag: 9000, low: 3500, regional: 1500 },
    fleet: { flag: 'A320', low: 'A320neo', regional: 'E190' }, // aircraft on their routes
    longHaul: { km: 4000, type: 'A330-300' },       // flag carriers fly widebodies beyond this
    shortProp: { km: 500, type: 'ATR72-600' },      // regionals fly turboprops below this
    maxPerDay: 8,             // flights per day and direction on one route
    targetLoad: 0.8,          // they size their frequency for this load factor
    growth: 0.6,              // chance per week that a rival opens a new route
    attack: 0.35,             // ... and that the new route is one the player already flies
    fareWar: { share: 0.3, cut: 0.05, minFactor: 0.65 }, // undercut when the player takes this share
  },

  // Game modes, picked when starting a new game. makerCrashMult multiplies the crash
  // chance for planes of that maker (11 = +1000%).
  modes: {
    arcade: { name: 'Arcade', desc: 'Normal accident rates.', makerCrashMult: {} },
    realistic: { name: 'Realistic', desc: 'Boeing aircraft crash 1000% more often.', makerCrashMult: { Boeing: 11 } },
  },
  defaultMode: 'arcade',

  // Difficulty, picked on the start screen. demandMult scales passenger demand, costMult the
  // operating cost of every flight; bankruptcy hits below bankruptcyLimit.
  difficulties: {
    easy: { name: 'Easy', desc: 'CHF 5M to start, more passengers, cheaper flights.',
      startMoney: 5000000, demandMult: 1.25, costMult: 0.85, bankruptcyLimit: -2000000 },
    normal: { name: 'Normal', desc: 'CHF 1.5M to start, the standard game.',
      startMoney: 1500000, demandMult: 1, costMult: 1, bankruptcyLimit: -500000 },
    hard: { name: 'Hard', desc: 'CHF 750k, fewer passengers, dearer flights.',
      startMoney: 750000, demandMult: 0.85, costMult: 1.15, bankruptcyLimit: -250000 },
  },
  defaultDifficulty: 'normal',
  // Home airports offered on the start screen, by region. All small (size 1-2), so slots are cheap.
  startAirports: {
    Europe: ['BRN', 'LUG', 'SIR', 'SOU', 'SEN', 'EXT', 'ANR', 'BZO', 'AVN', 'LRH'],
    'North America': ['HPN', 'ISP', 'YTZ', 'SBA', 'ACK'],
    'South America': ['EPA', 'JOI', 'KNA'],
    'Middle East & Africa': ['WIL', 'GCJ', 'MEK', 'MYD'],
    Asia: ['BDO', 'BPM', 'USN', 'ISG', 'XSP', 'TNJ'],
    Oceania: ['MEB', 'TRG'],
  },
  // Aircraft offered as the first (leased) plane on the start screen.
  starterAircraft: ['ATR72-600', 'Q400', 'E190', 'A220-300', 'A320neo', 'B737-800'],

  // Story mode (start screen): the game starts on the first Monday of one of these years, and each aircraft
  // type reaches the market in its real first year of airline service (js/data/aircraft.js, js/data/story.js).
  // A type is built new from its year to its endYear and flies on, sold pre-owned, for serviceYears more.
  // First aircraft: types flying in the start year that are at most starterAge years old and seat starterSeats.
  story: { years: [1955, 1960, 1965, 1970, 1975, 1980, 1985, 1990, 2000, 2010], defaultYear: 1955,
    serviceYears: 25, starterAge: 25, starterSeats: 200 },

  // Random events (catalogue in js/data/events.js). Real accident rates (~1 per 5M flights)
  // would never show up in a game, so they are scaled up here.
  // A crash always starts as an in-flight emergency: crashShare of them (times the mode's maker
  // multiplier) end in a crash, the rest land safely and are grounded for an inspection.
  events: {
    emergencyPerFlight: 1 / 150,  // mayday chance per flight (engine fire, hydraulics, …)
    crashShare: 0.05,             // share of emergencies that end in a crash (~1 per 3000 flights)
    incidentPerFlight: 1 / 150,   // minor incident (bird strike, tech fault…) chance per flight
    perDay: 0.5,                  // chance of a world event (strike, weather, fuel…) each day
    crashPaxCompensation: 25000,  // per passenger on board, after insurance
    crashInvestigation: 300000,
    crashInsuranceShare: 0.6,     // insurance pays this share of an owned plane's value
    crashLeasePenaltyWeeks: 20,   // owed to the lessor for a leased hull loss
    crashReputation: { demandMult: 0.7, days: 21 }, // all routes, after a crash
  },
};

// The satellite pictures' address, with the key when there is one.
FG.satUrl = () => (FG.config.esriKey
  ? `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(FG.config.esriKey)}`
  : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}');
FG.satCredit = 'Powered by Esri &mdash; Esri, Maxar, Earthstar Geographics';

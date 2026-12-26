// Static description of the For All Mankind board: what's printed on it.
// No game state here (who owns what, where planets currently are); that comes
// later from the server. Plain data only, so the server's rules module can
// import this same file when it needs orbit sizes or colony layouts.
//
// Geometry was measured from llmhelper/board.png and the counts confirmed
// against the physical board.
//
// Angles are degrees counter-clockwise from the spoke that points at XIX
// (3 o'clock). The board's 24 white spokes sit every 15 degrees from there,
// lined up with the numerals I-XXIV.

// Resource symbols, as printed on the Colonies chart (confirmed).
export const RESOURCES = {
  iron: { label: 'Iron', shape: 'hexagon', color: '#1d1d1f' },
  oxygen: { label: 'Oxygen', shape: 'circle', color: '#a3a033' },
  water: { label: 'Water', shape: 'triangle', color: '#2e6aa6' },
  fuel: { label: 'Fuel', shape: 'square', color: '#c33a2e' },
};

// The drawing's scale: SVG units, with the dark disc at radius DISC_RADIUS.
// These are drawing sizes only. How they map to Ruler distances is still TBD.
export const DISC_RADIUS = 675;
export const SUN_RADIUS = 28;
export const SPOKES = 24; // white guide lines, every 360/24 = 15 degrees

// Orbits from the sun outward. One planet per orbit. Each orbit is a white
// circle with its pegs sitting on the line, evenly spaced. The orbits don't
// line up with each other or with the spokes.
//   r:      radius of the orbit circle
//   pegs:   number of peg holes (confirmed)
//   offset: angle of peg 0 (measured; pegs i are at offset + i * 360/pegs)
export const ORBITS = [
  { id: 'mercury', name: 'Mercury', group: 'inner', r: 63, pegs: 3, offset: 72.6, color: '#6a3fa3' },
  { id: 'venus', name: 'Venus', group: 'inner', r: 128, pegs: 5, offset: 7.0, color: '#f0cf2e' },
  { id: 'earth', name: 'Earth', group: 'inner', r: 193, pegs: 7, offset: 20.9, color: '#4e8a2a' },
  { id: 'mars', name: 'Mars', group: 'inner', r: 259, pegs: 10, offset: 8.5, color: '#d0262b' },
  { id: 'jupiter', name: 'Jupiter', group: 'outer', r: 390, pegs: 14, offset: 22.3, color: '#b9c0c9' },
  { id: 'saturn', name: 'Saturn', group: 'outer', r: 454, pegs: 19, offset: 2.9, color: '#f2c12e', rings: true },
  { id: 'uranus', name: 'Uranus', group: 'outer', r: 518, pegs: 25, offset: 10.2, color: '#4ea3a6' },
  { id: 'neptune', name: 'Neptune', group: 'outer', r: 585, pegs: 32, offset: 8.1, color: '#4a7db3' },
  { id: 'pluto', name: 'Pluto', group: 'outer', r: 655, pegs: 40, offset: 3.1, color: '#ece3cf' },
];

// Where peg `peg` of orbit `orbitId` is, in SVG drawing units: [x, y] with
// the sun at 0,0. Angles go counter-clockwise from 3 o'clock; SVG's y axis
// points down, hence the minus. The board draws planets here and the rules
// measure fuel distances from here, so the two can't disagree.
export function pegPoint(orbitId, peg) {
  const orbit = ORBITS.find((o) => o.id === orbitId);
  const a = ((orbit.offset + (peg * 360) / orbit.pegs) * Math.PI) / 180;
  return [orbit.r * Math.cos(a), -orbit.r * Math.sin(a)];
}

// The Ruler (RULES.md §6.2): how long 1 Ruler unit is, in SVG drawing units.
// Calibrated so the Venus hole at 295° to the Earth hole at 329.5° (the
// holes beside the lower Venus and Earth labels) is exactly 1 unit.
// TEMPORARY: our orbit radii aren't to scale yet. Once ORBITS matches the
// real board, re-measure this (2.2 in on the real board).
export const RULER_UNIT = 113.59;
export const RULER_MAX = 5; // the Ruler's scale stops at 5; anything longer counts as 5

// The exact distance between two planets in drawing units, before rounding.
// planets = orbit id -> peg (the game's state.planets).
export function straightLine(planets, from, to) {
  const [x1, y1] = pegPoint(from, planets[from]);
  const [x2, y2] = pegPoint(to, planets[to]);
  return Math.hypot(x2 - x1, y2 - y1);
}

// Ruler distance between two planets where they are right now: the straight
// line, in Ruler units, rounded UP (a partial unit counts as a whole one) and
// capped at RULER_MAX. Different planets are always at least 1 apart.
// Shared so the rules and the board's measuring tool can't disagree.
export function rulerDistance(planets, from, to) {
  if (from === to) return 0;
  // The tiny tolerance stops 1.0000000001 (float noise) rounding up to 2.
  const units = Math.ceil(straightLine(planets, from, to) / RULER_UNIT - 1e-9);
  return Math.min(RULER_MAX, Math.max(1, units));
}

// Where the planets will be `rounds` rounds from now (negative = rounds ago).
// Each round every planet moves 1 peg counter-clockwise (RULES.md §13.3), so
// it's just peg + rounds, wrapped around its orbit. Returns a new object.
// The rules use it for the real end-of-round move; the board uses it for the
// "preview future rounds" scratchpad, so the two can't disagree.
export function planetsAfter(planets, rounds) {
  const moved = {};
  for (const orbit of ORBITS) {
    if (planets[orbit.id] === undefined) continue;
    moved[orbit.id] = (((planets[orbit.id] + rounds) % orbit.pegs) + orbit.pegs) % orbit.pegs;
  }
  return moved;
}

export const isOuter = (planet) => ORBITS.find((o) => o.id === planet).group === 'outer';

// FUEL per Ruler unit: 1 between Inner Planets, 2 to or from an Outer one.
export function fuelRate(from, to) {
  return isOuter(from) || isOuter(to) ? 2 : 1;
}

// The speckled band between Mars and Jupiter. No pegs or orbit lines.
export const ASTEROID_BELT = { rIn: 292, rOut: 362 };

// Colony markers per planet, in the order printed on the chart (left to right).
// 2+2+4+2+4+3+3+3+2 = 25 = 21 Colony Tokens + 4 Earth Tokens.
// For Earth, each entry is a starting location's specialty: it produces 2 of
// that resource plus 1 of each of the other three.
export const COLONIES = {
  mercury: ['iron', 'fuel'],
  venus: ['iron', 'oxygen'],
  earth: ['iron', 'water', 'fuel', 'oxygen'],
  mars: ['iron', 'water'],
  jupiter: ['oxygen', 'water', 'fuel', 'fuel'],
  saturn: ['oxygen', 'water', 'iron'],
  uranus: ['oxygen', 'fuel', 'fuel'],
  neptune: ['oxygen', 'water', 'fuel'],
  pluto: ['iron', 'water'],
};

// Research (RULES.md §7): 3 tiers of 3. Every research in a tier costs the
// same; each has one owner (a ship on its 'research:<id>' slot).
//   cost: what one research in this tier costs, before any discounts
//   text: its power, as printed on the token
export const RESEARCH = [
  { tier: 1, cost: { iron: 1, fuel: 1, oxygen: 1, water: 1 }, items: [
    { id: 'hadron', name: 'X-Large Hadron Collider', text: 'Reduce your cost to build Research by 1 Water.' },
    { id: 'silverShield', name: 'Silver Shield Initiative', text: 'Your Resource Cards and Espionage Cards can\'t be stolen.' },
    { id: 'friendship', name: 'Int. Friendship Station', text: 'You may use your Tactical Nuke to protect yourself from another player\'s Tactical Nuke.' },
  ] },
  { tier: 2, cost: { iron: 1, fuel: 1, oxygen: 1, water: 2 }, items: [
    { id: 'yeti', name: 'Y.E.T.I. Institute', text: 'You can buy Espionage Cards with any 3 Resource Cards.' },
    { id: 'lunar', name: 'Lunar Outpost', text: 'Reduce your cost to build a Colony by 1 Fuel.' },
    { id: 'superspy', name: 'Superspy Academy', text: 'When buying Espionage Cards, choose from the top 2. Put the other at the bottom of the deck.' },
  ] },
  { tier: 3, cost: { iron: 1, fuel: 1, oxygen: 1, water: 3 }, items: [
    { id: 'executive', name: 'Executive Privilege', text: 'You may activate Espionage Cards on the same turn you acquire them.' },
    { id: 'ganymede', name: 'Ganymede Station', text: 'Reduce the activation cost of Espionage Cards by 1 Iron.' },
    { id: 'shipping', name: 'Optimized Shipping Lanes', text: 'You may trade 2:1 with The Bank instead of 3:1.' },
  ] },
];

// One research by id, with its tier and cost: researchInfo('lunar') ->
// { id, name, text, tier: 2, cost: {...} }. undefined for an unknown id.
export function researchInfo(id) {
  for (const { tier, cost, items } of RESEARCH) {
    const item = items.find((r) => r.id === id);
    if (item) return { ...item, tier, cost };
  }
  return undefined;
}

// `text`: the condition, for tooltips (RULES.md §10).
export const BONUSES = [
  { id: 'farthestOut', name: 'Farthest Out', text: 'Colony on the planet farthest from the sun (outer planets only). +1 VP' },
  { id: 'universities', name: 'Prestigious Universities', text: 'Most research (2 or more). +1 VP' },
  { id: 'intelligence', name: 'Central Intelligence', text: 'Most espionage cards activated (3 or more). +1 VP' },
];

// Ship colors seen in the photo. Real assignment comes later.
export const PLAYER_COLORS = ['#7b4bd1', '#2f9e44', '#f2a51a', '#f4f4f4'];

// What buying one espionage card from the Bank costs (RULES.md §8).
// Base cost of every colony (RULES.md §6.2); Fuel is added on top by distance.
export const COLONY_BASE_COST = { iron: 1, water: 1, oxygen: 2 };

export const ESPIONAGE_PRICE = { iron: 1, water: 1, oxygen: 1 };

// Espionage cards: what's printed on each card (RULES.md §8, §14.4).
// Ids match ESPIONAGE_DECK in src/mankindrules.js. `cost` is the activation
// cost in the card's corner (RULES.md "Activation costs"); `text` is the
// human effect as printed on the card.
// `accent` is the card's colour on screen.
export const ESPIONAGE_CARDS = {
  doubleAgents: { name: 'Double Agents', cost: { iron: 2 }, text: 'Steal a random espionage card from another player\'s hand.', accent: '#e4dcf2' },
  reverseEngineering: { name: 'Reverse Engineering', cost: { iron: 2 }, text: 'Reproduce the power of any espionage card in another player\'s discard pile.', accent: '#6fd3c9' },
  hackThePlanet: {
    name: 'Hack the Planet',
    cost: { iron: 2 },
    text: 'For the rest of your turn, you may use the powers of every Research currently owned by all players.',
    accent: '#7ee08f',
  },
  stowawayDrones: { name: 'Stowaway Drones', cost: { iron: 2 }, text: 'Build a colony, without paying the fuel cost, on any one planet where another player already has a colony.', accent: '#8ab4ff' },
  insiderTrading: { name: 'Insider Trading', cost: { iron: 1 }, text: 'Draw any three resource cards from the Bank.', accent: '#f2c12e' },
  misplacedShipments: { name: '"Misplaced" Shipments', cost: { iron: 1 }, text: 'Steal a random resource card from all other players.', accent: '#f0a35e' },
  secretNuclear: {
    name: 'Secret Nuclear Facilities',
    cost: { iron: 3 },
    text: 'Add one Tactical Nuke to your stockpile.',
    accent: '#ff6b5e',
  },
};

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

export const RESEARCH = [
  { tier: 1, items: [
    { id: 'hadron', name: 'X-Large Hadron Collider' },
    { id: 'silverShield', name: 'Silver Shield Initiative' },
    { id: 'friendship', name: 'Int. Friendship Station' },
  ] },
  { tier: 2, items: [
    { id: 'yeti', name: 'Y.E.T.I. Institute' },
    { id: 'lunar', name: 'Lunar Outpost' },
    { id: 'superspy', name: 'Superspy Academy' },
  ] },
  { tier: 3, items: [
    { id: 'executive', name: 'Executive Privilege' },
    { id: 'ganymede', name: 'Ganymede Station' },
    { id: 'shipping', name: 'Optimized Shipping Lanes' },
  ] },
];

export const BONUSES = [
  { id: 'farthestOut', name: 'Farthest Out' },
  { id: 'universities', name: 'Prestigious Universities' },
  { id: 'intelligence', name: 'Central Intelligence' },
];

// Ship colors seen in the photo. Real assignment comes later.
export const PLAYER_COLORS = ['#7b4bd1', '#2f9e44', '#f2a51a', '#f4f4f4'];

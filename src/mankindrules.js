//This module contains the rules for For All Mankind, and is the game logic engine

/* Game State: 


    "GAMEPLAY"
    phase: "setup", "play", "finish" (setup is for board selection, play is for gameplay, finish is to show finish state) 
    round: int (1,2,3,...)
    currentSeat: int between 0 and 3 (including bots)
    winner: seat number (0-3), or nullok, I
    version: default 1
    players = [{PLAYER}] - all the card info per player, index is the player ID in order. Array order is turn order


    BOARD: 
    planets: {planet #: peg #}
    slots: {"colony:mars:1": 2, "research:lunar": 1, "bonus:farthestOut": 0}


    PLAYER: 
    id: player ID, or randomly generated for bot. 
    name: str
    is_bot: t/f
    color: str
    resources: {iron, oxygen, water, fuel}
    espionage: [list of espionage cards]
    discard: [list of used espionage cards]
    nukes: int, how many nukes they have
    stats: end-of-game numbers, kept as the game goes (see countAcquired)
      acquired: {start, collected, stolen, insider, traded}: resource cards gained, by how
      used: {colonies, research, buyEspionage, activate, traded}: resource cards spent, on what
      nukes: {launched, landed}: nukes you launched, and how many hit (weren't blocked)

    ----description of espionage card
    espionage card: {type: 'doubleAgents', roundGiven: 5}

    BANK:
    resources: {iron, oxygen, water, fuel}
    nukes: #
    espionage: [shuffled list of espionage]. 


    OTHER:
    rng - generator current value
    log: [actions].

*/

// ===========================================================================
// Implementation.
// Rule: this module stays PURE. No sockets, no files, no Math.random(),
// no Date.now(). Randomness comes only from random(state) below.
// ===========================================================================

import {
  RESOURCES, ORBITS, COLONIES, PLAYER_COLORS, ESPIONAGE_CARDS, ESPIONAGE_PRICE, COLONY_BASE_COST,
  RESEARCH, researchInfo, BONUSES, rulerDistance, fuelRate, isOuter, straightLine, planetsAfter,
} from '../shared/board-data.js';
import { bankTradeProblem, BANK_TRADE_RATE, SHIPPING_TRADE_RATE } from '../shared/trade.js';

// ---------------------------------------------------------------------------
// Constants (RULES.md §2, §4, §6.2)
// ---------------------------------------------------------------------------

export const SEATS = 4; // always 4 seats; bots fill the empty ones
export const MIN_PLAYERS = 1; // humans needed to start
export const MAX_PLAYERS = 4;
export const WIN_VP = 10;
export const SHIPS_PER_PLAYER = 10;
export const RESOURCE_IDS = Object.keys(RESOURCES); // ['iron', 'oxygen', 'water', 'fuel']
export const BANK_RESOURCES_START = 25; // of each resource
export const BANK_NUKES_START = 12;
// House rule (RULES.md §14.3): bots never spend, so at the end of each turn a
// bot gives back anything above this many of each resource. Otherwise bots
// soak up the whole Bank.
export const BOT_HAND_CAP = 3;
// What every colony costs before fuel (§6.2).
export { COLONY_BASE_COST }; // lives in board-data.js so the HUD can show it

// Espionage deck makeup (44 cards). Type ids are camelCase like the rest of the data.
export const ESPIONAGE_DECK = {
  doubleAgents: 2,
  reverseEngineering: 2,
  hackThePlanet: 3,
  stowawayDrones: 3,
  insiderTrading: 1,
  misplacedShipments: 5,
  secretNuclear: 12,
};

// A dedicated error type lets the server tell two kinds of failure apart:
//   - IllegalMoveError -> the player did something not allowed; tell them.
//   - any other error  -> a bug in our code; log it, don't blame the player.
export class IllegalMoveError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IllegalMoveError';
  }
}

// ---------------------------------------------------------------------------
// Randomness (seeded, stored in state.rng)
// ---------------------------------------------------------------------------

// Returns a number in [0, 1) and ADVANCES state.rng, so the next call differs
// and a saved game resumes the same sequence after a restart.
//
// This is "mulberry32", a small, well-known generator. Its whole memory is
// one 32-bit integer (state.rng), which is what makes it easy to save as JSON.
//   1. Step the counter by a fixed odd constant (| 0 keeps it a 32-bit int).
//   2. Scramble a copy of it with multiplies and shifts (Math.imul is a
//      32-bit multiply; >>> is an unsigned shift).
//   3. Turn the scrambled 32-bit value into a fraction: divide by 2^32.
// Same starting state.rng -> same sequence of numbers, every time.
// Exported only so the tests can check it.
export function random(state) {
  state.rng = (state.rng + 0x6d2b79f5) | 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Whole number from 0 to n-1, e.g. randomInt(state, 6) + 1 is a die roll.
export function randomInt(state, n) {
  return Math.floor(random(state) * n);
}

// Shuffles `list` in place using random(state) and returns it.
// Fisher-Yates: walk from the last item to the first, swapping each one with
// a random item at or before it. Every order is equally likely.
// (Sorting with a random comparator looks shorter, but it's biased.)
export function shuffle(state, list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = randomInt(state, i + 1); // 0..i
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// ---------------------------------------------------------------------------
// Setup (RULES.md §3)
// ---------------------------------------------------------------------------

// humans: [{ id: 'p1', name: 'Vaibhav' }, ...] in seat order (1 to 4 of them).
// seed:   any integer; the server passes crypto.randomInt(2 ** 31).
// Returns a complete round-1 state in the shape described at the top.
// Earth bases are picked in a setup phase (options.chooseEarth) or at random.
// Planet placement is still random (STEPS.md group 3).
//
// options.testCards (TESTING ONLY): every human also starts with one of each
// other espionage card, usable from round 1. These are extra cards made up
// for testing, not taken from the deck, so card totals won't match the box.
//
// options.chooseEarth: start in the 'setup' phase, where players pick their
// Earth base in reverse order, Player 4 first (chooseEarth). Off: random Earth bases, straight
// into play. The server sets it; most tests leave it off.
//
// options.botsPlay: bots take real turns (RULES.md §14: roll the die and act,
// see botStep). Off: bots just collect and pass, which most tests rely on.
// options.botsPaced: with botsPlay, applyMove leaves bot turns to the caller
// (the server calls botStep about once a second so people can follow along).
// Off: bot turns run straight away inside the move that hands them the turn.
//
// options.randomSeats: shuffle the turn order (see seatOrder). The server
// always sets it; the tests leave it off so seats are predictable.
//
// options.startResources (TESTING ONLY): a number, e.g. 100. Every human's
// hand is set to that many of each resource after the normal Earth payout.
// Made up, not taken from the Bank, so resource totals won't add up to 25s.
export function createInitialState(humans, seed, options = {}) {
  if (!Array.isArray(humans) || humans.length < MIN_PLAYERS || humans.length > MAX_PLAYERS) {
    throw new RangeError(`Need ${MIN_PLAYERS}-${MAX_PLAYERS} human players`);
  }
  if (new Set(humans.map((h) => h.id)).size !== humans.length) {
    throw new Error('Duplicate player ids');
  }
  if (!Number.isInteger(seed)) throw new TypeError('seed must be an integer');

  const state = {
    phase: 'play',
    round: 1,
    currentSeat: 0,
    winner: null,
    version: 1,
    players: [],
    planets: {},
    slots: {},
    bank: {
      resources: Object.fromEntries(RESOURCE_IDS.map((r) => [r, BANK_RESOURCES_START])),
      nukes: BANK_NUKES_START,
      espionage: [],
    },
    rng: seed,
    log: [],
  };
  if (options.botsPlay) state.botsPlay = true;
  if (options.botsPlay && options.botsPaced) state.botsPaced = true;

  // Who sits where (= turn order). undefined = a bot.
  for (const [seat, human] of seatOrder(humans, seed, options.randomSeats).entries()) {
    state.players.push(createPlayer(seat, human));
  }
  nameBots(state, seed);

  state.planets = startingPlanets(state);
  state.bank.espionage = shuffle(state, buildDeck());
  addLog(state, { type: 'gameStart' });

  // Every player starts with one Secret Nuclear Facilities card, taken out of
  // the deck so the card totals stay right (§3.1).
  for (const player of state.players) {
    const i = state.bank.espionage.findIndex((card) => card.type === 'secretNuclear');
    const [card] = state.bank.espionage.splice(i, 1);
    player.espionage.push({ ...card, roundGiven: state.round });
  }

  if (options.testCards) {
    for (const player of state.players.filter((p) => !p.is_bot)) {
      for (const type of Object.keys(ESPIONAGE_DECK)) {
        if (type !== 'secretNuclear') player.espionage.push({ type, roundGiven: 0 });
      }
    }
  }

  const devHands = () => {
    if (!options.startResources) return;
    for (const player of state.players.filter((p) => !p.is_bot)) {
      for (const r of RESOURCE_IDS) player.resources[r] = options.startResources;
    }
  };

  if (options.chooseEarth) {
    // Setup phase: players pick their Earth base in reverse order, Player 4
    // first (chooseEarth moves); bots pick at random when it's their go, so
    // any bots at the end of the order have already picked by the time
    // anyone sees the game. Seat 0 is human, so setup always waits for a person.
    // (Dev hands are set now, so the Earth payout lands on top of them.)
    state.phase = 'setup';
    devHands();
    state.currentSeat = SEATS;
    nextEarthPick(state);
    return state;
  }

  // No setup phase: a random, different Earth slot per seat.
  const earths = shuffle(state, COLONIES.earth.map((_, i) => i));
  state.players.forEach((_, seat) => landOnEarth(state, seat, `colony:earth:${earths[seat]}`));
  devHands();
  return state;
}

// ---------------------------------------------------------------------------
// Setup phase: choosing Earth bases (RULES.md §3.2: reverse order, P4 → P1)
// ---------------------------------------------------------------------------

// Put `seat`'s ship on an Earth slot and pay its production as the starting hand.
function landOnEarth(state, seat, slot) {
  state.slots[slot] = seat;
  const gained = moveFromBank(state, seat, earthProduction(Number(slot.split(':')[2])));
  countAcquired(state, seat, 'start', gained);
  addLog(state, { type: 'earth', seat, slot, gained });
}

const freeEarthSlots = (state) =>
  COLONIES.earth.map((_, i) => `colony:earth:${i}`).filter((slot) => state.slots[slot] === undefined);

// Which Earth slots `seat` can pick right now. Same shape as colonyOptions
// so the HUD's build mode can show them: { ok, reason?, slots: [{ slot,
// planet, resource, gained, cost: {}, affordable: true }] }.
export function earthOptions(state, seat) {
  if (state.phase !== 'setup' || state.currentSeat !== seat) {
    return { ok: false, reason: 'Not your pick', slots: [] };
  }
  return {
    ok: true,
    slots: freeEarthSlots(state).map((slot) => {
      const i = Number(slot.split(':')[2]);
      return { slot, planet: 'earth', resource: COLONIES.earth[i], gained: earthProduction(i), cost: {}, affordable: true };
    }),
  };
}

// move: { type: 'chooseEarth', slot: 'colony:earth:2' }.
function chooseEarth(state, seat, move) {
  if (!freeEarthSlots(state).includes(move.slot)) throw new IllegalMoveError('Pick a free Earth colony');
  landOnEarth(state, seat, move.slot);
  nextEarthPick(state);
}

// Hands the pick to the next seat down (P4 → P1); bots pick a random free
// slot straight away. After Player 1 picks, play starts with Player 1.
function nextEarthPick(state) {
  state.currentSeat -= 1;
  while (state.currentSeat >= 0 && state.players[state.currentSeat].is_bot) {
    const free = freeEarthSlots(state);
    landOnEarth(state, state.currentSeat, free[randomInt(state, free.length)]);
    state.currentSeat -= 1;
  }
  if (state.currentSeat < 0) {
    state.phase = 'play';
    state.currentSeat = 0;
    addLog(state, { type: 'setupDone' });
  }
}

// The seat list: SEATS entries, each a human ({ id, name }) or undefined for a bot.
// Player 1 is always human (§14.1).
// - Default: humans in the order given, then bots (the tests rely on this).
// - randomSeats (the server's games): a random human is Player 1, and
//   everyone else (humans and bots) is shuffled into the remaining seats.
// Uses its own generator seeded from the game seed, like nameBots, so it
// doesn't change the deck shuffle or Earth bases.
function seatOrder(humans, seed, randomSeats) {
  const seats = Array.from({ length: SEATS }, (_, i) => humans[i]);
  if (!randomSeats) return seats;
  const gen = { rng: seed ^ 0x27d4eb2f };
  const first = randomInt(gen, humans.length);
  const rest = seats.filter((_, i) => i !== first);
  return [humans[first], ...shuffle(gen, rest)];
}

// Bots get a random name from this list (house rule), never one a human at
// the table is already using.
export const BOT_NAMES = ['Jensen', 'Zuck', 'Elon', 'Dario', 'Sam Altman', 'Tim Cook'];

// Shuffles the names with their own generator, seeded from the game seed, so
// the same seed always gives the same names, and picking them doesn't change
// the deck shuffle or Earth bases (which use state.rng).
function nameBots(state, seed) {
  const taken = new Set(state.players.filter((p) => !p.is_bot).map((p) => p.name.trim().toLowerCase()));
  const names = shuffle({ rng: seed ^ 0x5bd1e995 }, BOT_NAMES.filter((n) => !taken.has(n.toLowerCase())));
  state.players.filter((p) => p.is_bot).forEach((bot, i) => {
    if (names[i]) bot.name = names[i]; // else keep "Bot N" (only if humans took every name)
  });
}

// One entry of state.players. human is { id, name }, or undefined for a bot.
function createPlayer(seat, human) {
  return {
    id: human ? human.id : `bot${seat}`, // "bot" prefix can never match a server id ("p1")
    name: human ? human.name : `Bot ${seat + 1}`,
    is_bot: !human,
    color: PLAYER_COLORS[seat],
    resources: Object.fromEntries(RESOURCE_IDS.map((r) => [r, 0])),
    espionage: [],
    discard: [],
    nukes: 0,
    stats: { acquired: {}, used: {}, nukes: {} },
  };
}

// ---------------------------------------------------------------------------
// Stats for the game summary. Counted where they happen, so nothing has to
// be rebuilt from the log. `??=` keeps games saved before stats existed working.
// ---------------------------------------------------------------------------

// Resource cards that came into `seat`'s hand. how: 'start' (Earth base),
// 'collected', 'stolen', 'insider' (Insider Trading), or 'traded' (received
// in a trade with the Bank or a player).
function countAcquired(state, seat, how, amounts) {
  addStat(state, seat, 'acquired', how, sumResources(amounts));
}

// Resource cards `seat` spent. what: 'colonies', 'research', 'buyEspionage',
// 'activate' (espionage activation costs), or 'traded' (given away in a trade).
// Paying the Bank always goes through payBank, which calls this; player
// trades call it directly. Being stolen from doesn't count.
function countUsed(state, seat, what, amounts) {
  addStat(state, seat, 'used', what, sumResources(amounts));
}

// stats[group][key] += n, creating what's missing.
function addStat(state, seat, group, key, n) {
  if (!n) return;
  const counts = ((state.players[seat].stats ??= {})[group] ??= {});
  counts[key] = (counts[key] ?? 0) + n;
}

// All 44 cards as a flat list, e.g. [{ type: 'doubleAgents', roundGiven: null }, ...].
function buildDeck() {
  return Object.entries(ESPIONAGE_DECK).flatMap(([type, count]) =>
    Array.from({ length: count }, () => ({ type, roundGiven: null })));
}

// What Earth slot i produces: 1 of each resource + 1 more of its specialty,
// where the specialty is COLONIES.earth[i].
function earthProduction(i) {
  const produced = Object.fromEntries(RESOURCE_IDS.map((r) => [r, 1]));
  produced[COLONIES.earth[i]] += 1;
  return produced;
}

// Starting peg for every orbit, random for now.
// Later: new-player layout or the planet draft (§3.3).
function startingPlanets(state) {
  return Object.fromEntries(ORBITS.map((orbit) => [orbit.id, randomInt(state, orbit.pegs)]));
}

// ---------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------

// The server calls this with its player id ('p1'), not a seat number.
// Checks first, then changes a COPY, so an illegal move can never leave the
// real state half-updated.
export function applyMove(state, playerId, move) {
  const seat = seatOf(state, playerId);
  if (seat === -1) throw new IllegalMoveError('You are not in this game');
  if (typeof move !== 'object' || move === null) throw new IllegalMoveError('Move must be an object');
  // Setup phase: the only move is picking your Earth base, on your turn.
  if (state.phase === 'setup') {
    if (move.type !== 'chooseEarth') throw new IllegalMoveError('Everyone picks a starting colony first');
    if (state.currentSeat !== seat) throw new IllegalMoveError('It is not your pick');
    const next = structuredClone(state);
    chooseEarth(next, seat, move);
    next.version += 1;
    return next;
  }
  if (state.phase !== 'play') throw new IllegalMoveError('The game is not in progress');
  // The one move you make on someone else's turn: answering their trade offer.
  // The moves you make on someone else's turn: answering their trade offer,
  // and deciding whether to block their nuke (Friendship Station).
  if (move.type === 'respondTrade' || move.type === 'defendNuke') {
    const next = structuredClone(state);
    if (move.type === 'respondTrade') respondTrade(next, seat, move);
    else defendNuke(next, seat, move);
    afterMove(state, next);
    next.version += 1;
    return next;
  }
  if (state.currentSeat !== seat) throw new IllegalMoveError('It is not your turn');

  // A pending choice (Superspy) or an open trade offer locks everything else.
  const lock = lockOf(state);
  if (lock && !lock.allows.includes(move.type)) throw new IllegalMoveError(lock.reason);

  const next = structuredClone(state);
  switch (move.type) {
    case 'endTurn':
      endTurn(next, seat);
      break;
    case 'activateEspionage':
      activateEspionage(next, seat, move);
      break;
    case 'buyEspionage':
      buyEspionage(next, seat, move);
      break;
    case 'keepEspionage':
      keepEspionage(next, seat, move);
      break;
    case 'launchNuke':
      launchNuke(next, seat, move);
      break;
    case 'tradeBank':
      tradeBank(next, seat, move);
      break;
    case 'offerTrade':
      offerTrade(next, seat, move);
      break;
    case 'confirmTrade':
      confirmTrade(next, seat, move);
      break;
    case 'cancelTrade':
      cancelTrade(next, seat);
      break;
    case 'buildColony':
      buildColony(next, seat, move);
      break;
    case 'buyResearch':
      buyResearch(next, seat, move);
      break;
    default:
      throw new IllegalMoveError(`Unknown move type: ${move.type}`);
  }
  afterMove(state, next); // monopolies and bonus tokens may have changed
  next.version += 1;
  return state.botsPaced ? next : runBots(next);
}

// ---------------------------------------------------------------------------
// Tactical nukes (RULES.md §9)
// ---------------------------------------------------------------------------
// Free to launch, on your turn, as soon as you have one. Target: another
// player's colony or research, never a starting Earth base (every Earth slot
// is someone's starting base). The slot becomes free, the ship goes back to
// its owner and the nuke goes back to the Bank. VP, ships left, production,
// monopolies and research powers are all worked out from state.slots, so
// they update by themselves.
// International Friendship Station: if the target's owner has it and a nuke,
// they choose (defendNuke) to block with their own nuke or let it hit; both
// nukes go back to the Bank on a block. While they decide (state.nukeAttack)
// the attacker's turn is locked; the server lets it hit after 30 seconds
// (expireNukeDefense). Bots with it always block (RULES.md §14).
// Not yet: bonus tokens.

const isEarthBase = (slot) => slot.startsWith('colony:earth:');

// Same shape as colonyOptions / researchOptions, so the HUD's build mode can
// show the targets: { ok, reason?, slots: [{ slot, owner, cost, affordable }] }.
export function nukeOptions(state, seat) {
  const slots = Object.entries(state.slots)
    .filter(([slot, owner]) => owner !== seat && !isEarthBase(slot) && (slot.startsWith('colony:') || slot.startsWith('research:')))
    .map(([slot, owner]) => ({ slot, owner, cost: {}, affordable: true, canBlock: canBlockNuke(state, owner) }));
  const reason = state.phase !== 'play' || state.currentSeat !== seat ? 'Only on your turn'
    : state.players[seat].nukes === 0 ? 'You have no nukes'
      : !slots.length ? 'No other player has a colony or research to nuke (Earth bases are protected)'
        : null;
  return reason ? { ok: false, reason, slots } : { ok: true, slots };
}

// move: { type: 'launchNuke', slot }, e.g. slot 'colony:mars:1' or 'research:lunar'.
function launchNuke(state, seat, move) {
  const options = nukeOptions(state, seat);
  if (!options.ok) throw new IllegalMoveError(options.reason);
  const target = options.slots.find((o) => o.slot === move.slot);
  if (!target) {
    throw new IllegalMoveError(typeof move.slot === 'string' && isEarthBase(move.slot)
      ? 'Starting Earth bases are protected by treaty'
      : 'Pick another player\'s colony or research');
  }
  state.players[seat].nukes -= 1;
  state.bank.nukes += 1; // used either way: it hits, or it's blocked
  fireNuke(state, { seat, victim: target.owner, slot: target.slot });
}

// A nuke is on its way (already paid for). It hits, unless the target has
// Friendship Station and a nuke: a bot always blocks; a person decides
// (state.nukeAttack, 30 s on the server, see defendNuke / expireNukeDefense).
function fireNuke(state, attack) {
  addStat(state, attack.seat, 'nukes', 'launched', 1);
  if (!canBlockNuke(state, attack.victim)) return nukeLands(state, attack);
  if (state.players[attack.victim].is_bot) return nukeBlocked(state, attack);
  state.nukeCount = (state.nukeCount ?? 0) + 1;
  state.nukeAttack = { id: state.nukeCount, ...attack };
  addLog(state, { type: 'nukeIncoming', ...attack });
}

// Friendship Station + at least one nuke = can block.
function canBlockNuke(state, seat) {
  return hasResearch(state, seat, 'friendship') && state.players[seat].nukes > 0;
}

// Every hit comes through here (can't block, chose not to, or ran out of time).
function nukeLands(state, { seat, victim, slot }) {
  delete state.slots[slot]; // the ship goes back to its owner
  addStat(state, seat, 'nukes', 'landed', 1);
  addLog(state, { type: 'nuke', seat, victim, slot });
}

function nukeBlocked(state, { seat, victim, slot }) {
  state.players[victim].nukes -= 1;
  state.bank.nukes += 1;
  addLog(state, { type: 'nukeBlocked', seat, victim, slot });
}

// move: { type: 'defendNuke', block: true | false }, by the player whose
// colony or research is targeted (on the attacker's turn).
function defendNuke(state, seat, move) {
  const attack = state.nukeAttack;
  if (!attack || attack.victim !== seat) throw new IllegalMoveError('No nuke is heading for you');
  if (typeof move.block !== 'boolean') throw new IllegalMoveError('Block or let it hit');
  if (move.block && !canBlockNuke(state, seat)) throw new IllegalMoveError('You need a nuke to block with');
  delete state.nukeAttack;
  if (move.block) nukeBlocked(state, attack);
  else nukeLands(state, attack);
}

// Called by the server when the defender's time runs out: the nuke hits.
// Returns the new state, or the same state if attack `id` is already over.
export function expireNukeDefense(state, id) {
  if (state.nukeAttack?.id !== id) return state;
  const next = structuredClone(state);
  const attack = next.nukeAttack;
  delete next.nukeAttack;
  nukeLands(next, attack);
  afterMove(state, next);
  next.version += 1;
  return next;
}

// ---------------------------------------------------------------------------
// Locks: things that must be finished before the current player does anything else
// ---------------------------------------------------------------------------

const TRADE_WAIT = 'Finish or cancel your trade offer first';

// null, or { reason, allows: [move types still allowed] }.
function lockOf(state) {
  if (state.superspy) return { reason: SUPERSPY_WAIT, allows: ['keepEspionage'] };
  if (state.trade) return { reason: TRADE_WAIT, allows: ['confirmTrade', 'cancelTrade'] };
  if (state.nukeAttack) {
    const victim = state.players[state.nukeAttack.victim].name;
    return { reason: `Waiting for ${victim} to decide whether to block your nuke`, allows: [] };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Trading (RULES.md §11, §12)
// ---------------------------------------------------------------------------
// Bank: instant, 3:1 (2:1 with Optimized Shipping Lanes); checked by
// bankTradeProblem in shared/trade.js, which the trade window also uses.
// Players: anything but Earth bases and bonus tokens (§12). The current
// player offers to one or more human players; each accepts or rejects; the
// offerer picks one who accepted to complete it, or cancels. While it's open
// (state.trade) the offerer's other actions are locked. The server expires it
// after TRADE_SECONDS with expireTrade.
//
// Each side of an offer is a "bundle": resources as flat keys, plus optional
//   slots:     ['colony:mars:0', 'research:lunar']  colonies / research
//   espionage: give side: card types you hand over, e.g. ['doubleAgents'];
//              get side:  how many cards you want; whoever accepts picks which
//   nukes:     how many
// e.g. give { iron: 2, slots: ['colony:mars:0'] }, get { water: 1, espionage: 2 }.
// Resource-only offers look exactly like they always did.

export function bankRate(state, seat) {
  return hasResearch(state, seat, 'shipping') ? SHIPPING_TRADE_RATE : BANK_TRADE_RATE;
}

// The other seats you can trade with: humans only (bots don't trade).
function tradePartners(state, seat) {
  return otherSeats(state, seat).filter((s) => !state.players[s].is_bot);
}

// Can `seat` open the trade window? { ok, reason?, rate, partners }.
export function canTrade(state, seat) {
  const info = { rate: bankRate(state, seat), partners: tradePartners(state, seat) };
  if (state.phase !== 'play' || state.currentSeat !== seat) return { ok: false, reason: 'Only on your turn', ...info };
  return { ok: true, ...info };
}

// move: { type: 'tradeBank', give, get }, e.g. give { iron: 3 }, get { water: 1 }.
function tradeBank(state, seat, move) {
  const give = readResources(move.give, 'give');
  const get = readResources(move.get, 'get');
  const rate = bankRate(state, seat);
  const problem = bankTradeProblem({ give, get, rate, hand: state.players[seat].resources, bank: state.bank.resources });
  if (problem) throw new IllegalMoveError(problem);
  payBank(state, seat, give, 'traded');
  for (const r of RESOURCE_IDS) {
    state.bank.resources[r] -= get[r];
    state.players[seat].resources[r] += get[r];
  }
  countAcquired(state, seat, 'traded', get);
  addLog(state, { type: 'bankTrade', seat, give: nonZero(give), get: nonZero(get), rate });
}

// move: { type: 'offerTrade', to: [seats], give, get }. `give` is what you
// hand over, `get` what you want back (bundles, see above). One side may be
// empty (a gift). Asking for someone's colony or research means only they can
// accept, so the offer must go to just them.
function offerTrade(state, seat, move) {
  const give = readBundle(move.give, 'give', 'give');
  const get = readBundle(move.get, 'get', 'get');
  if (bundleEmpty(give) && bundleEmpty(get)) throw new IllegalMoveError('Pick something to give or receive');
  const both = RESOURCE_IDS.find((r) => give[r] > 0 && get[r] > 0);
  if (both) throw new IllegalMoveError(`You can't give and receive ${RESOURCES[both].label} in the same trade`);
  const mine = holdsProblem(state, seat, give, 'give');
  if (mine) throw new IllegalMoveError(mine);
  const partners = tradePartners(state, seat);
  const to = Array.isArray(move.to) ? [...new Set(move.to)] : [];
  if (!to.length) throw new IllegalMoveError('Pick at least one player to send the offer to');
  if (!to.every((s) => partners.includes(s))) throw new IllegalMoveError('You can only offer trades to other human players');
  const owners = new Set((get.slots ?? []).map((slot) => state.slots[slot]));
  if (owners.size > 1) throw new IllegalMoveError('Ask for colonies and research from one player at a time');
  if (owners.size === 1) {
    const [owner] = owners;
    if (owner === undefined) throw new IllegalMoveError('Nobody owns that');
    if (to.length !== 1 || to[0] !== owner) {
      throw new IllegalMoveError(`Only ${state.players[owner]?.name ?? 'its owner'} can give you that: send the offer to just them`);
    }
    const theirs = slotProblem(state, owner, get.slots);
    if (theirs) throw new IllegalMoveError(theirs);
  }
  const ships = shipProblem(state, seat, get, give);
  if (ships) throw new IllegalMoveError(ships);
  state.tradeCount = (state.tradeCount ?? 0) + 1;
  state.trade = { id: state.tradeCount, from: seat, to: to.sort(), give, get, responses: {} };
  // (`offeredTo`, not `to`: in the log, `to` means "only this player sees it".)
  // Named espionage cards: only the offerer and the players it went to see
  // which (they need to, to decide); everyone else sees how many (seenBy).
  addLog(state, { type: 'tradeOffer', seat, offeredTo: state.trade.to, give, get, ...seenBy(give, [seat, ...state.trade.to]) });
}

// Can `seat` accept the open offer? null if it wasn't sent to them (or they
// already answered), else { canAccept, reason?, pickCards?, cards? }. They
// must hold what the offerer asked for and have ships for any colonies or
// research they'd receive. pickCards: how many of their espionage cards they
// must choose (get.espionage), and cards: the types they can choose from.
function tradeResponseOptions(state, seat) {
  const trade = state.trade;
  if (!trade || !trade.to.includes(seat) || trade.responses[seat]) return null;
  const pick = trade.get.espionage ?? 0;
  const info = pick ? { pickCards: pick, cards: state.players[seat].espionage.map((c) => c.type) } : {};
  const problem = holdsProblem(state, seat, trade.get, 'get') ?? shipProblem(state, seat, trade.give, trade.get);
  return problem ? { canAccept: false, reason: problem.replace(/^Need/, 'You need'), ...info } : { canAccept: true, ...info };
}

// move: { type: 'respondTrade', accept: true | false, cards?: [types] }. Sent
// by a player the offer went to, on the offerer's turn. One answer each. If
// the offer asks for espionage cards, accepting names which of yours you'd
// hand over (kept secret until the trade happens). If everyone rejects, the
// offer closes.
function respondTrade(state, seat, move) {
  const trade = state.trade;
  if (!trade || !trade.to.includes(seat)) throw new IllegalMoveError('There is no trade offer for you');
  if (trade.responses[seat]) throw new IllegalMoveError('You already answered this offer');
  if (typeof move.accept !== 'boolean') throw new IllegalMoveError('Accept or reject');
  if (move.accept) {
    const options = tradeResponseOptions(state, seat);
    if (!options.canAccept) throw new IllegalMoveError(options.reason);
    if (options.pickCards) {
      const cards = Array.isArray(move.cards) ? move.cards : [];
      if (cards.length !== options.pickCards) throw new IllegalMoveError(`Pick ${options.pickCards} of your espionage cards to give`);
      const missing = cardsProblem(state.players[seat], cards);
      if (missing) throw new IllegalMoveError(missing);
      (trade.chosen ??= {})[seat] = [...cards];
    }
  }
  trade.responses[seat] = move.accept ? 'accept' : 'reject';
  addLog(state, { type: 'tradeResponse', seat, offerer: trade.from, accept: move.accept });
  if (trade.to.every((s) => trade.responses[s] === 'reject')) closeTrade(state, 'rejected');
}

// move: { type: 'confirmTrade', with: seat }. The offerer completes the trade
// with one player who accepted. Everything is checked again first.
function confirmTrade(state, seat, move) {
  const trade = state.trade;
  if (!trade) throw new IllegalMoveError('You have no open trade offer');
  const partner = move.with;
  if (!Number.isInteger(partner) || trade.responses[partner] !== 'accept') throw new IllegalMoveError('That player has not accepted');
  // What the partner hands over: the offer's `get`, with the cards they picked.
  const fromPartner = { ...trade.get, ...(trade.get.espionage ? { espionage: trade.chosen?.[partner] ?? [] } : {}) };
  const mine = holdsProblem(state, seat, trade.give, 'give') ?? shipProblem(state, seat, trade.get, trade.give);
  if (mine) throw new IllegalMoveError(mine);
  const theirs = holdsProblem(state, partner, fromPartner, 'give') ?? shipProblem(state, partner, trade.give, trade.get);
  if (theirs) throw new IllegalMoveError(`${state.players[partner].name} can't complete it any more: ${theirs}`);
  moveBundle(state, seat, partner, trade.give);
  moveBundle(state, partner, seat, fromPartner);
  countAcquired(state, partner, 'traded', trade.give);
  countAcquired(state, seat, 'traded', trade.get);
  countUsed(state, seat, 'traded', trade.give);
  countUsed(state, partner, 'traded', trade.get);
  addLog(state, { type: 'trade', seat, with: partner, give: trade.give, get: trade.get, ...seenBy(trade.give, [seat, partner]) });
  // Which cards the partner handed over: only the two of them see that.
  if (fromPartner.espionage?.length) {
    for (const to of [seat, partner]) addLog(state, { type: 'tradeCards', seat: partner, with: seat, cards: fromPartner.espionage, to });
  }
  delete state.trade;
}

// --- Trade bundles -----------------------------------------------------------

// Hidden info in trades: an offer's `give.espionage` names the cards. A log
// entry or open offer that has them gets seenBy: [seats]; getPlayerView shows
// everyone else only how many (hideCards). Partner's picked cards are
// already private (the `tradeCards` entries, `to` each of the two).
function seenBy(give, seats) {
  return give.espionage?.length ? { seenBy: [...new Set(seats)].sort() } : {};
}

// { iron: 1, espionage: ['doubleAgents'] } -> { iron: 1, hiddenEspionage: 1 }
function hideCards(bundle) {
  if (!Array.isArray(bundle?.espionage)) return bundle;
  const { espionage, ...rest } = bundle;
  return { ...rest, hiddenEspionage: espionage.length };
}

// A log entry as `you` see it: the card names blanked unless you're in seenBy.
function logEntryFor(entry, you) {
  const { seenBy: seats, ...shown } = entry;
  if (!seats || seats.includes(you)) return shown;
  return { ...shown, give: hideCards(shown.give) };
}

// Validates a bundle from a player (see the Trading comment above).
// side 'give': espionage is a list of card types; 'get': a count.
// Returns it with zero/empty parts left out.
function readBundle(value, name, side) {
  const bundle = nonZero(readResources(value, name));
  if (value.slots !== undefined) {
    if (!Array.isArray(value.slots) || !value.slots.every((slot) => typeof slot === 'string')) throw new IllegalMoveError(`Bad ${name} colonies/research`);
    const slots = [...new Set(value.slots)];
    if (slots.some((slot) => !/^(colony|research):/.test(slot))) throw new IllegalMoveError('Only colonies and research can be traded (not bonus tokens)');
    if (slots.some(isEarthBase)) throw new IllegalMoveError('Starting Earth bases can\'t be traded');
    if (slots.length) bundle.slots = slots;
  }
  if (value.espionage !== undefined) {
    if (side === 'give') {
      if (!Array.isArray(value.espionage) || !value.espionage.every((t) => ESPIONAGE_DECK[t] !== undefined)) throw new IllegalMoveError('Bad espionage cards');
      if (value.espionage.length) bundle.espionage = [...value.espionage];
    } else {
      if (!Number.isInteger(value.espionage) || value.espionage < 0) throw new IllegalMoveError('Bad number of espionage cards');
      if (value.espionage) bundle.espionage = value.espionage;
    }
  }
  if (value.nukes !== undefined) {
    if (!Number.isInteger(value.nukes) || value.nukes < 0) throw new IllegalMoveError('Bad number of nukes');
    if (value.nukes) bundle.nukes = value.nukes;
  }
  return bundle;
}

const bundleEmpty = (b) => !sumResources(b) && !b.slots?.length && !b.espionage && !b.nukes;
const espionageCount = (b) => (Array.isArray(b.espionage) ? b.espionage.length : b.espionage ?? 0);

// Does `seat` hold everything in `bundle`? null, or why not. side 'get' =
// the bundle someone asked this player for (espionage is a count there).
function holdsProblem(state, seat, bundle, side) {
  const player = state.players[seat];
  const short = shortfall(player.resources, bundle);
  if (short) return short;
  const slots = bundle.slots ? slotProblem(state, seat, bundle.slots) : null;
  if (slots) return slots;
  if ((bundle.nukes ?? 0) > player.nukes) return `Need ${bundle.nukes} nuke${bundle.nukes === 1 ? '' : 's'} (${side === 'give' ? 'you have' : 'they have'} ${player.nukes})`;
  if (side === 'give' && bundle.espionage) return cardsProblem(player, bundle.espionage);
  if (side === 'get' && espionageCount(bundle) > player.espionage.length) {
    return `Need ${bundle.espionage} espionage card${bundle.espionage === 1 ? '' : 's'}`;
  }
  return null;
}

// null if `seat` owns every one of `slots`, else why not.
function slotProblem(state, seat, slots) {
  const notOwned = slots.find((slot) => state.slots[slot] !== seat);
  return notOwned ? `${state.players[seat].name} doesn't own ${slotLabel(notOwned)}` : null;
}

// null if `player` holds these card types (repeats = that many copies).
function cardsProblem(player, types) {
  const held = {};
  for (const card of player.espionage) held[card.type] = (held[card.type] ?? 0) + 1;
  for (const type of types) {
    if (!held[type]) return `No ${ESPIONAGE_CARDS[type]?.name ?? type} card to give`;
    held[type] -= 1;
  }
  return null;
}

// Every colony/research you receive needs one of your ships; every one you
// give away comes back. null if `seat` has enough ships, else why not.
function shipProblem(state, seat, receiving, giving) {
  const after = shipsLeft(state, seat) - (receiving.slots?.length ?? 0) + (giving.slots?.length ?? 0);
  return after >= 0 ? null : 'Not enough ships left for the colonies/research received';
}

// Hands `bundle` from one seat to another. Checked first; this doesn't.
// Traded espionage cards count as new: usable from next round (§12 house rule).
function moveBundle(state, from, to, bundle) {
  const giver = state.players[from];
  const taker = state.players[to];
  for (const r of RESOURCE_IDS) {
    giver.resources[r] -= bundle[r] ?? 0;
    taker.resources[r] += bundle[r] ?? 0;
  }
  for (const slot of bundle.slots ?? []) state.slots[slot] = to; // the giver's ship comes back
  giver.nukes -= bundle.nukes ?? 0;
  taker.nukes += bundle.nukes ?? 0;
  for (const type of bundle.espionage ?? []) {
    const i = giver.espionage.findIndex((card) => card.type === type);
    const [card] = giver.espionage.splice(i, 1);
    taker.espionage.push({ ...card, roundGiven: state.round });
  }
}

// "Mars (Water) colony" / "Lunar Outpost", for reasons shown to players.
function slotLabel(slot) {
  const [kind, a, b] = slot.split(':');
  if (kind === 'research') return researchInfo(a)?.name ?? a;
  const resource = COLONIES[a]?.[Number(b)];
  return `${a[0].toUpperCase()}${a.slice(1)}${resource ? ` (${RESOURCES[resource].label})` : ''} colony`;
}

function cancelTrade(state, seat) {
  if (!state.trade) throw new IllegalMoveError('You have no open trade offer');
  closeTrade(state, 'cancelled');
}

function closeTrade(state, reason) {
  addLog(state, { type: 'tradeClosed', seat: state.trade.from, reason });
  delete state.trade;
}

// Called by the server when an offer's time runs out (not a player move).
// Returns the new state, or the same state if offer `id` is no longer open.
export function expireTrade(state, id) {
  if (state.trade?.id !== id) return state;
  const next = structuredClone(state);
  closeTrade(next, 'expired');
  next.version += 1;
  return next;
}

// { iron: 0, water: 2 } -> { water: 2 }
function nonZero(amounts) {
  return Object.fromEntries(Object.entries(amounts).filter(([, n]) => n > 0));
}

// ---------------------------------------------------------------------------
// Espionage cards (RULES.md §8)
// ---------------------------------------------------------------------------

// Every card effect has two parts:
//   options(state, seat, budget) -> { reason } if it can't be used right now,
//       otherwise the choices the player can make, e.g. { targets: [1, 3] }.
//       `budget` is the player's resources AFTER paying the card's own
//       activation cost (Stowaway Drones needs it for the colony cost).
//       These options are sent to the player (getPlayerView), so the HUD can
//       only offer valid choices.
//   apply(state, seat, move, options) -> changes `state` in place and returns
//       details for the log. `move` holds the player's choice; it must match
//       one of `options` or the move is illegal.
// A card type missing here can't be activated yet.
const ESPIONAGE_EFFECTS = {
  // "Add one TACTICAL NUKE to your stockpile." The nuke comes from the Bank.
  secretNuclear: {
    options: (state) => (state.bank.nukes > 0 ? {} : { reason: 'No nukes left in the Bank' }),
    apply: (state, seat) => {
      state.bank.nukes -= 1;
      state.players[seat].nukes += 1;
      return {};
    },
  },

  // "For the rest of your turn, you may use the powers of every Research
  // currently owned by all players." "Currently" = a snapshot of who owns
  // what now, stored in state.hacked until your turn ends (see hasResearch).
  hackThePlanet: {
    options: (state, seat) => {
      const borrow = researchOwnedByOthers(state, seat).filter((id) => !hasResearch(state, seat, id));
      return borrow.length ? { borrow } : { reason: 'No other player owns a research you could borrow' };
    },
    apply: (state, seat, move, { borrow }) => {
      state.hacked = { seat, research: [...(state.hacked?.research ?? []), ...borrow] };
      return { borrowed: borrow };
    },
  },

  // "Draw any three resource cards from the Bank."
  // move.take: { iron, oxygen, water, fuel } adding up to 3.
  insiderTrading: {
    options: (state) => (sumResources(state.bank.resources) >= 3 ? {} : { reason: 'The Bank has fewer than 3 cards left' }),
    apply: (state, seat, { take }) => {
      const amounts = readResources(take, 'take');
      if (sumResources(amounts) !== 3) throw new IllegalMoveError('Pick exactly 3 resource cards');
      for (const r of RESOURCE_IDS) {
        if (amounts[r] > state.bank.resources[r]) throw new IllegalMoveError(`The Bank doesn't have ${amounts[r]} ${RESOURCES[r].label}`);
      }
      const took = moveFromBank(state, seat, amounts);
      countAcquired(state, seat, 'insider', took);
      return { took };
    },
  },

  // "Steal a random resource card from all other players." No choice to make.
  // Silver Shield owners are skipped (logged as `shielded` when they had cards).
  misplacedShipments: {
    options: (state, seat) => {
      const hasCards = (s) => totalCards(state.players[s]) > 0;
      if (stealableSeats(state, seat).some(hasCards)) return {};
      return { reason: otherSeats(state, seat).some(hasCards)
        ? 'Silver Shield protects everyone who has resource cards'
        : 'Nobody else has any resource cards' };
    },
    apply: (state, seat) => {
      const from = [];
      const shielded = otherSeats(state, seat)
        .filter((s) => isShielded(state, s) && totalCards(state.players[s]) > 0);
      for (const victim of stealableSeats(state, seat)) {
        const resource = randomResourceIn(state, state.players[victim].resources);
        if (!resource) continue;
        state.players[victim].resources[resource] -= 1;
        state.players[seat].resources[resource] += 1;
        countAcquired(state, seat, 'stolen', { [resource]: 1 });
        from.push(victim);
        // Only the thief and the victim learn which resource it was.
        for (const to of [seat, victim]) addLog(state, { type: 'stoleResource', seat, victim, resource, to });
      }
      return shielded.length ? { from, shielded } : { from };
    },
  },

  // "Steal a random espionage card from another player's hand."
  // move.target: the seat to steal from. Silver Shield owners can't be picked.
  doubleAgents: {
    options: (state, seat) => {
      const hasCards = (s) => state.players[s].espionage.length > 0;
      const targets = stealableSeats(state, seat).filter(hasCards);
      if (targets.length) return { targets };
      return { reason: otherSeats(state, seat).some(hasCards)
        ? 'Silver Shield protects everyone who has espionage cards'
        : 'Nobody else has any espionage cards' };
    },
    apply: (state, seat, { target }, options) => {
      if (!options.targets.includes(target)) throw new IllegalMoveError('Pick a player who has espionage cards');
      const hand = state.players[target].espionage;
      const [card] = hand.splice(randomInt(state, hand.length), 1);
      // It's a new card for you, so the 1-round wait starts again.
      state.players[seat].espionage.push({ type: card.type, roundGiven: state.round });
      for (const to of [seat, target]) addLog(state, { type: 'stoleCard', seat, victim: target, card: card.type, to });
      return { target };
    },
  },

  // "Reproduce the power of any espionage card in another player's discard pile."
  // move.copy: the card type to copy, plus whatever that card needs
  // (e.g. move.target when copying Double Agents). You pay Reverse
  // Engineering's cost, not the copied card's; the copied card stays put.
  reverseEngineering: {
    options: (state, seat, budget) => {
      const copies = [];
      for (const type of new Set(otherSeats(state, seat).flatMap((s) => state.players[s].discard.map((c) => c.type)))) {
        if (type === 'reverseEngineering' || !ESPIONAGE_EFFECTS[type]) continue; // nothing to copy
        const opts = ESPIONAGE_EFFECTS[type].options(state, seat, budget);
        if (!opts.reason) copies.push({ type, ...opts });
      }
      return copies.length ? { copies } : { reason: 'No usable card in another player\'s discard pile' };
    },
    apply: (state, seat, move, options) => {
      const copy = options.copies.find((c) => c.type === move.copy);
      if (!copy) throw new IllegalMoveError('Pick a card from another player\'s discard pile');
      return { copy: copy.type, ...ESPIONAGE_EFFECTS[copy.type].apply(state, seat, move, copy) };
    },
  },

  // "Build a colony, without paying the fuel cost, on any one planet where
  // another player already has a colony." You still pay the base colony
  // cost (§6.2). move.slot: the colony slot, e.g. 'colony:mars:1'.
  stowawayDrones: {
    options: (state, seat, budget) => {
      if (shipsLeft(state, seat) === 0) return { reason: 'You have no ships left' };
      if (RESOURCE_IDS.some((r) => budget[r] < (COLONY_BASE_COST[r] ?? 0))) {
        return { reason: `Also needs the colony cost: ${describeResources(COLONY_BASE_COST)}` };
      }
      const slots = [];
      for (const planet of Object.keys(COLONIES)) {
        const ids = COLONIES[planet].map((_, i) => `colony:${planet}:${i}`);
        const othersHere = ids.some((id) => state.slots[id] !== undefined && state.slots[id] !== seat);
        if (othersHere) slots.push(...ids.filter((id) => state.slots[id] === undefined));
      }
      return slots.length ? { slots } : { reason: 'No planet with another player\'s colony has room' };
    },
    apply: (state, seat, { slot }, options) => {
      if (!options.slots.includes(slot)) throw new IllegalMoveError('Pick a free colony on a planet another player has colonized');
      payBank(state, seat, COLONY_BASE_COST, 'colonies');
      state.slots[slot] = seat;
      return { slot, buildPaid: { ...COLONY_BASE_COST } };
    },
  },
};

// What `seat` pays to activate a card of `type`: its printed cost minus
// Ganymede Station's 1 Iron, never below 0 ({} = free). Reverse Engineering
// pays its own cost, so the discount applies to that too.
export function activationCost(state, seat, type) {
  return applyDiscounts(ESPIONAGE_CARDS[type].cost, discountsFor(state, seat, 'espionage'));
}

// Can `seat` activate their espionage card number `index` right now?
// Returns { ok: false, reason } (written for the player), or
// { ok: true, ...choices } with the card's options (see ESPIONAGE_EFFECTS).
// activateEspionage uses the same function, so the button and the server
// can never disagree.
export function canActivate(state, seat, index) {
  const player = state.players[seat];
  const card = player?.espionage[index];
  if (!card) return { ok: false, reason: 'You don\'t have that card' };
  if (state.phase !== 'play' || state.currentSeat !== seat) return { ok: false, reason: 'Only on your turn' };
  // Held for at least 1 full round: a card received in round 3 is usable from round 4.
  // Executive Privilege skips the wait: usable the turn you get it.
  if (card.roundGiven >= state.round && !hasResearch(state, seat, 'executive')) return { ok: false, reason: `Usable from round ${card.roundGiven + 1}` };
  const effect = ESPIONAGE_EFFECTS[card.type];
  if (!effect) return { ok: false, reason: 'This card\'s effect isn\'t built yet' };
  const cost = activationCost(state, seat, card.type);
  const short = RESOURCE_IDS.filter((r) => player.resources[r] < (cost[r] ?? 0));
  if (short.length) return { ok: false, reason: `Not enough ${short.map((r) => RESOURCES[r].label).join(' or ')}` };
  const budget = Object.fromEntries(RESOURCE_IDS.map((r) => [r, player.resources[r] - (cost[r] ?? 0)]));
  const options = effect.options(state, seat, budget);
  if (options.reason) return { ok: false, reason: options.reason };
  return { ok: true, ...options };
}

// move: { type: 'activateEspionage', index, ...choices }. Pay the cost to
// the Bank, do the effect, put the card on your own discard pile (single use).
function activateEspionage(state, seat, move) {
  if (!Number.isInteger(move.index)) throw new IllegalMoveError('Pick a card to activate');
  const check = canActivate(state, seat, move.index);
  if (!check.ok) throw new IllegalMoveError(check.reason);

  const player = state.players[seat];
  const [card] = player.espionage.splice(move.index, 1);
  const paid = activationCost(state, seat, card.type);
  payBank(state, seat, paid, 'activate');
  // Log first so the public "activated" line comes before any private
  // "you stole …" lines the effect adds; the effect's details are merged in after.
  const entry = { round: state.round, type: 'activate', seat, card: card.type, paid };
  state.log.push(entry);
  Object.assign(entry, ESPIONAGE_EFFECTS[card.type].apply(state, seat, move, check));
  player.discard.push({ ...card, roundUsed: state.round });
}

// Can `seat` buy an espionage card right now?
// Returns { ok, reason?, priceOk, yeti }:
//   priceOk: you can pay the normal price (1 Iron + 1 Water + 1 Oxygen).
//   yeti:    you own Y.E.T.I. Institute, so you may pay any 3 resource cards instead.
// ok is true if either way works. Sent to the player in their view
// (actions.buyEspionage), so the Buy button uses the same check as the move.
export function canBuyEspionage(state, seat) {
  const yeti = hasResearch(state, seat, 'yeti');
  if (state.phase !== 'play' || state.currentSeat !== seat) return { ok: false, reason: 'Only on your turn', priceOk: false, yeti };
  if (state.bank.espionage.length === 0) return { ok: false, reason: 'The espionage deck is empty', priceOk: false, yeti };
  const hand = state.players[seat].resources;
  const short = shortfall(hand, ESPIONAGE_PRICE);
  const yetiOk = yeti && sumResources(hand) >= 3;
  if (!short || yetiOk) return { ok: true, priceOk: !short, yeti };
  return { ok: false, reason: yeti ? `${short} (or any 3 cards with Y.E.T.I.)` : short, priceOk: false, yeti };
}

// move: { type: 'buyEspionage', pay? }. Pay the Bank and draw the top card
// of the deck (§8). Everyone sees that you bought one; only you see which.
// Without `pay` you pay the normal price. With Y.E.T.I. Institute, `pay` can
// be any 3 resource cards from your hand, e.g. { fuel: 2, water: 1 }.
function buyEspionage(state, seat, move) {
  const check = canBuyEspionage(state, seat);
  if (!check.ok) throw new IllegalMoveError(check.reason);
  const player = state.players[seat];
  let paid;
  if (move.pay === undefined) {
    const short = shortfall(player.resources, ESPIONAGE_PRICE);
    if (short) throw new IllegalMoveError(short);
    paid = { ...ESPIONAGE_PRICE };
  } else {
    if (!check.yeti) throw new IllegalMoveError('Only Y.E.T.I. Institute lets you pay with any 3 cards');
    const amounts = readResources(move.pay, 'pay');
    if (sumResources(amounts) !== 3) throw new IllegalMoveError('Pick exactly 3 resource cards');
    const short = shortfall(player.resources, amounts);
    if (short) throw new IllegalMoveError(short);
    paid = Object.fromEntries(Object.entries(amounts).filter(([, n]) => n > 0));
  }
  payBank(state, seat, paid, 'buyEspionage');
  addLog(state, { type: 'buyEspionage', seat, paid });
  // Superspy Academy: take the top 2 and wait for keepEspionage (needs 2 in the deck).
  if (hasResearch(state, seat, 'superspy') && state.bank.espionage.length >= 2) {
    state.superspy = { seat, cards: state.bank.espionage.splice(0, 2).map((c) => c.type) };
    return;
  }
  const card = state.bank.espionage.shift(); // top of the deck
  player.espionage.push({ type: card.type, roundGiven: state.round }); // usable next round
  addLog(state, { type: 'drewCard', seat, card: card.type, to: seat });
}

// Superspy Academy (RULES.md §7): while state.superspy is set
// ({ seat, cards: [type, type] }), that player has paid for an espionage card
// and must choose which of the 2 to keep; no other move is allowed until then.
const SUPERSPY_WAIT = 'Pick which espionage card to keep first';

// move: { type: 'keepEspionage', keep: 0 | 1 }. The kept card joins your hand
// (acquired this round, like a normal purchase); the other goes to the bottom
// of the deck. Only you learn which was which.
function keepEspionage(state, seat, move) {
  const pending = state.superspy;
  if (!pending || pending.seat !== seat) throw new IllegalMoveError('You have no espionage cards to choose from');
  if (move.keep !== 0 && move.keep !== 1) throw new IllegalMoveError('Pick card 0 or 1');
  const kept = pending.cards[move.keep];
  const other = pending.cards[1 - move.keep];
  state.players[seat].espionage.push({ type: kept, roundGiven: state.round });
  state.bank.espionage.push({ type: other, roundGiven: null }); // bottom of the deck
  delete state.superspy;
  addLog(state, { type: 'superspyKeep', seat });
  addLog(state, { type: 'drewCard', seat, card: kept, bottom: other, to: seat });
}

// ---------------------------------------------------------------------------
// Colonies (RULES.md §6)
// ---------------------------------------------------------------------------

// Ruler distances and fuel rates live in shared/board-data.js (the board's
// measuring tool uses them too); re-exported here for the rules' callers.
export { rulerDistance, fuelRate };

// Planets `seat` has a ship on, so can measure fuel from (Earth base included).
function launchPlanets(state, seat) {
  return [...new Set(ownedBy(state, seat)
    .filter((slot) => slot.startsWith('colony:'))
    .map((slot) => slot.split(':')[1]))];
}

// The cheapest way for `seat` to reach `planet`: { from, distance, rate, fuel }.
// Distance 0 (no fuel) if you already have a colony there.
// Ties on fuel are common (everything past 5 units counts as 5), so they go
// to the planet that's really nearest; otherwise Earth would always win them.
function cheapestRoute(state, seat, planet) {
  let best = null;
  for (const from of launchPlanets(state, seat)) {
    const distance = rulerDistance(state.planets, from, planet);
    const rate = fuelRate(from, planet);
    const route = { from, distance, rate, fuel: distance * rate, length: straightLine(state.planets, from, planet) };
    if (!best || route.fuel < best.fuel || (route.fuel === best.fuel && route.length < best.length)) best = route;
  }
  const { length, ...result } = best;
  return result;
}

// Every free colony slot and what it would cost `seat` to build there now.
// Returns { ok, reason, slots: [{ slot, planet, from, distance, rate, fuel,
// base, discounts, cost, affordable, reason }] }. fuel is before discounts;
// cost is what you actually pay. ok = you can build somewhere right now.
// The slot list is filled in even when ok is false, so the HUD can still
// show prices. buildColony uses this same function, so the highlighted
// slots and the server always agree.
export function colonyOptions(state, seat) {
  const hand = state.players[seat].resources;
  const slots = [];
  for (const planet of Object.keys(COLONIES)) {
    COLONIES[planet].forEach((_, i) => {
      const slot = `colony:${planet}:${i}`;
      if (state.slots[slot] !== undefined) return; // taken
      const route = cheapestRoute(state, seat, planet);
      const base = { ...COLONY_BASE_COST };
      if (route.fuel) base.fuel = (base.fuel ?? 0) + route.fuel;
      // Lunar Outpost: 1 Fuel off (does nothing when there's no Fuel to pay).
      const discounts = discountsFor(state, seat, 'colony');
      const cost = applyDiscounts(base, discounts);
      const short = shortfall(hand, cost);
      slots.push({ slot, planet, ...route, base, discounts, cost, affordable: !short, reason: short });
    });
  }
  return { ...canPlaceAny(state, seat, slots, 'colony'), slots };
}

// The "can I press the button at all" part of colonyOptions and
// researchOptions. `what` is 'colony' or 'research', for the wording.
function canPlaceAny(state, seat, slots, what) {
  if (state.phase !== 'play' || state.currentSeat !== seat) return { ok: false, reason: 'Only on your turn' };
  if (shipsLeft(state, seat) === 0) return { ok: false, reason: 'You have no ships left' };
  if (!slots.length) return { ok: false, reason: what === 'colony' ? 'Every colony is taken' : 'Every research is owned' };
  if (!slots.some((s) => s.affordable)) {
    const cheapest = slots.reduce((a, b) => (sumResources(b.cost) < sumResources(a.cost) ? b : a));
    return { ok: false, reason: `Can't afford ${what === 'colony' ? 'a colony' : 'any research'} yet. Cheapest: ${cheapest.reason.replace(/^Need/, 'need')}` };
  }
  return { ok: true, reason: null };
}

// move: { type: 'buildColony', slot: 'colony:mars:1' }. Pay base + fuel to
// the Bank and put a ship on the slot (§6.3).
function buildColony(state, seat, { slot }) {
  const { ok, reason, slots } = colonyOptions(state, seat);
  if (!ok) throw new IllegalMoveError(reason);
  const option = slots.find((s) => s.slot === slot);
  if (!option) throw new IllegalMoveError('Pick a free colony');
  if (!option.affordable) throw new IllegalMoveError(option.reason);
  payBank(state, seat, option.cost, 'colonies');
  state.slots[slot] = seat;
  addLog(state, { type: 'buildColony', seat, slot, from: option.from, distance: option.distance, paid: option.cost });
}

// ---------------------------------------------------------------------------
// Research (RULES.md §7)
// ---------------------------------------------------------------------------

// Can `seat` use research `id` (e.g. 'executive') right now? True if they
// own it, or if they played Hack the Planet this turn and someone else owned
// it at that moment (state.hacked = { seat, research: [ids] }, cleared at
// the end of the turn). Every power checks through here.
export function hasResearch(state, seat, id) {
  if (state.slots[`research:${id}`] === seat) return true;
  return state.hacked?.seat === seat && state.hacked.research.includes(id);
}

// Research ids owned by players other than `seat`.
function researchOwnedByOthers(state, seat) {
  return RESEARCH.flatMap((t) => t.items).map((r) => r.id).filter((id) => {
    const owner = state.slots[`research:${id}`];
    return owner !== undefined && owner !== seat;
  });
}

// Cost discounts from research powers, by what they make cheaper.
// Each entry: [research id, amounts taken off]. A discount only counts if
// `seat` owns that research (hasResearch).
const DISCOUNTS = {
  research: [['hadron', { water: 1 }]], // X-Large Hadron Collider
  colony: [['lunar', { fuel: 1 }]], // Lunar Outpost
  espionage: [['ganymede', { iron: 1 }]], // Ganymede Station (activation cost)
};

// The discounts `seat` gets on `what` ('research', ...), for showing in the
// HUD: [{ research: 'hadron', amounts: { water: 1 } }].
function discountsFor(state, seat, what) {
  return (DISCOUNTS[what] ?? [])
    .filter(([id]) => hasResearch(state, seat, id))
    .map(([id, amounts]) => ({ research: id, amounts }));
}

// `base` minus every discount in `discounts`, never below 0. Resources that
// end up at 0 are left out, so { water: 0 } never shows up as a price.
function applyDiscounts(base, discounts) {
  const cost = { ...base };
  for (const { amounts } of discounts) {
    for (const [r, n] of Object.entries(amounts)) cost[r] = Math.max(0, (cost[r] ?? 0) - n);
  }
  for (const r of Object.keys(cost)) if (cost[r] === 0) delete cost[r];
  return cost;
}

// What `seat` would pay for research `id`: its tier's cost minus any
// research discounts (X-Large Hadron Collider: 1 Water off).
export function researchCost(state, seat, id) {
  return applyDiscounts(researchInfo(id).cost, discountsFor(state, seat, 'research'));
}

// Every research nobody owns, and what it would cost `seat` now.
// Returns { ok, reason, slots: [{ slot, id, tier, base, discounts, cost, affordable, reason }] },
// the same shape as colonyOptions, so the HUD treats both the same way.
// Any tier, any order (§7).
export function researchOptions(state, seat) {
  const hand = state.players[seat].resources;
  const slots = [];
  for (const { tier, items } of RESEARCH) {
    for (const { id } of items) {
      const slot = `research:${id}`;
      if (state.slots[slot] !== undefined) continue; // one owner each
      const cost = researchCost(state, seat, id);
      const short = shortfall(hand, cost);
      // base + discounts are for the HUD's breakdown; cost is what you pay.
      const base = { ...researchInfo(id).cost };
      const discounts = discountsFor(state, seat, 'research');
      slots.push({ slot, id, tier, base, discounts, cost, affordable: !short, reason: short });
    }
  }
  // discounts on their own too, for the HUD's "?" bubbles: they still apply
  // when every research is owned and slots is empty.
  return { ...canPlaceAny(state, seat, slots, 'research'), slots, discounts: discountsFor(state, seat, 'research') };
}

// move: { type: 'buyResearch', id: 'lunar' }. Pay the cost to the Bank and
// put a ship on the research's slot.
function buyResearch(state, seat, { id }) {
  const { ok, reason, slots } = researchOptions(state, seat);
  if (!ok) throw new IllegalMoveError(reason);
  const option = slots.find((s) => s.id === id);
  if (!option) throw new IllegalMoveError('Pick a research nobody owns');
  if (!option.affordable) throw new IllegalMoveError(option.reason);
  payBank(state, seat, option.cost, 'research');
  state.slots[option.slot] = seat;
  addLog(state, { type: 'buyResearch', seat, research: id, paid: option.cost });
}

// ---------------------------------------------------------------------------
// Small helpers for the effects
// ---------------------------------------------------------------------------

// The other seats, in turn order after `seat`.
function otherSeats(state, seat) {
  return Array.from({ length: SEATS - 1 }, (_, k) => (seat + 1 + k) % SEATS);
}

// Silver Shield Initiative: this seat's resource and espionage cards can't be stolen.
function isShielded(state, seat) {
  return hasResearch(state, seat, 'silverShield');
}

// The other seats whose cards `seat` is allowed to steal.
function stealableSeats(state, seat) {
  return otherSeats(state, seat).filter((s) => !isShielded(state, s));
}

function sumResources(amounts) {
  return RESOURCE_IDS.reduce((sum, r) => sum + (amounts[r] ?? 0), 0);
}

// "1 Iron, 1 Water, 2 Oxygen" (for reasons shown to players).
function describeResources(amounts) {
  return RESOURCE_IDS.filter((r) => amounts[r]).map((r) => `${amounts[r]} ${RESOURCES[r].label}`).join(', ');
}

// Validates a { iron, oxygen, water, fuel } object that came from a player.
function readResources(value, name) {
  if (typeof value !== 'object' || value === null) throw new IllegalMoveError(`Missing ${name}`);
  const amounts = {};
  for (const r of RESOURCE_IDS) {
    const n = value[r] ?? 0;
    if (!Number.isInteger(n) || n < 0) throw new IllegalMoveError(`Bad amount of ${RESOURCES[r].label}`);
    amounts[r] = n;
  }
  return amounts;
}

// A random card from a hand ({ iron: 2, fuel: 1, ... }): every CARD is
// equally likely, so a resource you hold more of is more likely to go.
// Returns the resource id, or null for an empty hand.
function randomResourceIn(state, hand) {
  const total = sumResources(hand);
  if (total === 0) return null;
  let pick = randomInt(state, total);
  for (const r of RESOURCE_IDS) {
    if (pick < hand[r]) return r;
    pick -= hand[r];
  }
  return null;
}

// Pay `amounts` from a player's hand into the Bank. Check first; this doesn't.
// `what` says what it paid for, for the Resources Used stat (countUsed).
function payBank(state, seat, amounts, what) {
  countUsed(state, seat, what, amounts);
  const hand = state.players[seat].resources;
  for (const [r, n] of Object.entries(amounts)) {
    hand[r] -= n;
    state.bank.resources[r] += n;
  }
}

// null if `hand` covers `cost`, else e.g. "Need 1 more Iron and 2 more Fuel".
function shortfall(hand, cost) {
  const missing = RESOURCE_IDS.filter((r) => hand[r] < (cost[r] ?? 0));
  if (!missing.length) return null;
  return `Need ${missing.map((r) => `${cost[r] - hand[r]} more ${RESOURCES[r].label}`).join(' and ')}`;
}

// ---------------------------------------------------------------------------
// Bonus tokens (RULES.md §10)
// ---------------------------------------------------------------------------
// Each token is a slot, 'bonus:<id>', in state.slots like any colony, so its
// ship counts as 1 VP and 1 ship used without any extra code.
// settleBonuses runs after every move (and after a nuke decision times out):
//   - Each player gets a score for each token, or null if they don't qualify.
//   - The holder keeps it while they qualify and nobody beats them (ties
//     keep it).
//   - Otherwise it goes to the best player who qualifies (if several tie: the
//     current player first, then turn order), or back to the board if nobody
//     qualifies (e.g. the holder was nuked below the threshold).
// A token moving can make someone win, so it checks for a win afterwards.

const BONUS_SCORES = {
  // The planet farthest from the sun you have a colony on; only counts past
  // the asteroid belt (outer planets). Score = its place in ORBITS.
  farthestOut: (state, seat) => {
    const places = ownedBy(state, seat)
      .filter((slot) => slot.startsWith('colony:'))
      .map((slot) => slot.split(':')[1])
      .filter((planet) => isOuter(planet))
      .map((planet) => ORBITS.findIndex((o) => o.id === planet));
    return places.length ? Math.max(...places) : null;
  },
  // Most research, 2 or more.
  universities: (state, seat) => {
    const n = ownedBy(state, seat).filter((slot) => slot.startsWith('research:')).length;
    return n >= 2 ? n : null;
  },
  // Most espionage cards activated, 3 or more. Every card you activate goes
  // to your discard pile and stays there, so the pile is the count.
  intelligence: (state, seat) => {
    const n = state.players[seat].discard.length;
    return n >= 3 ? n : null;
  },
};

// Seat numbers starting from the current player, in turn order.
function turnOrder(state) {
  return Array.from({ length: SEATS }, (_, k) => (state.currentSeat + k) % SEATS);
}

// Runs after every move: log monopolies gained / lost (production itself
// is worked out from the slots, see productionOf), then settle bonus tokens.
function afterMove(before, after) {
  const was = monopolies(before);
  const now = monopolies(after);
  for (const planet of Object.keys(COLONIES)) {
    if (was[planet] === now[planet]) continue;
    if (was[planet] !== undefined) addLog(after, { type: 'monopolyLost', seat: was[planet], planet });
    if (now[planet] !== undefined) addLog(after, { type: 'monopoly', seat: now[planet], planet });
  }
  settleBonuses(after);
}

function settleBonuses(state) {
  for (const { id } of BONUSES) {
    const slot = `bonus:${id}`;
    const holder = state.slots[slot];
    // Taking a token puts one of your ships on it, so you need one left
    // (10 on the board is a win anyway). The holder keeps theirs.
    const score = (seat) => (seat !== holder && shipsLeft(state, seat) === 0 ? null : BONUS_SCORES[id](state, seat));
    let best = null;
    for (const seat of turnOrder(state)) {
      const value = score(seat);
      if (value !== null && (best === null || value > score(best))) best = seat;
    }
    const holderScore = holder === undefined ? null : score(holder);
    if (holderScore !== null && holderScore >= score(best)) continue; // still theirs
    if (best === null) {
      if (holder !== undefined) {
        delete state.slots[slot]; // nobody qualifies: back to the board
        addLog(state, { type: 'bonusLost', seat: holder, token: id });
      }
      continue;
    }
    state.slots[slot] = best; // the old holder's ship (if any) goes back to them
    addLog(state, { type: 'bonus', seat: best, token: id, from: holder ?? null });
  }
  for (const seat of turnOrder(state)) checkWin(state, seat);
}

// RULES.md §4: you win the moment your 10th ship is on the board.
// Called once per move, from settleBonuses (via afterMove), after the move's
// monopoly and bonus-token changes are settled and logged, so "X wins!" is
// always the last line of the move that won it.
function checkWin(state, seat) {
  if (state.winner === null && vpOf(state, seat) >= WIN_VP) {
    state.winner = seat;
    state.phase = 'finish';
    addLog(state, { type: 'win', seat });
  }
}

// RULES.md §13.2-13.3. Changes `state` in place (it's already the copy).
function endTurn(state, seat) {
  delete state.hacked; // Hack the Planet lasts until the end of your turn
  const gained = collectResources(state, seat);
  addLog(state, { type: 'collect', seat, gained });
  if (state.players[seat].is_bot) returnBotExcess(state, seat);

  state.currentSeat = (seat + 1) % SEATS;
  if (state.currentSeat === 0) {
    rotatePlanets(state);
    state.round += 1;
    addLog(state, { type: 'roundStart' });
  }
}

// ---------------------------------------------------------------------------
// Bots (RULES.md §14)
// ---------------------------------------------------------------------------
// A bot's turn is a queue of small steps in state.botTurn ({ seat, queue }),
// e.g. ['roll', 'end'] -> roll a 4 -> ['espionage', 'research', 'end'].
// botStep does one step and returns the new state, so the server can space
// them out (and a restart resumes mid-turn); runBots does them all at once.
// With state.botsPlay off (old saves, most tests), a bot turn is just 'end'.

// Is it a bot's turn that botStep should play?
// (Not while a person is deciding whether to block a bot's nuke.)
export function botToMove(state) {
  return state.phase === 'play' && state.players[state.currentSeat].is_bot && !state.nukeAttack;
}

// Plays one step of the current bot's turn. Returns the same state if it
// isn't a bot's turn. Settles monopolies, bonus tokens and wins after every
// step, so a bot can win mid-turn.
export function botStep(state) {
  if (!botToMove(state)) return state;
  const next = structuredClone(state);
  const seat = next.currentSeat;
  next.botTurn ??= { seat, queue: next.botsPlay ? ['roll', 'end'] : ['end'] };
  const step = next.botTurn.queue.shift();
  BOT_STEPS[step](next, seat);
  if (step === 'end') delete next.botTurn;
  afterMove(state, next);
  if (next.phase !== 'play') delete next.botTurn; // someone won
  next.version += 1;
  return next;
}

// Every bot step until a human is up (or the game ends). For tests, old
// saves, and games without paced bots.
export function runBots(state) {
  while (botToMove(state)) state = botStep(state);
  return state;
}

// §14.2: what each die roll queues up (6 = Espionage, then roll again).
const BOT_ROLLS = { 1: ['espionage'], 2: ['research'], 3: ['colony'], 4: ['espionage', 'research'], 5: ['espionage', 'colony'], 6: ['espionage', 'roll'] };

const BOT_STEPS = {
  roll: (state, seat) => {
    const roll = randomInt(state, 6) + 1;
    addLog(state, { type: 'botRoll', seat, roll });
    state.botTurn.queue.unshift(...BOT_ROLLS[roll]);
  },
  // Rule 1: activate a random usable card; if none, draw one.
  espionage: (state, seat) => {
    const player = state.players[seat];
    const usable = player.espionage.map((card, i) => i)
      .filter((i) => player.espionage[i].roundGiven < state.round || hasResearch(state, seat, 'executive'));
    if (usable.length) botActivate(state, seat, usable[randomInt(state, usable.length)]);
    else botDraw(state, seat);
  },
  // Rule 2: research; if none is free, a colony (rule 3).
  research: (state, seat) => botResearch(state, seat) || botColony(state, seat) || botDraw(state, seat),
  // Rule 3: a colony; if none is free, research; if none, espionage.
  colony: (state, seat) => botColony(state, seat) || botResearch(state, seat) || botDraw(state, seat),
  // Collect and pass, like a human ending their turn.
  end: (state, seat) => endTurn(state, seat),
};

// A bot's primary resource is its Earth base's specialty; the secondaries are
// the other three (in the usual resource order).
function botResources(state, seat) {
  const earth = Object.keys(state.slots).find((slot) => isEarthBase(slot) && state.slots[slot] === seat);
  const primary = earth ? COLONIES.earth[Number(earth.split(':')[2])] : RESOURCE_IDS[0];
  return [primary, ...RESOURCE_IDS.filter((r) => r !== primary)];
}

// Rule 3: the colony slot a bot builds on, or null. Inner planets first, then
// outer from Jupiter out; within each group its primary resource first, then
// each secondary; within a resource, planets from the sun outwards.
// onlyOccupied (Stowaway Drones, §14.4): only planets that already have a
// colony, ignoring the inner/outer order (still primary resource first).
export function botColonySlot(state, seat, { onlyOccupied = false } = {}) {
  const order = botResources(state, seat);
  for (const group of onlyOccupied ? [null] : ['inner', 'outer']) {
    const planets = ORBITS.filter((o) => (group === null || o.group === group) && COLONIES[o.id]).map((o) => o.id)
      .filter((p) => !onlyOccupied || COLONIES[p].some((_, i) => state.slots[`colony:${p}:${i}`] !== undefined));
    for (const resource of order) {
      for (const planet of planets) {
        const i = COLONIES[planet].findIndex((r, k) => r === resource && state.slots[`colony:${planet}:${k}`] === undefined);
        if (i !== -1) return `colony:${planet}:${i}`;
      }
    }
  }
  return null;
}

// Rule 2: the first free research, top to bottom, or null.
export function botResearchId(state) {
  return RESEARCH.flatMap((t) => t.items).map((r) => r.id).find((id) => state.slots[`research:${id}`] === undefined) ?? null;
}

// Builds a colony for free (+1 of its resource from the Bank, §14.2 rule 3.4).
// Returns false if there's nowhere to build (or no ships left).
function botColony(state, seat, options) {
  const slot = shipsLeft(state, seat) > 0 ? botColonySlot(state, seat, options) : null;
  if (!slot) return false;
  state.slots[slot] = seat;
  const [, planet, i] = slot.split(':');
  const gained = moveFromBank(state, seat, { [COLONIES[planet][Number(i)]]: 1 });
  countAcquired(state, seat, 'botBonus', gained);
  addLog(state, { type: 'botColony', seat, slot, gained });
  return true;
}

function botResearch(state, seat) {
  const id = shipsLeft(state, seat) > 0 ? botResearchId(state) : null;
  if (!id) return false;
  state.slots[`research:${id}`] = seat;
  addLog(state, { type: 'botResearch', seat, research: id });
  return true;
}

// Draws the top espionage card for free; it's usable from next round. Only
// the count is public. With Executive Privilege (§14.3) it's activated right
// away (unless autoActivate is false). Returns true if a card was drawn
// (false: the deck is empty).
function botDraw(state, seat, { autoActivate = true } = {}) {
  const card = state.bank.espionage.shift();
  if (!card) {
    addLog(state, { type: 'botDrew', seat, empty: true });
    return false;
  }
  const hand = state.players[seat].espionage;
  hand.push({ type: card.type, roundGiven: state.round });
  addLog(state, { type: 'botDrew', seat });
  if (autoActivate && hasResearch(state, seat, 'executive')) botActivate(state, seat, hand.length - 1);
  return true;
}

// Activates card `index` from a bot's hand with its bot effect (§14.4):
// free, logged like a person's activation, then onto the discard pile.
function botActivate(state, seat, index) {
  const player = state.players[seat];
  const [card] = player.espionage.splice(index, 1);
  const entry = { round: state.round, type: 'activate', seat, card: card.type, paid: {}, bot: true };
  state.log.push(entry);
  Object.assign(entry, BOT_EFFECTS[card.type](state, seat));
  player.discard.push({ ...card, roundUsed: state.round });
}

// The opponents of `seat`, most VP first; ties in random order.
function rankedOpponents(state, seat) {
  return shuffle(state, otherSeats(state, seat)).sort((a, b) => vpOf(state, b) - vpOf(state, a));
}

// The bot versions of the espionage cards (§14.4). Each returns details for
// the "activated" log entry. Silver Shield still protects (§14.3).
const BOT_EFFECTS = {
  // 1 random resource card from every opponent, bots included.
  misplacedShipments: (state, seat) => {
    const from = [];
    const shielded = otherSeats(state, seat).filter((s) => isShielded(state, s) && totalCards(state.players[s]) > 0);
    for (const victim of stealableSeats(state, seat)) {
      const resource = randomResourceIn(state, state.players[victim].resources);
      if (!resource) continue;
      state.players[victim].resources[resource] -= 1;
      state.players[seat].resources[resource] += 1;
      countAcquired(state, seat, 'stolen', { [resource]: 1 });
      from.push(victim);
      addLog(state, { type: 'stoleResource', seat, victim, resource, to: victim }); // the victim learns what
    }
    return shielded.length ? { from, shielded } : { from };
  },

  // Stockpile a nuke (max 1). Already has one: the new one goes straight at
  // a random colony/research of the leading opponent.
  secretNuclear: (state, seat) => {
    if (state.bank.nukes === 0) return { nuke: 'none' };
    const player = state.players[seat];
    if (player.nukes < 1) {
      state.bank.nukes -= 1;
      player.nukes += 1;
      return { nuke: 'stockpiled' };
    }
    const leader = rankedOpponents(state, seat)[0];
    const targets = Object.keys(state.slots).filter((slot) =>
      state.slots[slot] === leader && /^(colony|research):/.test(slot) && !isEarthBase(slot));
    if (!targets.length) return { nuke: 'noTarget', target: leader };
    const slot = targets[randomInt(state, targets.length)];
    // (Taken from the Bank and used at once: the Bank's count doesn't change.)
    fireNuke(state, { seat, victim: leader, slot });
    return { nuke: 'fired', target: leader, slot };
  },

  // 1 of each of its secondary resources, from the Bank.
  insiderTrading: (state, seat) => {
    const [, ...secondaries] = botResources(state, seat);
    const took = moveFromBank(state, seat, Object.fromEntries(secondaries.map((r) => [r, 1])));
    countAcquired(state, seat, 'insider', took);
    return { took };
  },

  // Copy a random card from the biggest discard pile (ties: random). Nothing
  // to copy: draw. (Reverse Engineering itself can't be copied: it would
  // just copy again.)
  reverseEngineering: (state, seat) => {
    const piles = shuffle(state, otherSeats(state, seat))
      .map((s) => ({ s, cards: state.players[s].discard.filter((c) => c.type !== 'reverseEngineering') }))
      .filter((p) => p.cards.length)
      .sort((a, b) => b.cards.length - a.cards.length);
    if (!piles.length) {
      botDraw(state, seat);
      return { drew: 1 };
    }
    const { s, cards } = piles[0];
    const copy = cards[randomInt(state, cards.length)].type;
    return { copy, copiedFrom: s, ...BOT_EFFECTS[copy](state, seat) };
  },

  // Draw 2; activate the second straight away.
  hackThePlanet: (state, seat) => {
    const first = botDraw(state, seat);
    const second = botDraw(state, seat, { autoActivate: false }); // activated just below
    if (second) botActivate(state, seat, state.players[seat].espionage.length - 1);
    return { drew: Number(first) + Number(second) };
  },

  // A colony as in rule 3, only on planets that already have one, ignoring
  // inner/outer. None free: draw.
  stowawayDrones: (state, seat) => {
    if (botColony(state, seat, { onlyOccupied: true })) return {};
    botDraw(state, seat);
    return { drew: 1 };
  },

  // A random espionage card from the leading opponent, or the highest-ranked
  // one who has a card to steal. Nobody: draw.
  doubleAgents: (state, seat) => {
    const target = rankedOpponents(state, seat)
      .find((s) => !isShielded(state, s) && state.players[s].espionage.length > 0);
    if (target === undefined) {
      botDraw(state, seat);
      return { drew: 1 };
    }
    const hand = state.players[target].espionage;
    const [card] = hand.splice(randomInt(state, hand.length), 1);
    state.players[seat].espionage.push({ type: card.type, roundGiven: state.round });
    addLog(state, { type: 'stoleCard', seat, victim: target, card: card.type, to: target });
    return { target };
  },
};

// Pay productionOf(state, seat) from the bank into the player's resources.
// If the bank runs short, the player gets what's left of that resource, or
// nothing if it's empty (house rule, RULES.md §11). Returns what was actually given, for the log.
function collectResources(state, seat) {
  const gained = moveFromBank(state, seat, productionOf(state, seat));
  countAcquired(state, seat, 'collected', gained);
  return gained;
}

// House rule: a bot keeps at most BOT_HAND_CAP of each resource; the rest goes
// back to the Bank (logged as 'botReturned'). Runs right after it collects.
function returnBotExcess(state, seat) {
  const hand = state.players[seat].resources;
  const returned = {};
  for (const r of RESOURCE_IDS) {
    const extra = Math.max(0, hand[r] - BOT_HAND_CAP);
    hand[r] -= extra;
    state.bank.resources[r] += extra;
    if (extra) returned[r] = extra;
  }
  if (Object.keys(returned).length) addLog(state, { type: 'botReturned', seat, returned, cap: BOT_HAND_CAP });
}

// Moves up to `amounts` of each resource from the bank to a player.
// Returns what was actually moved.
function moveFromBank(state, seat, amounts) {
  const hand = state.players[seat].resources;
  const given = {};
  for (const r of RESOURCE_IDS) {
    const n = Math.min(amounts[r] ?? 0, state.bank.resources[r]);
    state.bank.resources[r] -= n;
    hand[r] += n;
    given[r] = n;
  }
  return given;
}

// Every planet moves 1 peg counter-clockwise (§13.3).
function rotatePlanets(state) {
  state.planets = planetsAfter(state.planets, 1);
}

// Log entries are data, not sentences; the client words them (hud.js).
// Shape: { round, type, seat?, ...details, to? }. `to` = only that seat sees it.
function addLog(state, entry) {
  state.log.push({ round: state.round, ...entry });
}

// ---------------------------------------------------------------------------
// Derived values (computed from state, never stored)
// ---------------------------------------------------------------------------

// Seat number for a server player id, or -1.
export function seatOf(state, playerId) {
  return state.players.findIndex((p) => p.id === playerId);
}

// Slot ids owned by `seat`, e.g. ['colony:earth:2', 'research:lunar'].
export function ownedBy(state, seat) {
  return Object.keys(state.slots).filter((slot) => state.slots[slot] === seat);
}

// Every ship on the board is 1 VP.
export function vpOf(state, seat) {
  return ownedBy(state, seat).length;
}

// One player's numbers from a (finished) game, for their career totals
// (server.js adds them up with users.js addCareer). Board counts are what
// they held at the end; acquired/used/nukes are the stats counted during
// play; spied = espionage cards activated, by type (their discard pile).
export function gameSummary(state, seat) {
  const player = state.players[seat];
  const owned = ownedBy(state, seat);
  const spied = {};
  for (const card of player.discard ?? []) spied[card.type] = (spied[card.type] ?? 0) + 1;
  return {
    vp: owned.length,
    colonies: owned.filter((s) => s.startsWith('colony:')).length,
    research: owned.filter((s) => s.startsWith('research:')).length,
    bonusTokens: owned.filter((s) => s.startsWith('bonus:')).length,
    acquired: { ...player.stats?.acquired },
    used: { ...player.stats?.used },
    spied,
    nukes: { ...player.stats?.nukes },
  };
}

export function shipsLeft(state, seat) {
  return SHIPS_PER_PLAYER - vpOf(state, seat);
}

// True if `seat` owns every colony slot on `planetId` (§6.5).
export function hasMonopoly(state, seat, planetId) {
  return COLONIES[planetId].every((_, i) => state.slots[`colony:${planetId}:${i}`] === seat);
}

// Every planet someone has a monopoly on: { mars: 1, ... }. Earth never
// counts (each Earth slot is a different player's starting base).
export function monopolies(state) {
  const result = {};
  for (const planet of Object.keys(COLONIES)) {
    if (planet === 'earth') continue;
    const owner = state.slots[`colony:${planet}:0`];
    if (owner !== undefined && hasMonopoly(state, owner, planet)) result[planet] = owner;
  }
  return result;
}

// What `seat` collects at the end of its turn: Earth base + every colony,
// doubled on planets where it has a monopoly.
export function productionOf(state, seat) {
  const total = Object.fromEntries(RESOURCE_IDS.map((r) => [r, 0]));
  for (const slot of ownedBy(state, seat)) {
    const [kind, planet, index] = slot.split(':');
    if (kind !== 'colony') continue;
    if (planet === 'earth') {
      const earth = earthProduction(Number(index));
      for (const r of RESOURCE_IDS) total[r] += earth[r];
    } else {
      total[COLONIES[planet][Number(index)]] += hasMonopoly(state, seat, planet) ? 2 : 1;
    }
  }
  return total;
}

// Total resource cards in a player's hand.
export function totalCards(player) {
  return RESOURCE_IDS.reduce((sum, r) => sum + player.resources[r], 0);
}

export function isGameOver(state) {
  return state.winner !== null;
}

// ---------------------------------------------------------------------------
// Hidden information
// ---------------------------------------------------------------------------

// What `playerId` is allowed to see. The server sends this, never `state`.
//   - other players' resources and espionage cards are replaced by counts
//   - the deck becomes a count; rng is removed (it would predict the deck)
//   - log entries meant for another seat (`to`) are removed
//   - every player gets the derived numbers the HUD shows (vp, shipsLeft,
//     cardCount, espionageCount), so the client never re-does rule maths
//   - your own espionage cards say whether you can activate them now, and
//     `actions` says which player-bar buttons you can use
//   - `you` is your seat number
// While something locks the turn (Superspy choice, open trade offer), every
// action is off with the reason (applyMove refuses them too).
function blockWhileLocked(state, actions) {
  const lock = lockOf(state);
  if (!lock) return actions;
  return Object.fromEntries(Object.entries(actions).map(([k, a]) => [k, { ...a, ok: false, reason: lock.reason }]));
}

// The open offer as `you` see it: which espionage cards each accepter picked
// stays secret, except your own pick (yourCards).
function tradeView(trade, you) {
  if (!trade) return trade;
  const { chosen, ...shown } = trade;
  // Players the offer didn't go to see how many cards, not which.
  if (shown.from !== you && !shown.to.includes(you)) shown.give = hideCards(shown.give);
  return chosen?.[you] ? { ...shown, yourCards: chosen[you] } : shown;
}

// During setup every normal action is off, in the same shape the HUD expects.
function setupActions() {
  const no = { ok: false, reason: 'Everyone picks a starting colony first' };
  return {
    buyEspionage: { ...no, priceOk: false, yeti: false },
    buildColony: { ...no, slots: [] },
    buyResearch: { ...no, slots: [], discounts: [] },
    trade: { ...no, rate: BANK_TRADE_RATE, partners: [] },
    launchNuke: { ...no, slots: [] },
  };
}

export function getPlayerView(state, playerId) {
  const you = seatOf(state, playerId);
  const { rng, bank, ...rest } = structuredClone(state);
  return {
    ...rest,
    you,
    players: rest.players.map((p, seat) => ({
      ...p,
      vp: vpOf(state, seat),
      shipsLeft: shipsLeft(state, seat),
      cardCount: totalCards(p),
      espionageCount: p.espionage.length,
      resources: seat === you ? p.resources : null,
      // Your own cards come with `activation` ({ ok, reason }) so the HUD
      // can enable the Activate button without knowing the rules itself.
      // Each also carries what it costs YOU to activate (cost, after
      // discounts) and which research discounts apply, for the card badge.
      espionage: seat === you ? p.espionage.map((card, i) => ({
        ...card,
        activation: lockOf(state) ? { ok: false, reason: lockOf(state).reason } : canActivate(state, seat, i),
        cost: activationCost(state, seat, card.type),
        discounts: discountsFor(state, seat, 'espionage'),
      })) : null,
    })),
    bank: { resources: bank.resources, nukes: bank.nukes, espionageCount: bank.espionage.length },
    // Planets someone owns every colony on (their colonies there pay double).
    monopolies: monopolies(state),
    // Superspy Academy: everyone sees that a choice is pending; only the
    // chooser sees the 2 cards.
    superspy: state.superspy
      ? { seat: state.superspy.seat, cards: state.superspy.seat === you ? [...state.superspy.cards] : null }
      : null,
    // Which of the player bar's buttons you can use right now, and why not.
    actions: you === -1 ? {} : {
      // (Not worked out during setup: you have no colonies to route from yet.)
      ...(state.phase === 'setup' ? setupActions() : blockWhileLocked(state, {
        buyEspionage: canBuyEspionage(state, you),
        buildColony: colonyOptions(state, you),
        buyResearch: researchOptions(state, you),
        trade: canTrade(state, you),
        launchNuke: nukeOptions(state, you),
      })),
      // Setup phase: the Earth slots you can pick (only on your pick).
      chooseEarth: earthOptions(state, you),
      // Only for a player an open offer was sent to.
      respondTrade: tradeResponseOptions(state, you),
      // Only for the player whose slot a nuke is heading for.
      defendNuke: state.nukeAttack?.victim === you ? { canBlock: canBlockNuke(state, you) } : null,
    },
    log: rest.log.filter((entry) => entry.to === undefined || entry.to === you).map((entry) => logEntryFor(entry, you)),
    // Which espionage cards each accepter picked stays secret (yours only).
    trade: tradeView(rest.trade, you),
  };
}

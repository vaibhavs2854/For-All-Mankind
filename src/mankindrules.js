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
  pegPoint, RULER_UNIT, RULER_MAX, RESEARCH, researchInfo, BONUSES,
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

// Same idea as in rules.js: "the player broke a rule" vs "our code has a bug".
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
// Later (STEPS.md group 3) Earth choice and planet placement become a real
// setup phase; for now both are random.
//
// options.testCards (TESTING ONLY): every human also starts with one of each
// other espionage card, usable from round 1. These are extra cards made up
// for testing, not taken from the deck, so card totals won't match the box.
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

  // Humans take the first seats, bots fill the rest. Player 1 is always human (§14.1).
  for (let seat = 0; seat < SEATS; seat++) state.players.push(createPlayer(seat, humans[seat]));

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

  // Earth bases: a random, different Earth slot per seat. The ship goes on
  // the board and the slot's production is the starting hand (§3.2).
  const earths = shuffle(state, COLONIES.earth.map((_, i) => i));
  state.players.forEach((player, seat) => {
    const slot = `colony:earth:${earths[seat]}`;
    state.slots[slot] = seat;
    moveFromBank(state, seat, earthProduction(earths[seat]));
    addLog(state, { type: 'earth', seat, slot });
  });

  if (options.startResources) {
    for (const player of state.players.filter((p) => !p.is_bot)) {
      for (const r of RESOURCE_IDS) player.resources[r] = options.startResources;
    }
  }

  return state;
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
  };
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
  if (state.phase !== 'play') throw new IllegalMoveError('The game is not in progress');
  const seat = seatOf(state, playerId);
  if (seat === -1) throw new IllegalMoveError('You are not in this game');
  if (typeof move !== 'object' || move === null) throw new IllegalMoveError('Move must be an object');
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
  runBots(next);
  next.version += 1;
  return next;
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
  const attack = { seat, victim: target.owner, slot: target.slot };
  if (!target.canBlock) return nukeLands(state, attack);
  if (state.players[target.owner].is_bot) return nukeBlocked(state, attack);
  state.nukeCount = (state.nukeCount ?? 0) + 1;
  state.nukeAttack = { id: state.nukeCount, ...attack };
  addLog(state, { type: 'nukeIncoming', ...attack });
}

// Friendship Station + at least one nuke = can block.
function canBlockNuke(state, seat) {
  return hasResearch(state, seat, 'friendship') && state.players[seat].nukes > 0;
}

function nukeLands(state, { seat, victim, slot }) {
  delete state.slots[slot]; // the ship goes back to its owner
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
// Players: resources only for now. The current player offers to one or more
// human players; each accepts or rejects; the offerer picks one who accepted
// to complete it, or cancels. While it's open (state.trade) the offerer's
// other actions are locked. The server expires it after TRADE_SECONDS with
// expireTrade.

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
  payBank(state, seat, give);
  for (const r of RESOURCE_IDS) {
    state.bank.resources[r] -= get[r];
    state.players[seat].resources[r] += get[r];
  }
  addLog(state, { type: 'bankTrade', seat, give: nonZero(give), get: nonZero(get), rate });
}

// move: { type: 'offerTrade', to: [seats], give, get }. `give` is what you
// hand over, `get` what you want back. One side may be empty (a gift).
function offerTrade(state, seat, move) {
  const give = readResources(move.give, 'give');
  const get = readResources(move.get, 'get');
  if (!sumResources(give) && !sumResources(get)) throw new IllegalMoveError('Pick something to give or receive');
  const both = RESOURCE_IDS.find((r) => give[r] > 0 && get[r] > 0);
  if (both) throw new IllegalMoveError(`You can't give and receive ${RESOURCES[both].label} in the same trade`);
  const short = shortfall(state.players[seat].resources, give);
  if (short) throw new IllegalMoveError(short);
  const partners = tradePartners(state, seat);
  const to = Array.isArray(move.to) ? [...new Set(move.to)] : [];
  if (!to.length) throw new IllegalMoveError('Pick at least one player to send the offer to');
  if (!to.every((s) => partners.includes(s))) throw new IllegalMoveError('You can only offer trades to other human players');
  state.tradeCount = (state.tradeCount ?? 0) + 1;
  state.trade = { id: state.tradeCount, from: seat, to: to.sort(), give: nonZero(give), get: nonZero(get), responses: {} };
  // (`offeredTo`, not `to`: in the log, `to` means "only this player sees it".)
  addLog(state, { type: 'tradeOffer', seat, offeredTo: state.trade.to, give: state.trade.give, get: state.trade.get });
}

// Can `seat` accept the open offer? null if it wasn't sent to them (or they
// already answered), else { canAccept, reason? }. They must hold what the
// offerer asked for.
function tradeResponseOptions(state, seat) {
  const trade = state.trade;
  if (!trade || !trade.to.includes(seat) || trade.responses[seat]) return null;
  const short = shortfall(state.players[seat].resources, trade.get);
  return short ? { canAccept: false, reason: short.replace(/^Need/, 'You need') } : { canAccept: true };
}

// move: { type: 'respondTrade', accept: true | false }. Sent by a player the
// offer went to, on the offerer's turn. One answer each. If everyone rejects,
// the offer closes.
function respondTrade(state, seat, move) {
  const trade = state.trade;
  if (!trade || !trade.to.includes(seat)) throw new IllegalMoveError('There is no trade offer for you');
  if (trade.responses[seat]) throw new IllegalMoveError('You already answered this offer');
  if (typeof move.accept !== 'boolean') throw new IllegalMoveError('Accept or reject');
  if (move.accept) {
    const options = tradeResponseOptions(state, seat);
    if (!options.canAccept) throw new IllegalMoveError(options.reason);
  }
  trade.responses[seat] = move.accept ? 'accept' : 'reject';
  addLog(state, { type: 'tradeResponse', seat, offerer: trade.from, accept: move.accept });
  if (trade.to.every((s) => trade.responses[s] === 'reject')) closeTrade(state, 'rejected');
}

// move: { type: 'confirmTrade', with: seat }. The offerer completes the trade
// with one player who accepted. Both hands are checked again.
function confirmTrade(state, seat, move) {
  const trade = state.trade;
  if (!trade) throw new IllegalMoveError('You have no open trade offer');
  const partner = move.with;
  if (!Number.isInteger(partner) || trade.responses[partner] !== 'accept') throw new IllegalMoveError('That player has not accepted');
  const mine = shortfall(state.players[seat].resources, trade.give);
  if (mine) throw new IllegalMoveError(mine);
  const theirs = shortfall(state.players[partner].resources, trade.get);
  if (theirs) throw new IllegalMoveError(`${state.players[partner].name} no longer has enough`);
  for (const [r, n] of Object.entries(trade.give)) {
    state.players[seat].resources[r] -= n;
    state.players[partner].resources[r] += n;
  }
  for (const [r, n] of Object.entries(trade.get)) {
    state.players[partner].resources[r] -= n;
    state.players[seat].resources[r] += n;
  }
  addLog(state, { type: 'trade', seat, with: partner, give: trade.give, get: trade.get });
  delete state.trade;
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
      return { took: moveFromBank(state, seat, amounts) };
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
      payBank(state, seat, COLONY_BASE_COST);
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
  payBank(state, seat, paid);
  // Log first so the public "activated" line comes before any private
  // "you stole …" lines the effect adds; the effect's details are merged in after.
  const entry = { round: state.round, type: 'activate', seat, card: card.type, paid };
  state.log.push(entry);
  Object.assign(entry, ESPIONAGE_EFFECTS[card.type].apply(state, seat, move, check));
  player.discard.push({ ...card, roundUsed: state.round });
  checkWin(state, seat);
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
  payBank(state, seat, paid);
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

// Ruler distance between two planets where they are right now: the straight
// line, in Ruler units, rounded UP (a partial unit counts as a whole one) and
// capped at RULER_MAX. Different planets are always at least 1 apart.
export function rulerDistance(state, from, to) {
  if (from === to) return 0;
  // The tiny tolerance stops 1.0000000001 (float noise) rounding up to 2.
  const units = Math.ceil(straightLine(state, from, to) / RULER_UNIT - 1e-9);
  return Math.min(RULER_MAX, Math.max(1, units));
}

// The exact distance between two planets in drawing units, before rounding.
function straightLine(state, from, to) {
  const [x1, y1] = pegPoint(from, state.planets[from]);
  const [x2, y2] = pegPoint(to, state.planets[to]);
  return Math.hypot(x2 - x1, y2 - y1);
}

const isOuter = (planet) => ORBITS.find((o) => o.id === planet).group === 'outer';

// FUEL per Ruler unit: 1 between Inner Planets, 2 to or from an Outer one.
export function fuelRate(from, to) {
  return isOuter(from) || isOuter(to) ? 2 : 1;
}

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
    const distance = rulerDistance(state, from, planet);
    const rate = fuelRate(from, planet);
    const route = { from, distance, rate, fuel: distance * rate, length: straightLine(state, from, planet) };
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
  payBank(state, seat, option.cost);
  state.slots[slot] = seat;
  addLog(state, { type: 'buildColony', seat, slot, from: option.from, distance: option.distance, paid: option.cost });
  checkWin(state, seat);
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
  return { ...canPlaceAny(state, seat, slots, 'research'), slots };
}

// move: { type: 'buyResearch', id: 'lunar' }. Pay the cost to the Bank and
// put a ship on the research's slot.
function buyResearch(state, seat, { id }) {
  const { ok, reason, slots } = researchOptions(state, seat);
  if (!ok) throw new IllegalMoveError(reason);
  const option = slots.find((s) => s.id === id);
  if (!option) throw new IllegalMoveError('Pick a research nobody owns');
  if (!option.affordable) throw new IllegalMoveError(option.reason);
  payBank(state, seat, option.cost);
  state.slots[option.slot] = seat;
  addLog(state, { type: 'buyResearch', seat, research: id, paid: option.cost });
  checkWin(state, seat);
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
function payBank(state, seat, amounts) {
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
    const score = (seat) => BONUS_SCORES[id](state, seat);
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

  state.currentSeat = (seat + 1) % SEATS;
  if (state.currentSeat === 0) {
    rotatePlanets(state);
    state.round += 1;
    addLog(state, { type: 'roundStart' });
  }
}

// Bots take their turns straight away whenever it's a bot's seat, so a human
// is always the one being waited on. For now a bot turn is just "collect
// resources and pass"; the dice actions (§14.2) come later.
// Seat 0 is always human, so this loop always stops.
function runBots(state) {
  while (state.phase === 'play' && state.players[state.currentSeat].is_bot) {
    endTurn(state, state.currentSeat);
  }
}

// Pay productionOf(state, seat) from the bank into the player's resources.
// If the bank runs short, the player gets what's left of that resource, or
// nothing if it's empty (house rule, RULES.md §11). Returns what was actually given, for the log.
function collectResources(state, seat) {
  return moveFromBank(state, seat, productionOf(state, seat));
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
  for (const orbit of ORBITS) {
    state.planets[orbit.id] = (state.planets[orbit.id] + 1) % orbit.pegs;
  }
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
      ...blockWhileLocked(state, {
        buyEspionage: canBuyEspionage(state, you),
        buildColony: colonyOptions(state, you),
        buyResearch: researchOptions(state, you),
        trade: canTrade(state, you),
        launchNuke: nukeOptions(state, you),
      }),
      // Only for a player an open offer was sent to.
      respondTrade: tradeResponseOptions(state, you),
      // Only for the player whose slot a nuke is heading for.
      defendNuke: state.nukeAttack?.victim === you ? { canBlock: canBlockNuke(state, you) } : null,
    },
    log: rest.log.filter((entry) => entry.to === undefined || entry.to === you),
  };
}

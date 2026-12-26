// Tests for src/mankindrules.js.
// Run with: npm test

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { ORBITS, COLONIES, RESEARCH, planetsAfter } from '../shared/board-data.js';

import {
  createInitialState,
  botStep,
  runBots,
  botToMove,
  botColonySlot,
  botResearchId,
  earthOptions,
  BOT_NAMES,
  applyMove,
  getPlayerView,
  productionOf,
  hasMonopoly,
  monopolies,
  vpOf,
  gameSummary,
  shipsLeft,
  totalCards,
  canActivate,
  canTrade,
  nukeOptions,
  WIN_VP,
  expireTrade,
  expireNukeDefense,
  activationCost,
  canBuyEspionage,
  colonyOptions,
  researchOptions,
  researchCost,
  hasResearch,
  rulerDistance,
  fuelRate,
  COLONY_BASE_COST,
  IllegalMoveError,
  SEATS,
  BANK_RESOURCES_START,
  BANK_NUKES_START,
  BOT_HAND_CAP,
  ESPIONAGE_DECK,
  SHIPS_PER_PLAYER,
  RESOURCE_IDS,
  random,
  randomInt,
  shuffle,
} from '../src/mankindrules.js';

// Two humans; seats 2 and 3 become bots.
const HUMANS = [{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Bob' }];
const SEED = 12345;

const newGame = () => createInitialState(HUMANS, SEED);
const endTurn = { type: 'endTurn' };

// Plays one full round: each human ends their turn (bots go automatically).
function playRound(state) {
  for (const h of HUMANS) state = applyMove(state, h.id, endTurn);
  return state;
}

// Bank + every hand must always add up to the starting 25 of each resource.
function assertResourcesConserved(state) {
  for (const r of RESOURCE_IDS) {
    const inHands = state.players.reduce((sum, p) => sum + p.resources[r], 0);
    assert.equal(state.bank.resources[r] + inHands, BANK_RESOURCES_START, `${r} not conserved`);
  }
}

describe('randomness', () => {
  test('same seed gives the same sequence; different seed differs', () => {
    const seq = (seed) => { const s = { rng: seed }; return [random(s), random(s), random(s)]; };
    assert.deepEqual(seq(SEED), seq(SEED));
    assert.notDeepEqual(seq(SEED), seq(SEED + 1));
  });

  test('continues correctly after a JSON save and load', () => {
    const a = { rng: SEED };
    random(a);
    const b = JSON.parse(JSON.stringify(a)); // like a server restart
    assert.equal(random(a), random(b));
  });

  test('random is in [0, 1) and randomInt covers 0..n-1 only', () => {
    const s = { rng: SEED };
    const seen = new Set();
    for (let i = 0; i < 1000; i++) {
      const x = random(s);
      assert.ok(x >= 0 && x < 1);
      seen.add(randomInt(s, 6));
    }
    assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4, 5]);
  });

  test('shuffle keeps the same items and is repeatable', () => {
    const list = () => Array.from({ length: 20 }, (_, i) => i);
    const a = shuffle({ rng: SEED }, list());
    assert.deepEqual([...a].sort((x, y) => x - y), list());
    assert.notDeepEqual(a, list());
    assert.deepEqual(shuffle({ rng: SEED }, list()), a);
  });
});

describe('createInitialState', () => {
  test('has 4 players: the humans in order, then bots', () => {
    const { players } = newGame();
    assert.equal(players.length, SEATS);
    assert.deepEqual(players.map((p) => p.id), ['p1', 'p2', 'bot2', 'bot3']);
    assert.deepEqual(players.map((p) => p.is_bot), [false, false, true, true]);
    assert.equal(players[0].name, 'Alice');
  });

  test('works with 1 human (3 bots) and 4 humans (no bots)', () => {
    assert.equal(createInitialState([HUMANS[0]], SEED).players.filter((p) => p.is_bot).length, 3);
    const four = [1, 2, 3, 4].map((n) => ({ id: `p${n}`, name: `P${n}` }));
    assert.equal(createInitialState(four, SEED).players.filter((p) => p.is_bot).length, 0);
  });

  test('bots get different names from BOT_NAMES, never a human\'s name', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const bots = createInitialState([{ id: 'p1', name: 'elon' }], seed).players.filter((p) => p.is_bot);
      const names = bots.map((p) => p.name);
      assert.equal(new Set(names).size, 3);
      for (const n of names) assert.ok(BOT_NAMES.includes(n) && n !== 'Elon', n);
    }
    // Different seeds pick different names (not always the first in the list).
    const firstBot = (seed) => createInitialState([HUMANS[0]], seed).players[1].name;
    assert.ok(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(firstBot)).size > 1);
  });

  test('randomSeats shuffles the turn order, with a human always first', () => {
    const three = [1, 2, 3].map((n) => ({ id: `p${n}`, name: `P${n}` }));
    const orders = new Set();
    const firsts = new Set();
    for (let seed = 1; seed <= 60; seed++) {
      const state = createInitialState(three, seed, { randomSeats: true });
      const ids = state.players.map((p) => p.id);
      assert.equal(state.players[0].is_bot, false);
      assert.equal(state.currentSeat, 0);
      // Everyone is seated exactly once; the bot's id matches its seat.
      assert.deepEqual(ids.filter((id) => id.startsWith('p')).sort(), ['p1', 'p2', 'p3']);
      const botSeat = state.players.findIndex((p) => p.is_bot);
      assert.equal(ids[botSeat], `bot${botSeat}`);
      orders.add(ids.map((id) => (id.startsWith('bot') ? 'bot' : id)).join());
      firsts.add(ids[0]);
    }
    assert.equal(firsts.size, 3); // each human gets to go first sometimes
    assert.ok(orders.size > 6); // and the rest of the order varies
    // Same seed, same order.
    assert.deepEqual(createInitialState(three, 7, { randomSeats: true }).players,
      createInitialState(three, 7, { randomSeats: true }).players);
  });

  test('rejects 0 humans, 5 humans, and duplicate ids', () => {
    assert.throws(() => createInitialState([], SEED));
    const five = [1, 2, 3, 4, 5].map((n) => ({ id: `p${n}`, name: `P${n}` }));
    assert.throws(() => createInitialState(five, SEED));
    assert.throws(() => createInitialState([HUMANS[0], HUMANS[0]], SEED));
  });

  test('same seed gives the same state; different seed gives a different deck', () => {
    assert.deepEqual(newGame(), newGame());
    assert.notDeepEqual(createInitialState(HUMANS, SEED + 1).bank.espionage, newGame().bank.espionage);
  });

  test('each seat owns exactly one Earth slot, and they are all different', () => {
    const { slots } = newGame();
    const earths = Object.keys(slots).filter((s) => s.startsWith('colony:earth:'));
    assert.equal(earths.length, SEATS);
    assert.deepEqual(earths.map((s) => slots[s]).sort(), [0, 1, 2, 3]);
  });

  test('each player starts with their Earth production (5 resources, 2 of the specialty)', () => {
    const state = newGame();
    state.players.forEach((p, seat) => {
      const slot = Object.keys(state.slots).find((s) => state.slots[s] === seat);
      const specialty = COLONIES.earth[Number(slot.split(':')[2])];
      assert.equal(totalCards(p), 5);
      assert.equal(p.resources[specialty], 2);
    });
  });

  test('each player starts with one Secret Nuclear Facilities card, taken from the deck', () => {
    const state = newGame();
    for (const p of state.players) assert.deepEqual(p.espionage.map((c) => c.type), ['secretNuclear']);
    const deckSize = Object.values(ESPIONAGE_DECK).reduce((a, b) => a + b, 0);
    assert.equal(state.bank.espionage.length, deckSize - SEATS);
    assert.equal(state.bank.espionage.filter((c) => c.type === 'secretNuclear').length, ESPIONAGE_DECK.secretNuclear - SEATS);
    assert.equal(state.bank.nukes, BANK_NUKES_START);
  });

  test('every planet is on a valid peg (0 to pegs-1)', () => {
    const { planets } = newGame();
    for (const orbit of ORBITS) {
      assert.ok(Number.isInteger(planets[orbit.id]) && planets[orbit.id] >= 0 && planets[orbit.id] < orbit.pegs, orbit.id);
    }
  });

  test('round 1, seat 0 to move, no winner, phase "play"', () => {
    const state = newGame();
    assert.equal(state.round, 1);
    assert.equal(state.currentSeat, 0);
    assert.equal(state.winner, null);
    assert.equal(state.phase, 'play');
  });

  test('state survives JSON.stringify / JSON.parse unchanged', () => {
    const state = playRound(newGame());
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
  });
});

describe('resource conservation', () => {
  test('holds after setup', () => assertResourcesConserved(newGame()));

  test('holds over many rounds, even when the bank runs out', () => {
    let state = newGame();
    for (let i = 0; i < 10; i++) {
      state = playRound(state);
      assertResourcesConserved(state);
      for (const r of RESOURCE_IDS) assert.ok(state.bank.resources[r] >= 0);
    }
  });
});

describe('endTurn', () => {
  test('gives the player their production from the bank', () => {
    const before = newGame();
    const after = applyMove(before, 'p1', endTurn);
    const production = productionOf(before, 0);
    for (const r of RESOURCE_IDS) {
      assert.equal(after.players[0].resources[r], before.players[0].resources[r] + production[r]);
    }
  });

  test('passes the turn to the next seat', () => {
    assert.equal(applyMove(newGame(), 'p1', endTurn).currentSeat, 1);
  });

  test("rejects a player ending someone else's turn, and unknown players/moves", () => {
    const state = newGame();
    assert.throws(() => applyMove(state, 'p2', endTurn), IllegalMoveError);
    assert.throws(() => applyMove(state, 'nobody', endTurn), IllegalMoveError);
    assert.throws(() => applyMove(state, 'bot2', endTurn), IllegalMoveError);
    assert.throws(() => applyMove(state, 'p1', { type: 'fly' }), IllegalMoveError);
    assert.throws(() => applyMove(state, 'p1', null), IllegalMoveError);
  });

  test('does not change the state passed in (returns a new one)', () => {
    const state = newGame();
    const copy = structuredClone(state);
    applyMove(state, 'p1', endTurn);
    assert.deepEqual(state, copy);
  });

  test('bots take their turns automatically, then it is back to seat 0', () => {
    const state = applyMove(applyMove(newGame(), 'p1', endTurn), 'p2', endTurn);
    assert.equal(state.currentSeat, 0);
    assert.equal(state.round, 2);
    const collected = state.log.filter((e) => e.type === 'collect').map((e) => e.seat);
    assert.deepEqual(collected, [0, 1, 2, 3]);
  });

  test('a full round moves every planet 1 peg', () => {
    const before = newGame();
    const after = playRound(before);
    for (const orbit of ORBITS) {
      assert.equal(after.planets[orbit.id], (before.planets[orbit.id] + 1) % orbit.pegs, orbit.id);
    }
  });

  test('planets wrap around (Mercury goes back to peg 0 after 3 rounds)', () => {
    let state = newGame();
    const start = state.planets.mercury;
    for (let i = 0; i < 3; i++) state = playRound(state);
    assert.equal(state.planets.mercury, start);
    assert.ok(Object.values(state.planets).every((peg, i) => peg < ORBITS[i].pegs));
  });

  test('logs the collection and the new round', () => {
    const state = playRound(newGame());
    const last = state.log.at(-1);
    assert.deepEqual(last, { round: 2, type: 'roundStart' });
    // (a bot over the hand cap adds a 'botReturned' line after its collect)
    assert.equal(state.log.filter((e) => e.type !== 'botReturned').at(-2).type, 'collect');
  });

  test('version goes up by 1 per move', () => {
    const state = newGame();
    assert.equal(applyMove(state, 'p1', endTurn).version, state.version + 1);
  });
});

describe('derived values', () => {
  test('vpOf counts ships on the board (1 after setup)', () => {
    const state = newGame();
    for (let seat = 0; seat < SEATS; seat++) {
      assert.equal(vpOf(state, seat), 1);
      assert.equal(shipsLeft(state, seat), SHIPS_PER_PLAYER - 1);
    }
  });

  test('productionOf: Earth base only', () => {
    const state = newGame();
    for (let seat = 0; seat < SEATS; seat++) {
      assert.equal(RESOURCE_IDS.reduce((sum, r) => sum + productionOf(state, seat)[r], 0), 5);
    }
  });

  test("productionOf: a monopoly doubles that planet's colonies", () => {
    const state = newGame();
    state.slots['colony:mars:0'] = 0; // Mars: iron, water
    assert.equal(hasMonopoly(state, 0, 'mars'), false);
    const one = productionOf(state, 0);
    state.slots['colony:mars:1'] = 0;
    assert.equal(hasMonopoly(state, 0, 'mars'), true);
    const both = productionOf(state, 0);
    assert.equal(both.iron, one.iron + 1); // iron colony doubles: 1 -> 2
    assert.equal(both.water, one.water + 2); // new water colony, doubled
  });
});

describe('getPlayerView', () => {
  const view = getPlayerView(newGame(), 'p2');

  test('sets `you` to your seat number', () => assert.equal(view.you, 1));

  test('shows your own resources and espionage cards in full', () => {
    assert.ok(view.players[1].resources);
    assert.equal(view.players[1].espionage.length, 1);
  });

  test("shows other players' resources and espionage cards only as counts", () => {
    for (const seat of [0, 2, 3]) {
      assert.equal(view.players[seat].resources, null);
      assert.equal(view.players[seat].espionage, null);
      assert.equal(view.players[seat].cardCount, 5);
      assert.equal(view.players[seat].espionageCount, 1);
      assert.equal(view.players[seat].vp, 1);
    }
  });

  test('hides the deck order and the rng', () => {
    assert.equal('rng' in view, false);
    assert.equal('espionage' in view.bank, false);
    assert.equal(typeof view.bank.espionageCount, 'number');
  });

  test('removes private log entries meant for other seats', () => {
    const state = newGame();
    state.log.push({ round: 1, type: 'secret', to: 0 }, { round: 1, type: 'secret', to: 1 });
    const seen = getPlayerView(state, 'p2').log.filter((e) => e.type === 'secret');
    assert.deepEqual(seen.map((e) => e.to), [1]);
  });
});

describe('activating espionage cards', () => {
  // Round 2, seat 0's turn, with plenty of Iron.
  function ready() {
    const state = playRound(newGame());
    // Top seat 0 up to 5 Iron, taken from the Bank so the totals stay right.
    state.bank.resources.iron -= 5 - state.players[0].resources.iron;
    state.players[0].resources.iron = 5;
    return state;
  }
  const activate = (index = 0) => ({ type: 'activateEspionage', index });

  test('Secret Nuclear Facilities: pay 3 Iron, get a nuke from the Bank, card goes to discard', () => {
    const before = ready();
    const after = applyMove(before, 'p1', activate());
    const me = after.players[0];
    assert.equal(me.resources.iron, 2);
    assert.equal(after.bank.resources.iron, before.bank.resources.iron + 3);
    assert.equal(me.nukes, 1);
    assert.equal(after.bank.nukes, before.bank.nukes - 1);
    assert.equal(me.espionage.length, 0);
    assert.deepEqual(me.discard.map((c) => [c.type, c.roundUsed]), [['secretNuclear', 2]]);
    assert.equal(after.currentSeat, 0, 'activating does not end your turn');
    assert.deepEqual(after.log.at(-1), { round: 2, type: 'activate', seat: 0, card: 'secretNuclear', paid: { iron: 3 } });
  });

  describe('Ganymede Station', () => {
    test('owning it takes 1 Iron off every activation cost', () => {
      const state = ready();
      state.slots['research:ganymede'] = 0;
      assert.deepEqual(activationCost(state, 0, 'secretNuclear'), { iron: 2 });
      assert.deepEqual(activationCost(state, 0, 'doubleAgents'), { iron: 1 });
      assert.deepEqual(activationCost(state, 0, 'insiderTrading'), {}, '1 Iron cards become free');
      assert.deepEqual(activationCost(state, 1, 'secretNuclear'), { iron: 3 }, 'only for its owner');
    });

    test('you pay the discounted cost, and it can make a card usable', () => {
      const state = ready();
      state.slots['research:ganymede'] = 0;
      state.bank.resources.iron += state.players[0].resources.iron - 2;
      state.players[0].resources.iron = 2; // not enough for 3, enough for 2
      assert.equal(canActivate(state, 0, 0).ok, true);
      const after = applyMove(state, 'p1', activate());
      assert.deepEqual(after.log.at(-1).paid, { iron: 2 });
      assert.equal(after.players[0].resources.iron, 0);
      assertResourcesConserved(after);
    });

    test('a free card can be used with no Iron at all', () => {
      const state = ready();
      state.slots['research:ganymede'] = 0;
      state.players[0].espionage = [{ type: 'insiderTrading', roundGiven: 1 }];
      state.bank.resources.iron += state.players[0].resources.iron;
      state.players[0].resources.iron = 0;
      const after = applyMove(state, 'p1', { ...activate(), take: { water: 2, fuel: 1 } });
      assert.deepEqual(after.log.at(-1).paid, {});
      assertResourcesConserved(after);
    });

    test('your view shows each card\'s cost after the discount', () => {
      const state = ready();
      state.slots['research:ganymede'] = 0;
      const [card] = getPlayerView(state, 'p1').players[0].espionage;
      assert.deepEqual(card.cost, { iron: 2 });
      assert.deepEqual(card.discounts, [{ research: 'ganymede', amounts: { iron: 1 } }]);
      assert.deepEqual(getPlayerView(ready(), 'p1').players[0].espionage[0].cost, { iron: 3 });
    });
  });

  test('not in the same round you got it', () => {
    const state = newGame(); // round 1, card received in round 1
    state.players[0].resources.iron = 5;
    assert.deepEqual(canActivate(state, 0, 0), { ok: false, reason: 'Usable from round 2' });
    assert.throws(() => applyMove(state, 'p1', activate()), IllegalMoveError);
  });

  describe('Executive Privilege', () => {
    function fresh(owner = 0) {
      const state = newGame(); // round 1, card received in round 1
      state.bank.resources.iron -= 5 - state.players[0].resources.iron;
      state.players[0].resources.iron = 5;
      state.slots['research:executive'] = owner;
      return state;
    }

    test('lets you activate a card the same round you got it', () => {
      const state = fresh();
      assert.equal(canActivate(state, 0, 0).ok, true);
      const after = applyMove(state, 'p1', activate());
      assert.equal(after.players[0].nukes, 1);
      assert.deepEqual(after.players[0].discard.map((c) => c.type), ['secretNuclear']);
    });

    test('a card bought this turn is usable right away', () => {
      const state = fresh();
      Object.assign(state.players[0].resources, { water: 1, oxygen: 1, fuel: 1 });
      const after = applyMove(state, 'p1', { type: 'buyEspionage' });
      assert.equal(after.players[0].espionage.at(-1).roundGiven, 1);
      const last = after.players[0].espionage.length - 1;
      assert.notEqual(canActivate(after, 0, last).reason, 'Usable from round 2');
    });

    test('only for the player who owns it', () => {
      const state = fresh(1);
      assert.equal(canActivate(state, 0, 0).reason, 'Usable from round 2');
    });

    test('your view marks the new card as ready', () => {
      assert.deepEqual(getPlayerView(fresh(), 'p1').players[0].espionage[0].activation, { ok: true });
    });
  });

  test('not without enough Iron', () => {
    const state = ready();
    state.players[0].resources.iron = 2;
    assert.deepEqual(canActivate(state, 0, 0), { ok: false, reason: 'Not enough Iron' });
    assert.throws(() => applyMove(state, 'p1', activate()), /Not enough Iron/);
  });

  test("not on someone else's turn, and not a card you don't have", () => {
    const state = ready();
    assert.equal(canActivate(state, 1, 0).reason, 'Only on your turn');
    assert.throws(() => applyMove(state, 'p1', activate(7)), IllegalMoveError);
    assert.throws(() => applyMove(state, 'p1', activate('0')), IllegalMoveError);
  });

  test('not a card type with no effect (e.g. from an old save)', () => {
    const state = ready();
    state.players[0].espionage.push({ type: 'mysteryCard', roundGiven: 1 });
    assert.equal(canActivate(state, 0, 1).reason, "This card's effect isn't built yet");
    assert.throws(() => applyMove(state, 'p1', activate(1)), IllegalMoveError);
  });

  test('not when the Bank has no nukes left', () => {
    const state = ready();
    state.bank.nukes = 0;
    assert.equal(canActivate(state, 0, 0).reason, 'No nukes left in the Bank');
  });

  test('your view says whether each of your cards can be activated', () => {
    const view = getPlayerView(ready(), 'p1');
    assert.deepEqual(view.players[0].espionage[0].activation, { ok: true });
    assert.equal(view.players[1].espionage, null);
  });
});

describe('startResources option', () => {
  test('humans get exactly that many of each resource; bots get the normal hand', () => {
    const state = createInitialState(HUMANS, SEED, { startResources: 100 });
    const normal = createInitialState(HUMANS, SEED);
    for (const seat of [0, 1]) {
      assert.deepEqual(state.players[seat].resources, { iron: 100, oxygen: 100, water: 100, fuel: 100 });
    }
    for (const seat of [2, 3]) assert.deepEqual(state.players[seat].resources, normal.players[seat].resources);
  });
});

describe('testCards option', () => {
  test('humans get one of each espionage card, usable in round 1; bots and real games unchanged', () => {
    const state = createInitialState(HUMANS, SEED, { testCards: true });
    const types = Object.keys(ESPIONAGE_DECK).sort();
    for (const seat of [0, 1]) {
      assert.deepEqual(state.players[seat].espionage.map((c) => c.type).sort(), types);
    }
    for (const seat of [2, 3]) assert.equal(state.players[seat].espionage.length, 1);
    assert.equal(state.players[0].espionage.find((c) => c.type === 'doubleAgents').roundGiven, 0);
    assert.deepEqual(createInitialState(HUMANS, SEED), newGame());
  });
});

describe('espionage card effects', () => {
  // Round 2, seat 0 to move, holding one card of `type` (usable now) and
  // plenty of every resource (taken from the Bank, so totals stay right).
  function holding(type, { resources = 6 } = {}) {
    const state = playRound(newGame());
    const me = state.players[0];
    for (const r of RESOURCE_IDS) {
      state.bank.resources[r] -= resources - me.resources[r];
      me.resources[r] = resources;
    }
    me.espionage = [{ type, roundGiven: 1 }];
    return state;
  }
  const play = (state, choices = {}) => applyMove(state, 'p1', { type: 'activateEspionage', index: 0, ...choices });

  describe('Insider Trading', () => {
    test('takes the 3 chosen cards from the Bank', () => {
      const before = holding('insiderTrading');
      const after = play(before, { take: { fuel: 2, water: 1 } });
      assert.equal(after.players[0].resources.fuel, 8);
      assert.equal(after.players[0].resources.water, 7);
      assert.equal(after.players[0].resources.iron, 5); // paid 1 Iron
      assert.deepEqual(after.log.at(-1).took, { iron: 0, oxygen: 0, water: 1, fuel: 2 });
      assertResourcesConserved(after);
    });

    test('must be exactly 3 valid cards the Bank has', () => {
      const state = holding('insiderTrading');
      assert.throws(() => play(state, { take: { fuel: 2 } }), /exactly 3/);
      assert.throws(() => play(state, { take: { fuel: 4, iron: -1 } }), IllegalMoveError);
      assert.throws(() => play(state, {}), IllegalMoveError);
      state.bank.resources.fuel = 1; // the Bank runs short on purpose
      assert.throws(() => applyMove(state, 'p1', { type: 'activateEspionage', index: 0, take: { fuel: 3 } }), /doesn't have/);
    });
  });

  describe('"Misplaced" Shipments', () => {
    test('takes one random card from every other player who has any', () => {
      const before = holding('misplacedShipments');
      before.players[2].resources = { iron: 0, oxygen: 0, water: 0, fuel: 0 }; // nothing to steal
      const after = play(before);
      assert.equal(totalCards(after.players[1]), totalCards(before.players[1]) - 1);
      assert.equal(totalCards(after.players[2]), 0);
      assert.equal(totalCards(after.players[3]), totalCards(before.players[3]) - 1);
      assert.equal(totalCards(after.players[0]), totalCards(before.players[0]) - 1 + 2); // paid 1, stole 2
      const entry = after.log.find((e) => e.type === 'activate');
      assert.deepEqual(entry.from, [1, 3]);
    });

    test('only the thief and the victim see which resource was taken', () => {
      const after = play(holding('misplacedShipments'));
      const stolen = after.log.filter((e) => e.type === 'stoleResource');
      assert.ok(stolen.every((e) => e.to === 0 || e.to === e.victim));
      const friendView = getPlayerView(after, 'p2').log.filter((e) => e.type === 'stoleResource');
      assert.ok(friendView.every((e) => e.victim === 1));
    });
  });

  describe('Silver Shield Initiative', () => {
    test('"Misplaced" Shipments skips a shielded player and logs who was protected', () => {
      const before = holding('misplacedShipments');
      before.slots['research:silverShield'] = 2;
      const after = play(before);
      assert.equal(totalCards(after.players[2]), totalCards(before.players[2]));
      const entry = after.log.find((e) => e.type === 'activate');
      assert.deepEqual(entry.from, [1, 3]);
      assert.deepEqual(entry.shielded, [2]);
      assert.ok(!after.log.some((e) => e.type === 'stoleResource' && e.victim === 2));
      assertResourcesConserved(after);
    });

    test('"Misplaced" Shipments is blocked when only shielded players have cards', () => {
      const state = holding('misplacedShipments');
      state.slots['research:silverShield'] = 2;
      for (const s of [1, 3]) state.players[s].resources = { iron: 0, oxygen: 0, water: 0, fuel: 0 };
      assert.equal(canActivate(state, 0, 0).reason, 'Silver Shield protects everyone who has resource cards');
    });

    test('Double Agents cannot target a shielded player', () => {
      const state = holding('doubleAgents');
      state.slots['research:silverShield'] = 2;
      assert.deepEqual(canActivate(state, 0, 0).targets, [1, 3].filter((s) => state.players[s].espionage.length));
      assert.throws(() => play(state, { target: 2 }), /Pick a player/);
    });

    test('Double Agents is blocked when only shielded players have cards', () => {
      const state = holding('doubleAgents');
      state.slots['research:silverShield'] = 2;
      for (const s of [1, 3]) state.players[s].espionage = [];
      state.players[2].espionage = [{ type: 'secretNuclear', roundGiven: 1 }];
      assert.equal(canActivate(state, 0, 0).reason, 'Silver Shield protects everyone who has espionage cards');
    });

    test('owning it does not stop you from stealing', () => {
      const state = holding('misplacedShipments');
      state.slots['research:silverShield'] = 0;
      assert.deepEqual(play(state).log.find((e) => e.type === 'activate').from, [1, 2, 3]);
    });
  });

  describe('Double Agents', () => {
    test('steals a random card from the chosen player; it is new (1-round wait)', () => {
      const before = holding('doubleAgents');
      const after = play(before, { target: 2 });
      assert.equal(after.players[2].espionage.length, 0);
      assert.deepEqual(after.players[0].espionage, [{ type: 'secretNuclear', roundGiven: 2 }]);
      assert.equal(canActivate(after, 0, 0).reason, 'Usable from round 3');
    });

    test('only players who have espionage cards can be targeted', () => {
      const state = holding('doubleAgents');
      state.players[1].espionage = [];
      assert.deepEqual(canActivate(state, 0, 0).targets, [2, 3]);
      assert.throws(() => play(state, { target: 1 }), IllegalMoveError);
      assert.throws(() => play(state, { target: 0 }), IllegalMoveError);
    });
  });

  describe('Reverse Engineering', () => {
    test('copies a card from another discard pile, with that card\'s choices', () => {
      const before = holding('reverseEngineering');
      before.players[1].discard.push({ type: 'doubleAgents', roundGiven: 1, roundUsed: 1 });
      const options = canActivate(before, 0, 0);
      assert.deepEqual(options.copies.map((c) => c.type), ['doubleAgents']);
      const after = play(before, { copy: 'doubleAgents', target: 3 });
      assert.equal(after.players[3].espionage.length, 0);
      assert.equal(after.players[0].espionage.length, 1);
      assert.equal(after.players[0].resources.iron, 4); // Reverse Engineering's cost, 2 Iron
      assert.equal(after.players[1].discard.length, 1, 'the copied card stays where it was');
      assert.equal(after.log.find((e) => e.type === 'activate').copy, 'doubleAgents');
    });

    test('needs something copyable in ANOTHER player\'s discard pile', () => {
      const state = holding('reverseEngineering');
      assert.equal(canActivate(state, 0, 0).ok, false);
      state.players[0].discard.push({ type: 'insiderTrading', roundGiven: 0, roundUsed: 1 }); // your own: no
      state.players[1].discard.push({ type: 'reverseEngineering', roundGiven: 0, roundUsed: 1 }); // itself: no
      state.players[2].discard.push({ type: 'hackThePlanet', roundGiven: 0, roundUsed: 1 }); // nobody owns research: unusable
      assert.equal(canActivate(state, 0, 0).ok, false);
      assert.throws(() => play(state, { copy: 'insiderTrading', take: { iron: 3 } }), IllegalMoveError);
    });
  });

  describe('Hack the Planet', () => {
    // Seat 1 owns Lunar Outpost and Executive Privilege; seat 2 owns Hadron.
    function hacker() {
      const state = holding('hackThePlanet');
      state.slots['research:lunar'] = 1;
      state.slots['research:executive'] = 1;
      state.slots['research:hadron'] = 2;
      state.slots['research:yeti'] = 0; // already yours
      return state;
    }

    test('costs 2 Iron and borrows every research other players own', () => {
      const before = hacker();
      assert.deepEqual(canActivate(before, 0, 0).borrow, ['hadron', 'lunar', 'executive']);
      const after = play(before);
      assert.equal(after.players[0].resources.iron, 4);
      assert.deepEqual(after.hacked, { seat: 0, research: ['hadron', 'lunar', 'executive'] });
      assert.deepEqual(after.log.find((e) => e.type === 'activate').borrowed, ['hadron', 'lunar', 'executive']);
      for (const id of ['hadron', 'lunar', 'executive', 'yeti']) assert.equal(hasResearch(after, 0, id), true, id);
      assert.equal(hasResearch(after, 0, 'ganymede'), false, 'nobody owns it');
      assert.equal(hasResearch(after, 1, 'hadron'), false, 'only the hacker borrows');
    });

    test('the borrowed powers work: research discount and Executive Privilege', () => {
      const after = play(hacker());
      assert.deepEqual(researchCost(after, 0, 'ganymede'), { iron: 1, fuel: 1, oxygen: 1, water: 2 });
      after.players[0].espionage.push({ type: 'secretNuclear', roundGiven: after.round });
      assert.equal(canActivate(after, 0, 0).ok, true, 'a card from this round is usable');
    });

    test('lasts until the end of your turn', () => {
      const after = applyMove(play(hacker()), 'p1', { type: 'endTurn' });
      assert.equal(after.hacked, undefined);
      assert.equal(hasResearch(after, 0, 'hadron'), false);
    });

    test('ownership is a snapshot from when you played it', () => {
      const after = play(hacker());
      delete after.slots['research:hadron']; // e.g. nuked later this turn
      assert.equal(hasResearch(after, 0, 'hadron'), true);
    });

    test('not when nobody else owns a research you lack', () => {
      const state = holding('hackThePlanet');
      state.slots['research:hadron'] = 0;
      assert.equal(canActivate(state, 0, 0).reason, 'No other player owns a research you could borrow');
    });
  });

  describe('Stowaway Drones', () => {
    test('builds on a planet another player has colonized, paying the base cost but no fuel', () => {
      const before = holding('stowawayDrones');
      before.slots['colony:jupiter:0'] = 1;
      before.slots['bonus:farthestOut'] = 1; // Bob got there first
      assert.deepEqual(canActivate(before, 0, 0).slots, ['colony:jupiter:1', 'colony:jupiter:2', 'colony:jupiter:3']);
      const after = play(before, { slot: 'colony:jupiter:2' });
      assert.equal(after.slots['colony:jupiter:2'], 0);
      assert.equal(vpOf(after, 0), 2);
      const me = after.players[0].resources;
      assert.deepEqual([me.iron, me.water, me.oxygen, me.fuel], [6 - 2 - COLONY_BASE_COST.iron, 5, 4, 6]);
      assertResourcesConserved(after);
    });

    test('not on empty planets, your own planets, or without the colony cost', () => {
      const state = holding('stowawayDrones');
      state.slots['colony:mars:0'] = 0; // only you are on Mars
      assert.equal(canActivate(state, 0, 0).ok, false);
      assert.throws(() => play(state, { slot: 'colony:mars:1' }), IllegalMoveError);
      state.slots['colony:venus:0'] = 2;
      state.players[0].resources.oxygen = 1;
      assert.match(canActivate(state, 0, 0).reason, /colony cost/);
    });

    test('placing your 10th ship wins the game', () => {
      const state = holding('stowawayDrones');
      state.slots['colony:jupiter:0'] = 1;
      const fill = ['colony:mercury:0', 'colony:mercury:1', 'colony:venus:0', 'colony:venus:1', 'colony:mars:0', 'colony:mars:1', 'colony:saturn:0', 'colony:saturn:1'];
      for (const slot of fill) state.slots[slot] = 0; // 1 Earth + 8 = 9 ships
      const after = play(state, { slot: 'colony:jupiter:1' });
      assert.equal(after.winner, 0);
      assert.equal(after.phase, 'finish');
      assert.throws(() => applyMove(after, 'p1', { type: 'endTurn' }), IllegalMoveError);
    });
  });
});

describe('buying espionage cards', () => {
  const buy = { type: 'buyEspionage' };
  // Round 1, seat 0 to move, with exactly `n` of every resource.
  function withResources(n) {
    const state = newGame();
    const me = state.players[0];
    for (const r of RESOURCE_IDS) {
      state.bank.resources[r] -= n - me.resources[r];
      me.resources[r] = n;
    }
    return state;
  }

  test('pays 1 Iron, 1 Water, 1 Oxygen to the Bank and draws the top card of the deck', () => {
    const before = withResources(2);
    const top = before.bank.espionage[0].type;
    const after = applyMove(before, 'p1', buy);
    const me = after.players[0];
    assert.deepEqual([me.resources.iron, me.resources.water, me.resources.oxygen, me.resources.fuel], [1, 1, 1, 2]);
    assert.equal(after.bank.espionage.length, before.bank.espionage.length - 1);
    assert.deepEqual(me.espionage.at(-1), { type: top, roundGiven: 1 });
    assert.equal(after.currentSeat, 0, 'buying does not end your turn');
    assertResourcesConserved(after);
  });

  test('the new card has to wait a round before it can be activated', () => {
    const after = applyMove(withResources(5), 'p1', buy);
    assert.equal(canActivate(after, 0, 1).reason, 'Usable from round 2');
  });

  test('everyone sees the purchase; only the buyer sees which card', () => {
    const after = applyMove(withResources(2), 'p1', buy);
    assert.equal(after.log.at(-2).type, 'buyEspionage');
    assert.equal(getPlayerView(after, 'p1').log.at(-1).type, 'drewCard');
    assert.equal(getPlayerView(after, 'p2').log.some((e) => e.type === 'drewCard'), false);
  });

  test('says exactly what is missing when you cannot afford it', () => {
    const state = withResources(1);
    state.players[0].resources.water = 0;
    state.players[0].resources.oxygen = 0;
    assert.deepEqual(canBuyEspionage(state, 0), { ok: false, reason: 'Need 1 more Oxygen and 1 more Water', priceOk: false, yeti: false });
    assert.throws(() => applyMove(state, 'p1', buy), /Need 1 more Oxygen/);
  });

  test('every starting hand can afford one (RULES.md §13.4)', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const state = createInitialState(HUMANS, seed);
      assert.equal(canBuyEspionage(state, 0).ok, true, `seed ${seed}`);
    }
  });

  test('not on someone else\'s turn, and not from an empty deck', () => {
    const state = withResources(3);
    assert.equal(canBuyEspionage(state, 1).reason, 'Only on your turn');
    state.bank.espionage = [];
    assert.equal(canBuyEspionage(state, 0).reason, 'The espionage deck is empty');
  });

  describe('Y.E.T.I. Institute', () => {
    // Seat 0 owns Y.E.T.I. and holds only Fuel: can't pay the normal price.
    function yeti(fuel = 3) {
      const state = withResources(0);
      state.players[0].resources.fuel = fuel;
      state.bank.resources.fuel -= fuel;
      state.slots['research:yeti'] = 0;
      return state;
    }

    test('pay any 3 resource cards instead of the normal price', () => {
      const before = yeti();
      assert.deepEqual(canBuyEspionage(before, 0), { ok: true, priceOk: false, yeti: true });
      const after = applyMove(before, 'p1', { ...buy, pay: { fuel: 3 } });
      assert.equal(after.players[0].resources.fuel, 0);
      assert.equal(after.players[0].espionage.length, before.players[0].espionage.length + 1);
      assert.deepEqual(after.log.find((e) => e.type === 'buyEspionage').paid, { fuel: 3 });
      assertResourcesConserved(after);
    });

    test('the normal price still works', () => {
      const state = withResources(2);
      state.slots['research:yeti'] = 0;
      const after = applyMove(state, 'p1', buy);
      assert.deepEqual(after.log.find((e) => e.type === 'buyEspionage').paid, { iron: 1, water: 1, oxygen: 1 });
    });

    test('must be exactly 3 cards you have', () => {
      const state = yeti();
      assert.throws(() => applyMove(state, 'p1', { ...buy, pay: { fuel: 2 } }), /exactly 3/);
      assert.throws(() => applyMove(state, 'p1', { ...buy, pay: { fuel: 4 } }), /exactly 3/);
      assert.throws(() => applyMove(state, 'p1', { ...buy, pay: { fuel: 2, iron: 1 } }), /Need 1 more Iron/);
      assert.throws(() => applyMove(state, 'p1', { ...buy, pay: { fuel: -1, iron: 4 } }), IllegalMoveError);
      assert.throws(() => applyMove(state, 'p1', buy), /Need 1 more/);
    });

    test('fewer than 3 cards: not enough either way', () => {
      assert.deepEqual(canBuyEspionage(yeti(2), 0), {
        ok: false, reason: 'Need 1 more Iron and 1 more Oxygen and 1 more Water (or any 3 cards with Y.E.T.I.)', priceOk: false, yeti: true,
      });
    });

    test('only for the player who owns it', () => {
      const state = yeti();
      state.slots['research:yeti'] = 1;
      assert.equal(canBuyEspionage(state, 0).ok, false);
      assert.throws(() => applyMove(state, 'p1', { ...buy, pay: { fuel: 3 } }), IllegalMoveError);
      const rich = withResources(2);
      assert.throws(() => applyMove(rich, 'p1', { ...buy, pay: { fuel: 2, iron: 1 } }), /Only Y.E.T.I./);
    });
  });

  describe('Superspy Academy', () => {
    function spy(n = 2) {
      const state = withResources(n);
      state.slots['research:superspy'] = 0;
      return state;
    }
    const top2 = (state) => state.bank.espionage.slice(0, 2).map((c) => c.type);

    test('buying shows you the top 2 cards and waits for your pick', () => {
      const before = spy();
      const [a, b] = top2(before);
      const after = applyMove(before, 'p1', buy);
      assert.deepEqual(after.superspy, { seat: 0, cards: [a, b] });
      assert.equal(after.bank.espionage.length, before.bank.espionage.length - 2);
      assert.equal(after.players[0].espionage.length, before.players[0].espionage.length);
      assert.equal(after.players[0].resources.iron, 1, 'already paid');
    });

    test('keep one: it joins your hand, the other goes to the bottom of the deck', () => {
      const before = spy();
      const [a, b] = top2(before);
      const after = applyMove(applyMove(before, 'p1', buy), 'p1', { type: 'keepEspionage', keep: 1 });
      assert.equal(after.superspy, undefined);
      assert.deepEqual(after.players[0].espionage.at(-1), { type: b, roundGiven: 1 });
      assert.equal(after.bank.espionage.at(-1).type, a);
      assert.equal(after.bank.espionage.length, before.bank.espionage.length - 1);
      const mine = after.log.filter((e) => e.to === 0 && e.type === 'drewCard').at(-1);
      assert.deepEqual([mine.card, mine.bottom], [b, a]);
    });

    test('nothing else is allowed until you pick', () => {
      const choosing = applyMove(spy(), 'p1', buy);
      for (const move of [{ type: 'endTurn' }, buy, { type: 'buyResearch', id: 'hadron' }]) {
        assert.throws(() => applyMove(choosing, 'p1', move), /Pick which espionage card to keep first/);
      }
      assert.throws(() => applyMove(choosing, 'p1', { type: 'keepEspionage', keep: 2 }), IllegalMoveError);
      assert.throws(() => applyMove(spy(), 'p1', { type: 'keepEspionage', keep: 0 }), /no espionage cards to choose/);
    });

    test('only you see the 2 cards; your actions say why they are off', () => {
      const choosing = applyMove(spy(), 'p1', buy);
      const mine = getPlayerView(choosing, 'p1');
      assert.deepEqual(mine.superspy.cards, choosing.superspy.cards);
      assert.equal(mine.actions.buyResearch.ok, false);
      assert.equal(mine.actions.buyEspionage.reason, 'Pick which espionage card to keep first');
      assert.equal(mine.players[0].espionage[0].activation.ok, false);
      const theirs = getPlayerView(choosing, 'p2');
      assert.deepEqual(theirs.superspy, { seat: 0, cards: null });
      assert.ok(!JSON.stringify(theirs.log).includes(choosing.superspy.cards[0] + '"'), 'no card names leak');
    });

    test('with only 1 card left in the deck you just draw it', () => {
      const state = spy();
      state.bank.espionage = state.bank.espionage.slice(0, 1);
      const after = applyMove(state, 'p1', buy);
      assert.equal(after.superspy, undefined);
      assert.equal(after.bank.espionage.length, 0);
    });

    test('without it, buying draws straight away', () => {
      assert.equal(applyMove(withResources(2), 'p1', buy).superspy, undefined);
    });
  });

  test('your view says whether you can buy', () => {
    assert.deepEqual(getPlayerView(withResources(1), 'p1').actions.buyEspionage, { ok: true, priceOk: true, yeti: false });
    assert.equal(getPlayerView(withResources(1), 'p2').actions.buyEspionage.reason, 'Only on your turn');
  });
});

describe('colonies', () => {
  const build = (slot) => ({ type: 'buildColony', slot });
  // Round 1, seat 0 to move. Seat 0's only ship is on Earth 0; seats 1-3
  // are on the other Earth slots. Venus is at peg 4 and Earth at peg 6:
  // the calibration pair, exactly 1 Ruler unit apart.
  function setup(n = 10) {
    const state = newGame();
    state.slots = { 'colony:earth:0': 0, 'colony:earth:1': 1, 'colony:earth:2': 2, 'colony:earth:3': 3 };
    state.planets = { ...state.planets, venus: 4, earth: 6 };
    const me = state.players[0];
    for (const r of RESOURCE_IDS) {
      state.bank.resources[r] -= n - me.resources[r];
      me.resources[r] = n;
    }
    return state;
  }
  const optionFor = (state, slot) => colonyOptions(state, 0).slots.find((s) => s.slot === slot);

  describe('rulerDistance', () => {
    test('the calibration holes (Venus 295°, Earth 329.5°) are 1 unit apart', () => {
      assert.equal(rulerDistance(setup().planets, 'venus', 'earth'), 1);
    });

    test('a partial unit rounds up', () => {
      const state = setup();
      state.planets.venus = 3; // 223°: about 2.3 units from Earth's 329.5° hole
      assert.equal(rulerDistance(state.planets, 'venus', 'earth'), 3);
    });

    test('never more than 5, and 0 to the same planet', () => {
      const state = setup();
      state.planets.pluto = 20; // opposite side of the sun from Earth
      assert.equal(rulerDistance(state.planets, 'earth', 'pluto'), 5);
      assert.equal(rulerDistance(state.planets, 'earth', 'earth'), 0);
    });

    test('is the same both ways', () => {
      const state = setup();
      for (const a of ORBITS) for (const b of ORBITS) {
        assert.equal(rulerDistance(state.planets, a.id, b.id), rulerDistance(state.planets, b.id, a.id));
      }
    });
  });

  test('fuel rate: 1 between inner planets, 2 if either end is outer', () => {
    assert.equal(fuelRate('earth', 'mars'), 1);
    assert.equal(fuelRate('earth', 'jupiter'), 2);
    assert.equal(fuelRate('pluto', 'venus'), 2);
  });

  describe('colonyOptions', () => {
    test('lists every free colony slot, never a taken one', () => {
      const { slots } = colonyOptions(setup(), 0);
      const free = Object.entries(COLONIES).flatMap(([p, list]) => list.map((_, i) => `colony:${p}:${i}`))
        .filter((s) => !s.startsWith('colony:earth:'));
      assert.deepEqual(slots.map((s) => s.slot).sort(), free.sort());
    });

    test('cost = base cost + distance × rate in Fuel', () => {
      const venus = optionFor(setup(), 'colony:venus:0');
      assert.deepEqual({ from: venus.from, distance: venus.distance, rate: venus.rate, fuel: venus.fuel },
        { from: 'earth', distance: 1, rate: 1, fuel: 1 });
      assert.deepEqual(venus.cost, { ...COLONY_BASE_COST, fuel: 1 });

      const state = setup();
      const jupiter = optionFor(state, 'colony:jupiter:0');
      assert.equal(jupiter.rate, 2);
      assert.equal(jupiter.fuel, 2 * rulerDistance(state.planets, 'earth', 'jupiter'));
    });

    test('no fuel on a planet where you already have a colony', () => {
      const state = setup();
      state.slots['colony:mars:0'] = 0;
      const mars = optionFor(state, 'colony:mars:1');
      assert.deepEqual([mars.from, mars.distance, mars.fuel], ['mars', 0, 0]);
      assert.deepEqual(mars.cost, COLONY_BASE_COST);
    });

    test('measures from whichever of your planets is cheapest', () => {
      const state = setup();
      state.planets.pluto = 20;
      assert.equal(rulerDistance(state.planets, 'earth', 'pluto'), 5); // 10 fuel from Earth
      state.planets.neptune = 16; // 188°, right next to Pluto's 183°
      state.slots['colony:neptune:0'] = 0;
      const pluto = optionFor(state, 'colony:pluto:0');
      assert.equal(pluto.from, 'neptune');
      assert.equal(pluto.fuel, 2 * rulerDistance(state.planets, 'neptune', 'pluto'));
      assert.ok(pluto.fuel < 10);
    });

    test('a tie on fuel goes to the planet that is really nearest, not always Earth', () => {
      const state = setup();
      state.planets.pluto = 20; // far side of the sun from Earth: 5 units
      state.planets.neptune = 22; // 256°: over 5 units from Pluto, but nearer than Earth
      state.planets.uranus = 13; // 197°, right by Pluto's 183°
      state.slots['colony:neptune:0'] = 0;
      state.slots['colony:uranus:0'] = 0;
      const pluto = optionFor(state, 'colony:pluto:0');
      assert.equal(pluto.from, 'uranus');
      state.slots = { 'colony:earth:0': 0, 'colony:neptune:0': 0 }; // Earth and Neptune both 5 × 2
      assert.equal(rulerDistance(state.planets, 'neptune', 'pluto'), 5);
      assert.equal(optionFor(state, 'colony:pluto:0').fuel, 10);
      assert.equal(optionFor(state, 'colony:pluto:0').from, 'neptune'); // Neptune's orbit is nearer Pluto
    });

    test('says what is missing when a slot is too expensive', () => {
      const state = setup(2); // 2 of everything: base cost OK, 2 Fuel at most
      state.planets.pluto = 20;
      const pluto = optionFor(state, 'colony:pluto:0');
      assert.equal(pluto.affordable, false);
      assert.equal(pluto.reason, 'Need 8 more Fuel');
      assert.equal(optionFor(state, 'colony:venus:0').affordable, true);
    });

    test('ok only on your turn, with ships left and something affordable', () => {
      assert.equal(colonyOptions(setup(), 0).ok, true);
      assert.equal(colonyOptions(setup(), 1).reason, 'Only on your turn');
      assert.match(colonyOptions(setup(0), 0).reason, /^Can't afford a colony yet/);
      const full = setup();
      for (let i = 0; i < SHIPS_PER_PLAYER - 1; i++) full.slots[`research:fake${i}`] = 0;
      assert.equal(colonyOptions(full, 0).reason, 'You have no ships left');
    });

    test('your view carries the options; other players see their own', () => {
      const state = setup();
      assert.equal(getPlayerView(state, 'p1').actions.buildColony.ok, true);
      assert.equal(getPlayerView(state, 'p2').actions.buildColony.reason, 'Only on your turn');
    });
  });

  describe('Lunar Outpost', () => {
    test('owning it takes 1 Fuel off a colony', () => {
      const state = setup();
      state.slots['research:lunar'] = 0;
      const venus = optionFor(state, 'colony:venus:0'); // 1 unit from Earth: 1 Fuel
      assert.equal(venus.fuel, 1, 'fuel is the distance cost before the discount');
      assert.deepEqual(venus.cost, COLONY_BASE_COST, '1 - 1 = no Fuel at all');
      assert.deepEqual(venus.base, { ...COLONY_BASE_COST, fuel: 1 });
      assert.deepEqual(venus.discounts, [{ research: 'lunar', amounts: { fuel: 1 } }]);
    });

    test('only for its owner', () => {
      const state = setup();
      state.slots['research:lunar'] = 1;
      assert.equal(optionFor(state, 'colony:venus:0').cost.fuel, 1);
      assert.deepEqual(optionFor(state, 'colony:venus:0').discounts, []);
    });

    test('outer planets: 1 off the doubled cost', () => {
      const state = setup();
      state.slots['research:lunar'] = 0;
      const jupiter = optionFor(state, 'colony:jupiter:0');
      assert.equal(jupiter.cost.fuel, jupiter.fuel - 1);
    });

    test('does nothing on a planet where you already have a colony', () => {
      const state = setup();
      state.slots['research:lunar'] = 0;
      state.slots['colony:mars:0'] = 0;
      assert.deepEqual(optionFor(state, 'colony:mars:1').cost, COLONY_BASE_COST);
    });

    test('you pay the discounted price', () => {
      const state = setup();
      state.slots['research:lunar'] = 0;
      const after = applyMove(state, 'p1', build('colony:venus:1'));
      assert.deepEqual(after.log.at(-1).paid, COLONY_BASE_COST);
      assert.equal(after.players[0].resources.fuel, 10);
      assertResourcesConserved(after);
    });
  });

  describe('buildColony', () => {
    test('pays base + fuel to the Bank, places your ship and logs it', () => {
      const before = setup();
      const after = applyMove(before, 'p1', build('colony:venus:1'));
      assert.equal(after.slots['colony:venus:1'], 0);
      const paid = { ...COLONY_BASE_COST, fuel: 1 };
      for (const r of RESOURCE_IDS) {
        assert.equal(after.players[0].resources[r], 10 - (paid[r] ?? 0), r);
      }
      assertResourcesConserved(after);
      assert.equal(vpOf(after, 0), 2);
      const entry = after.log.at(-1);
      assert.deepEqual([entry.type, entry.slot, entry.from, entry.distance, entry.paid],
        ['buildColony', 'colony:venus:1', 'earth', 1, paid]);
    });

    test('your turn continues afterwards', () => {
      const after = applyMove(setup(), 'p1', build('colony:venus:1'));
      assert.equal(after.currentSeat, 0);
    });

    test('rejects taken, unknown and unaffordable slots', () => {
      const state = setup(2);
      state.planets.pluto = 20;
      assert.throws(() => applyMove(state, 'p1', build('colony:earth:1')), /Pick a free colony/);
      assert.throws(() => applyMove(state, 'p1', build('nonsense')), /Pick a free colony/);
      assert.throws(() => applyMove(state, 'p1', build('colony:pluto:0')), /Need 8 more Fuel/);
    });

    test('building your 10th ship wins', () => {
      const state = setup();
      for (let i = 0; i < SHIPS_PER_PLAYER - 2; i++) state.slots[`research:fake${i}`] = 0;
      const after = applyMove(state, 'p1', build('colony:venus:0'));
      assert.equal(after.winner, 0);
      assert.equal(after.phase, 'finish');
    });
  });
});

describe('research', () => {
  const buy = (id) => ({ type: 'buyResearch', id });
  // Round 1, seat 0 to move, with exactly `n` of every resource.
  function setup(n = 10) {
    const state = newGame();
    const me = state.players[0];
    for (const r of RESOURCE_IDS) {
      state.bank.resources[r] -= n - me.resources[r];
      me.resources[r] = n;
    }
    return state;
  }
  const ALL_IDS = RESEARCH.flatMap((t) => t.items.map((r) => r.id));

  test('costs 1 Iron, 1 Fuel, 1 Oxygen plus 1/2/3 Water by tier', () => {
    const state = setup();
    assert.deepEqual(researchCost(state, 0, 'hadron'), { iron: 1, fuel: 1, oxygen: 1, water: 1 });
    assert.deepEqual(researchCost(state, 0, 'lunar'), { iron: 1, fuel: 1, oxygen: 1, water: 2 });
    assert.deepEqual(researchCost(state, 0, 'executive'), { iron: 1, fuel: 1, oxygen: 1, water: 3 });
  });

  describe('X-Large Hadron Collider', () => {
    test('owning it takes 1 Water off every other research', () => {
      const state = setup();
      state.slots['research:hadron'] = 0;
      assert.deepEqual(researchCost(state, 0, 'lunar'), { iron: 1, fuel: 1, oxygen: 1, water: 1 });
      assert.deepEqual(researchCost(state, 0, 'executive'), { iron: 1, fuel: 1, oxygen: 1, water: 2 });
      assert.deepEqual(researchCost(state, 1, 'lunar').water, 2, 'only for its owner');
    });

    test('a tier 1 research then costs no Water at all', () => {
      const state = setup();
      state.slots['research:hadron'] = 0;
      assert.deepEqual(researchCost(state, 0, 'silverShield'), { iron: 1, fuel: 1, oxygen: 1 });
    });

    test('you pay the discounted price', () => {
      const state = setup();
      state.slots['research:hadron'] = 0;
      const after = applyMove(state, 'p1', buy('executive'));
      assert.deepEqual(after.log.find((e) => e.type === 'buyResearch').paid, { iron: 1, fuel: 1, oxygen: 1, water: 2 });
      assert.equal(after.players[0].resources.water, 8);
      assertResourcesConserved(after);
    });

    test('the discount can make a research affordable', () => {
      const state = setup(1);
      state.slots['research:hadron'] = 0;
      assert.equal(researchOptions(state, 0).slots.find((s) => s.id === 'lunar').affordable, true);
    });

    test('options show the base price and the discount for the HUD', () => {
      const state = setup();
      state.slots['research:hadron'] = 0;
      const lunar = researchOptions(state, 0).slots.find((s) => s.id === 'lunar');
      assert.deepEqual(lunar.base, { iron: 1, fuel: 1, oxygen: 1, water: 2 });
      assert.deepEqual(lunar.discounts, [{ research: 'hadron', amounts: { water: 1 } }]);
      assert.deepEqual(researchOptions(setup(), 0).slots[0].discounts, []);
    });

    test('no discount on the Collider itself (you don\'t own it yet)', () => {
      const after = applyMove(setup(), 'p1', buy('hadron'));
      assert.equal(after.log.at(-1).paid.water, 1);
    });
  });

  test('lists all 9 at the start, any tier', () => {
    const { ok, slots } = researchOptions(setup(), 0);
    assert.equal(ok, true);
    assert.deepEqual(slots.map((s) => s.id), ALL_IDS);
    assert.ok(slots.every((s) => s.affordable));
  });

  test('buying pays the Bank, places your ship, gives 1 VP and logs it', () => {
    const after = applyMove(setup(), 'p1', buy('executive'));
    assert.equal(after.slots['research:executive'], 0);
    assert.equal(hasResearch(after, 0, 'executive'), true);
    assert.equal(hasResearch(after, 1, 'executive'), false);
    assert.deepEqual(after.players[0].resources, { iron: 9, oxygen: 9, water: 7, fuel: 9 });
    assertResourcesConserved(after);
    assert.equal(vpOf(after, 0), 2);
    assert.deepEqual(after.log.at(-1), { round: 1, type: 'buyResearch', seat: 0, research: 'executive', paid: { iron: 1, fuel: 1, oxygen: 1, water: 3 } });
    assert.equal(after.currentSeat, 0); // your turn continues
  });

  test('each research has one owner', () => {
    const state = setup();
    state.slots['research:lunar'] = 1;
    assert.equal(researchOptions(state, 0).slots.some((s) => s.id === 'lunar'), false);
    assert.throws(() => applyMove(state, 'p1', buy('lunar')), /Pick a research nobody owns/);
    assert.throws(() => applyMove(state, 'p1', buy('nonsense')), /Pick a research nobody owns/);
  });

  test('says what is missing; tier 1 can be affordable when tier 3 is not', () => {
    const state = setup(1); // 1 of everything: only tier 1 (1 Water)
    const { ok, slots } = researchOptions(state, 0);
    assert.equal(ok, true);
    assert.deepEqual(slots.filter((s) => s.affordable).map((s) => s.tier), [1, 1, 1]);
    assert.equal(slots.find((s) => s.id === 'executive').reason, 'Need 2 more Water');
    assert.throws(() => applyMove(state, 'p1', buy('executive')), /Need 2 more Water/);
  });

  test('not on someone else\'s turn, not with no ships, not when broke', () => {
    assert.equal(researchOptions(setup(), 1).reason, 'Only on your turn');
    assert.match(researchOptions(setup(0), 0).reason, /^Can't afford any research yet/);
    const full = setup();
    for (let i = 0; i < SHIPS_PER_PLAYER - 1; i++) full.slots[`fake:${i}`] = 0;
    assert.equal(researchOptions(full, 0).reason, 'You have no ships left');
  });

  test('your view carries the options', () => {
    const state = setup();
    assert.equal(getPlayerView(state, 'p1').actions.buyResearch.slots.length, 9);
    assert.equal(getPlayerView(state, 'p2').actions.buyResearch.reason, 'Only on your turn');
  });

  test('buying your 10th ship wins', () => {
    const state = setup();
    for (let i = 0; i < SHIPS_PER_PLAYER - 2; i++) state.slots[`fake:${i}`] = 0;
    const after = applyMove(state, 'p1', buy('hadron'));
    assert.equal(after.winner, 0);
  });
});

describe('trading with the Bank', () => {
  // Round 1, seat 0 to move, with exactly `n` of every resource.
  function setup(n = 6) {
    const state = newGame();
    const me = state.players[0];
    for (const r of RESOURCE_IDS) {
      state.bank.resources[r] -= n - me.resources[r];
      me.resources[r] = n;
    }
    return state;
  }
  const trade = (give, get) => ({ type: 'tradeBank', give, get });

  test('3 of one resource for 1 of your choice', () => {
    const before = setup();
    const after = applyMove(before, 'p1', trade({ iron: 3 }, { water: 1 }));
    assert.equal(after.players[0].resources.iron, 3);
    assert.equal(after.players[0].resources.water, 7);
    assert.equal(after.bank.resources.iron, before.bank.resources.iron + 3);
    assert.deepEqual(after.log.at(-1), { round: 1, type: 'bankTrade', seat: 0, give: { iron: 3 }, get: { water: 1 }, rate: 3 });
    assert.equal(after.currentSeat, 0, 'trading does not end your turn');
    assertResourcesConserved(after);
  });

  test('bundles: 6 Iron for 2 cards, or 3 Iron + 3 Fuel for 2 different cards', () => {
    let state = applyMove(setup(), 'p1', trade({ iron: 6 }, { water: 1, oxygen: 1 }));
    assert.deepEqual(state.players[0].resources, { iron: 0, oxygen: 7, water: 7, fuel: 6 });
    state = applyMove(setup(), 'p1', trade({ iron: 3, fuel: 3 }, { water: 2 }));
    assert.deepEqual(state.players[0].resources, { iron: 3, oxygen: 6, water: 8, fuel: 3 });
  });

  test('illegal Bank trades say why', () => {
    const state = setup();
    assert.throws(() => applyMove(state, 'p1', trade({ iron: 2 }, { water: 1 })), /groups of 3/);
    assert.throws(() => applyMove(state, 'p1', trade({ iron: 2, fuel: 1 }, { water: 1 })), /groups of 3/);
    assert.throws(() => applyMove(state, 'p1', trade({ iron: 3 }, { water: 2 })), /3 of one resource for each card/);
    assert.throws(() => applyMove(state, 'p1', trade({ iron: 3 }, { iron: 1 })), /give and receive Iron/);
    assert.throws(() => applyMove(state, 'p1', trade({ iron: 3 }, {})), /Pick what to receive/);
    assert.throws(() => applyMove(state, 'p1', trade({ iron: 9 }, { water: 3 })), /only have 6 Iron/);
    state.bank.resources.water = 0;
    assert.throws(() => applyMove(state, 'p1', trade({ iron: 3 }, { water: 1 })), /Bank only has 0 Water/);
    assert.throws(() => applyMove(state, 'p1', trade({ iron: -3 }, { fuel: -1 })), IllegalMoveError);
    assert.throws(() => applyMove(state, 'p2', trade({ iron: 3 }, { fuel: 1 })), /not your turn/);
  });

  test('Optimized Shipping Lanes: 2:1', () => {
    const state = setup();
    assert.equal(canTrade(state, 0).rate, 3);
    state.slots['research:shipping'] = 0;
    assert.equal(canTrade(state, 0).rate, 2);
    const after = applyMove(state, 'p1', trade({ iron: 4 }, { water: 1, fuel: 1 }));
    assert.deepEqual(after.players[0].resources, { iron: 2, oxygen: 6, water: 7, fuel: 7 });
    assert.equal(after.log.at(-1).rate, 2);
    assert.throws(() => applyMove(state, 'p1', trade({ iron: 3 }, { water: 1 })), /groups of 2/);
  });
});

describe('trading with players', () => {
  // 3 humans (seats 0-2) and a bot (seat 3). Round 1, seat 0 to move;
  // every human has exactly 4 of every resource.
  const THREE = [{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Bob' }, { id: 'p3', name: 'Cy' }];
  function setup() {
    const state = createInitialState(THREE, SEED);
    for (const seat of [0, 1, 2]) {
      for (const r of RESOURCE_IDS) {
        state.bank.resources[r] -= 4 - state.players[seat].resources[r];
        state.players[seat].resources[r] = 4;
      }
    }
    return state;
  }
  const offer = (to, give, get) => ({ type: 'offerTrade', to, give, get });
  const accept = { type: 'respondTrade', accept: true };
  const reject = { type: 'respondTrade', accept: false };
  const open = () => applyMove(setup(), 'p1', offer([1, 2], { iron: 2 }, { water: 1 }));

  test('only other humans can be traded with', () => {
    assert.deepEqual(canTrade(setup(), 0).partners, [1, 2]);
    assert.throws(() => applyMove(setup(), 'p1', offer([3], { iron: 1 }, {})), /other human players/);
    assert.throws(() => applyMove(setup(), 'p1', offer([0], { iron: 1 }, {})), /other human players/);
    assert.throws(() => applyMove(setup(), 'p1', offer([], { iron: 1 }, {})), /at least one player/);
  });

  test('making an offer opens it for everyone to see and locks your turn', () => {
    const state = open();
    assert.deepEqual(state.trade, { id: 1, from: 0, to: [1, 2], give: { iron: 2 }, get: { water: 1 }, responses: {} });
    assert.equal(state.players[0].resources.iron, 4, 'nothing moves yet');
    for (const move of [{ type: 'endTurn' }, { type: 'buyEspionage' }, offer([1], { iron: 1 }, {})]) {
      assert.throws(() => applyMove(state, 'p1', move), /Finish or cancel your trade offer first/);
    }
    const view = getPlayerView(state, 'p1');
    assert.equal(view.actions.buyEspionage.reason, 'Finish or cancel your trade offer first');
    assert.equal(view.actions.trade.ok, false);
    assert.deepEqual(getPlayerView(state, 'p3').trade, state.trade, 'public');
    const offered = getPlayerView(state, 'p3').log.find((e) => e.type === 'tradeOffer');
    assert.deepEqual(offered.offeredTo, [1, 2], 'everyone sees the offer in the log');
  });

  test('bad offers', () => {
    const state = setup();
    assert.throws(() => applyMove(state, 'p1', offer([1], {}, {})), /Pick something/);
    assert.throws(() => applyMove(state, 'p1', offer([1], { iron: 5 }, {})), /Need 1 more Iron/);
    assert.throws(() => applyMove(state, 'p1', offer([1], { iron: 1 }, { iron: 1 })), /give and receive Iron/);
    assert.throws(() => applyMove(state, 'p2', offer([0], { iron: 1 }, {})), /not your turn/);
  });

  test('players it was sent to can accept or reject, on your turn', () => {
    let state = open();
    assert.deepEqual(getPlayerView(state, 'p2').actions.respondTrade, { canAccept: true });
    assert.equal(getPlayerView(state, 'p1').actions.respondTrade, null);
    state = applyMove(state, 'p2', accept);
    state = applyMove(state, 'p3', reject);
    assert.deepEqual(state.trade.responses, { 1: 'accept', 2: 'reject' });
    assert.throws(() => applyMove(state, 'p2', reject), /already answered/);
    assert.throws(() => applyMove(setup(), 'p2', accept), /no trade offer for you/);
  });

  test("you can't accept what you can't pay", () => {
    const state = open();
    state.players[1].resources.water = 0;
    assert.deepEqual(getPlayerView(state, 'p2').actions.respondTrade, { canAccept: false, reason: 'You need 1 more Water' });
    assert.throws(() => applyMove(state, 'p2', accept), /You need 1 more Water/);
    assert.ok(applyMove(state, 'p2', reject).trade, 'rejecting is always allowed');
  });

  test('the offerer picks who to trade with; resources swap', () => {
    let state = applyMove(applyMove(open(), 'p2', accept), 'p3', accept);
    assert.throws(() => applyMove(state, 'p1', { type: 'confirmTrade', with: 3 }), /has not accepted/);
    state = applyMove(state, 'p1', { type: 'confirmTrade', with: 2 });
    assert.equal(state.trade, undefined);
    assert.deepEqual([state.players[0].resources.iron, state.players[0].resources.water], [2, 5]);
    assert.deepEqual([state.players[2].resources.iron, state.players[2].resources.water], [6, 3]);
    assert.deepEqual(state.players[1].resources, { iron: 4, oxygen: 4, water: 4, fuel: 4 }, 'Bob unchanged');
    assert.deepEqual(state.log.at(-1), { round: 1, type: 'trade', seat: 0, with: 2, give: { iron: 2 }, get: { water: 1 } });
    assertResourcesConserved(state);
    assert.equal(applyMove(state, 'p1', { type: 'endTurn' }).currentSeat, 1, 'unlocked');
  });

  test('closes when everyone rejects, when cancelled, or when it expires', () => {
    let state = applyMove(applyMove(open(), 'p2', reject), 'p3', reject);
    assert.equal(state.trade, undefined);
    assert.deepEqual(state.log.at(-1), { round: 1, type: 'tradeClosed', seat: 0, reason: 'rejected' });

    state = applyMove(open(), 'p1', { type: 'cancelTrade' });
    assert.equal(state.trade, undefined);
    assert.equal(state.log.at(-1).reason, 'cancelled');

    const before = open();
    assert.equal(expireTrade(before, 99), before, 'a different offer: nothing happens');
    state = expireTrade(before, before.trade.id);
    assert.equal(state.trade, undefined);
    assert.equal(state.log.at(-1).reason, 'expired');
    assert.equal(state.version, before.version + 1);
    assert.ok(before.trade, 'the original state is not changed');
  });

  test('a gift (nothing asked back) works', () => {
    let state = applyMove(setup(), 'p1', offer([1], { fuel: 2 }, {}));
    state = applyMove(applyMove(state, 'p2', accept), 'p1', { type: 'confirmTrade', with: 1 });
    assert.equal(state.players[1].resources.fuel, 6);
  });
});

describe('tactical nukes', () => {
  // Round 1, seat 0 to move with 1 nuke (from the Bank). Seat 1 (Bob) owns
  // Mars 0 and Lunar Outpost; seat 0 owns Venus 0.
  function setup() {
    const state = newGame();
    state.bank.nukes -= 1;
    state.players[0].nukes = 1;
    state.slots['colony:mars:0'] = 1;
    state.slots['research:lunar'] = 1;
    state.slots['colony:venus:0'] = 0;
    return state;
  }
  const nuke = (slot) => ({ type: 'launchNuke', slot });

  test('targets: other players\' colonies and research, never Earth bases or your own', () => {
    const { ok, slots } = nukeOptions(setup(), 0);
    assert.equal(ok, true);
    assert.deepEqual(slots.map((o) => [o.slot, o.owner]).sort(), [['colony:mars:0', 1], ['research:lunar', 1]]);
  });

  test('nuking a colony frees the slot, returns the ship and the nuke, costs VP', () => {
    const before = setup();
    const after = applyMove(before, 'p1', nuke('colony:mars:0'));
    assert.equal(after.slots['colony:mars:0'], undefined);
    assert.equal(vpOf(after, 1), vpOf(before, 1) - 1);
    assert.equal(shipsLeft(after, 1), shipsLeft(before, 1) + 1);
    assert.equal(after.players[0].nukes, 0);
    assert.equal(after.bank.nukes, before.bank.nukes + 1);
    assert.deepEqual(after.log.at(-1), { round: 1, type: 'nuke', seat: 0, victim: 1, slot: 'colony:mars:0' });
    assert.equal(after.currentSeat, 0, 'nuking does not end your turn');
    assert.ok(productionOf(after, 1).iron < productionOf(before, 1).iron || productionOf(after, 1).water < productionOf(before, 1).water
      || productionOf(after, 1).oxygen < productionOf(before, 1).oxygen || productionOf(after, 1).fuel < productionOf(before, 1).fuel,
    'Bob produces less');
  });

  test('nuking research switches its power off, and anyone can buy it again', () => {
    const after = applyMove(setup(), 'p1', nuke('research:lunar'));
    assert.equal(hasResearch(after, 1, 'lunar'), false);
    after.players[0].resources = { iron: 9, oxygen: 9, water: 9, fuel: 9 };
    assert.equal(applyMove(after, 'p1', { type: 'buyResearch', id: 'lunar' }).slots['research:lunar'], 0);
  });

  test('illegal launches', () => {
    const state = setup();
    const bobsEarth = Object.keys(state.slots).find((s) => s.startsWith('colony:earth:') && state.slots[s] === 1);
    assert.throws(() => applyMove(state, 'p1', nuke(bobsEarth)), /protected by treaty/);
    assert.throws(() => applyMove(state, 'p1', nuke('colony:venus:0')), /another player/);
    assert.throws(() => applyMove(state, 'p1', nuke('colony:jupiter:0')), /another player/, 'empty slot');
    assert.throws(() => applyMove(state, 'p1', nuke('bonus:farthestOut')), /another player/);
    assert.throws(() => applyMove(state, 'p2', nuke('colony:venus:0')), /not your turn/);
    const none = setup();
    none.players[0].nukes = 0;
    assert.equal(nukeOptions(none, 0).reason, 'You have no nukes');
    assert.throws(() => applyMove(none, 'p1', nuke('colony:mars:0')), /no nukes/);
  });

  test('nothing to hit: a clear reason', () => {
    const state = newGame();
    state.players[0].nukes = 1;
    state.bank.nukes -= 1;
    assert.match(nukeOptions(state, 0).reason, /Earth bases are protected/);
  });

  test('your view lists the targets', () => {
    assert.equal(getPlayerView(setup(), 'p1').actions.launchNuke.slots.length, 2);
  });

  describe('International Friendship Station', () => {
    // Bob (seat 1) owns Friendship Station and has a nuke.
    function defended() {
      const state = setup();
      state.slots['research:friendship'] = 1;
      state.bank.nukes -= 1;
      state.players[1].nukes = 1;
      return state;
    }
    const block = (yes) => ({ type: 'defendNuke', block: yes });

    test('a nuke at a defended player waits for their choice and locks your turn', () => {
      const before = defended();
      assert.equal(nukeOptions(before, 0).slots.find((o) => o.slot === 'colony:mars:0').canBlock, true);
      const state = applyMove(before, 'p1', nuke('colony:mars:0'));
      assert.deepEqual(state.nukeAttack, { id: 1, seat: 0, victim: 1, slot: 'colony:mars:0' });
      assert.equal(state.slots['colony:mars:0'], 1, 'not hit yet');
      assert.equal(state.players[0].nukes, 0, 'your nuke is spent either way');
      assert.throws(() => applyMove(state, 'p1', { type: 'endTurn' }), /Waiting for Bob to decide/);
      assert.deepEqual(getPlayerView(state, 'p2').actions.defendNuke, { canBlock: true });
      assert.equal(getPlayerView(state, 'p1').actions.defendNuke, null);
      assert.ok(state.log.some((e) => e.type === 'nukeIncoming'));
    });

    test('block: both nukes go back to the Bank and the colony survives', () => {
      const before = defended();
      const after = applyMove(applyMove(before, 'p1', nuke('colony:mars:0')), 'p2', block(true));
      assert.equal(after.slots['colony:mars:0'], 1);
      assert.deepEqual([after.players[0].nukes, after.players[1].nukes], [0, 0]);
      assert.equal(after.bank.nukes, before.bank.nukes + 2);
      assert.equal(after.nukeAttack, undefined);
      assert.deepEqual(after.log.at(-1), { round: 1, type: 'nukeBlocked', seat: 0, victim: 1, slot: 'colony:mars:0' });
      assert.equal(applyMove(after, 'p1', { type: 'endTurn' }).currentSeat, 1, 'unlocked');
    });

    test("let it hit: the defender keeps their nuke and loses the colony", () => {
      const after = applyMove(applyMove(defended(), 'p1', nuke('colony:mars:0')), 'p2', block(false));
      assert.equal(after.slots['colony:mars:0'], undefined);
      assert.equal(after.players[1].nukes, 1);
      assert.equal(after.log.at(-1).type, 'nuke');
    });

    test('no answer in time: it hits', () => {
      const state = applyMove(defended(), 'p1', nuke('colony:mars:0'));
      assert.equal(expireNukeDefense(state, 99), state);
      const after = expireNukeDefense(state, state.nukeAttack.id);
      assert.equal(after.slots['colony:mars:0'], undefined);
      assert.equal(after.nukeAttack, undefined);
      assert.equal(after.version, state.version + 1);
    });

    test('without a nuke, or without the research, it just hits', () => {
      const noNuke = defended();
      noNuke.players[1].nukes = 0;
      assert.equal(applyMove(noNuke, 'p1', nuke('colony:mars:0')).slots['colony:mars:0'], undefined);
      assert.equal(applyMove(setup(), 'p1', nuke('colony:mars:0')).nukeAttack, undefined);
    });

    test('only the target answers, once', () => {
      const state = applyMove(defended(), 'p1', nuke('colony:mars:0'));
      assert.throws(() => applyMove(state, 'p1', block(true)), /No nuke is heading for you/);
      assert.throws(() => applyMove(state, 'p2', { type: 'defendNuke' }), /Block or let it hit/);
      const done = applyMove(state, 'p2', block(false));
      assert.throws(() => applyMove(done, 'p2', block(true)), /No nuke is heading for you/);
    });

    test('a bot with it always blocks', () => {
      const state = setup();
      state.slots['colony:jupiter:0'] = 2; // seat 2 is a bot
      state.slots['research:friendship'] = 2;
      state.bank.nukes -= 1;
      state.players[2].nukes = 1;
      const after = applyMove(state, 'p1', nuke('colony:jupiter:0'));
      assert.equal(after.slots['colony:jupiter:0'], 2);
      assert.equal(after.nukeAttack, undefined);
      assert.ok(after.log.some((e) => e.type === 'nukeBlocked'));
    });
  });
});

describe('bonus tokens', () => {
  // Round 1, seat 0 (Alice) to move, rich enough for anything. Seat 1 is Bob.
  function setup() {
    const state = newGame();
    for (const seat of [0, 1]) state.players[seat].resources = { iron: 50, oxygen: 50, water: 50, fuel: 50 };
    state.bank.resources = { iron: 0, oxygen: 0, water: 0, fuel: 0 }; // (conservation isn't the point here)
    return state;
  }
  const research = (id) => ({ type: 'buyResearch', id });
  const holder = (state, id) => state.slots[`bonus:${id}`];
  const bonusLog = (state) => state.log.filter((e) => e.type === 'bonus' || e.type === 'bonusLost');

  describe('Prestigious Universities (most research, 2+)', () => {
    test('your 2nd research earns it: +1 VP and a ship on the token', () => {
      let state = applyMove(setup(), 'p1', research('hadron'));
      assert.equal(holder(state, 'universities'), undefined, '1 is not enough');
      const vp = vpOf(state, 0);
      state = applyMove(state, 'p1', research('lunar'));
      assert.equal(holder(state, 'universities'), 0);
      assert.equal(vpOf(state, 0), vp + 2, '+1 research, +1 token');
      assert.deepEqual(bonusLog(state).at(-1), { round: 1, type: 'bonus', seat: 0, token: 'universities', from: null });
    });

    test('a tie keeps it with the holder; beating them takes it', () => {
      const state = setup();
      state.slots['research:hadron'] = 0;
      state.slots['research:lunar'] = 0;
      state.slots['bonus:universities'] = 0;
      state.slots['research:yeti'] = 1;
      state.currentSeat = 1;
      let after = applyMove(state, 'p2', research('superspy'));
      assert.equal(holder(after, 'universities'), 0, '2 vs 2: Alice keeps it');
      after = applyMove(after, 'p2', research('executive'));
      assert.equal(holder(after, 'universities'), 1, '3 vs 2: Bob takes it');
      assert.equal(vpOf(after, 0), vpOf(state, 0) - 1, "Alice's ship comes back");
      assert.deepEqual(bonusLog(after).at(-1), { round: 1, type: 'bonus', seat: 1, token: 'universities', from: 0 });
    });

    test('nuked below 2 with nobody else qualifying: back to the board', () => {
      const state = setup();
      state.slots['research:hadron'] = 1;
      state.slots['research:lunar'] = 1;
      state.slots['bonus:universities'] = 1;
      state.players[0].nukes = 1;
      const after = applyMove(state, 'p1', { type: 'launchNuke', slot: 'research:lunar' });
      assert.equal(holder(after, 'universities'), undefined);
      assert.deepEqual(bonusLog(after).at(-1), { round: 1, type: 'bonusLost', seat: 1, token: 'universities' });
    });

    test('nuked below someone else: it moves to them', () => {
      const state = setup();
      for (const id of ['hadron', 'lunar', 'yeti']) state.slots[`research:${id}`] = 1;
      state.slots['bonus:universities'] = 1;
      for (const id of ['superspy', 'executive', 'ganymede']) state.slots[`research:${id}`] = 0;
      state.players[0].nukes = 1;
      const after = applyMove(state, 'p1', { type: 'launchNuke', slot: 'research:yeti' });
      assert.equal(holder(after, 'universities'), 0);
    });
  });

  describe('Farthest Out (colony farthest from the sun, outer planets only)', () => {
    test('inner planets never count; the first outer colony earns it', () => {
      const state = setup();
      state.slots['colony:mars:0'] = 0;
      state.slots['colony:mars:1'] = 0;
      let after = applyMove(state, 'p1', { type: 'endTurn' });
      assert.equal(holder(after, 'farthestOut'), undefined);
      after = setup();
      after.slots['colony:jupiter:0'] = 1; // Bob, set up by hand
      after = applyMove(after, 'p1', { type: 'endTurn' });
      assert.equal(holder(after, 'farthestOut'), 1);
    });

    test('farther beats nearer; the same planet is a tie (holder keeps it)', () => {
      const state = setup();
      state.slots['colony:saturn:0'] = 1;
      state.slots['bonus:farthestOut'] = 1;
      state.slots['colony:saturn:1'] = 0;
      assert.equal(holder(applyMove(state, 'p1', { type: 'endTurn' }), 'farthestOut'), 1, 'both on Saturn: Bob keeps it');
      state.slots['colony:neptune:0'] = 0;
      assert.equal(holder(applyMove(state, 'p1', { type: 'endTurn' }), 'farthestOut'), 0, 'Neptune beats Saturn');
    });
  });

  describe('Central Intelligence (most espionage cards activated, 3+)', () => {
    test('your 3rd activation earns it', () => {
      const state = setup();
      state.round = 2;
      state.players[0].discard = [{ type: 'insiderTrading' }, { type: 'insiderTrading' }];
      state.players[0].espionage = [{ type: 'secretNuclear', roundGiven: 1 }];
      state.bank.nukes = 5;
      const after = applyMove(state, 'p1', { type: 'activateEspionage', index: 0 });
      assert.equal(holder(after, 'intelligence'), 0);
    });

    test('2 activations are not enough', () => {
      const state = setup();
      state.players[0].discard = [{ type: 'insiderTrading' }, { type: 'insiderTrading' }];
      assert.equal(holder(applyMove(state, 'p1', { type: 'endTurn' }), 'intelligence'), undefined);
    });
  });

  test('a token can be your winning 10th ship', () => {
    const state = setup();
    for (let i = 0; i < SHIPS_PER_PLAYER - 4; i++) state.slots[`fake:${i}`] = 0; // Earth + 6 = 7 ships
    state.slots['research:hadron'] = 0; // 8
    const after = applyMove(state, 'p1', research('lunar')); // 9, and the token is the 10th
    assert.equal(holder(after, 'universities'), 0);
    assert.equal(vpOf(after, 0), WIN_VP);
    assert.equal(after.winner, 0);
  });

  test('a token moving to someone else can make THEM win', () => {
    // Bob has 9 ships on the board and 2 research; Alice has 2 research and
    // the token. Alice's 2nd research disappears (as if nuked), so on the next
    // settle the token goes to Bob: his 10th ship.
    const state = setup();
    for (let i = 0; i < SHIPS_PER_PLAYER - 4; i++) state.slots[`fake:${i}`] = 1; // Earth + 6 = 7
    for (const id of ['hadron', 'lunar']) state.slots[`research:${id}`] = 1; // 9
    for (const id of ['yeti', 'superspy']) state.slots[`research:${id}`] = 0;
    state.slots['bonus:universities'] = 0;
    delete state.slots['research:superspy'];
    const after = applyMove(state, 'p1', { type: 'endTurn' });
    assert.equal(holder(after, 'universities'), 1);
    assert.equal(after.winner, 1);
  });
});

describe('monopolies', () => {
  // Round 1, seat 0 (Alice) to move, rich. Mars has 2 colony slots.
  function setup() {
    const state = newGame();
    for (const seat of [0, 1]) state.players[seat].resources = { iron: 50, oxygen: 50, water: 50, fuel: 50 };
    return state;
  }
  const build = (slot) => ({ type: 'buildColony', slot });

  test('owning every colony on a planet is a monopoly; Earth never is', () => {
    const state = setup();
    state.slots['colony:mars:0'] = 0;
    assert.deepEqual(monopolies(state), {});
    state.slots['colony:mars:1'] = 0;
    assert.deepEqual(monopolies(state), { mars: 0 });
  });

  test('gaining one is logged, and the next collection pays double', () => {
    const state = setup();
    state.slots['colony:mars:0'] = 0;
    const after = applyMove(state, 'p1', build('colony:mars:1'));
    assert.deepEqual(after.log.find((e) => e.type === 'monopoly'), { round: 1, type: 'monopoly', seat: 0, planet: 'mars' });
    const single = productionOf(state, 0); // Earth + 1 Mars colony (no monopoly)
    const collected = applyMove(after, 'p1', { type: 'endTurn' }).log.find((e) => e.type === 'collect' && e.seat === 0).gained;
    const [first, second] = COLONIES.mars;
    // The first Mars colony now pays 2 instead of 1; the new one pays 2.
    const expected = { ...single };
    expected[first] += 1;
    expected[second] += 2;
    assert.deepEqual(collected, expected);
  });

  test('losing one (nuked) is logged and production drops back', () => {
    const state = setup();
    state.slots['colony:mars:0'] = 1;
    state.slots['colony:mars:1'] = 1;
    state.players[0].nukes = 1;
    state.bank.nukes -= 1;
    const doubled = productionOf(state, 1);
    const after = applyMove(state, 'p1', { type: 'launchNuke', slot: 'colony:mars:1' });
    assert.deepEqual(after.log.find((e) => e.type === 'monopolyLost'), { round: 1, type: 'monopolyLost', seat: 1, planet: 'mars' });
    assert.ok(Object.values(productionOf(after, 1)).reduce((a, b) => a + b) < Object.values(doubled).reduce((a, b) => a + b));
  });

  test('your view lists them', () => {
    const state = setup();
    state.slots['colony:mars:0'] = 1;
    state.slots['colony:mars:1'] = 1;
    assert.deepEqual(getPlayerView(state, 'p1').monopolies, { mars: 1 });
  });
});

describe('setup phase: choosing Earth bases (chooseEarth option)', () => {
  // Alice (seat 0), Bob (seat 1), then two bots. Picks go P4 → P1 (§3.2), so
  // the bots in seats 3 and 2 pick straight away and Bob is first to choose.
  const setupGame = () => createInitialState(HUMANS, SEED, { chooseEarth: true });
  const earthOf = (state, seat) => Object.keys(state.slots).find((s) => s.startsWith('colony:earth:') && state.slots[s] === seat);
  const handSize = (p) => Object.values(p.resources).reduce((a, b) => a + b);

  test('starts in setup; the bots at the end of the order have picked; the last human picks next', () => {
    const state = setupGame();
    assert.equal(state.phase, 'setup');
    assert.equal(state.currentSeat, 1); // Bob
    assert.ok(earthOf(state, 3) && earthOf(state, 2));
    assert.equal(earthOf(state, 1), undefined);
    assert.equal(earthOf(state, 0), undefined);
    assert.deepEqual(state.players.map(handSize), [0, 0, 5, 5]);
    assert.equal(earthOptions(state, 1).slots.length, 2);
    assert.equal(earthOptions(state, 0).ok, false);
  });

  test('only chooseEarth, only on your pick, only a free Earth slot', () => {
    const state = setupGame();
    const free = earthOptions(state, 1).slots.map((o) => o.slot);
    const taken = earthOf(state, 3);
    assert.throws(() => applyMove(state, 'p2', { type: 'endTurn' }), /starting colony/);
    assert.throws(() => applyMove(state, 'p1', { type: 'chooseEarth', slot: free[0] }), /not your pick/);
    assert.throws(() => applyMove(state, 'p2', { type: 'chooseEarth', slot: 'colony:mars:0' }), /free Earth/);
    assert.throws(() => applyMove(state, 'p2', { type: 'chooseEarth', slot: taken }), /free Earth/);
    const next = applyMove(state, 'p2', { type: 'chooseEarth', slot: free[0] });
    assert.throws(() => applyMove(next, 'p1', { type: 'chooseEarth', slot: free[0] }), /free Earth/);
  });

  test('picking pays the starting hand; after Player 1 picks, play starts with Player 1', () => {
    let state = setupGame();
    const [bobSlot, aliceSlot] = earthOptions(state, 1).slots.map((o) => o.slot);
    state = applyMove(state, 'p2', { type: 'chooseEarth', slot: bobSlot });
    assert.equal(earthOf(state, 1), bobSlot);
    // 1 of each, plus a 2nd of the slot's specialty.
    const specialty = COLONIES.earth[Number(bobSlot.split(':')[2])];
    for (const r of ['iron', 'water', 'oxygen', 'fuel']) assert.equal(state.players[1].resources[r], r === specialty ? 2 : 1);
    assert.equal(state.phase, 'setup');
    assert.equal(state.currentSeat, 0);

    state = applyMove(state, 'p1', { type: 'chooseEarth', slot: aliceSlot });
    assert.equal(state.phase, 'play');
    assert.equal(state.currentSeat, 0);
    assert.equal(state.round, 1);
    assert.equal(new Set([0, 1, 2, 3].map((seat) => earthOf(state, seat))).size, 4);
    assert.equal(state.log.at(-1).type, 'setupDone');
    for (const seat of [0, 1, 2, 3]) assert.equal(vpOf(state, seat), 1);
  });

  test('a bot sitting between humans picks before the next human', () => {
    // Find a shuffled seating of 3 humans + 1 bot with the bot in seat 1.
    const three = [1, 2, 3].map((n) => ({ id: `p${n}`, name: `P${n}` }));
    let state;
    for (let seed = 1; !state?.players[1].is_bot; seed++) state = createInitialState(three, seed, { chooseEarth: true, randomSeats: true });
    assert.equal(state.currentSeat, 3); // a human in seat 3 picks first
    state = applyMove(state, state.players[3].id, { type: 'chooseEarth', slot: earthOptions(state, 3).slots[0].slot });
    assert.equal(state.currentSeat, 2);
    state = applyMove(state, state.players[2].id, { type: 'chooseEarth', slot: earthOptions(state, 2).slots[0].slot });
    assert.equal(state.currentSeat, 0); // the bot in seat 1 already picked
    assert.ok(earthOf(state, 1));
    assert.equal(state.phase, 'setup');
  });

  test('the view has chooseEarth for the picker and every other action off', () => {
    const view = getPlayerView(setupGame(), 'p2');
    assert.equal(view.actions.chooseEarth.ok, true);
    for (const key of ['buildColony', 'buyResearch', 'buyEspionage', 'trade', 'launchNuke']) {
      assert.equal(view.actions[key].ok, false, key);
    }
    assert.equal(getPlayerView(setupGame(), 'p1').actions.chooseEarth.ok, false);
  });
});

describe('game stats', () => {
  const acquired = (state, seat) => state.players[seat].stats.acquired;
  const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
  // Gives seat 0 `n` of every resource (taken from the Bank, so totals still add up).
  function richHand(state, n = 6) {
    const me = state.players[0];
    for (const r of RESOURCE_IDS) {
      state.bank.resources[r] -= n - me.resources[r];
      me.resources[r] = n;
    }
    return state;
  }

  describe('resources acquired', () => {
    test('the Earth starting hand counts as 5', () => {
      const state = newGame();
      for (const seat of [0, 1, 2, 3]) assert.deepEqual(acquired(state, seat), { start: 5 });
    });

    test('collection adds what was actually paid out (bots too)', () => {
      const state = playRound(newGame());
      for (const seat of [0, 1, 2, 3]) {
        const paid = state.log.filter((e) => e.type === 'collect' && e.seat === seat)
          .reduce((sum, e) => sum + total(e.gained), 0);
        assert.ok(paid > 0);
        assert.equal(acquired(state, seat).collected, paid);
      }
    });

    test('Insider Trading and Misplaced Shipments', () => {
      const withCard = (type) => {
        const state = richHand(playRound(newGame()));
        state.players[0].espionage = [{ type, roundGiven: 1 }];
        return state;
      };
      const insider = applyMove(withCard('insiderTrading'), 'p1', { type: 'activateEspionage', index: 0, take: { fuel: 3 } });
      assert.equal(acquired(insider, 0).insider, 3);
      const steal = applyMove(withCard('misplacedShipments'), 'p1', { type: 'activateEspionage', index: 0 });
      assert.equal(acquired(steal, 0).stolen, steal.log.find((e) => e.type === 'activate').from.length);
    });

    test('trades count what you received: Bank trades and both sides of a player trade', () => {
      const bank = applyMove(richHand(newGame()), 'p1', { type: 'tradeBank', give: { iron: 3 }, get: { water: 1 } });
      assert.equal(acquired(bank, 0).traded, 1);

      let state = richHand(newGame());
      for (const r of RESOURCE_IDS) { state.bank.resources[r] -= 4 - state.players[1].resources[r]; state.players[1].resources[r] = 4; }
      state = applyMove(state, 'p1', { type: 'offerTrade', to: [1], give: { iron: 2 }, get: { water: 1, fuel: 1 } });
      state = applyMove(state, 'p2', { type: 'respondTrade', accept: true });
      state = applyMove(state, 'p1', { type: 'confirmTrade', with: 1 });
      assert.equal(acquired(state, 0).traded, 2); // got 1 Water + 1 Fuel
      assert.equal(acquired(state, 1).traded, 2); // got 2 Iron
    });

    test('dev starting hands do not count; old saves without stats still work', () => {
      const dev = createInitialState(HUMANS, SEED, { startResources: 100 });
      assert.deepEqual(acquired(dev, 0), { start: 5 });
      const old = newGame();
      for (const p of old.players) delete p.stats;
      const after = playRound(old);
      assert.ok(acquired(after, 0).collected > 0);
    });
  });
});

describe('game stats: resources used', () => {
  const used = (state, seat) => state.players[seat].stats.used;
  const total = (counts) => Object.values(counts ?? {}).reduce((a, b) => a + b, 0);
  function richHand(state, seat = 0, n = 20) {
    const me = state.players[seat];
    for (const r of RESOURCE_IDS) {
      state.bank.resources[r] -= n - me.resources[r];
      me.resources[r] = n;
    }
    return state;
  }

  test('nothing used at the start', () => {
    assert.deepEqual(used(newGame(), 0), {});
  });

  test('colonies and research count what was actually paid (after discounts)', () => {
    let state = richHand(newGame());
    const colony = colonyOptions(state, 0).slots.find((o) => o.affordable);
    state = applyMove(state, 'p1', { type: 'buildColony', slot: colony.slot });
    assert.equal(used(state, 0).colonies, total(colony.cost));
    const research = researchOptions(state, 0).slots.find((o) => o.affordable);
    state = applyMove(state, 'p1', { type: 'buyResearch', id: research.id });
    assert.equal(used(state, 0).research, total(research.cost));
  });

  test('buying and activating espionage', () => {
    let state = richHand(newGame());
    state = applyMove(state, 'p1', { type: 'buyEspionage' });
    assert.equal(used(state, 0).buyEspionage, 3);
    state = richHand(playRound(newGame()), 0, 6); // leaves the Bank enough for Insider Trading
    state.players[0].espionage = [{ type: 'insiderTrading', roundGiven: 1 }];
    state = applyMove(state, 'p1', { type: 'activateEspionage', index: 0, take: { fuel: 3 } });
    assert.equal(used(state, 0).activate, total(state.log.find((e) => e.type === 'activate').paid));
  });

  test('trades count what you gave: Bank trades and both sides of a player trade', () => {
    const bank = applyMove(richHand(newGame()), 'p1', { type: 'tradeBank', give: { iron: 3 }, get: { water: 1 } });
    assert.equal(used(bank, 0).traded, 3);

    let state = richHand(richHand(newGame()), 1);
    state = applyMove(state, 'p1', { type: 'offerTrade', to: [1], give: { iron: 2 }, get: { water: 1, fuel: 1 } });
    state = applyMove(state, 'p2', { type: 'respondTrade', accept: true });
    state = applyMove(state, 'p1', { type: 'confirmTrade', with: 1 });
    assert.equal(used(state, 0).traded, 2); // gave 2 Iron
    assert.equal(used(state, 1).traded, 2); // gave 1 Water + 1 Fuel
  });

  test('being stolen from does not count as used', () => {
    let state = richHand(playRound(newGame()));
    state.players[0].espionage = [{ type: 'misplacedShipments', roundGiven: 1 }];
    state = applyMove(state, 'p1', { type: 'activateEspionage', index: 0 });
    for (const seat of [1, 2, 3]) assert.equal(total(used(state, seat)), 0);
  });
});

describe('game stats: nukes', () => {
  // Seat 0 has `n` nukes; Bob (seat 1) owns Mars 0 and Mars 1.
  // defended: Bob also has Friendship Station and a nuke to block with.
  function setup({ n = 1, defended = false } = {}) {
    const state = newGame();
    state.bank.nukes -= n;
    state.players[0].nukes = n;
    state.slots['colony:mars:0'] = 1;
    state.slots['colony:mars:1'] = 1;
    if (defended) {
      state.slots['research:friendship'] = 1;
      state.bank.nukes -= 1;
      state.players[1].nukes = 1;
    }
    return state;
  }
  const nuke = (slot) => ({ type: 'launchNuke', slot });
  const nukes = (state, seat) => state.players[seat].stats.nukes;

  test('none at the start', () => {
    assert.deepEqual(nukes(newGame(), 0), {});
  });

  test('a hit counts as launched and landed', () => {
    const after = applyMove(setup(), 'p1', nuke('colony:mars:0'));
    assert.deepEqual(nukes(after, 0), { launched: 1, landed: 1 });
  });

  test('a blocked nuke counts as launched only; the blocker\'s nuke is not "used"', () => {
    let state = applyMove(setup({ defended: true }), 'p1', nuke('colony:mars:0'));
    assert.deepEqual(nukes(state, 0), { launched: 1 }, 'launched as soon as it flies');
    state = applyMove(state, 'p2', { type: 'defendNuke', block: true });
    assert.deepEqual(nukes(state, 0), { launched: 1 });
    assert.deepEqual(nukes(state, 1), {});
  });

  test('letting it hit, or running out of time, counts as landed', () => {
    const letHit = applyMove(applyMove(setup({ defended: true }), 'p1', nuke('colony:mars:0')), 'p2', { type: 'defendNuke', block: false });
    assert.deepEqual(nukes(letHit, 0), { launched: 1, landed: 1 });
    const waiting = applyMove(setup({ defended: true }), 'p1', nuke('colony:mars:0'));
    const expired = expireNukeDefense(waiting, waiting.nukeAttack.id);
    assert.deepEqual(nukes(expired, 0), { launched: 1, landed: 1 });
  });

  test('adds up over several launches', () => {
    let state = applyMove(setup({ n: 2 }), 'p1', nuke('colony:mars:0'));
    state = applyMove(state, 'p1', nuke('colony:mars:1'));
    assert.deepEqual(nukes(state, 0), { launched: 2, landed: 2 });
  });
});

describe('winning: log order', () => {
  test('a winning colony that completes a monopoly logs the monopoly first, then the win', () => {
    const state = newGame();
    const me = state.players[0];
    for (const r of RESOURCE_IDS) { state.bank.resources[r] -= 20 - me.resources[r]; me.resources[r] = 20; }
    state.slots['colony:mars:0'] = 0;
    for (let i = 0; i < 7; i++) state.slots[`fake:${i}`] = 0; // filler ships: Earth + Mars 0 + 7 = 9 VP
    assert.equal(vpOf(state, 0), 9);
    const after = applyMove(state, 'p1', { type: 'buildColony', slot: 'colony:mars:1' });
    assert.equal(after.winner, 0);
    const types = after.log.map((e) => e.type);
    assert.equal(types.at(-1), 'win');
    assert.ok(types.lastIndexOf('monopoly') < types.lastIndexOf('win'));
  });
});

describe('trading colonies, research, espionage cards and nukes', () => {
  // Alice (0), Bob (1), Cy (2), a bot (3). Round 2, Alice to move.
  // Alice: Mars 0 + Lunar Outpost, 1 nuke, a Double Agents card.
  // Bob: Jupiter 0 + Optimized Shipping Lanes, 2 nukes, Insider Trading + Hack the Planet cards.
  // Everyone human has 4 of each resource.
  const THREE = [{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Bob' }, { id: 'p3', name: 'Cy' }];
  function setup() {
    let state = createInitialState(THREE, SEED);
    for (const id of ['p1', 'p2', 'p3']) state = applyMove(state, id, endTurn); // to round 2
    for (const seat of [0, 1, 2]) {
      for (const r of RESOURCE_IDS) {
        state.bank.resources[r] -= 4 - state.players[seat].resources[r];
        state.players[seat].resources[r] = 4;
      }
    }
    Object.assign(state.slots, { 'colony:mars:0': 0, 'research:lunar': 0, 'colony:jupiter:0': 1, 'research:shipping': 1 });
    state.bank.nukes -= 3;
    state.players[0].nukes = 1;
    state.players[1].nukes = 2;
    state.players[0].espionage = [{ type: 'doubleAgents', roundGiven: 1 }];
    state.players[1].espionage = [{ type: 'insiderTrading', roundGiven: 1 }, { type: 'hackThePlanet', roundGiven: 1 }];
    return state;
  }
  const offer = (to, give, get) => ({ type: 'offerTrade', to, give, get });
  // Ships on colonies/research (bonus tokens left out: the trade's settling
  // may hand one out, since setup() places ships directly).
  const ships = (state, seat) => Object.entries(state.slots).filter(([slot, owner]) => owner === seat && !slot.startsWith('bonus:')).length;
  const accept = (extra = {}) => ({ type: 'respondTrade', accept: true, ...extra });
  const confirm = (seat) => ({ type: 'confirmTrade', with: seat });
  // Offer → Bob accepts → Alice confirms.
  function trade(state, give, get, acceptExtra) {
    state = applyMove(state, 'p1', offer([1], give, get));
    state = applyMove(state, 'p2', accept(acceptExtra));
    return applyMove(state, 'p1', confirm(1));
  }

  test('setup sanity', () => {
    const state = setup();
    assert.equal(state.round, 2);
    assert.equal(state.currentSeat, 0);
  });

  test('a colony and a research change hands with their VP and powers', () => {
    const before = setup();
    const after = trade(before, { slots: ['colony:mars:0'] }, { slots: ['research:shipping'] });
    assert.equal(after.slots['colony:mars:0'], 1);
    assert.equal(after.slots['research:shipping'], 0);
    assert.equal(ships(after, 0), ships(before, 0)); // one out, one in
    assert.ok(hasResearch(after, 0, 'shipping'));
    assert.equal(canTrade(after, 0).rate, 2); // Optimized Shipping Lanes is Alice's now
    assert.ok(!hasResearch(after, 1, 'shipping'));
    assert.equal(after.log.find((e) => e.type === 'trade').give.slots[0], 'colony:mars:0');
  });

  test('a one-way gift of a colony moves 1 VP', () => {
    const before = setup();
    const after = trade(before, { slots: ['colony:mars:0'] }, {});
    assert.equal(ships(after, 0), ships(before, 0) - 1);
    assert.equal(ships(after, 1), ships(before, 1) + 1);
  });

  test('never your Earth base, bonus tokens, or something you don\'t own', () => {
    const state = setup();
    const earth = Object.keys(state.slots).find((s) => s.startsWith('colony:earth:') && state.slots[s] === 0);
    assert.throws(() => applyMove(state, 'p1', offer([1], { slots: [earth] }, {})), /Earth bases/);
    assert.throws(() => applyMove(state, 'p1', offer([1], { slots: ['bonus:farthestOut'] }, {})), /bonus tokens/);
    assert.throws(() => applyMove(state, 'p1', offer([1], { slots: ['colony:jupiter:0'] }, {})), /doesn't own/);
    assert.throws(() => applyMove(state, 'p1', offer([1], { nukes: 2 }, {})), /nuke/);
    assert.throws(() => applyMove(state, 'p1', offer([1], { espionage: ['insiderTrading'] }, {})), /No Insider Trading/);
  });

  test('asking for someone\'s colony/research: the offer must go to just them', () => {
    const state = setup();
    assert.throws(() => applyMove(state, 'p1', offer([1, 2], { iron: 1 }, { slots: ['colony:jupiter:0'] })), /send the offer to just them/);
    assert.throws(() => applyMove(state, 'p1', offer([2], { iron: 1 }, { slots: ['colony:jupiter:0'] })), /Only Bob/);
    state.slots['colony:saturn:0'] = 2;
    assert.throws(() => applyMove(state, 'p1', offer([1], {}, { slots: ['colony:jupiter:0', 'colony:saturn:0'] })), /one player at a time/);
    // Asking only for resources / nukes / cards can still go to several players.
    assert.doesNotThrow(() => applyMove(state, 'p1', offer([1, 2], { iron: 1 }, { nukes: 1 })));
  });

  test('you need a free ship for each colony/research you receive (giving one back frees one)', () => {
    // (0 ships left would mean 10 on the board: already won. So: 1 left, offered 2.)
    const state = setup();
    state.slots['bonus:farthestOut'] = 1; // he earns it with Jupiter anyway; settle it now
    const fill = shipsLeft(state, 1) - 1;
    for (let i = 0; i < fill; i++) state.slots[`fake:${i}`] = 1;
    assert.equal(shipsLeft(state, 1), 1);
    const open = applyMove(state, 'p1', offer([1], { slots: ['colony:mars:0', 'research:lunar'] }, {}));
    assert.throws(() => applyMove(open, 'p2', accept()), /ships/);
    assert.equal(getPlayerView(open, 'p2').actions.respondTrade.canAccept, false);
    // Giving his Jupiter colony back frees a ship, so 2-for-1 works.
    assert.doesNotThrow(() => trade(state, { slots: ['colony:mars:0', 'research:lunar'] }, { slots: ['colony:jupiter:0'] }));
  });

  test('nukes move both ways; you can only accept if you hold them', () => {
    const after = trade(setup(), { nukes: 1 }, { nukes: 2, iron: 1 });
    assert.equal(after.players[0].nukes, 2);
    assert.equal(after.players[1].nukes, 1);
    const open = applyMove(setup(), 'p1', offer([2], {}, { nukes: 1 })); // Cy has none
    assert.throws(() => applyMove(open, 'p3', accept()), /nuke/);
  });

  test('giving espionage cards: the named cards move and count as new (usable next round)', () => {
    const after = trade(setup(), { espionage: ['doubleAgents'] }, { iron: 1 });
    assert.deepEqual(after.players[0].espionage, []);
    const got = after.players[1].espionage.find((c) => c.type === 'doubleAgents');
    assert.equal(got.roundGiven, 2);
  });

  test('giving espionage cards: only the people in the trade see which cards', () => {
    // Offered to Bob only: Cy sees "1 espionage card" in the offer, the open
    // trade, and the finished trade's log entry.
    let state = applyMove(setup(), 'p1', offer([1], { espionage: ['doubleAgents'], iron: 1 }, { water: 1 }));
    const offerFor = (id) => getPlayerView(state, id).log.find((e) => e.type === 'tradeOffer');
    assert.deepEqual(offerFor('p1').give, { espionage: ['doubleAgents'], iron: 1 });
    assert.deepEqual(offerFor('p2').give, { espionage: ['doubleAgents'], iron: 1 });
    assert.deepEqual(offerFor('p3').give, { iron: 1, hiddenEspionage: 1 });
    assert.equal(offerFor('p1').seenBy, undefined, 'seenBy itself is not sent');
    assert.deepEqual(getPlayerView(state, 'p2').trade.give.espionage, ['doubleAgents']);
    assert.deepEqual(getPlayerView(state, 'p3').trade.give, { iron: 1, hiddenEspionage: 1 });
    assert.deepEqual(state.trade.give.espionage, ['doubleAgents'], 'the real state is untouched');
    state = applyMove(state, 'p2', accept());
    state = applyMove(state, 'p1', confirm(1));
    const tradeFor = (id) => getPlayerView(state, id).log.find((e) => e.type === 'trade');
    assert.deepEqual(tradeFor('p1').give.espionage, ['doubleAgents']);
    assert.deepEqual(tradeFor('p2').give.espionage, ['doubleAgents']);
    assert.deepEqual(tradeFor('p3').give, { iron: 1, hiddenEspionage: 1 });
    assert.equal(JSON.stringify(getPlayerView(state, 'p3')).includes('doubleAgents'), false, 'nowhere in Cy\'s view');
  });

  test('an offer to several players: they all see the cards (to decide); only the partner sees the trade', () => {
    let state = applyMove(setup(), 'p1', offer([1, 2], { espionage: ['doubleAgents'] }, { iron: 1 }));
    assert.deepEqual(getPlayerView(state, 'p3').log.find((e) => e.type === 'tradeOffer').give.espionage, ['doubleAgents']);
    state = applyMove(state, 'p2', accept());
    state = applyMove(state, 'p1', confirm(1));
    assert.deepEqual(getPlayerView(state, 'p3').log.find((e) => e.type === 'trade').give, { hiddenEspionage: 1 });
  });

  test('trades without espionage cards are unchanged (no seenBy)', () => {
    const state = trade(setup(), { iron: 1 }, { water: 1 });
    assert.equal(state.log.find((e) => e.type === 'trade').seenBy, undefined);
    assert.deepEqual(getPlayerView(state, 'p3').log.find((e) => e.type === 'trade').give, { iron: 1 });
  });

  test('asking for espionage cards: the accepter picks which, secretly; they move on confirm', () => {
    let state = applyMove(setup(), 'p1', offer([1, 2], { iron: 2 }, { espionage: 1 }));
    const bobOptions = getPlayerView(state, 'p2').actions.respondTrade;
    assert.equal(bobOptions.pickCards, 1);
    assert.deepEqual(bobOptions.cards, ['insiderTrading', 'hackThePlanet']);
    assert.throws(() => applyMove(state, 'p2', accept()), /Pick 1/);
    assert.throws(() => applyMove(state, 'p2', accept({ cards: ['doubleAgents'] })), /No Double Agents/);
    assert.throws(() => applyMove(state, 'p3', accept({ cards: [] })), /espionage card/); // Cy has none
    state = applyMove(state, 'p2', accept({ cards: ['hackThePlanet'] }));
    assert.equal(getPlayerView(state, 'p1').trade.yourCards, undefined, 'Alice can\'t see which card');
    assert.equal(getPlayerView(state, 'p1').trade.chosen, undefined);
    assert.deepEqual(getPlayerView(state, 'p2').trade.yourCards, ['hackThePlanet']);
    state = applyMove(state, 'p1', confirm(1));
    assert.deepEqual(state.players[0].espionage.map((c) => c.type), ['doubleAgents', 'hackThePlanet']);
    assert.deepEqual(state.players[1].espionage.map((c) => c.type), ['insiderTrading']);
    // Only Alice and Bob see which card it was.
    assert.equal(getPlayerView(state, 'p1').log.filter((e) => e.type === 'tradeCards').length, 1);
    assert.equal(getPlayerView(state, 'p3').log.filter((e) => e.type === 'tradeCards').length, 0);
  });

  test('a trade can win the game, after monopolies and bonus tokens are settled', () => {
    const state = setup();
    for (let i = 0; vpOf(state, 0) < WIN_VP - 1; ) state.slots[`fake:${i++}`] = 0; // Alice at 9
    const after = trade(state, { iron: 1 }, { slots: ['colony:jupiter:0'] });
    assert.equal(after.winner, 0);
    assert.equal(after.log.at(-1).type, 'win');
  });

  test('everything is checked again on confirm', () => {
    let state = applyMove(setup(), 'p1', offer([1], { iron: 1 }, { espionage: 1 }));
    state = applyMove(state, 'p2', accept({ cards: ['insiderTrading'] }));
    state.players[1].espionage = state.players[1].espionage.filter((c) => c.type !== 'insiderTrading'); // gone somehow
    assert.throws(() => applyMove(state, 'p1', confirm(1)), /Bob can't complete it/);
  });
});

describe('bots: turn structure, research and colonies (§14.2)', () => {
  // Alice (seat 0) alone with 3 playing bots. A bot's turn is played step by step.
  const ALONE = [{ id: 'p1', name: 'Alice' }];
  const botGame = (seed = SEED, extra = {}) => createInitialState(ALONE, seed, { botsPlay: true, ...extra });
  const earthOf = (state, seat) => Object.keys(state.slots).find((s) => s.startsWith('colony:earth:') && state.slots[s] === seat);
  const primaryOf = (state, seat) => COLONIES.earth[Number(earthOf(state, seat).split(':')[2])];
  // State right after Alice ends her turn, with bot steps NOT run yet.
  const botUp = (seed) => {
    const state = applyMove(botGame(seed, { botsPaced: true }), 'p1', endTurn);
    assert.equal(state.currentSeat, 1);
    return state;
  };

  test('paced: ending your turn hands over to the bot without playing it', () => {
    const state = botUp(SEED);
    assert.ok(botToMove(state));
    assert.equal(state.botTurn, undefined);
    assert.ok(!state.log.some((e) => e.type === 'botRoll'));
  });

  test('a bot turn: roll, do what the roll says, then collect and pass', () => {
    for (let seed = 1; seed <= 30; seed++) {
      let state = botUp(seed);
      state = botStep(state); // the roll
      const roll = state.log.at(-1);
      assert.equal(roll.type, 'botRoll');
      assert.ok(roll.roll >= 1 && roll.roll <= 6);
      assert.deepEqual(state.botTurn.queue.at(-1), 'end');
      let steps = 1;
      while (state.currentSeat === 1) { state = botStep(state); steps++; assert.ok(steps < 30); }
      assert.equal(state.botTurn, undefined);
      assert.ok(state.log.some((e) => e.type === 'collect' && e.seat === 1));
    }
  });

  test('runBots plays every bot until a human is up; unpaced games do it inside the move', () => {
    const paced = runBots(botUp(SEED));
    assert.equal(paced.currentSeat, 0);
    assert.equal(paced.round, 2);
    const unpaced = applyMove(botGame(SEED), 'p1', endTurn);
    assert.equal(unpaced.currentSeat, 0);
    assert.ok([1, 2, 3].every((seat) => unpaced.log.some((e) => e.type === 'botRoll' && e.seat === seat)));
  });

  test('without botsPlay (old saves, most tests) bots just collect and pass', () => {
    const state = applyMove(createInitialState(ALONE, SEED), 'p1', endTurn);
    assert.ok(!state.log.some((e) => e.type === 'botRoll'));
    assert.equal(state.currentSeat, 0);
  });

  test('rule 3: inner planets first, primary resource first, then secondaries; then outer from Jupiter', () => {
    const state = botGame();
    const primary = primaryOf(state, 1);
    const first = botColonySlot(state, 1);
    const [, planet, i] = first.split(':');
    assert.ok(['mercury', 'venus', 'mars'].includes(planet));
    assert.equal(COLONIES[planet][Number(i)], primary);
    // Fill every inner colony: the next pick is outer, primary first, Jupiter outwards.
    for (const p of ['mercury', 'venus', 'mars']) COLONIES[p].forEach((_, k) => { state.slots[`colony:${p}:${k}`] = 0; });
    const outer = botColonySlot(state, 1);
    const [, oPlanet, oi] = outer.split(':');
    assert.equal(COLONIES[oPlanet][Number(oi)], primary);
    const firstOuterWithPrimary = ['jupiter', 'saturn', 'uranus', 'neptune', 'pluto'].find((p) => COLONIES[p].includes(primary));
    assert.equal(oPlanet, firstOuterWithPrimary);
  });

  test('rule 3: secondaries in order when the primary is taken everywhere in the group', () => {
    const state = botGame();
    const [primary, second] = [primaryOf(state, 1), RESOURCE_IDS.filter((r) => r !== primaryOf(state, 1))[0]];
    for (const p of ['mercury', 'venus', 'mars']) {
      COLONIES[p].forEach((r, k) => { if (r === primary) state.slots[`colony:${p}:${k}`] = 0; });
    }
    const slot = botColonySlot(state, 1);
    const [, planet, i] = slot.split(':');
    assert.ok(['mercury', 'venus', 'mars'].includes(planet), 'still an inner planet');
    const innerHasSecond = ['mercury', 'venus', 'mars'].some((p) => COLONIES[p].includes(second));
    if (innerHasSecond) assert.equal(COLONIES[planet][Number(i)], second);
  });

  test('rule 2: the first free research, top to bottom', () => {
    const state = botGame();
    const all = RESEARCH.flatMap((t) => t.items).map((r) => r.id);
    assert.equal(botResearchId(state), all[0]);
    state.slots[`research:${all[0]}`] = 0;
    state.slots[`research:${all[1]}`] = 0;
    assert.equal(botResearchId(state), all[2]);
  });

  test('building is free; a colony also gives the bot 1 of its resource', () => {
    // Find a seed where the first bot rolls a 3 (colony) on its first roll.
    for (let seed = 1; seed < 200; seed++) {
      let state = botStep(botUp(seed));
      if (state.log.at(-1).roll !== 3) continue;
      const before = structuredClone(state.players[1].resources);
      state = botStep(state);
      const built = state.log.at(-1);
      assert.equal(built.type, 'botColony');
      assert.equal(state.slots[built.slot], 1);
      const [, planet, i] = built.slot.split(':');
      const resource = COLONIES[planet][Number(i)];
      assert.equal(state.players[1].resources[resource], before[resource] + 1);
      assert.equal(state.players[1].stats.acquired.botBonus, 1);
      return;
    }
    assert.fail('no seed rolled a 3');
  });

  test('a bot can win mid-turn; the game stops there', () => {
    for (let seed = 1; seed < 200; seed++) {
      let state = botStep(botUp(seed));
      if (![2, 3].includes(state.log.at(-1).roll)) continue;
      for (let k = 0; vpOf(state, 1) < WIN_VP - 1; k++) state.slots[`fake:${k}`] = 1; // bot at 9
      state = botStep(state);
      assert.equal(state.winner, 1);
      assert.equal(state.phase, 'finish');
      assert.equal(state.botTurn, undefined);
      assert.equal(botStep(state), state, 'no more bot steps');
      return;
    }
    assert.fail('no seed rolled a 2 or 3');
  });

  test('a long all-bot run never throws, and someone wins', () => {
    for (let seed = 1; seed <= 15; seed++) {
      let state = botGame(seed);
      for (let turn = 0; turn < 400 && state.winner === null; turn++) state = applyMove(state, 'p1', endTurn);
      assert.notEqual(state.winner, null, `seed ${seed}: nobody won`);
      assert.ok(state.players[state.winner].is_bot);
    }
  });
});

describe('bots: espionage cards (§14.4) and research powers (§14.3)', () => {
  // Alice (0) and Bob (1) are human; seats 2 and 3 are playing bots. Round 2.
  function game() {
    let state = createInitialState(HUMANS, SEED, { botsPlay: true });
    state = applyMove(state, 'p1', endTurn);
    state = applyMove(state, 'p2', endTurn); // bots play; back to Alice, round 2
    assert.equal(state.round, 2);
    return state;
  }
  // Seat 2's turn, holding just `type` (usable), about to do one Espionage action.
  function botHolding(state, type, { seat = 2 } = {}) {
    state.currentSeat = seat;
    state.players[seat].espionage = type ? [{ type, roundGiven: 1 }] : [];
    state.botTurn = { seat, queue: ['espionage', 'end'] };
    return state;
  }
  const activated = (state) => state.log.filter((e) => e.type === 'activate' && e.bot).at(-1);
  const giveColonies = (state, seat, n) => {
    const free = Object.keys(COLONIES).filter((p) => p !== 'earth')
      .flatMap((p) => COLONIES[p].map((_, i) => `colony:${p}:${i}`)).filter((s) => state.slots[s] === undefined);
    free.slice(0, n).forEach((s) => { state.slots[s] = seat; });
  };
  const handSize = (p) => Object.values(p.resources).reduce((a, b) => a + b, 0);

  test('rule 1: activates a usable card (free) and discards it; none usable: draws instead', () => {
    let state = botStep(botHolding(game(), 'insiderTrading'));
    assert.equal(activated(state).card, 'insiderTrading');
    assert.deepEqual(activated(state).paid, {});
    assert.equal(state.players[2].discard.at(-1).type, 'insiderTrading');

    state = botHolding(game(), 'insiderTrading');
    state.players[2].espionage[0].roundGiven = state.round; // got it this round: not usable
    const deck = state.bank.espionage.length;
    state = botStep(state);
    assert.equal(state.log.at(-1).type, 'botDrew');
    assert.equal(state.players[2].espionage.length, 2);
    assert.equal(state.bank.espionage.length, deck - 1);
  });

  test('Misplaced Shipments: 1 random card from every opponent with any, bots included; Silver Shield protects', () => {
    let state = game();
    state.slots['research:silverShield'] = 1; // Bob is shielded
    state = botStep(botHolding(state, 'misplacedShipments'));
    const entry = activated(state);
    assert.deepEqual(entry.from.sort(), [0, 3]);
    assert.deepEqual(entry.shielded, [1]);
    // Only the victim sees which card went.
    assert.equal(getPlayerView(state, 'p1').log.filter((e) => e.type === 'stoleResource' && e.round === state.round).length, 1);
  });

  test('Secret Nuclear Facilities: stockpiles 1 nuke; with one already, fires the new one at the leader', () => {
    let state = game();
    const bank = state.bank.nukes;
    state = botStep(botHolding(state, 'secretNuclear'));
    assert.equal(state.players[2].nukes, 1);
    assert.equal(state.bank.nukes, bank - 1);
    assert.equal(activated(state).nuke, 'stockpiled');

    state = game();
    state.players[2].nukes = 1;
    state.bank.nukes -= 1;
    giveColonies(state, 0, 3); // Alice leads
    const bankBefore = state.bank.nukes;
    state = botStep(botHolding(state, 'secretNuclear'));
    const entry = activated(state);
    assert.equal(entry.nuke, 'fired');
    assert.equal(entry.target, 0);
    assert.equal(state.slots[entry.slot], undefined, 'the colony is gone');
    assert.ok(!entry.slot.startsWith('colony:earth:'));
    assert.equal(state.players[2].nukes, 1, 'still holding its stockpiled nuke');
    assert.equal(state.bank.nukes, bankBefore);
    assert.deepEqual(state.players[2].stats.nukes, { launched: 1, landed: 1 });
  });

  test('Secret Nuclear Facilities: a leader with only an Earth base has nothing to hit', () => {
    const state = game();
    for (const s of Object.keys(state.slots)) if (!s.startsWith('colony:earth:')) delete state.slots[s]; // only Earth bases
    state.players[2].nukes = 1;
    state.bank.nukes -= 1;
    const after = botStep(botHolding(state, 'secretNuclear'));
    assert.equal(activated(after).nuke, 'noTarget');
  });

  test('a bot nuke at a person with Friendship Station waits for their choice, then the bot carries on', () => {
    let state = game();
    state.players[2].nukes = 1;
    state.slots['research:friendship'] = 0;
    state.players[0].nukes = 1;
    state.bank.nukes -= 2;
    giveColonies(state, 0, 3);
    state = botStep(botHolding(state, 'secretNuclear'));
    assert.equal(state.nukeAttack.seat, 2);
    assert.equal(state.nukeAttack.victim, 0);
    assert.equal(botToMove(state), false, 'the bot waits');
    assert.equal(runBots(state), state, 'runBots doesn\'t spin');
    state = applyMove(state, 'p1', { type: 'defendNuke', block: true });
    assert.equal(state.nukeAttack, undefined);
    assert.ok(state.log.some((e) => e.type === 'nukeBlocked'));
    state = runBots(state);
    assert.equal(state.currentSeat, 0, 'the bot finished its turn');
  });

  test('a bot target with Friendship Station and a nuke always blocks', () => {
    let state = game();
    state.players[2].nukes = 1;
    state.slots['research:friendship'] = 3;
    state.players[3].nukes = 1;
    state.bank.nukes -= 2;
    giveColonies(state, 3, 4); // the other bot leads
    state = botStep(botHolding(state, 'secretNuclear'));
    assert.ok(state.log.some((e) => e.type === 'nukeBlocked' && e.victim === 3));
    assert.equal(state.players[3].nukes, 0);
  });

  test('Insider Trading: 1 of each of its 3 secondary resources', () => {
    const state = game();
    const before = { ...state.players[2].resources };
    const after = botStep(botHolding(state, 'insiderTrading'));
    const earth = Object.keys(after.slots).find((s) => s.startsWith('colony:earth:') && after.slots[s] === 2);
    const primary = COLONIES.earth[Number(earth.split(':')[2])];
    for (const r of RESOURCE_IDS) assert.equal(after.players[2].resources[r], before[r] + (r === primary ? 0 : 1), r);
  });

  test('Reverse Engineering: copies a card from the biggest discard pile; nothing to copy: draws', () => {
    let state = game();
    state.players[0].discard = [{ type: 'insiderTrading', roundGiven: 0, roundUsed: 1 }, { type: 'insiderTrading', roundGiven: 0, roundUsed: 1 }];
    state.players[1].discard = [{ type: 'doubleAgents', roundGiven: 0, roundUsed: 1 }];
    const before = handSize(state.players[2]);
    state = botStep(botHolding(state, 'reverseEngineering'));
    assert.equal(activated(state).copy, 'insiderTrading');
    assert.equal(activated(state).copiedFrom, 0);
    assert.equal(handSize(state.players[2]), before + 3);
    assert.equal(state.players[0].discard.length, 2, 'the copied card stays put');

    state = botStep(botHolding(game(), 'reverseEngineering'));
    assert.equal(activated(state).drew, 1);
  });

  test('Hack the Planet: draws 2 and activates the second', () => {
    const state = game();
    const deck = state.bank.espionage.map((c) => c.type);
    const after = botStep(botHolding(state, 'hackThePlanet'));
    assert.equal(activated(after).card !== undefined, true);
    const hack = after.log.find((e) => e.type === 'activate' && e.card === 'hackThePlanet');
    assert.equal(hack.drew, 2);
    assert.equal(after.players[2].espionage[0].type, deck[0], 'keeps the first'); // (the second's effect may draw more)
    assert.ok(after.players[2].discard.some((c) => c.type === deck[1]), 'used the second');
  });

  test('Stowaway Drones: only planets that already have a colony, ignoring inner/outer', () => {
    let state = game();
    for (const s of Object.keys(state.slots)) if (/^colony:(?!earth)/.test(s)) delete state.slots[s];
    state.slots['colony:pluto:0'] = 0; // the only occupied planet besides Earth (full)
    state = botStep(botHolding(state, 'stowawayDrones'));
    const built = state.log.find((e) => e.type === 'botColony' && e.round === state.round && e.seat === 2);
    assert.ok(built.slot.startsWith('colony:pluto:'), built.slot);

    state = game();
    for (const s of Object.keys(state.slots)) if (/^colony:(?!earth)/.test(s)) delete state.slots[s];
    state = botStep(botHolding(state, 'stowawayDrones')); // nowhere occupied with room: draws
    assert.equal(activated(state).drew, 1);
  });

  test('Double Agents: steals from the leader, or the highest-ranked opponent with a stealable card; none: draws', () => {
    let state = game();
    giveColonies(state, 0, 3); // Alice leads
    state.players[0].espionage = [{ type: 'doubleAgents', roundGiven: 1 }];
    state = botStep(botHolding(state, 'doubleAgents'));
    assert.equal(activated(state).target, 0);
    assert.equal(state.players[0].espionage.length, 0);

    state = game();
    giveColonies(state, 0, 3);
    state.slots['research:silverShield'] = 0; // the leader is shielded
    state.players[0].espionage = [{ type: 'doubleAgents', roundGiven: 1 }];
    state.players[1].espionage = [{ type: 'insiderTrading', roundGiven: 1 }];
    state.players[3].espionage = [];
    state = botStep(botHolding(state, 'doubleAgents'));
    assert.equal(activated(state).target, 1);

    state = game();
    for (const p of state.players) p.espionage = [];
    state = botStep(botHolding(state, 'doubleAgents'));
    assert.equal(activated(state).drew, 1);
  });

  test('Executive Privilege: a card the bot draws is activated straight away', () => {
    let state = game();
    state.slots['research:executive'] = 2;
    state = botHolding(state, null); // nothing in hand: rule 1 draws
    const top = state.bank.espionage[0].type;
    state = botStep(state);
    assert.ok(state.log.some((e) => e.type === 'activate' && e.bot && e.card === top && e.seat === 2));
    assert.ok(state.players[2].discard.some((c) => c.type === top));
  });
});

describe('bots: simulated games (step 3)', () => {
  // Alice plays passively (ends her turn; if a bot nukes her, she blocks
  // when she can on even rounds and lets it hit on odd ones). Bots play by
  // §14 with their real card effects. After every move, nothing may break.
  const deckSize = Object.values(ESPIONAGE_DECK).reduce((a, b) => a + b, 0);
  function assertInvariants(state, where) {
    assertResourcesConserved(state);
    const nukes = state.bank.nukes + state.players.reduce((sum, p) => sum + p.nukes, 0);
    assert.equal(nukes, BANK_NUKES_START, `${where}: nukes not conserved`);
    const cards = state.bank.espionage.length + state.players.reduce((sum, p) => sum + p.espionage.length + p.discard.length, 0);
    assert.equal(cards, deckSize, `${where}: espionage cards not conserved`);
    for (const [seat, p] of state.players.entries()) {
      assert.ok(RESOURCE_IDS.every((r) => p.resources[r] >= 0), `${where}: negative hand`);
      assert.ok(p.nukes >= 0 && p.nukes <= (p.is_bot ? 1 : BANK_NUKES_START), `${where}: seat ${seat} has ${p.nukes} nukes`);
      assert.ok(vpOf(state, seat) <= SHIPS_PER_PLAYER, `${where}: more than 10 ships`);
    }
    if (state.winner !== null) assert.ok(vpOf(state, state.winner) >= WIN_VP);
  }

  test('30 seeded games against 3 bots: invariants hold after every move, and a bot wins', () => {
    for (let seed = 1; seed <= 30; seed++) {
      let state = createInitialState([{ id: 'p1', name: 'Alice' }], seed, { botsPlay: true });
      state.slots['research:friendship'] = 0; // so bot nukes sometimes ask Alice
      let moves = 0;
      while (state.winner === null) {
        assert.ok(++moves < 2000, `seed ${seed}: game didn't end`);
        const move = state.nukeAttack
          ? { type: 'defendNuke', block: state.round % 2 === 0 && state.players[0].nukes > 0 }
          : endTurn;
        state = runBots(applyMove(state, 'p1', move));
        assertInvariants(state, `seed ${seed}, move ${moves}`);
      }
      assert.ok(state.players[state.winner].is_bot);
    }
  });
});

describe('bonus tokens need a free ship', () => {
  test('building your 10th ship while earning a token: you win at 10, no 11th ship', () => {
    const state = createInitialState(HUMANS, SEED);
    const me = state.players[0];
    for (const r of RESOURCE_IDS) { state.bank.resources[r] -= 30 - me.resources[r]; me.resources[r] = 30; }
    for (let i = 0; vpOf(state, 0) < WIN_VP - 1; i++) state.slots[`fake:${i}`] = 0; // 9 ships
    const outer = colonyOptions(state, 0).slots.find((o) => o.affordable && ['jupiter', 'saturn', 'uranus', 'neptune', 'pluto'].includes(o.planet));
    const after = applyMove(state, 'p1', { type: 'buildColony', slot: outer.slot }); // would earn Farthest Out
    assert.equal(after.winner, 0);
    assert.equal(vpOf(after, 0), WIN_VP);
    assert.notEqual(after.slots['bonus:farthestOut'], 0);
  });
});

describe('gameSummary (career totals)', () => {
  test("counts a player's board, stats and discard pile", () => {
    const state = newGame();
    const seat = 0;
    for (const slot of Object.keys(state.slots)) if (state.slots[slot] === seat) delete state.slots[slot];
    Object.assign(state.slots, {
      'colony:earth:0': seat, 'colony:mars:0': seat, 'research:lunar': seat, 'bonus:farthestOut': seat, 'colony:venus:0': 1,
    });
    state.players[seat].stats = { acquired: { production: 7 }, used: { colonies: 4 }, nukes: { launched: 2, landed: 1 } };
    state.players[seat].discard = [{ type: 'misplacedShipments' }, { type: 'misplacedShipments' }, { type: 'hackThePlanet' }];
    assert.deepEqual(gameSummary(state, seat), {
      vp: 4, colonies: 2, research: 1, bonusTokens: 1,
      acquired: { production: 7 }, used: { colonies: 4 },
      spied: { misplacedShipments: 2, hackThePlanet: 1 },
      nukes: { launched: 2, landed: 1 },
    });
  });

  test('a fresh player has zeros and empty counts', () => {
    const summary = gameSummary(newGame(), 0);
    assert.deepEqual(summary.spied, {});
    assert.deepEqual(summary.nukes, {});
    assert.equal(summary.vp, vpOf(newGame(), 0));
  });
});

describe('planetsAfter (board preview + end-of-round move)', () => {
  const start = Object.fromEntries(ORBITS.map((o) => [o.id, 0]));

  test('one round forward moves every planet 1 peg, wrapping at the end of its orbit', () => {
    const last = Object.fromEntries(ORBITS.map((o) => [o.id, o.pegs - 1]));
    assert.deepEqual(planetsAfter(start, 1), Object.fromEntries(ORBITS.map((o) => [o.id, 1])));
    assert.deepEqual(planetsAfter(last, 1), start);
  });

  test('going backwards wraps past peg 0', () => {
    assert.deepEqual(planetsAfter(start, -1), Object.fromEntries(ORBITS.map((o) => [o.id, o.pegs - 1])));
  });

  test('forward then back is where you started, and the input is not changed', () => {
    const planets = { mercury: 2, venus: 4, earth: 0, mars: 9, jupiter: 13, saturn: 5, uranus: 24, neptune: 0, pluto: 39 };
    const copy = { ...planets };
    assert.deepEqual(planetsAfter(planetsAfter(planets, 17), -17), planets);
    assert.deepEqual(planetsAfter(planets, 0), planets);
    assert.deepEqual(planets, copy);
  });

  test('a full orbit brings a planet back to the same peg', () => {
    for (const o of ORBITS) assert.equal(planetsAfter({ [o.id]: 3 % o.pegs }, o.pegs)[o.id], 3 % o.pegs);
  });

  test('ending a round moves the planets the same way', () => {
    const state = newGame();
    const after = playRound(state);
    assert.equal(after.round, state.round + 1);
    assert.deepEqual(after.planets, planetsAfter(state.planets, 1));
  });
});

describe('bot hand cap (house rule, RULES.md §14.3)', () => {
  // Give `seat` `n` of every resource, taken from the Bank so totals still add up.
  const fill = (state, seat, n) => {
    for (const r of RESOURCE_IDS) {
      state.bank.resources[r] -= n - state.players[seat].resources[r];
      state.players[seat].resources[r] = n;
    }
  };

  test('after collecting, a bot returns anything above the cap to the Bank', () => {
    const state = newGame(); // seats 2 and 3 are bots
    fill(state, 2, 10);
    const bankBefore = { ...state.bank.resources };
    const after = playRound(state);
    for (const r of RESOURCE_IDS) assert.equal(after.players[2].resources[r], BOT_HAND_CAP, r);
    const entry = after.log.find((e) => e.type === 'botReturned' && e.seat === 2);
    assert.ok(entry, 'logged');
    assert.equal(entry.cap, BOT_HAND_CAP);
    // it collected on top of its 10, then gave back everything over the cap
    const collected = after.log.find((e) => e.type === 'collect' && e.seat === 2).gained;
    for (const r of RESOURCE_IDS) assert.equal(entry.returned[r] ?? 0, 10 + (collected[r] ?? 0) - BOT_HAND_CAP, r);
    assert.ok(after.log.indexOf(entry) === after.log.findIndex((e) => e.type === 'collect' && e.seat === 2) + 1, 'right after its collect line');
    assert.ok(RESOURCE_IDS.some((r) => after.bank.resources[r] > bankBefore[r] - 10), 'the Bank got some back');
    assertResourcesConserved(after);
  });

  test('humans are never capped, and a bot under the cap logs nothing', () => {
    const state = newGame();
    fill(state, 0, 10);
    fill(state, 3, 0);
    const after = playRound(state);
    assert.ok(RESOURCE_IDS.every((r) => after.players[0].resources[r] >= 10));
    assert.ok(!after.log.some((e) => e.type === 'botReturned' && e.seat === 0));
    assert.ok(RESOURCE_IDS.every((r) => after.players[3].resources[r] <= BOT_HAND_CAP));
    const collected3 = after.log.find((e) => e.type === 'collect' && e.seat === 3).gained;
    const over = RESOURCE_IDS.some((r) => (collected3[r] ?? 0) > BOT_HAND_CAP);
    assert.equal(after.log.some((e) => e.type === 'botReturned' && e.seat === 3), over);
    assertResourcesConserved(after);
  });

  test('a long game with bots never drains the Bank into bot hands', () => {
    // Checked whenever it's Alice's turn again: every bot has just ended its
    // turn, so none holds more than the cap. (Mid-turn a bot can briefly go
    // over, e.g. by stealing, and a bot that wins mid-turn never gets to its
    // end-of-turn cap; that's fine.)
    let state = createInitialState([{ id: 'p1', name: 'Alice' }], SEED, { botsPlay: true });
    for (let i = 0; i < 15 && state.phase === 'play'; i++) {
      state = applyMove(state, 'p1', endTurn);
      assertResourcesConserved(state);
      if (state.phase !== 'play') break;
      for (const p of state.players.filter((p) => p.is_bot)) {
        for (const r of RESOURCE_IDS) assert.ok(p.resources[r] <= BOT_HAND_CAP, `round ${state.round}: ${p.name} has ${p.resources[r]} ${r}`);
      }
    }
  });
});

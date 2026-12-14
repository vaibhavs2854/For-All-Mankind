// Tests for src/elo.js.
// Run with: npm test

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { placesFrom, expectedScore, rateGame, K_FACTOR, K_NEW_PLAYER, NEW_PLAYER_GAMES, BOT_RATING } from '../src/elo.js';

// A veteran (K = 32) at `rating` finishing in `place`.
const vet = (rating, place) => ({ rating, place, games: NEW_PLAYER_GAMES });
const changes = (results) => results.map((r) => r.change);

describe('placesFrom', () => {
  test('winner first, the rest by VP', () => {
    assert.deepEqual(placesFrom([{ vp: 4 }, { vp: 10, won: true }, { vp: 7 }, { vp: 6 }]), [4, 1, 2, 3]);
  });

  test('equal VP shares a place, and the next place is skipped', () => {
    assert.deepEqual(placesFrom([{ vp: 10, won: true }, { vp: 7 }, { vp: 7 }, { vp: 4 }]), [1, 2, 2, 4]);
  });

  test('the winner is alone in 1st even if someone else has as many VP', () => {
    assert.deepEqual(placesFrom([{ vp: 10 }, { vp: 10, won: true }]), [2, 1]);
  });
});

describe('expectedScore', () => {
  test('0.5 between equals', () => {
    assert.equal(expectedScore(1000, 1000), 0.5);
  });

  test('200 points higher expects about 0.76, and the two sides add up to 1', () => {
    assert.ok(Math.abs(expectedScore(1200, 1000) - 0.76) < 0.01);
    assert.ok(Math.abs(expectedScore(1200, 1000) + expectedScore(1000, 1200) - 1) < 1e-12);
  });
});

describe('rateGame', () => {
  test('4 equal veterans: +16, +5, -5, -16', () => {
    const results = rateGame([vet(1000, 1), vet(1000, 2), vet(1000, 3), vet(1000, 4)]);
    assert.deepEqual(changes(results), [16, 5, -5, -16]);
    assert.deepEqual(results[0], { before: 1000, after: 1016, change: 16 });
  });

  test(`new players (under ${NEW_PLAYER_GAMES} games) use K = ${K_NEW_PLAYER}: +24, +8, -8, -24`, () => {
    const results = rateGame([1, 2, 3, 4].map((place) => ({ rating: 1000, place, games: 0 })));
    assert.deepEqual(changes(results), [24, 8, -8, -24]);
  });

  test(`K switches to ${K_FACTOR} at exactly ${NEW_PLAYER_GAMES} games`, () => {
    const [newer] = rateGame([{ rating: 1000, place: 1, games: NEW_PLAYER_GAMES - 1 }, vet(1000, 2)]);
    const [older] = rateGame([vet(1000, 1), vet(1000, 2)]);
    assert.equal(newer.change, K_NEW_PLAYER / 2);
    assert.equal(older.change, K_FACTOR / 2);
  });

  test('an upset is worth more than an expected win', () => {
    const [underdog, favourite] = rateGame([vet(900, 1), vet(1200, 2)]);
    const [expectedWinner] = rateGame([vet(1200, 1), vet(900, 2)]);
    assert.ok(underdog.change > 16, `underdog gained ${underdog.change}`);
    assert.equal(favourite.change, -underdog.change);
    assert.ok(expectedWinner.change < 16 && expectedWinner.change > 0, `favourite gained ${expectedWinner.change}`);
  });

  test('a draw between equals changes nothing', () => {
    assert.deepEqual(changes(rateGame([vet(1000, 1), vet(1000, 1)])), [0, 0]);
  });

  test('a draw pulls ratings together', () => {
    const [high, low] = rateGame([vet(1200, 1), vet(1000, 1)]);
    assert.ok(high.change < 0 && low.change > 0);
  });

  test('changes add up to (almost) zero when everyone has the same K', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let game = 0; game < 200; game++) {
      const n = 2 + Math.floor(rand() * 3);
      const players = Array.from({ length: n }, () => vet(800 + Math.floor(rand() * 600), 1 + Math.floor(rand() * n)));
      const sum = changes(rateGame(players)).reduce((a, b) => a + b, 0);
      // Each change is rounded on its own, so the sum can be off by half a point per player.
      assert.ok(Math.abs(sum) <= n / 2, `game ${game}: changes sum to ${sum}`);
    }
  });

  test('bots (fixed) never change, but still count as opponents', () => {
    const bot = (place) => ({ rating: BOT_RATING, place, fixed: true });
    const results = rateGame([vet(1000, 1), bot(2), bot(3), bot(4)]);
    assert.deepEqual(changes(results), [16, 0, 0, 0]);
    assert.deepEqual(results[1], { before: BOT_RATING, after: BOT_RATING, change: 0 });
  });

  test('a lone player changes nothing', () => {
    assert.deepEqual(rateGame([vet(1000, 1)]), [{ before: 1000, after: 1000, change: 0 }]);
  });

  test('never reports -0', () => {
    // Nearly expected results round to 0 from below.
    for (const r of rateGame([vet(1400, 2), vet(1000, 1), vet(1399, 2)])) assert.ok(!Object.is(r.change, -0));
    for (const r of rateGame([vet(2000, 1), vet(1000, 2)])) assert.ok(!Object.is(r.change, -0));
  });
});

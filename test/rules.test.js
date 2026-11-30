import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  createInitialState,
  applyMove,
  currentPlayer,
  isGameOver,
  IllegalMoveError,
} from '../src/rules.js';

// Small helper so tests read like a game log.
const add = (amount) => ({ type: 'add', amount });

describe('createInitialState', () => {
  test('starts at 0 with the first player to move', () => {
    const state = createInitialState(['alice', 'bob']);
    assert.equal(state.total, 0);
    assert.equal(currentPlayer(state), 'alice');
    assert.equal(isGameOver(state), false);
  });

  test('rejects too few players', () => {
    assert.throws(() => createInitialState(['alice']), RangeError);
  });

  test('state survives a JSON round-trip (needed for saving in step 4)', () => {
    const state = createInitialState(['alice', 'bob']);
    assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
  });
});

describe('applyMove: turn loop', () => {
  test('adds to the total and passes the turn', () => {
    const s0 = createInitialState(['alice', 'bob']);
    const s1 = applyMove(s0, 'alice', add(3));
    assert.equal(s1.total, 3);
    assert.equal(currentPlayer(s1), 'bob');
  });

  test('turn wraps around from the last player to the first', () => {
    let s = createInitialState(['alice', 'bob', 'carol']);
    s = applyMove(s, 'alice', add(1));
    s = applyMove(s, 'bob', add(1));
    s = applyMove(s, 'carol', add(1));
    assert.equal(currentPlayer(s), 'alice');
  });

  test('does not mutate the original state', () => {
    const s0 = createInitialState(['alice', 'bob']);
    const snapshot = structuredClone(s0);
    applyMove(s0, 'alice', add(2));
    assert.deepEqual(s0, snapshot);
  });
});

describe('applyMove: illegal moves', () => {
  test('rejects a move out of turn', () => {
    const s0 = createInitialState(['alice', 'bob']);
    assert.throws(() => applyMove(s0, 'bob', add(1)), IllegalMoveError);
  });

  test('rejects bad amounts', () => {
    const s0 = createInitialState(['alice', 'bob']);
    for (const amount of [0, 4, -1, 2.5, '2', undefined]) {
      assert.throws(
        () => applyMove(s0, 'alice', add(amount)),
        IllegalMoveError,
        `amount ${JSON.stringify(amount)} should be rejected`,
      );
    }
  });

  // --- Your turn! Write these yourself. -----------------------------------
  // Tip: build a state close to the end by spreading it, e.g.
  //   const s = { ...createInitialState(['alice', 'bob']), total: 19 };
  test.todo('rejects a move from someone not in the game');
  test.todo('rejects garbage moves: null, a string, unknown type');
  test.todo('rejects a move that would overshoot the target');
});

describe('winning', () => {
  test('landing exactly on the target wins', () => {
    const s = { ...createInitialState(['alice', 'bob']), total: 19 };
    const end = applyMove(s, 'alice', add(2));
    assert.equal(end.winner, 'alice');
    assert.equal(isGameOver(end), true);
  });

  test.todo('no moves are accepted after the game is over');
});

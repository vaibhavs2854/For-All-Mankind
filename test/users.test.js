// Tests for the pure parts of src/users.js.
// Run with: npm test

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { userKey, addCareer } from '../src/users.js';

describe('userKey', () => {
  test('ignores case and extra spaces', () => {
    assert.equal(userKey('  Vaibhav   Sharma '), 'vaibhav sharma');
    assert.equal(userKey('VAIBHAV'), userKey('vaibhav'));
  });
});

describe('addCareer', () => {
  test('adds numbers, nested counts key by key', () => {
    const total = addCareer(
      { vp: 5, nukes: { launched: 1 }, spied: { yeti: 2 } },
      { vp: 3, nukes: { launched: 2, landed: 1 }, spied: { yeti: 1, hackThePlanet: 1 } },
    );
    assert.deepEqual(total, { vp: 8, nukes: { launched: 3, landed: 1 }, spied: { yeti: 3, hackThePlanet: 1 } });
  });

  test('starts from nothing for a first game', () => {
    assert.deepEqual(addCareer(undefined, { vp: 4, used: { colonies: 3 } }), { vp: 4, used: { colonies: 3 } });
  });

  test("doesn't change its inputs", () => {
    const career = { vp: 1, nukes: { launched: 1 } };
    const summary = { vp: 2, nukes: { launched: 1 } };
    addCareer(career, summary);
    assert.deepEqual(career, { vp: 1, nukes: { launched: 1 } });
    assert.deepEqual(summary, { vp: 2, nukes: { launched: 1 } });
  });
});

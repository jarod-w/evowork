import assert from 'node:assert/strict';
import test from 'node:test';

import { total } from './price.mjs';

test('total returns 0 for an empty array', () => {
  assert.equal(total([]), 0);
});

test('total sums price multiplied by quantity', () => {
  const result = total([
    { price: 10, quantity: 2 },
    { price: 5, quantity: 3 },
  ]);

  assert.equal(typeof result, 'number');
  assert.equal(result, 35);
});

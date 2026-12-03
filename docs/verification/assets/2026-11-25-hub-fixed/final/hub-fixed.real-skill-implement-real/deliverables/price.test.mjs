import assert from "node:assert/strict";
import test from "node:test";

import { total } from "./price.mjs";

test("total returns zero for an empty array", () => {
  assert.equal(total([]), 0);
});

test("total sums price multiplied by quantity for every row", () => {
  const rows = [
    { price: 10, quantity: 2 },
    { price: 5, quantity: 3 },
  ];

  assert.equal(total(rows), 35);
});

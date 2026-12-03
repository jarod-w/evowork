import assert from "node:assert/strict";
import test from "node:test";

import { total } from "./price.mjs";

test("total returns the sum of each row's quantity multiplied by price", () => {
  assert.equal(total([{ price: 10, quantity: 2 }, { price: 5, quantity: 3 }]), 35);
});

test("total returns zero for an empty array", () => {
  assert.equal(total([]), 0);
});

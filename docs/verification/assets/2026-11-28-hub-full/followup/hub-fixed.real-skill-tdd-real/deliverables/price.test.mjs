import assert from "node:assert/strict";
import { test } from "node:test";

import { total } from "./price.mjs";

test("total returns 0 for an empty array", () => {
  assert.strictEqual(total([]), 0);
});

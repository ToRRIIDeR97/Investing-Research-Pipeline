import assert from "node:assert/strict";
import { test } from "node:test";
import { axisDay, niceTicks } from "../src/lib/ui/chart-math";

test("axis ticks are round and cover the data", () => {
  assert.deepEqual(niceTicks(48.3, 478.8), [0, 200, 400, 600]);
  assert.deepEqual(niceTicks(-0.12, 0.31, 4), [-0.2, 0, 0.2, 0.4]);
  assert.deepEqual(niceTicks(0, 1, 4), [0, 0.25, 0.5, 0.75, 1]);
});

test("a flat series still gets an axis around its value", () => {
  for (const v of [0, 5, -3]) {
    const ticks = niceTicks(v, v);
    assert.ok(ticks.length > 1 && ticks[0] <= v && ticks[ticks.length - 1] >= v);
  }
});

test("bad ranges give no ticks", () => {
  assert.deepEqual(niceTicks(NaN, 1), []);
  assert.deepEqual(niceTicks(2, 1), []);
});

test("axis dates are readable and unknown text is kept", () => {
  assert.equal(axisDay("2025-12-31"), "31 Dec 2025");
  assert.equal(axisDay("2025-12-31T00:00:00.000Z", false), "Dec 2025");
  assert.equal(axisDay("FY2025"), "FY2025");
});

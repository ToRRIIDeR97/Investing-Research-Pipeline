import test from "node:test";
import assert from "node:assert/strict";
import { changedView, comparedPrice, priceSince } from "../src/lib/research/price-now";
import { viewOf } from "../src/lib/research/reporting/display";
import type { ResearchMemo } from "../src/lib/research/reporting/research-memo";

const latest = { price: 12.65, day: "2026-12-31", currency: "USD" }, report = { day: "2025-12-31", currency: "USD" };

test("a newer close in the report's currency is comparable with its values", () => {
  assert.deepEqual(priceSince(latest, report, []), latest);
  assert.deepEqual(priceSince(latest, report, [{ ex_day: "2024-06-10" }]), latest);
});

test("no comparison when the close isn't newer, the currency differs, the date is unknown or the shares split since", () => {
  assert.equal(priceSince({ ...latest, day: "2025-12-31" }, report, []), null);
  assert.equal(priceSince({ ...latest, currency: "EUR" }, report, []), null);
  assert.equal(priceSince(latest, { ...report, day: null }, []), null);
  assert.equal(priceSince(latest, report, [{ ex_day: "2026-06-10" }]), null);
  assert.equal(priceSince(null, report, []), null);
});

test("the gap uses the latest price, and falls back to the report's own", () => {
  const snapshot = { price: 26.18, price_date: "2025-12-31", values: { base: 23.42 } };
  const now = comparedPrice(snapshot, latest), then = comparedPrice(snapshot, null);
  assert.ok(now.newer && Math.abs(now.gap! - 0.851) < 0.001 && now.day === "2026-12-31");
  assert.ok(!then.newer && Math.abs(then.gap! + 0.105) < 0.001 && then.day === "2025-12-31");
});

test("the verdict follows the price it is read at, and the report's own stays as written", () => {
  const memo = { currency: "USD", verdict: { valuationComplete: true, price: 26.18, values: { bear: 10, base: 23.42, bull: 40 } } } as unknown as ResearchMemo;
  assert.equal(viewOf(memo).label, "Not worth the price");
  assert.equal(viewOf(memo, 12.65).label, "Worth more than the price");
  assert.equal(viewOf(memo, 23).label, "Fairly priced");
});

test("a view counts as changed only when a newer price gives a different answer", () => {
  const snapshot = { price: 26.18, price_date: "2025-12-31", values: { base: 23.42 } };
  assert.deepEqual(changedView(snapshot, latest), { from: "Not worth the price", to: "Worth more than the price" });
  assert.equal(changedView(snapshot, { ...latest, price: 30 }), null);
  assert.equal(changedView(snapshot, null), null);
  assert.equal(changedView({ ...snapshot, values: { base: null } }, latest), null);
  assert.equal(changedView({ ...snapshot, price: null }, latest), null);
});

// The limits under the KPIs tab: each kind of company says what is missing and what to do.
import assert from "node:assert/strict";
import { test } from "node:test";
import { companyLimits, failedLimit, marketLimits, unreadMarketLimits } from "@/lib/financials/kpi-limits";
import { KPI_READERS } from "@/lib/financials/kpi-readers";

test("a market without a reader says why and where to look instead", () => {
  const seen = ["7203.T", "005930.KS", "TCS.NS", "PETR4.SA", "TSCO.L", "2330.TW", "BBCA.JK"].map((s) => unreadMarketLimits(s));
  assert.equal(new Set(seen.map((l) => l[0])).size, 7);
  for (const limits of seen) assert.match(limits.at(-1)!, /results release/);
  assert.match(unreadMarketLimits("SAP.DE")[0], /Germany/);
  assert.match(unreadMarketLimits("NOSUCH")[0], /No filings of this company/);
});

test("a market with a reader isn't described as unread", () => {
  for (const symbol of ["601088.SS", "WALMEX.MX"]) {
    assert.ok(KPI_READERS.some((r) => r.codeOf(symbol)));
    assert.ok(marketLimits(symbol).length > 1);
  }
});

test("a Hong Kong company that nobody checked says its figures are hidden", () => {
  assert.match(marketLimits("0002.HK", true)[0], /^Hidden on purpose/);
  assert.match(marketLimits("0700.HK")[0], /^Only checked rows/);
  assert.match(marketLimits("1088.HK")[0], /restated/);
});

test("known gaps are found by padded SEC number, and failed filings are counted", () => {
  assert.match(companyLimits("0000917851")[0], /Vale/);
  assert.deepEqual(companyLimits("0000320193"), []);
  assert.deepEqual(failedLimit(0), []);
  assert.match(failedLimit(1)[0], /^1 filing couldn’t/);
  assert.match(failedLimit(3)[0], /^3 filings/);
});

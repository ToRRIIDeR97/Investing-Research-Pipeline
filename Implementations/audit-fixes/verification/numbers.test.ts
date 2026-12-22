import assert from "node:assert/strict";
import test from "node:test";
import { performanceSummary } from "@/lib/backtesting/framework";
import { closeOnSplitBasis, splitBasisDay } from "@/lib/market-data/price-history";
import { dilutionCovered } from "@/lib/research/decision/finalize";
import { convertSegmentDrivers, validateValuationSets, defaultValuationSets } from "@/lib/research/valuation/v2";

const days = ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"];
test("AC-1 #119 equal losing days still give a finite negative Sortino, and no losing day gives no infinity", () => {
  const losing = performanceSummary([-0.01, -0.01, -0.01, -0.01], [1, 1, 1, 1], days);
  assert.ok(Math.abs(losing.sortino - -Math.sqrt(252)) < 1e-9, String(losing.sortino));
  assert.ok(Math.abs(losing.max_drawdown - (0.99 ** 4 - 1)) < 1e-12);
  assert.ok(Number.isFinite(performanceSummary([0.01, 0.02, 0, 0.01], [1, 1, 1, 1], days).sortino));
});
test("AC-1 #120 two splits: only the ones after the fetch basis are applied, each once", () => {
  const splits = [{ ex_day: "2024-06-10", ratio: 10, ex_at: "2024-06-10T13:30:00.000Z" }, { ex_day: "2025-03-03", ratio: 2, ex_at: "2025-03-03T14:30:00.000Z" }];
  const basis = splitBasisDay(new Date("2025-03-03T09:00:00Z"), splits, "America/New_York");
  assert.equal(closeOnSplitBasis(100, "2024-06-07", basis, "2024-06-07", splits), 1000);
  const after = splitBasisDay(new Date("2025-03-03T20:00:00Z"), splits, "America/New_York");
  assert.equal(closeOnSplitBasis(50, "2024-06-07", after, "2024-06-07", splits), 1000);
});
test("AC-1 #100 zero, negative and fractional depositary ratios", () => {
  assert.equal(dilutionCovered({ listedSharesMillions: 2000, depositaryRatio: 0.5, reportedDilutedShares: 1e9 }), true);
  assert.equal(dilutionCovered({ listedSharesMillions: 0, depositaryRatio: 8, reportedDilutedShares: 1e9 }), false);
  assert.equal(dilutionCovered({ listedSharesMillions: 125, depositaryRatio: 8, reportedDilutedShares: 0 }), false);
});
test("AC-1 #104 missing segment data passes through conversion", () => {
  assert.equal(convertSegmentDrivers(undefined, 0.5), undefined);
  const out = convertSegmentDrivers([{ fiscal_year: 2026, segment_operating_income: null }], 0.5);
  assert.equal(out![0].segment_operating_income ?? null, null);
});
test("AC-1 #121 default sets validate across the rates seen in practice", () => {
  for (const riskFree of [0.005, 0.02, 0.045, 0.06]) for (const capm of [riskFree + 0.002, 0.09, 0.14]) for (const ronic of [0.05, 0.2]) {
    const sets = defaultValuationSets({ capm, riskFree, ronic });
    assert.deepEqual(validateValuationSets(sets, sets, riskFree), [], JSON.stringify({ riskFree, capm, ronic }));
  }
});

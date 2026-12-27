import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPeriod, checkStatements, passes } from "../src/lib/fundamentals/readers/checks";
import type { CanonicalCode, FundamentalPeriod } from "../src/lib/fundamentals/contracts";

const period = (end: string, values: Partial<Record<CanonicalCode, number>>): FundamentalPeriod => ({
  period_end: end, fiscal_year: Number(end.slice(0, 4)),
  values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: v, origin: "exchange_filing", concept: k, accession: null }])),
});
const good = { total_assets: 1000, total_liabilities: 600, stockholders_equity: 400, revenue: 500, cost_of_revenue: 300, gross_profit: 200 };
const status = (p: FundamentalPeriod, name: string, equity: number | null = null) => checkPeriod(p, [], equity).find((c) => c.name === name)!.status;

test("balance, gross profit, subtotals and signs", () => {
  assert.ok(passes(checkPeriod(period("2025-12-31", good), [])));
  assert.equal(status(period("2025-12-31", { ...good, total_assets: 1006 }), "balance"), "fail");
  assert.equal(status(period("2025-12-31", { ...good, total_assets: 1004 }), "balance"), "pass"); // within 0.5%
  assert.equal(status(period("2025-12-31", { ...good, stockholders_equity: 380 }), "balance"), "fail");
  assert.equal(status(period("2025-12-31", { ...good, stockholders_equity: 380 }), "balance", 400), "pass"); // minority interests
  assert.equal(status(period("2025-12-31", { ...good, gross_profit: 250 }), "gross_profit"), "fail");
  assert.equal(status(period("2025-12-31", { ...good, total_current_assets: 1200 }), "subtotals"), "fail");
  assert.equal(status(period("2025-12-31", { ...good, revenue: -500 }), "positive"), "fail");
});

test("a period with no balance sheet is never accepted", () => {
  const checks = checkPeriod(period("2025-12-31", { revenue: 500 }), []);
  assert.equal(checks.find((c) => c.name === "balance")!.status, "not_applicable");
  assert.equal(passes(checks), false);
});

test("a thousandfold jump between years drops both, and lists keep only what passes", () => {
  const statements = { currency: "TWD", quarterly: [], annual: [
    period("2025-12-31", good),
    period("2024-12-31", Object.fromEntries(Object.entries(good).map(([k, v]) => [k, v * 1000]))),
  ] };
  const bad = checkStatements(statements);
  assert.equal(bad.statements.annual.length, 0);
  assert.equal(bad.periods.length, 2);
  const fine = checkStatements({ ...statements, annual: [period("2025-12-31", good), period("2024-12-31", { ...good, total_assets: 999999 })] });
  assert.deepEqual(fine.statements.annual.map((p) => p.period_end), ["2025-12-31"]);
});

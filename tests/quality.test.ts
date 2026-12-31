import assert from "node:assert/strict";
import test from "node:test";
import type { CanonicalCode, Fundamentals } from "@/lib/fundamentals/contracts";
import { scoreQuality } from "@/lib/quality/score";
import { companyKind } from "@/lib/quality/sector";

type Year = Partial<Record<CanonicalCode, number>>;
const fundamentals = (years: Year[], sector = "Technology", industry = "Consumer Electronics") => ({
  symbol: "EX", name: "Example", currency: "USD", sector, industry, primary_origin: "yahoo", identity: { filing_source: null }, attempts: [],
  annual: years.map((y, i) => ({ period_end: `${2025 - i}-12-31`, fiscal_year: 2025 - i, values: Object.fromEntries(Object.entries(y).map(([k, v]) => [k, { value: v }])) })),
}) as unknown as Fundamentals;

const BASE: Year = {
  revenue: 1000, gross_profit: 400, net_income: 100, operating_cash_flow: 120, free_cash_flow: 90, capital_expenditures: 30, depreciation_amortization: 25,
  total_assets: 1000, accounts_receivable: 100, inventory: 50, total_debt: 200,
};
const PRIOR: Year = { ...BASE, revenue: 900, gross_profit: 360, operating_cash_flow: 110, accounts_receivable: 90, inventory: 45 };

test("a clean company: every level and the average, by hand", () => {
  const r = scoreQuality(fundamentals([BASE, PRIOR]));
  assert.deepEqual(r.universal.map((c) => [c.key, c.level]), [
    ["cash_conversion", "Low"], ["free_cash_conversion", "Low"], ["accruals", "Low"], ["receivables", "Low"],
    ["inventory", "Low"], ["gross_margin", "Low"], ["capex", "Low"], ["debt", "Low"],
  ]);
  assert.equal(r.score, 15);
  assert.equal(r.band, "Low");
  assert.equal(r.sector, null);
  assert.equal(r.detail, "No single check raised a concern.");
  assert.deepEqual(r.charts[0].series[0].points, [{ day: "2024-12-31", value: 900 }, { day: "2025-12-31", value: 1000 }]);
});

test("thresholds sit on the stated side", () => {
  const level = (year: Year, key: string, prior = PRIOR) => scoreQuality(fundamentals([{ ...BASE, ...year }, prior])).universal.find((c) => c.key === key)!.level;
  assert.deepEqual([100, 80, 50, 49].map((ocf) => level({ operating_cash_flow: ocf }, "cash_conversion")), ["Low", "Medium", "High", "Severe"]);
  assert.deepEqual([80, 60, 30, 29].map((fcf) => level({ free_cash_flow: fcf }, "free_cash_conversion")), ["Low", "Medium", "High", "Severe"]);
  // Revenue grows 11.111%; receivables 90 → 119 grow 32.2%, a 21 point gap.
  assert.equal(level({ accounts_receivable: 119 }, "receivables"), "Severe");
  assert.deepEqual([25, 17.5, 10, 9].map((capex) => level({ capital_expenditures: capex }, "capex")), ["Low", "Medium", "High", "Severe"]);
  assert.equal(level({ gross_profit: 390, diluted_eps: 2 }, "gross_margin", { ...PRIOR, diluted_eps: 1 }), "High");
});

test("losses, negative cash flow and missing figures are not scored as numbers", () => {
  const loss = scoreQuality(fundamentals([{ ...BASE, net_income: -10, operating_cash_flow: -5 }, PRIOR]));
  const by = Object.fromEntries(loss.universal.map((c) => [c.key, c]));
  assert.equal(by.cash_conversion.score, null);
  assert.match(by.cash_conversion.why, /no profit/);
  assert.deepEqual([by.cash_from_operations.level, by.cash_from_operations.score], ["High", 70]);
  assert.equal(by.debt.score, null, "growth into negative cash flow isn’t a rate");
  const thin = scoreQuality(fundamentals([{ revenue: 1, net_income: 1, operating_cash_flow: 1 }]));
  assert.equal(thin.score, null);
  assert.equal(thin.band, null);
  assert.match(thin.detail, /needs 4/);
});

test("sector checks weigh 60%, and banks skip the checks that don't fit them", () => {
  const year = { ...BASE, share_based_compensation: 48, deferred_revenue: 55, selling_general_administrative: 100 };
  const software = scoreQuality(fundamentals([year, { ...PRIOR, deferred_revenue: 50, selling_general_administrative: 90 }], "Technology", "Software—Infrastructure"));
  // Universal all Low (15). Sector: SBC 40% of OCF → 75; deferred +10% vs +11.1% → 25; SG&A in line → 25; mean 41.67. 0.4·15 + 0.6·41.67 = 31.
  assert.deepEqual(software.sector!.checks.map((c) => c.score), [75, 25, 25]);
  assert.equal(software.score, 31);
  const bank = scoreQuality(fundamentals([
    { ...BASE, total_liabilities: 950, interest_expense: 30 }, { ...PRIOR, interest_expense: 20 }], "Financial Services", "Banks—Diversified"));
  assert.deepEqual(bank.universal.map((c) => c.key), ["accruals", "receivables", "debt"]);
  // Universal 15; sector: profit flat vs revenue → 25, leverage 95% → 65, funding +50% → 60; mean 50. 0.4·15 + 0.6·50 = 36.
  assert.equal(bank.score, 36);
});

test("routing", () => {
  assert.equal(companyKind("Real Estate", "REIT—Retail"), "reit");
  assert.equal(companyKind("Real Estate", "REIT—Industrial"), "reit");
  assert.equal(companyKind("Technology", "Consumer Electronics"), "general");
  assert.equal(companyKind("Financial Services", "Insurance—Diversified"), "insurer");
  assert.equal(companyKind("Financial Services", "Financial Data & Stock Exchanges"), "general");
  assert.equal(companyKind("Utilities", "Utilities—Regulated Gas"), "general");
  assert.equal(companyKind("Healthcare", "Drug Manufacturers—General"), "general");
});

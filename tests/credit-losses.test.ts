import assert from "node:assert/strict";
import test from "node:test";
import { lossAssumptionErrors, reportedLossRates } from "../src/lib/research/valuation/credit-losses";

const claims = [
  "Total net charge-offs were $212.5 million in Q3 2026 on $52.0 billion of average loans, an annualized 1.62% of average loans, versus $163.3 million on $34.1 billion, or 1.90%, in Q3 2025.",
  "In 2024, the lender's total net charge-off ratio was 2.63%, down 3 bps from 2023.",
  "The company reported an annualized personal-loan net charge-off rate of 2.80% in Q4 2025.",
  "In Q3 2026, credit card net charge-offs were $9.999 million.",
  "Total net charge-offs rose 12% on higher average loans.",
].map((claim_text, i) => ({ id: String(i), claim_text }));
const scenario = (scenario_type: string, rates: number[], driver_key = "credit_cost", unit = "decimal of average loans") => ({ scenario_type,
  numeric_assumptions: rates.map((value, i) => ({ driver_key, fiscal_year: 2026 + i, value, unit })) });
const horizon = [2026, 2027];

test("only company-wide net charge-off rates count as reported losses", () => {
  const history = reportedLossRates(claims)!;
  assert.deepEqual(history.rates.map((r) => r.rate), [0.0162, 0.0263]);
  assert.equal(reportedLossRates(claims.slice(2)), null);
});

test("the base case stays at or above the lowest reported rate and the bear case reaches the highest", () => {
  const history = reportedLossRates(claims);
  const check = (...scenarios: unknown[]) => lossAssumptionErrors({ scenarios }, horizon, history);
  assert.deepEqual(check(scenario("bear", [0.02, 0.0263]), scenario("base", [0.0162, 0.018]), scenario("bull", [0.012, 0.012])), []);
  assert.deepEqual(check(scenario("base", [1.7, 1.8], "credit_cost", "% of average loans")), []);
  assert.match(check(scenario("base", [0.012, 0.018]))[0], /1\.2% in FY2026, below 1\.62%/);
  assert.match(check(scenario("bear", [0.02, 0.022]))[0], /never reaches 2\.63%/);
  assert.match(check(scenario("base", [0.018]))[0], /for FY2027/);
  const twice = scenario("base", [0.018, 0.018]);
  twice.numeric_assumptions.push(...scenario("base", [0.018, 0.018], "credit_loss_rate").numeric_assumptions);
  assert.match(check(twice)[0], /twice \(credit_cost, credit_loss_rate\)/);
  assert.deepEqual(lossAssumptionErrors({ scenarios: [scenario("base", [0.001, 0.001])] }, horizon, null), []);
});

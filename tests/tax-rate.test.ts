import assert from "node:assert/strict";
import test from "node:test";
import { normalTaxRate, type TaxPeriod } from "../src/lib/research/valuation/tax-rate";
import { buildScenarioStatements, historyRatios } from "../src/lib/research/valuation/engine";
import { valuationFinancialInputs } from "../src/lib/research/valuation/financial-inputs";
import { buildFinancialAnalytics } from "../src/lib/research/history/analytics";
import { bankSchedule, reportedToBook } from "../src/lib/research/valuation/bank";
import { caseTiming, valuationTiming } from "../src/lib/research/valuation/v2";
import { SOFI, sofiInputs } from "./helpers/sofi-bank";

type Pair = [number, number];
const row = (metric_key: string, year: number, quarter: number | null, value: number) => ({
  metric_key, value_numeric: value * 1e6, fiscal_year: year, fiscal_quarter: quarter, periodicity: quarter ? "quarterly" : "annual", unit: "USD", currency: "USD",
  period_end: `${year}-${quarter ? ["03-31", "06-30", "09-30", "12-31"][quarter - 1] : "12-31"}`, segment: null, geography: null, metadata_json: { statement: "income" },
});
const observations = (annual: Record<number, Pair>, quarters: Record<string, Pair>) => [
  ...Object.entries(annual).flatMap(([y, [pretax, tax]]) => [row("revenue", Number(y), null, 3000), row("pretax_income", Number(y), null, pretax), row("income_tax_expense", Number(y), null, tax)]),
  ...Object.entries(quarters).flatMap(([p, [pretax, tax]]) => { const [y, q] = p.split("Q").map(Number); return [row("revenue", y, q, 800), row("pretax_income", y, q, pretax), row("income_tax_expense", y, q, tax)]; }),
];
const rates = (annual: Record<number, Pair>, quarters: Record<string, Pair>) => {
  const rows = observations(annual, quarters);
  const ratios = historyRatios(valuationFinancialInputs({ statementObservations: rows, cutoff: new Date("2026-12-21") }));
  const pack = buildFinancialAnalytics({ observations: rows, endFiscalYear: 2026, endFiscalQuarter: 3 });
  return { ratios, tax: pack.tax_rate };
};
const sofiAnnual: Record<number, Pair> = { 2023: [-301.158, -0.416], 2024: [233.345, -265.32], 2025: [525.857, 44.537] };

test("SoFi's losses and tax credit make both tax rates follow the current year, not 8.5%", () => {
  const { ratios, tax } = rates(sofiAnnual, { "2026Q1": [200, 40], "2026Q2": [203.861, 40.538], "2026Q3": [317.832, 76.843] });
  assert.equal(ratios.tax_rate_source, "year_to_date");
  assert.equal(Number(ratios.tax_rate.toFixed(3)), 0.218);
  assert.match(ratios.tax_rate_note, /FY2023 has no pretax profit; FY2024 has a tax credit/);
  assert.equal(tax.normalized, 0.2181);
  assert.equal(tax.source, "year_to_date");
});

test("normal history keeps the three-year mean and the quarterly median", () => {
  const { ratios, tax } = rates({ 2023: [100, 20], 2024: [100, 22], 2025: [100, 24] }, { "2026Q1": [30, 3], "2026Q2": [30, 4.5], "2026Q3": [30, 6] });
  assert.equal(ratios.tax_rate_source, "history");
  assert.equal(Number(ratios.tax_rate.toFixed(6)), 0.22);
  assert.equal(tax.normalized, 0.15);
  assert.match(tax.method, /^Median quarterly/);
});

test("a distorted history falls back from year-to-date to trailing, then to the statutory rate", () => {
  const p = (period: string, pretax: number | null, tax: number | null): TaxPeriod => ({ period, pretax, tax });
  const annual = [p("FY2023", -10, 1), p("FY2024", 50, -20), p("FY2025", 100, 20)];
  const pick = (yearToDate: TaxPeriod[], priorYearToDate: TaxPeriod[] = [], from = annual) => normalTaxRate({ annual: from, yearToDate, priorYearToDate });
  assert.equal(pick([p("Q1", 30, 9)], [p("Q1", 20, 2)]).source, "trailing_twelve_months", "one quarter alone is too short");
  assert.equal(Number(pick([p("Q1", 30, 9)], [p("Q1", 20, 2)]).rate.toFixed(4)), 0.2455);
  assert.equal(pick([p("Q1", -30, 1), p("Q2", 10, 1)]).source, "statutory_default");
  assert.equal(pick([p("Q1", 30, 1), p("Q2", 30, 1)]).source, "statutory_default", "a rate still held down by loss carryforwards is not a long-run rate");
  assert.equal(pick([], [], []).rate, 0.21);
  assert.deepEqual([pick([], [], [p("FY2025", 100, 25)]).rate, pick([], [], [p("FY2025", 100, 25)]).source], [0.25, "history"]);
  assert.equal(pick([], [], [p("FY2023", -5, 1), p("FY2024", 100, 22), p("FY2025", 100, 24)]).rate.toFixed(4), "0.2300");
});

test("the remaining first-year profit is taxed on its own: SoFi's Q4 2026 is about 277m and the year about 841m", () => {
  const { base, defaults } = sofiInputs();
  assert.deepEqual(reportedToBook(base), { pretax_income: 721.7, net_income: 564.3 });
  const statements = buildScenarioStatements({ baseRevenue: 3613.4, baseYear: 2025, ratios: { da_to_revenue: 0, capex_to_revenue: 0, tax_rate: 0.24 }, firstYearReported: reportedToBook(base),
    drivers: [{ fiscal_year: 2026, revenue_growth: 0, operating_margin: 1086 / 3613.4 }, { fiscal_year: 2027, revenue_growth: 0.2, operating_margin: 0.3 }] });
  assert.ok(Math.abs(statements[0].nopat - 841.2) < 0.2);
  assert.ok(Math.abs(statements[1].tax_rate - 0.24) < 1e-12);
  const scenario = { ...defaults.assumptions.scenarios[1], capital_path: defaults.assumptions.scenarios[1].capital_path.slice(0, 2) };
  const schedule = bankSchedule(statements, scenario, { base, current: 0.149, shares: SOFI.shares, currency: "USD", valuationDate: "2026-12-21", fiscalYearEnd: "12-31", sourceNotes: [] });
  assert.ok(Math.abs(schedule.years[0].equity_build!.counted_net_income - 276.9) < 0.2);
});

test("an FCFF case that sets its own first-year tax rate taxes the reported quarters at that rate too", () => {
  const timing = valuationTiming({ valuationDate: "2026-10-12", firstYearEnd: "2026-12-31", taxRate: 0.2, reportedQuarters: [
    { period_end: "2026-03-31", operating_income: 100, depreciation_amortization: 10, capital_expenditures: 20 },
    { period_end: "2026-06-30", operating_income: 100, depreciation_amortization: 10, capital_expenditures: 20 },
  ] });
  const statements = (tax_rate: number) => buildScenarioStatements({ baseRevenue: 1000, baseYear: 2025, ratios: { da_to_revenue: 0.04, capex_to_revenue: 0.08, tax_rate }, drivers: [{ fiscal_year: 2026, revenue_growth: 0, operating_margin: 0.4 }] });
  assert.equal(caseTiming(timing, statements(0.2))!.first_year_reported_cash_flow, 140);
  assert.equal(caseTiming(timing, statements(0.3))!.first_year_reported_cash_flow, 120);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CompanyMetric } from "../src/lib/research/signals/company-metrics";
import { companyMetrics } from "../src/lib/research/signals/company-metrics";
import type { CompanySignal } from "../src/lib/research/signals/contracts";
import { addDays, type DatedValue } from "../src/lib/research/signals/economic-series";
import { evaluateSignal, judge, signalState } from "../src/lib/research/signals/evaluate";
import { signalPlanErrors } from "../src/lib/research/signals/rules";

const claim = "11111111-1111-4111-8111-111111111111";
const quarterEnds = ["03-31", "06-30", "09-30", "12-31"];
const quarters = Array.from({ length: 32 }, (_, i) => ({ period: `${2018 + Math.floor(i / 4)}Q${i % 4 + 1}`, end: `${2018 + Math.floor(i / 4)}-${quarterEnds[i % 4]}` }));
const signal = (over: Partial<CompanySignal> = {}): CompanySignal => ({
  key: "rates_rising", name: "Rates rising", reason: "Funding reprices first.", why_this_company: "It funds loans with deposits.", supporting_claim_ids: [claim],
  conditions: [{ source: "economic", input: "FEDFUNDS", measure: "change", over_quarters: 1, trigger: "above", threshold: 0 }], events: [],
  own_result: { metric: "margin", direction: "down", lead_quarters: 1 }, shares: { direction: "lag", reason: "Margin falls." }, disproved_by: "Margin holds.", ...over });
const metric = (values: number[]): CompanyMetric => ({ key: "margin", label: "Net interest margin", kind: "ratio",
  points: quarters.map((q, i) => ({ period: q.period, period_end: q.end, public_on: addDays(q.end, 45), value: values[i] })) });
const rising = (i: number) => i % 3 === 1;
const rates: DatedValue[] = quarters.reduce<DatedValue[]>((all, q, i) => [...all, { public_on: q.end, value: (all.at(-1)?.value ?? 1) + (rising(i) ? 0.5 : -0.2) }], []);
const margins = quarters.map(() => 0.03).reduce<number[]>((all, _, i) => [...all, (all.at(-1) ?? 0.03) + (i > 0 && rising(i - 1) ? -0.002 : 0.001)], []);
const data = (over = {}) => ({ quarters, metrics: new Map([["margin", metric(margins)]]), economic: new Map([["FEDFUNDS", rates]]), market: null, cutoff: "2025-12-31", ...over });

test("a signal is judged by what the company reported after each start", () => {
  const result = evaluateSignal(signal(), data());
  assert.equal(result.occurrences, 10);
  assert.equal(result.own_results.verdict, "supported");
  assert.equal(result.own_results.hits, result.own_results.tested);
  assert.equal(result.shares.verdict, "not_tested", "no share prices were supplied");
  assert.equal(evaluateSignal(signal({ own_result: { metric: "margin", direction: "up", lead_quarters: 1 } }), data()).own_results.verdict, "contradicted");
});

test("a value published later never changes an earlier reading", () => {
  const late = [{ public_on: "2020-01-01", value: 1 }, { public_on: "2020-06-15", value: 2 }];
  const inputs = data({ economic: new Map([["FEDFUNDS", late]]) });
  assert.equal(signalState(signal(), "2020-06-14", "2020-03-31", inputs), "off");
  assert.equal(signalState(signal(), "2020-06-15", "2020-03-31", inputs), "on");
  assert.equal(signalState(signal(), "2019-12-31", "2019-09-30", inputs), "unknown");
});

test("few occurrences are never called a result", () => {
  assert.equal(judge([1, 1, 1, 1], [-1, -1, -1, -1, -1], 1).verdict, "too_few_to_judge");
  assert.equal(judge([1, 1, 1, 1, 1], [-1, -1, -1, 1, -1], 1).verdict, "supported");
  assert.equal(judge([1, 1, 1, 1, 1], [1, 1, 1, 1, 1], 1).verdict, "no_clear_link", "it happened just as often without the signal");
  assert.equal(judge([], [], 1).verdict, "not_tested");
});

test("share prices and unknown inputs are refused", () => {
  const observations = quarters.flatMap(q => ["price_to_earnings", "us_gaap_InterestExpense"].map(metric_key => ({ metric_key, periodicity: "quarterly",
    fiscal_year: Number(q.period.slice(0, 4)), fiscal_quarter: Number(q.period.slice(-1)), period_end: q.end, unit: "USD", value_numeric: 5 })));
  const metrics = companyMetrics({ observations, analytics: null, cutoff: "2025-12-31" });
  assert.ok(metrics.has("us_gaap_InterestExpense"));
  assert.ok(!metrics.has("price_to_earnings"));
  const errors = signalPlanErrors({ artifact_type: "signal_plan", source_gaps: [], signals: [
    signal({ conditions: [{ source: "economic", input: "RSI", measure: "level", over_quarters: 1, trigger: "below", threshold: 30 }] }),
    signal({ key: "price_trend", conditions: [{ source: "company", input: "price_to_earnings", measure: "change", over_quarters: 1, trigger: "above", threshold: 0 }] }),
  ] }, { metrics: new Map([["margin", metric(margins)]]), claims: new Map([[claim, "text"]]), cutoff: "2025-12-31" }).map(error => error.message).join(" ");
  assert.match(errors, /three to eight/);
  assert.match(errors, /RSI is not in economic_series/);
  assert.match(errors, /price_to_earnings is not in company_metrics/);
});

test("a figure keeps its own name when the filing line under it says less", () => {
  const rows = ["deposit_interest_expense", "sofi_InterestExpenseDeposits"].flatMap(metric_key => quarters.map(({ period, end }, i) => ({
    metric_key, periodicity: "quarterly", fiscal_year: Number(period.slice(0, 4)), fiscal_quarter: Number(period.at(-1)), period_end: end,
    unit: "USD", value_numeric: 100 + i, metadata_json: { statement_label: "Deposits" } })));
  const metrics = companyMetrics({ observations: rows, analytics: null, cutoff: "2026-12-31" });
  assert.equal(metrics.get("deposit_interest_expense")?.label, "Deposit interest expense");
  assert.equal(metrics.get("sofi_InterestExpenseDeposits")?.label, "Deposits");
});

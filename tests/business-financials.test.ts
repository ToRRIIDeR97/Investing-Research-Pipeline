import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReportedMeasures } from "../src/lib/research/financials/reported-measures";
import { buildStatementLines } from "../src/lib/research/financials/statement-lines";
import { dataPathResolves, keepResolvedSupport, supportContext, unsupportedErrors } from "../src/lib/research/financials/validation";
import { buildExhibits, isAvailable } from "../src/lib/research/reporting/exhibits";

const row = (metric_key: string, statement: string, value: number, over = {}) => ({ metric_key, periodicity: "annual", fiscal_year: 2024, fiscal_quarter: null, unit: "USD",
  value_numeric: value, available_at: "2025-02-20", restatement_version: 0, metadata_json: { statement, statement_order: 1, statement_label: metric_key }, ...over });

test("statement lines use the newest version filed by the cutoff", () => {
  const lines = buildStatementLines([row("revenue", "income", 2_000_000_000), row("revenue", "income", 2_100_000_000, { restatement_version: 1, available_at: "2025-08-01" }),
    row("deposits", "balance", 5_000_000_000), row("revenue", "income", 1, { segment: "Lending" })], "2025-06-30");
  assert.deepEqual(lines.income.rows, [["revenue", "revenue", 2000]]);
  assert.deepEqual(lines.balance.columns, ["key", "line", "FY2024"]);
  assert.deepEqual(lines.cashflow.rows, []);
});

test("a finding must point at a stored line or an accepted fact", () => {
  const lines = buildStatementLines([row("revenue", "income", 2_000_000_000)], "2025-06-30");
  const context = supportContext(null, lines, ["c1"]);
  assert.ok(dataPathResolves("statement_lines.income.revenue", context.artifacts));
  const cleaned = keepResolvedSupport({ income_statement_analysis: { findings: [{ data_paths: ["statement_lines.income.revenue", "statement_lines.income.made_up"], supporting_claim_ids: [] },
    { data_paths: ["statement_lines.income.made_up"], supporting_claim_ids: ["c9"] }] } }, context);
  assert.deepEqual(cleaned.income_statement_analysis.findings[0].data_paths, ["statement_lines.income.revenue"]);
  assert.deepEqual(unsupportedErrors(cleaned).map(error => error.path), ["income_statement_analysis.findings.1"]);
});

test("reported measures keep dated figures as stated, newest first, without repeats", () => {
  const { measures } = buildReportedMeasures([
    { id: "a", claim_type: "operating_kpi", claim_text: "Members reached 10.1 million at year end 2024.", period_end: "2024-12-31" },
    { id: "b", claim_type: "operating_kpi", claim_text: "Total members were 10.1 million.", period_end: "2024-12-31" },
    { id: "c", claim_type: "operating_kpi", claim_text: "Members reached 12.6 million.", period_end: "2025-09-30" },
    { id: "d", claim_type: "operating_kpi", claim_text: "Members grew strongly.", period_end: "2025-09-30" },
    { id: "e", claim_type: "profitability", claim_text: "Lending segment contribution profit was $261 million.", period_end: "2025-09-30" },
    { id: "f", claim_type: "operating_kpi", claim_text: "Members reached 14 million.", period_end: "2026-03-31" },
    { id: "g", claim_type: "risk", claim_text: "Capital fell by 5%.", period_end: "2025-09-30" },
  ], "2025-12-31");
  assert.deepEqual(measures.map(m => [m.group, m.claim_id]), [["operating", "c"], ["operating", "a"], ["segment_profit", "e"]]);
});

test("the new tables come from stored results", () => {
  const artifact = (artifact_type: string, content_json: unknown) => ({ id: artifact_type, artifact_type, artifact_version: 1, content_json });
  const test_ = { verdict: "supported", hits: 5, tested: 6 };
  const exhibits = new Map(buildExhibits([
    artifact("valuation_scenario_set", { artifact_type: "valuation_scenario_set", currency: "USD", share_issuance: { bear: null, base: { issues: [{ fiscal_year: 2027, amount: 500 }], shares_today: 1000, shares_end: 1050, stake_kept: 0.9524, value_per_share: { at_value: 10, at_market_price: 10.4, at_20pct_below_value: 9.88, no_new_shares: null } }, bull: null }, capital_raises: { base: [{ fiscal_year: 2027, amount: 500 }], bear: [{ fiscal_year: 2026, amount: 900 }], bull: [] },
      sensitivity_grid: { columns: ["case", "cost_of_equity", "terminal_rote", "value_per_share"], rows: [["base", 0.1, 0.15, 20], ["base", 0.1, 0.18, 24], ["base", 0.11, 0.15, 17], ["base", 0.11, 0.18, 21]] } }),
    artifact("signal_results", { artifact_type: "signal_results", window: { start: "2018-03-31", end: "2025-12-31", quarters: 32 }, limitations: ["Eight years only."],
      signals: [{ name: "Rates falling", rule: "Fed funds fell over 1 quarter", state: "on", occurrences: 6, own_results: test_, shares: { verdict: "too_few_to_judge", hits: 1, tested: 3 } }] }),
    artifact("reported_measures", { artifact_type: "reported_measures", measures: [{ group: "operating", claim_id: "c", period_end: "2025-09-30", statement: "Members reached 12.6 million." }] }),
  ] as any).filter(isAvailable).map(e => [e.key as string, e as any]));
  assert.deepEqual(exhibits.get("capital_raises").table.rows.map((r: string[]) => r[0]), ["FY2026", "FY2027"]);
  const issued = exhibits.get("share_issuance").table;
  assert.deepEqual(issued.rows[1].slice(1), ["—", "50", "—"]);
  assert.equal(issued.rows[3][2], "95.2%");
  assert.equal(exhibits.get("bank_sensitivity_grid").table.rows.length, 2);
  assert.equal(exhibits.get("bank_sensitivity_grid").table.columns.length, 3);
  const [signal] = exhibits.get("company_signals").table.rows;
  assert.deepEqual([signal[0], signal[2], signal[4], signal[5]], ["Rates falling", "On", "Held (5 of 6)", "Too few to judge (1 of 3)"]);
  assert.equal(exhibits.get("operating_measures").table.rows.length, 1);
  assert.ok(!exhibits.has("segment_profit"));
});

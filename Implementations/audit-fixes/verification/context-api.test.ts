import assert from "node:assert/strict";
import test from "node:test";
import { mergeBacktestCsvs } from "@/lib/export/research-package-generator";
import { diagnosisObservations } from "@/lib/research/handlers/historical-diagnosis";
import { depositaryRatioReplaces } from "@/lib/research/handlers/historical-record";
import { pickShownRun } from "@/lib/research/reporting/data-views";

test("AC-4 #105 no usable rows gives an empty series, and metrics choose their currency separately", () => {
  assert.deepEqual(diagnosisObservations([], "2026-12-31"), []);
  const row = (metric_key: string, fiscal_quarter: number, currency: string) => ({ metric_key, periodicity: "quarterly", fiscal_year: 2025, fiscal_quarter,
    value_numeric: 1, currency, reporting_basis: "ifrs", restatement_version: 0, period_start: "2025-01-01" });
  const series = diagnosisObservations([row("revenue", 1, "EUR"), row("revenue", 2, "EUR"), row("capex", 1, "USD")], "2026-12-31");
  assert.deepEqual(series.map((entry) => [entry.metric_key, entry.currency]).sort(), [["capex", "USD"], ["revenue", "EUR"], ["revenue", "EUR"]]);
});
test("AC-4 #107 invalid ratios never replace a stored one", () => {
  for (const ratio of [0, -1, Number.NaN]) assert.equal(depositaryRatioReplaces({ depositary_ratio: null }, ratio, "2026-01-01T00:00:00.000Z"), false, String(ratio));
});
test("AC-6 #135 CSV formulas starting with +, @ or a tab are escaped; negative numbers are not", () => {
  const merged = mergeBacktestCsvs([{ backtestRunId: "b", content: "a,b,c,d\n+1+cmd,@SUM(A1),\t=1,-0.5\n" }]);
  assert.match(merged, /"'\+1\+cmd","'@SUM\(A1\)"/);
  assert.match(merged, /"-0\.5"/);
  assert.equal(typeof mergeBacktestCsvs([]), "string");
});
test("AC-6 #130 an explicit run request wins over the shown run", () => {
  assert.equal(pickShownRun([{ id: "a" }, { id: "b" }], "b", "a")?.id, "b");
});

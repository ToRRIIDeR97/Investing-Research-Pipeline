import assert from "node:assert/strict";
import { test } from "node:test";
import { needsRepair, problemsMarkdown, reportProblems, settlementOf } from "../src/lib/research/reporting/settlement";

const finding = (severity: string, issue = "Wrong figure") => ({ section_id: "financials", category: "calculation", severity, issue });
const review = (over = {}) => ({ review_verdict: "pass", effective_verdict: "pass", findings: [], depth_checks: [], blocking: [], ...over });

test("a clean review passes; a severe finding asks for a repair and stays listed", () => {
  assert.equal(needsRepair(review()), false);
  assert.deepEqual(reportProblems(review()), []);
  assert.deepEqual(reportProblems(review({ findings: [finding("low")] })), []);
  assert.equal(needsRepair(review({ findings: [finding("high")] })), true);
  assert.deepEqual(reportProblems(review({ findings: [finding("high"), finding("high")] })).map(p => p.issue), ["Wrong figure"]);
});

test("a problem says what is wrong, not only how to repair it", () => {
  const problems = reportProblems(review({ findings: [{ section_id: "valuation", severity: "high", finding: "The bridge does not foot.", repair: "Relabel the bridge." }] }));
  assert.deepEqual(problems.map(p => p.issue), ["The bridge does not foot."]);
});

test("an unreviewed report can never pass", () => {
  assert.equal(reportProblems(null).length, 1);
  assert.ok(reportProblems(review({ review_verdict: "needs_more_work", effective_verdict: "needs_more_work" })).length > 0, "a failing verdict without findings is still a problem");
});

test("open problems name the chapter; a passed report adds nothing", () => {
  const settlement = { status: "open_problems" as const, problems: [{ section_id: "financials", issue: "Wrong\nfigure", severity: "high" }], report_hash: "h", input_hash: "i", repaired: true, settled_at: "2026-12-26T00:00:00Z" };
  const text = problemsMarkdown(settlement, { sections: [{ id: "financials", title: "Financials" }] });
  assert.match(text, /1 open problem after one automatic repair/);
  assert.match(text, /\*\*Financials:\*\* Wrong figure/);
  assert.equal(problemsMarkdown({ ...settlement, status: "passed", problems: [] }, null), "");
  assert.equal(settlementOf(JSON.stringify({ report_settlement: settlement }))?.status, "open_problems");
  assert.equal(settlementOf({}), null);
});

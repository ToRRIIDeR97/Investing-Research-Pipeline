import assert from "node:assert/strict";
import test from "node:test";
import { parseStructuredOutput } from "@/lib/agent-harness/output-parser";
import { evaluateQualityGates, reviewVerdict } from "@/lib/workflow/quality-gates";
import { getAllStagesForRun } from "@/lib/workflow/stages";

const outcome = (verdict: string) => evaluateQualityGates({ run: { run_type: "deep_dive", pipeline_version: 3 },
  tasks: [{ task_type: "ai_review", status: "completed", output_json: { review_verdict: verdict } }] });
test("AC-2 #112 a recognised failing verdict stays advisory; an unknown one is an error", () => {
  for (const verdict of ["fail", "FAILED ", "needs_more_work"]) {
    const result = outcome(verdict);
    const item = result.missingCoverage.find((entry) => entry.key === "ai_review_outcome");
    assert.equal(item?.requiredForCompletion, false, verdict);
    assert.ok(!result.errors.some((error) => /review outcome|verdict/i.test(error)), verdict);
  }
  assert.ok(outcome("probably ok").errors.some((error) => /AI review/i.test(error)));
  assert.equal(reviewVerdict({ pass_fail: " PASS" }), "pass");
  assert.equal(reviewVerdict(null), "");
});
test("AC-3 #117 fences: nested, unlabelled, and an answer after a non-JSON fence", () => {
  const body = { report: "a ``` b ``` c" };
  assert.deepEqual(parseStructuredOutput(JSON.stringify(body), ["report"]), body);
  assert.deepEqual(parseStructuredOutput("```\n{\"report\":\"x\"}\n```", ["report"]), { report: "x" });
  assert.deepEqual(parseStructuredOutput("```python\nprint(1)\n```\n{\"report\":\"x\"}", ["report"]), { report: "x" });
  assert.throws(() => parseStructuredOutput('{"report":"a"} {"report":"b"}', ["report"]));
});
test("AC-2 #109 a stored backtest_only run still resolves its stage list", () => {
  const { applicable, skipped } = getAllStagesForRun("backtest_only");
  assert.equal(applicable.length + skipped.length, 25);
});

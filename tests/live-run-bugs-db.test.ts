// Database-backed fix from paid META run 27644c35: effective_config writes send only text parameters.
// Skipped unless RUN_DB_INTEGRATION=1.
import test from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { recordEffectiveTaskConfig, taskExecution } from "../src/lib/research/model-tiering";
import { cleanup, createRun, loadEnv, skipDb as skip } from "../Implementations/research-request-routing/acceptance/fixtures";

loadEnv();

test("effective_config task writes send only text parameters, whatever the inputs' runtime types", { skip }, async () => {
  // A fresh connection without prepared statements, as each stage handler opens one.
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {}, prepare: false });
  const run = await createRun(sql);
  try {
    const execution = { ...taskExecution({ agentName: "asset-analyst", modelTier: "premium", stageKey: "business_process_analysis" }), agentName: "asset-analyst" };
    // Boxed strings, as a caller that passed a wrapped value would; the old statement bound objects as parameters.
    await recordEffectiveTaskConfig(sql, new String(run.runId) as unknown as string, new String("management_assessment") as unknown as string,
      { ...execution, model: new String(execution.model) as unknown as string });
    await Promise.all(["research_framing", "metric_normalization", "management_assessment"].map(type =>
      recordEffectiveTaskConfig(sql, run.runId, type, { ...execution, model: `${execution.model}-${type}` })));
    const [row] = await sql`SELECT metadata_json->'effective_config'->'tasks' AS tasks FROM research_runs WHERE id = ${run.runId}`;
    assert.deepEqual(Object.keys(row.tasks).sort(), ["management_assessment", "metric_normalization", "research_framing"]);
    assert.equal(row.tasks.management_assessment.effort, "high");
    assert.deepEqual([...row.tasks.management_assessment.models].sort(), [execution.model, `${execution.model}-management_assessment`].sort());
    assert.equal(row.tasks.research_framing.agent, "asset-analyst");
  } finally { await cleanup(sql, [run.runId], [run.assetId]); await sql.end(); }
});

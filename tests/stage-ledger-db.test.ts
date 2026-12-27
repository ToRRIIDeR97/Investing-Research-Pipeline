import assert from "node:assert/strict";
import crypto from "node:crypto";
import test, { after, before, describe } from "node:test";
import postgres from "postgres";
import { alignStageLedger, createStagesForRun } from "../src/lib/workflow/orchestrator";
import { STAGE_CONFIGS } from "../src/lib/workflow/stages";

describe("runs created before the business and financials split", { skip: process.env.RUN_DB_INTEGRATION !== "1" }, () => {
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {} });
  const assetId = crypto.randomUUID();
  const runIds: string[] = [];
  const oldKeys = ["indicator_design", "strategy_design", "backtest_execution", "backtest_review"];
  const newKeys = ["financial_analysis", "signal_design", "signal_test"];

  before(async () => {
    await sql`INSERT INTO assets (id, canonical_name, slug, status, asset_kind, base_currency) VALUES (${assetId}, 'Ledger Co', ${`ledger-${assetId.slice(0, 8)}`}, 'active', 'equity', 'USD')`;
  });
  after(async () => {
    await sql`DELETE FROM research_stages WHERE research_run_id = ANY(${runIds}::uuid[])`;
    await sql`DELETE FROM research_runs WHERE id = ANY(${runIds}::uuid[])`;
    await sql`DELETE FROM assets WHERE id = ${assetId}`;
    await sql.end({ timeout: 5 });
  });

  async function oldRun(completed: string[]) {
    const runId = crypto.randomUUID();
    runIds.push(runId);
    await sql`INSERT INTO research_runs (id, asset_id, run_type, status, pipeline_version) VALUES (${runId}, ${assetId}, 'deep_dive', 'running', 3)`;
    await createStagesForRun(runId);
    await sql`DELETE FROM research_stages WHERE research_run_id = ${runId} AND stage_key = ANY(${newKeys}::text[])`;
    for (const [i, key] of oldKeys.entries()) await sql`INSERT INTO research_stages (id, research_run_id, stage_key, stage_order, status) VALUES (${crypto.randomUUID()}, ${runId}, ${key}, ${100 + i}, 'pending')`;
    await sql`UPDATE research_stages SET status = 'completed' WHERE research_run_id = ${runId} AND stage_key = ANY(${completed}::text[])`;
    await alignStageLedger(runId);
    return (await sql`SELECT stage_key, stage_order, status FROM research_stages WHERE research_run_id = ${runId} ORDER BY stage_order`).map(r => ({ key: String(r.stage_key), order: Number(r.stage_order), status: String(r.status) }));
  }

  test("a run still at its plan gets the new steps", async () => {
    const stages = await oldRun(["intake", "asset_identity"]);
    assert.deepEqual(stages.map(s => [s.key, s.order]), STAGE_CONFIGS.map(s => [s.key, s.order]));
    assert.equal(stages.find(s => s.key === "asset_identity")!.status, "completed");
  });

  test("a run already researching keeps its finished steps and skips the removed ones", async () => {
    const stages = await oldRun(["intake", "asset_identity", "archetype_composition", "research_plan", "source_discovery", "indicator_design"]);
    const status = (key: string) => stages.find(s => s.key === key)?.status;
    assert.equal(status("indicator_design"), "completed");
    for (const key of oldKeys.slice(1)) assert.equal(status(key), "skipped");
    for (const key of newKeys) assert.equal(status(key), undefined);
  });
});

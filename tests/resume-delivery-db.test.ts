// Resuming a stopped run reopens a delivery stage skipped after failing, while analysis skips stay skipped.
// Skipped unless RUN_DB_INTEGRATION=1.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import { createStagesForRun, resumeResearchRun } from "../src/lib/workflow/orchestrator";

const skip = process.env.RUN_DB_INTEGRATION !== "1";
const FAILURE = "Failed after 2 retries: export validation failed";

test("resuming reopens a failed export and its refresh schedule, not a failed analysis skip", { skip }, async () => {
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {} });
  const refreshCases = [
    { label: "skipped refresh", status: "skipped", reason: "Budget exceeded: $0.20 > $0.10" },
    { label: "completed refresh", status: "completed", reason: null },
  ];
  try {
    for (const refresh of refreshCases) {
      const assetId = crypto.randomUUID();
      const runId = crypto.randomUUID();
      try {
        await sql`INSERT INTO assets (id, canonical_name, slug, status, asset_kind, base_currency)
          VALUES (${assetId}, 'Resume Delivery Co', ${`resume-delivery-${assetId.slice(0, 8)}`}, 'active', 'equity', 'USD')`;
        await sql`INSERT INTO research_runs (id, asset_id, run_type, status, source_cutoff_at, pipeline_version)
          VALUES (${runId}, ${assetId}, 'deep_dive', 'needs_more_work', '2026-10-01', 3)`;
        await createStagesForRun(runId);
        await sql`UPDATE research_stages SET status = 'completed', completed_at = NOW()
          WHERE research_run_id = ${runId} AND stage_order < 24`;
        await sql`UPDATE research_stages SET status = 'skipped', failure_reason = ${FAILURE}
          WHERE research_run_id = ${runId} AND stage_key = 'company_genesis'`;
        await sql`UPDATE research_stages SET status = 'skipped', failure_reason = ${FAILURE}
          WHERE research_run_id = ${runId} AND stage_key = 'export'`;
        await sql`UPDATE research_stages
          SET status = ${refresh.status}, failure_reason = ${refresh.reason},
              completed_at = CASE WHEN ${refresh.status} = 'completed' THEN NOW() ELSE NULL END
          WHERE research_run_id = ${runId} AND stage_key = 'refresh_schedule'`;

        await resumeResearchRun(runId);

        const stage = async (key: string) => (await sql`SELECT status, failure_reason, completed_at
          FROM research_stages WHERE research_run_id = ${runId} AND stage_key = ${key}`)[0];
        assert.equal((await stage("export")).status, "running", refresh.label);
        assert.equal((await stage("export")).failure_reason, null, refresh.label);
        assert.equal((await stage("refresh_schedule")).status, "pending", refresh.label);
        assert.equal((await stage("refresh_schedule")).completed_at, null, refresh.label);
        assert.equal((await stage("company_genesis")).status, "skipped", refresh.label);
        assert.equal((await stage("company_genesis")).failure_reason, FAILURE, refresh.label);
        assert.equal((await stage("human_review")).status, "completed", refresh.label);
        const [run] = await sql`SELECT status, failure_reason FROM research_runs WHERE id = ${runId}`;
        assert.equal(run.status, "running", refresh.label);
        assert.equal(run.failure_reason, null, refresh.label);
      } finally {
        await sql`DELETE FROM research_stages WHERE research_run_id = ${runId}`;
        await sql`DELETE FROM research_runs WHERE id = ${runId}`;
        await sql`DELETE FROM assets WHERE id = ${assetId}`;
      }
    }
  } finally { await sql.end({ timeout: 5 }); }
});

test("a delivery stage skipped for the run type is not reopened by resume", { skip }, async () => {
  const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {} });
  const assetId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  try {
    await sql`INSERT INTO assets (id, canonical_name, slug, status, asset_kind, base_currency)
      VALUES (${assetId}, 'Resume Delivery Co', ${`resume-delivery-${assetId.slice(0, 8)}`}, 'active', 'equity', 'USD')`;
    await sql`INSERT INTO research_runs (id, asset_id, run_type, status, source_cutoff_at, pipeline_version)
      VALUES (${runId}, ${assetId}, 'deep_dive', 'needs_more_work', '2026-10-01', 3)`;
    await createStagesForRun(runId);
    await sql`UPDATE research_stages SET status = 'skipped', failure_reason = 'Skipped for run type: backtest_only'
      WHERE research_run_id = ${runId} AND stage_key IN ('export', 'refresh_schedule')`;
    await assert.rejects(resumeResearchRun(runId), /expected failed stages/);
    const [run] = await sql`SELECT status FROM research_runs WHERE id = ${runId}`;
    assert.equal(run.status, "needs_more_work");
  } finally {
    await sql`DELETE FROM research_stages WHERE research_run_id = ${runId}`;
    await sql`DELETE FROM research_runs WHERE id = ${runId}`;
    await sql`DELETE FROM assets WHERE id = ${assetId}`;
    await sql.end({ timeout: 5 });
  }
});
